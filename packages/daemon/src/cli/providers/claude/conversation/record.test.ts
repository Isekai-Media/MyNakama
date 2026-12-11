/**
 * The reader of one Claude session's own record: the conversation prototype's `lib/claude-rollout.mjs` in Nakama's TypeScript.
 * It reads one exact file, the one the session id Nakama chose names, and nothing else. Unlike the prototype's reader it
 * hands over EVERY row of that file: the safety conditions read the rows the prototype drops (the request's tool list,
 * a helper's rows).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ClaudeConversationRecord, claudeProjectKey } from './record.js';

const ID = '0cc510a5-e06a-4698-b938-9c7fbbec58cc';
const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

async function fixture(id = ID) {
  const root = await mkdtemp(join(tmpdir(), 'nakama-claude-record-')); dirs.push(root);
  const cwd = join(root, 'personas', 'tovar');
  const folder = join(root, 'projects', claudeProjectKey(cwd));
  await mkdir(folder, { recursive: true });
  const file = join(folder, `${id}.jsonl`);
  const rows: Array<Record<string, unknown>> = [];
  const reader = new ClaudeConversationRecord(cwd, id, (row) => rows.push(row), join(root, 'projects'));
  return { root, cwd, folder, file, rows, reader };
}
const line = (row: object) => JSON.stringify(row) + '\n';

describe('where the record is', () => {
  it('the project folder is the working folder with every character that is not a letter or a digit made a dash', () => {
    expect(claudeProjectKey('C:\\Users\\someone\\.nakama\\personas\\tovar')).toBe('C--Users-someone--nakama-personas-tovar');
  });

  it('is one exact file, named by the session id; a session id that is not a UUID is refused', async () => {
    const f = await fixture();
    expect(f.reader.file).toBe(f.file);
    expect(() => new ClaudeConversationRecord(f.cwd, '..\\..\\other', () => undefined, f.root)).toThrow(/session id/i);
  });
});

describe('reading', () => {
  it('a record not written yet is nothing to read, and not an error', async () => {
    const f = await fixture();
    await f.reader.poll();
    expect(f.rows).toEqual([]);
  });

  it('hands over every row once, in order, across reads: rows with no cwd and a helper\'s rows too', async () => {
    const f = await fixture();
    await writeFile(f.file, line({ type: 'mode', sessionId: ID }) + line({ type: 'api-request-shape', sessionId: ID, shapeHash: 'h', shape: { tools: [] } }));
    await f.reader.poll();
    await appendFile(f.file, line({ type: 'assistant', sessionId: ID, cwd: f.cwd, isSidechain: true, uuid: 'a' }));
    await f.reader.poll();
    await f.reader.poll();
    expect(f.rows.map((row) => row.type)).toEqual(['mode', 'api-request-shape', 'assistant']);
  });

  it('keeps a row cut in the middle until the rest of it arrives, a multi-byte character included', async () => {
    const f = await fixture();
    const whole = Buffer.from(line({ type: 'user', sessionId: ID, message: { content: 'héllo 🎤' } }));
    const cut = whole.indexOf(Buffer.from('🎤')) + 2;
    await writeFile(f.file, whole.subarray(0, cut));
    await f.reader.poll();
    expect(f.rows).toEqual([]);
    await appendFile(f.file, whole.subarray(cut));
    await f.reader.poll();
    expect((f.rows[0]!.message as { content: string }).content).toBe('héllo 🎤');
  });

  it('never reads another session\'s file in the same folder', async () => {
    const f = await fixture();
    await writeFile(join(f.folder, '11111111-2222-3333-4444-555555555555.jsonl'), line({ type: 'user', sessionId: 'other' }));
    await f.reader.poll();
    expect(f.rows).toEqual([]);
  });

  it('two reads asked at once are one read', async () => {
    const f = await fixture();
    await writeFile(f.file, line({ type: 'mode', sessionId: ID }));
    await Promise.all([f.reader.poll(), f.reader.poll()]);
    expect(f.rows).toHaveLength(1);
  });
});

describe('a record that cannot be trusted is an error, never a guess', () => {
  it('a record that shrank', async () => {
    const f = await fixture();
    await writeFile(f.file, line({ type: 'mode', sessionId: ID }) + line({ type: 'mode', sessionId: ID }));
    await f.reader.poll();
    await writeFile(f.file, line({ type: 'mode', sessionId: ID }));
    await expect(f.reader.poll()).rejects.toThrow(/replaced or truncated/);
  });

  it('a row that is not JSON, or not an object', async () => {
    const broken = await fixture();
    await writeFile(broken.file, 'not json\n');
    await expect(broken.reader.poll()).rejects.toThrow();
    const scalar = await fixture();
    await writeFile(scalar.file, '42\n');
    await expect(scalar.reader.poll()).rejects.toThrow(/unrecognized/i);
  });

  it('a record that vanished after it was read', async () => {
    const f = await fixture();
    await writeFile(f.file, line({ type: 'mode', sessionId: ID }));
    await f.reader.poll();
    await rm(f.file);
    await expect(f.reader.poll()).rejects.toThrow();
  });
});

it('the working folder is resolved before it is keyed', async () => {
  const f = await fixture();
  expect(claudeProjectKey(join(f.cwd, '.', 'x', '..'))).toBe(claudeProjectKey(resolve(f.cwd)));
});

describe('the 2 MiB row limit holds on complete rows (the review\'s finding 2)', () => {
  const LIMIT = 2 * 1024 * 1024;
  const rowOf = (bytes: number) => { const head = '{"type":"user","sessionId":"x","pad":"', tail = '"}'; return head + 'a'.repeat(bytes - head.length - tail.length) + tail; };

  it('RED: a row longer than the limit that crosses the read boundary is refused when it completes, and is never handed over', async () => {
    const f = await fixture();
    // 3 MiB and a line break, then a small row: the first read takes 2 MiB of the big row, the second completes it.
    await writeFile(f.file, rowOf(3 * 1024 * 1024) + '\n' + line({ type: 'mode', sessionId: ID }));
    await f.reader.poll();
    expect(f.rows).toEqual([]);
    await expect(f.reader.poll()).rejects.toThrow(/exceeds the reader limit/);
    expect(f.rows).toEqual([]);
  });

  it('RED: one byte over the limit is over the limit', async () => {
    const f = await fixture();
    await writeFile(f.file, rowOf(LIMIT + 1) + '\n');
    await f.reader.poll();
    await expect(f.reader.poll()).rejects.toThrow(/exceeds the reader limit/);
    expect(f.rows).toEqual([]);
  });

  it('a row of exactly the limit is still read, across two reads', async () => {
    const f = await fixture();
    await writeFile(f.file, rowOf(LIMIT) + '\n' + line({ type: 'mode', sessionId: ID }));
    await f.reader.poll();
    expect(f.rows).toEqual([]);
    await f.reader.poll();
    expect(f.rows.map((row) => row.type)).toEqual(['user', 'mode']);
    expect(Buffer.byteLength(JSON.stringify(f.rows[0]))).toBe(LIMIT);
  });
});
