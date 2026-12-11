import { afterEach, describe, expect, it } from 'vitest';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ClaudeInputReceipt } from './inputReceipt.js';

/**
 * The CLI's own word on its last turn (Claude Code 2.1.322, read from the record of a live
 * probe, 2026-11-11). Per turn the session file holds one `user` line, one `assistant` line whose
 * message has `stop_reason: "end_turn"`, then one `system` line with `subtype: "turn_duration"`. The
 * lines below carry the same fields, with made-up text.
 *
 * Only the `turn_duration` line ends a turn (the conversation prototype's and the desktop shell's rule). A turn that thinks
 * writes its thinking block as its own `assistant` line already carrying `end_turn`, before the text line
 * (read from a live 2.1.322 record, `--effort high`, 2026-11-11), so `end_turn` says nothing about the turn.
 */
const id = '11111111-2222-4333-8444-555555555555';
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((p) => rm(p, { recursive: true, force: true }))); });

async function reader() {
  const root = await mkdtemp(join(tmpdir(), 'nakama-turn-record-')); dirs.push(root);
  const cwd = join(root, 'persona');
  const receipt = new ClaudeInputReceipt(cwd, id, root);
  await mkdir(dirname(receipt.file), { recursive: true });
  const line = (r: object) => JSON.stringify({ sessionId: id, cwd, ...r }) + '\n';
  const lines = {
    user: (text: string, extra = {}) => line({ type: 'user', message: { role: 'user', content: text }, ...extra }),
    answer: (text: string, stop: string | null = 'end_turn', extra = {}) =>
      line({ type: 'assistant', message: { role: 'assistant', stop_reason: stop, content: [{ type: 'text', text }] }, ...extra }),
    thinking: () => line({ type: 'assistant', message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'made up', signature: 'made up' }] } }),
    toolResult: () => line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
    turnDuration: () => line({ type: 'system', subtype: 'turn_duration', durationMs: 1200, isMeta: false }),
  };
  const add = async (...text: string[]) => { await appendFile(receipt.file, text.join('')); await receipt.refresh(); };
  return { receipt, cwd, line, lines, add };
}

describe('the turn the CLI recorded', () => {
  it('is unknown until the CLI has written a record', async () => {
    const { receipt } = await reader();
    expect(receipt.turn).toBeUndefined();
    await receipt.refresh();
    expect(receipt.turn).toBeUndefined();
  });

  it('is open from the prompt until the turn-duration line ends the turn; an answer line with end_turn does not', async () => {
    const { receipt, lines, add } = await reader();
    await add(lines.user('Is water wet?'));
    expect(receipt.turn).toEqual({ prompts: 1, ended: false });
    await add(lines.answer('🎤 Reply: Yes. 🎤 End'));
    expect(receipt.turn).toEqual({ prompts: 1, ended: false });
    await add(lines.turnDuration());
    expect(receipt.turn).toEqual({ prompts: 1, ended: true });
  });

  it('opens again with the next prompt', async () => {
    const { receipt, lines, add } = await reader();
    await add(lines.user('one'), lines.answer('first'), lines.turnDuration(), lines.user('two'));
    expect(receipt.turn).toEqual({ prompts: 2, ended: false });
    await add(lines.answer('second'), lines.turnDuration());
    expect(receipt.turn).toEqual({ prompts: 2, ended: true });
  });

  it('the turn-duration line alone ends a turn (an answer line with no stop reason does not)', async () => {
    const { receipt, lines, add } = await reader();
    await add(lines.user('one'), lines.answer('partial', null));
    expect(receipt.turn?.ended).toBe(false);
    await add(lines.turnDuration());
    expect(receipt.turn?.ended).toBe(true);
  });

  it('RED: a thinking block that carries end_turn before the text block leaves the turn open until turn_duration', async () => {
    const { receipt, lines, add } = await reader();
    await add(lines.user('one'), lines.thinking());
    expect(receipt.turn).toEqual({ prompts: 1, ended: false });
    await add(lines.answer('the answer'));
    expect(receipt.turn).toEqual({ prompts: 1, ended: false });
    await add(lines.turnDuration());
    expect(receipt.turn).toEqual({ prompts: 1, ended: true });
  });

  it('a tool step keeps the turn open until the final answer', async () => {
    const { receipt, lines, add } = await reader();
    await add(lines.user('one'), lines.answer('let me look', 'tool_use'));
    expect(receipt.turn?.ended).toBe(false);
    await add(lines.toolResult());
    expect(receipt.turn?.ended).toBe(false);
    await add(lines.answer('done'));
    expect(receipt.turn?.ended).toBe(false);
    await add(lines.turnDuration());
    expect(receipt.turn?.ended).toBe(true);
  });

  it('lines of another session, another folder, a sidechain or a meta line never end or open a turn', async () => {
    const { receipt, lines, add, line } = await reader();
    await add(lines.user('one'));
    await add(lines.answer('x', 'end_turn', { sessionId: '99999999-2222-4333-8444-555555555555' }),
      lines.answer('x', 'end_turn', { cwd: join(tmpdir(), 'elsewhere') }),
      lines.answer('x', 'end_turn', { isSidechain: true }),
      line({ type: 'system', subtype: 'turn_duration', isMeta: true }));
    expect(receipt.turn).toEqual({ prompts: 1, ended: false });
    await add(lines.answer('real'), lines.turnDuration(), lines.user('side', { isSidechain: true }));
    expect(receipt.turn).toEqual({ prompts: 1, ended: true });
  });

  it('a half-written line is not read until it is whole', async () => {
    const { receipt, lines, add } = await reader();
    const end = lines.turnDuration();
    await add(lines.user('one'), end.slice(0, 40));
    expect(receipt.turn?.ended).toBe(false);
    await add(end.slice(40));
    expect(receipt.turn?.ended).toBe(true);
  });

  it('a record that shrank or was replaced is no longer trusted, and refresh never throws', async () => {
    const { receipt, lines, add } = await reader();
    await add(lines.user('one'), lines.answer('first'), lines.turnDuration());
    expect(receipt.turn?.ended).toBe(true);
    await writeFile(receipt.file, '');
    await expect(receipt.refresh()).resolves.toBeUndefined();
    expect(receipt.turn).toBeUndefined();
  });

  it('RED (review, should-fix): a record that shrank is never trusted again, at the same size or past it', async () => {
    const { receipt, lines, add } = await reader();
    const before = lines.user('one') + lines.answer('first') + lines.turnDuration();
    await add(before);
    expect(receipt.turn).toEqual({ prompts: 1, ended: true });
    await writeFile(receipt.file, '');
    await receipt.refresh();
    expect(receipt.turn).toBeUndefined();
    // It grows back to exactly the old size, holding a different, open turn.
    const open = lines.user('two');
    const regrown = open + ' '.repeat(Buffer.byteLength(before) - Buffer.byteLength(open) - 1) + '\n';
    expect(Buffer.byteLength(regrown)).toBe(Buffer.byteLength(before));
    await writeFile(receipt.file, regrown);
    await receipt.refresh();
    expect(receipt.turn).toBeUndefined(); // the old "ended" must not come back
    // ...and past it: the part it skipped was never read, so nothing after it can be believed either.
    await add(lines.answer('second'), lines.turnDuration());
    expect(receipt.turn).toBeUndefined();
    await expect(receipt.verify(0, 'two')).rejects.toThrow(/persona_input_receipt_invalid/);
    await expect(receipt.checkpoint()).rejects.toThrow(/persona_input_receipt_invalid/);
  });

  it('a read that could not open the file at all changes nothing: the next good read is trusted', async () => {
    const { receipt, lines, add } = await reader();
    await add(lines.user('one'));
    const { rename } = await import('node:fs/promises');
    await rename(receipt.file, receipt.file + '.away');
    await receipt.refresh();
    expect(receipt.turn).toBeUndefined();
    await rename(receipt.file + '.away', receipt.file);
    await add(lines.answer('first'), lines.turnDuration());
    expect(receipt.turn).toEqual({ prompts: 1, ended: true });
  });

  it('reads the prompts the receipt reads: one count for both', async () => {
    const { receipt, lines, add } = await reader();
    const start = await receipt.checkpoint();
    await add(lines.user('hello'));
    expect(receipt.turn?.prompts).toBe(start + 1);
    expect(await receipt.verify(start, 'hello')).toBe('match');
  });
});
