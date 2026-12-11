import { afterEach, describe, expect, it, vi } from 'vitest';
import { injectPrompt } from './inject.js';
import { cliReadiness, holdsOwnPaste, inputBlock } from './readiness.js';

const box = (input = '', footer = '') => `\n────────\n❯ ${input}\n────────\n${footer}`;
const prompt = 'first line\n\nsecond line\n\nlast line';
afterEach(() => vi.useRealTimers());

function terminal(mode: 'swallow' | 'silent' | 'held' | 'normal' = 'swallow', paintDelay = 0) {
  let output = box();
  let inputReady = false;
  let session = 1;
  let input = '';
  let enters = 0;
  const emit = (text: string) => { output += text; };
  const target = {
    id: 'host',
    inputBlock: (pending?: string) => inputBlock({ state: 'running', readiness: cliReadiness(output) }, pending),
    observeInput: (after = 0) => ({ session, offset: output.length, inputReady, readiness: cliReadiness(output.slice(after)) }),
    write: vi.fn((data: string) => {
      if (!inputReady) return; // first paint precedes the consumer's read loop
      if (data !== '\r') {
        input += data;
        // A landed paste paints its first line in place live, even when its Enter is lost.
        if (mode === 'silent') emit(`\x1b[8;3H${data.split('\n')[0]}`);
        return;
      }
      enters++;
      if (mode === 'silent') return;
      if (mode === 'held' || (mode === 'swallow' && enters === 1)) {
        setTimeout(() => emit(box(`[Pasted text #1 +${input.split('\n').length} lines]`)), paintDelay);
        return;
      }
      input = '';
      emit(box('', 'esc to interrupt'));
    }),
  };
  return { target, emit, ready: () => { inputReady = true; }, restart: () => { session++; }, get enters() { return enters; } };
}

describe('first submit receipt', () => {
  it('waits for a delayed paste echo, then recovers a swallowed Enter once', async () => {
    vi.useFakeTimers();
    const t = terminal('swallow', 1500); t.ready();
    let confirmed = false;
    const pending = injectPrompt(t.target, prompt).then(() => { confirmed = true; });
    await vi.advanceTimersByTimeAsync(1500);
    expect(t.target.write.mock.calls.map(([data]) => data)).toEqual(['\x1b[200~' + prompt + '\x1b[201~', '\r']);
    await vi.advanceTimersByTimeAsync(1000);
    await pending;
    expect(t.target.write.mock.calls.map(([data]) => data)).toEqual(['\x1b[200~' + prompt + '\x1b[201~', '\r', '\r']);
    expect(confirmed).toBe(true);
  });
  it('never counts the stale boot box as acceptance', async () => {
    vi.useFakeTimers();
    const t = terminal('silent'); t.ready();
    const result = injectPrompt(t.target, prompt).catch(error => error.message);
    await vi.advanceTimersByTimeAsync(10000);
    expect(await result).toContain('persona_submit_unconfirmed');
    expect(t.enters).toBe(1);
  });
  it('caps recovery at one Enter and names an unconfirmed held submit', async () => {
    vi.useFakeTimers();
    const t = terminal('held'); t.ready();
    const result = injectPrompt(t.target, prompt).catch(error => error.message);
    await vi.advanceTimersByTimeAsync(10000);
    expect(await result).toContain('persona_submit_unconfirmed');
    expect(t.enters).toBe(2);
  });
  it('refuses an unavailable session without pasting', async () => {
    vi.useFakeTimers();
    const t = terminal();
    const result = injectPrompt(t.target, prompt).catch(error => error.message);
    await vi.advanceTimersByTimeAsync(10000);
    expect(await result).toContain('persona_input_not_ready');
    expect(t.target.write).not.toHaveBeenCalled();
  });
  it('refuses a replacement session during the split delay', async () => {
    vi.useFakeTimers();
    const t = terminal(); t.ready();
    const result = injectPrompt(t.target, prompt).catch(error => error.message);
    t.restart(); t.ready();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).toContain('session');
    expect(t.target.write.mock.calls.map(([data]) => data)).toEqual(['\x1b[200~' + prompt + '\x1b[201~']);
  });
  it.each([4, 5])('recognizes only the whole owned placeholder with +%s lines', count => {
    expect(holdsOwnPaste(cliReadiness(box(`[Pasted text #2 +${count} lines]`)), prompt)).toBe(true);
  });
  it.each(['[Pasted text #2 +6 lines]', 'human [Pasted text #2 +4 lines]', '[Pasted text #2 +4 lines] trailing'])('refuses foreign or merged placeholder %s', input => {
    expect(holdsOwnPaste(cliReadiness(box(input)), prompt)).toBe(false);
  });
  it('never recovers through a review banner', async () => {
    vi.useFakeTimers();
    const t = terminal('silent'); t.ready();
    const result = injectPrompt(t.target, prompt).catch(error => error.message);
    await vi.advanceTimersByTimeAsync(200);
    t.emit(box('[Pasted text #1 +4 lines]', 'review and press Enter to send'));
    await vi.advanceTimersByTimeAsync(10000);
    expect(await result).toContain('persona_input_held');
    expect(t.enters).toBe(1);
  });
});
