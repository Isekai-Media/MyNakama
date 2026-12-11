import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ClaudeInputReceipt, matchesNativeInput } from './inputReceipt.js';
import { injectPrompt, SUBMIT_CONFIRM_WAIT_MS, type InputObservation } from './inject.js';

const id = '11111111-2222-4333-8444-555555555555';
const prompt = 'voice: café 日本語 🐉\n\nSECURITY: complete rule';
const wrapped = (body: string) => `\n\n<pasted_content id="abcd">\n${body}\n</pasted_content id="abcd">\n`;
const dirs: string[] = [];
afterEach(async () => { vi.useRealTimers(); await Promise.all(dirs.splice(0).map(p => rm(p, { recursive: true, force: true }))); });

describe('exact native receipt content', () => {
  it('accepts unchanged input or exactly one measured Claude paste wrapper', () => {
    expect(matchesNativeInput(prompt, prompt)).toBe(true);
    expect(matchesNativeInput(wrapped(prompt), prompt)).toBe(true);
  });
  it.each([prompt.slice(1), prompt + ' ', prompt.replace('café', 'cafe'), wrapped(prompt) + 'extra',
    wrapped(prompt).replace('</pasted_content id="abcd">', '</pasted_content id="1234">'), wrapped(prompt.slice(1))])('rejects a changed body or envelope (%s)', actual => {
    expect(matchesNativeInput(actual, prompt)).toBe(false);
  });
  it('never uses a substring of another user record as evidence', () => {
    expect(matchesNativeInput('prefix\n' + prompt + '\nsuffix', prompt)).toBe(false);
  });
});

async function readerFixture() {
  const root = await mkdtemp(join(tmpdir(), 'nakama-receipt-')); dirs.push(root);
  const cwd = join(root, 'persona');
  const receipt = new ClaudeInputReceipt(cwd, id, root);
  await mkdir(dirname(receipt.file), { recursive: true });
  const record = (content: unknown, extra = {}) => JSON.stringify({ type: 'user', sessionId: id, cwd, message: { role: 'user', content }, ...extra }) + '\n';
  return { receipt, record };
}

it('pins session/cwd, skips meta and sidechains, and requires a fresh complete UTF-8 record', async () => {
  const { receipt, record } = await readerFixture();
  await writeFile(receipt.file, record(prompt));
  const start = await receipt.checkpoint();
  await appendFile(receipt.file, record(prompt, { sessionId: 'foreign' }) + record(prompt, { cwd: 'foreign' }) + record(prompt, { isMeta: true }) + record(prompt, { isSidechain: true }));
  expect(await receipt.verify(start, prompt)).toBe('pending');
  const bytes = Buffer.from(record(wrapped(prompt)));
  const cut = bytes.indexOf(Buffer.from('🐉')) + 1;
  await appendFile(receipt.file, bytes.subarray(0, cut));
  expect(await receipt.verify(start, prompt)).toBe('pending');
  await appendFile(receipt.file, bytes.subarray(cut));
  expect(await receipt.verify(start, prompt)).toBe('match');
});
it('rejects truncation, duplicate input, malformed records and transcript replacement', async () => {
  const { receipt, record } = await readerFixture();
  const start = await receipt.checkpoint();
  await writeFile(receipt.file, record(prompt.slice(-10)));
  expect(await receipt.verify(start, prompt)).toBe('mismatch');
  const next = await receipt.checkpoint();
  await appendFile(receipt.file, record(prompt) + record(prompt));
  expect(await receipt.verify(next, prompt)).toBe('mismatch');
  await appendFile(receipt.file, '{invalid}\n');
  await expect(receipt.verify(next, prompt)).rejects.toThrow();
  await writeFile(receipt.file, '');
  await expect(receipt.verify(next, prompt)).rejects.toThrow('transcript changed');
});

function target(result: 'pending' | 'match' | 'mismatch') {
  let offset = 0;
  const writes: string[] = [];
  const receipt = { checkpoint: async () => 0, verify: vi.fn(async () => result) };
  return { id: 'receipt', writes, receipt,
    write: (data: string) => { writes.push(data); offset++; },
    observeInput: (): InputObservation => ({ session: 1, offset, inputReady: true, readiness: { state: 'ready' }, receipt }) };
}
it('does not accept empty/running chrome before exact native input, and never resends an uncertain body', async () => {
  vi.useFakeTimers();
  const cli = target('pending');
  const done = injectPrompt(cli, prompt, { delayMs: 0 }).catch(e => e.message);
  await vi.advanceTimersByTimeAsync(SUBMIT_CONFIRM_WAIT_MS + 200);
  expect(await done).toContain('no exact native input receipt');
  expect(cli.writes).toHaveLength(2);
});
it('rejects a native mismatch even when the input box is fresh and empty', async () => {
  const cli = target('mismatch');
  await expect(injectPrompt(cli, prompt, { delayMs: 0 })).rejects.toThrow('persona_input_mismatch');
  expect(cli.writes).toHaveLength(2);
});
it('confirms the complete record in the current generation', async () => {
  const cli = target('match');
  await expect(injectPrompt(cli, prompt, { delayMs: 0 })).resolves.toBeUndefined();
  expect(cli.receipt.verify).toHaveBeenCalledWith(0, prompt);
});
it('will not confirm a receipt from a session replaced while its reader was awaiting disk', async () => {
  const cli = target('match');
  const base = cli.observeInput;
  let session = 1;
  cli.observeInput = () => ({ ...base(), session });
  cli.receipt.verify.mockImplementation(async () => { session++; return 'match'; });
  await expect(injectPrompt(cli, prompt, { delayMs: 0 })).rejects.toThrow('session changed');
});
