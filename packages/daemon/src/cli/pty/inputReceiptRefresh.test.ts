/**
 * A refresh asked for during a read in flight gets a read that STARTS after it was asked (the record-refresh race,
 * review finding 4). The interleaving is forced, not timed: a poll's read has taken
 * the record's size, the CLI then appends the turn's end, and only then does the caller append-and-refresh. Joining
 * the older read would hand the caller a state from before its own append, and a finished Claude turn would read
 * as still running.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** One seam on the real `open`: when armed, the next handle's `stat` takes the real size, says so, then waits. */
const seam = vi.hoisted(() => ({ opens: 0, hold: undefined as undefined | { taken: () => void; release: Promise<void> } }));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>();
  const open: typeof real.open = async (...args: Parameters<typeof real.open>) => {
    seam.opens++;
    const handle = await real.open(...args);
    const hold = seam.hold;
    if (!hold) return handle;
    seam.hold = undefined;
    const stat = handle.stat.bind(handle);
    return Object.assign(handle, { stat: async (...a: Parameters<typeof stat>) => { const s = await stat(...a); hold.taken(); await hold.release; return s; } });
  };
  return { ...real, open };
});
import { ClaudeInputReceipt } from './inputReceipt.js';

const id = '11111111-2222-4333-8444-555555555555';
const dirs: string[] = [];
afterEach(async () => { seam.hold = undefined; await Promise.all(dirs.splice(0).map((p) => rm(p, { recursive: true, force: true }))); });

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'nakama-receipt-race-')); dirs.push(root);
  const cwd = join(root, 'persona');
  const receipt = new ClaudeInputReceipt(cwd, id, root);
  await mkdir(dirname(receipt.file), { recursive: true });
  const row = (fields: Record<string, unknown>) => JSON.stringify({ sessionId: id, cwd, ...fields }) + '\n';
  return { receipt, prompt: row({ type: 'user', message: { role: 'user', content: 'Is 391 prime?' } }), end: row({ type: 'system', subtype: 'turn_duration', durationMs: 900 }) };
}

/** Arm the seam; resolves once the held read has taken its size. */
function holdNextStat(): { taken: Promise<void>; release: () => void } {
  let taken!: () => void; let release!: () => void;
  const tookSize = new Promise<void>((r) => { taken = r; });
  seam.hold = { taken, release: new Promise<void>((r) => { release = r; }) };
  return { taken: tookSize, release };
}

it('RED: a refresh asked after an append sees that append, even while an older read is in flight', async () => {
  const { receipt, prompt, end } = await fixture();
  await writeFile(receipt.file, prompt);
  await receipt.refresh();
  expect(receipt.turn).toEqual({ prompts: 1, ended: false });

  const held = holdNextStat();
  const poll = receipt.refresh(); // the module's 100 ms poll: its read has the size from before the end row
  await held.taken;
  await appendFile(receipt.file, end); // the CLI writes the turn's end
  const asked = receipt.refresh(); // the caller asks after the append
  held.release();
  await asked;
  expect(receipt.turn).toEqual({ prompts: 1, ended: true });
  await poll;
});

it('verify and checkpoint keep the same promise: a verify asked after the input row lands finds it', async () => {
  const { receipt, prompt } = await fixture();
  await writeFile(receipt.file, ''); // the CLI has opened its record; no input row yet
  const start = await receipt.checkpoint();
  const held = holdNextStat();
  const poll = receipt.refresh();
  await held.taken;
  await appendFile(receipt.file, prompt);
  const verdict = receipt.verify(start, 'Is 391 prime?');
  held.release();
  expect(await verdict).toBe('match');
  await poll;
});

it('callers that arrive during one read share ONE follow-up read, and reads never overlap', async () => {
  const { receipt, prompt, end } = await fixture();
  await writeFile(receipt.file, prompt);
  const held = holdNextStat();
  seam.opens = 0;
  const poll = receipt.refresh();
  await held.taken;
  await appendFile(receipt.file, end);
  const asked = [receipt.refresh(), receipt.refresh(), receipt.refresh(), receipt.checkpoint(), receipt.verify(0, 'x')];
  expect(seam.opens).toBe(1); // nobody opened the record while the poll's read was still in flight
  held.release();
  await Promise.all([poll, ...asked]);
  expect(seam.opens).toBe(2); // the poll's read, then ONE follow-up read for all five callers
  // The follow-up read continued from the first read's offset: one prompt, counted once, and its end.
  expect(receipt.turn).toEqual({ prompts: 1, ended: true });
});

it('an in-flight read that fails does not stop the follow-up read from being asked for', async () => {
  const { receipt, prompt } = await fixture();
  await writeFile(receipt.file, prompt);
  await receipt.refresh();
  const held = holdNextStat();
  const poll = receipt.refresh();
  await held.taken;
  await writeFile(receipt.file, ''); // the record shrank under the reader: that read fails, the reader is invalid
  const asked = receipt.refresh();
  held.release();
  await expect(asked).resolves.toBeUndefined(); // refresh never throws
  await poll;
  expect(receipt.turn).toBeUndefined();
});
