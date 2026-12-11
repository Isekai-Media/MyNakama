/** The reader of the one transcript that belongs to the session's own working folder (the conversation prototype's native-rollout). */
import { afterEach, describe, expect, it } from 'vitest';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConversationRollout, type ConversationRecord } from './rollout.js';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'nakama-codex-rollout-')); dirs.push(root);
  const day = join(root, ...new Date().toISOString().slice(0, 10).split('-'));
  await mkdir(day, { recursive: true });
  const cwd = join(root, 'owned');
  const seen: ConversationRecord[] = [];
  const reader = new ConversationRollout(cwd, (record) => seen.push(record), root);
  const meta = (id: string, folder = cwd) => JSON.stringify({ type: 'session_meta', payload: { id, cwd: folder } }) + '\n';
  const line = (type: string, payload: object) => JSON.stringify({ type, payload }) + '\n';
  return { root, day, cwd, seen, reader, meta, line, file: (name: string) => join(day, `rollout-${name}.jsonl`) };
}

describe('the session\'s own transcript', () => {
  it('reads nothing until a transcript of its own folder exists, and never another folder\'s', async () => {
    const f = await fixture();
    await f.reader.poll();
    expect(f.reader.id).toBeUndefined();
    await writeFile(f.file('other'), f.meta('thread-other', join(f.root, 'elsewhere')) + f.line('event_msg', { type: 'task_started', turn_id: 'x' }));
    await new Promise((resolve) => setTimeout(resolve, 520)); // the folder scan is rate-limited
    await f.reader.poll();
    expect(f.seen).toEqual([]);
    await writeFile(f.file('mine'), f.meta('thread-mine') + f.line('event_msg', { type: 'task_started', turn_id: 't1' }));
    await new Promise((resolve) => setTimeout(resolve, 520));
    await f.reader.poll();
    expect(f.reader.id).toBe('thread-mine');
    expect(f.seen.map((record) => record.type)).toEqual(['session_meta', 'event_msg']);
  });

  it('reads on from where it stopped, whole lines only, across a character split between two writes', async () => {
    const f = await fixture();
    await writeFile(f.file('mine'), f.meta('thread'));
    await f.reader.poll();
    const record = Buffer.from(f.line('response_item', { type: 'message', role: 'assistant', content: [{ text: 'é🎤' }] }), 'utf8');
    const cut = record.indexOf(Buffer.from('🎤', 'utf8')) + 2; // inside the four bytes of the microphone
    await appendFile(f.file('mine'), record.subarray(0, cut));
    await f.reader.poll();
    expect(f.seen).toHaveLength(1);
    await appendFile(f.file('mine'), record.subarray(cut));
    await f.reader.poll();
    expect(f.seen).toHaveLength(2);
    expect(f.seen[1]!.payload.content[0].text).toBe('é🎤');
  });

  it('refuses a transcript that shrank, and two transcripts claiming the one folder', async () => {
    const f = await fixture();
    await writeFile(f.file('mine'), f.meta('thread') + f.line('event_msg', { type: 'task_started', turn_id: 't1' }));
    await f.reader.poll();
    await writeFile(f.file('mine'), f.meta('thread'));
    await expect(f.reader.poll()).rejects.toThrow(/transcript changed/);

    const g = await fixture();
    await writeFile(g.file('a'), g.meta('one'));
    await writeFile(g.file('b'), g.meta('two'));
    await expect(g.reader.poll()).rejects.toThrow(/More than one/);
  });

  it('refuses a record that is not a record, and a transcript whose identity changes', async () => {
    const f = await fixture();
    await writeFile(f.file('mine'), f.meta('thread') + JSON.stringify({ nothing: true }) + '\n');
    await expect(f.reader.poll()).rejects.toThrow(/Unrecognized/);

    const g = await fixture();
    await writeFile(g.file('mine'), g.meta('thread') + g.meta('another'));
    await expect(g.reader.poll()).rejects.toThrow(/identity changed/);
  });
});
