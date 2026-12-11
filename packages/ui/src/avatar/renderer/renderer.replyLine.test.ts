/**
 * THE REPLY LINE on the renderer: the daemon's whole reply reaches the page's reply panel ONCE, raw (its Markdown
 * table intact), the phrases that speak it never replace it, and the panel is told the reply is over when the last
 * phrase ends. A page with no panel keeps the captions, as before.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AvatarRenderer } from './renderer.ts';
import { ReplyHold, REPLY_HOLD_QUIET_MS } from './replyHold.ts';

const TABLE = 'Here is the grid.\n| a | b | c |\n| --- | --- | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |\nThat is all.';
const [FIRST, LAST] = ['Here is the grid.', 'That is all.'] as const;
const SPOKEN = [FIRST, LAST];

/** The renderer methods this test drives, and the hold it reads (a private field, read through this shape). */
type Fake = Pick<AvatarRenderer, 'handleCommand' | 'setThinking'> & { replyHold: ReplyHold };

function renderer(onReplyLine?: (line: string | null) => void): Fake {
  const self = Object.create(AvatarRenderer.prototype) as Record<string, unknown>;
  Object.assign(self, {
    opts: { callbacks: onReplyLine ? { onReplyLine } : {} },
    replyHold: new ReplyHold(),
    replyHoldTimer: 0,
    thinkBubble: null,
    thinkText: null,
    thinkFadeOutAt: 0,
    thinkSafetyAt: 0,
    lastReplyCrown: null,
    listening: false,
    placedProps: new Map(),
    stageHost: null,
    sayToken: 0,
    speaking: false,
    pendingReaction: null,
    pendingReactionTimer: 0,
    voice: { cancel: vi.fn() },
    clearVisualSay: vi.fn(),
    wakeFrames: vi.fn(),
    dropThinkSprite: vi.fn(),
    drawThinkBubble: vi.fn(), // the dots draw on a DOM canvas
    scene: { add: vi.fn() },
  });
  return self as unknown as Fake;
}

/** What `say` does with a caption: show it as the phrase starts, end it as the phrase ends. */
function speak(r: Fake, caption: string): void {
  r.setThinking(true, caption);
  (r as unknown as { captionEnded(c: string): void }).captionEnded(caption);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (h: number) => clearTimeout(h) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('a reply sent whole before its phrases reaches the panel once, raw, and clears after its last phrase', () => {
  const onReplyLine = vi.fn();
  const r = renderer(onReplyLine);
  r.handleCommand({ cmd: 'think', on: true } as never); // the turn's dots
  r.handleCommand({ cmd: 'replyLine', text: TABLE, spoken: SPOKEN } as never);
  expect(onReplyLine.mock.calls).toEqual([[TABLE]]); // the whole reply, table and all
  speak(r, FIRST);
  r.handleCommand({ cmd: 'think', on: false } as never); // the turn ends while the last phrase is still to speak
  expect(onReplyLine.mock.calls).toEqual([[TABLE]]);
  speak(r, LAST);
  expect(onReplyLine.mock.calls).toEqual([[TABLE], [null]]); // over: the panel's own hold starts now
  expect(r.replyHold.holding).toBe(false);
});

it('a streaming brain: the first phrase shows alone, then the whole replaces it once and stays to the end', () => {
  const onReplyLine = vi.fn();
  const r = renderer(onReplyLine);
  r.handleCommand({ cmd: 'think', on: true } as never);
  onReplyLine.mockClear();
  r.setThinking(true, FIRST); // phrase one speaks while the brain still writes
  (r as unknown as { captionEnded(c: string): void }).captionEnded(FIRST);
  r.handleCommand({ cmd: 'replyLine', text: TABLE, spoken: SPOKEN } as never); // the turn's end
  expect(onReplyLine.mock.calls).toEqual([[FIRST], [null], [TABLE]]);
  speak(r, LAST);
  expect(onReplyLine.mock.calls.at(-1)).toEqual([null]);
  expect(onReplyLine.mock.calls.filter(([line]) => line === TABLE)).toHaveLength(1);
});

it('a reply whose phrases all ended first clears at once', () => {
  const onReplyLine = vi.fn();
  const r = renderer(onReplyLine);
  r.handleCommand({ cmd: 'think', on: true } as never);
  for (const line of SPOKEN) speak(r, line);
  onReplyLine.mockClear();
  r.handleCommand({ cmd: 'replyLine', text: TABLE, spoken: SPOKEN } as never);
  expect(onReplyLine.mock.calls).toEqual([[TABLE], [null]]);
});

it('another line takes the panel; a cut or a lost phrase ends the hold', () => {
  const onReplyLine = vi.fn();
  const r = renderer(onReplyLine);
  r.handleCommand({ cmd: 'replyLine', text: TABLE, spoken: SPOKEN } as never);
  r.setThinking(true, 'A thought of my own.');
  expect(onReplyLine).toHaveBeenLastCalledWith('A thought of my own.');
  expect(r.replyHold.holding).toBe(false);

  onReplyLine.mockClear();
  r.handleCommand({ cmd: 'replyLine', text: TABLE, spoken: SPOKEN } as never);
  r.handleCommand({ cmd: 'silence' } as never);
  expect(onReplyLine.mock.calls).toEqual([[TABLE], [null]]);

  onReplyLine.mockClear();
  r.handleCommand({ cmd: 'replyLine', text: TABLE, spoken: SPOKEN } as never);
  vi.advanceTimersByTime(REPLY_HOLD_QUIET_MS - 1);
  expect(onReplyLine.mock.calls).toEqual([[TABLE]]);
  vi.advanceTimersByTime(1);
  expect(onReplyLine.mock.calls).toEqual([[TABLE], [null]]);
});

it('a page with no reply panel ignores the line and keeps its captions', () => {
  const r = renderer();
  r.handleCommand({ cmd: 'replyLine', text: TABLE, spoken: SPOKEN } as never);
  expect(r.replyHold.holding).toBe(false);
  r.setThinking(true, FIRST);
  expect((r as unknown as { thinkText: string }).thinkText).toBe(FIRST);
});

it('a malformed reply line is ignored', () => {
  const onReplyLine = vi.fn();
  const r = renderer(onReplyLine);
  r.handleCommand({ cmd: 'replyLine', text: 42 } as never);
  r.handleCommand({ cmd: 'replyLine', text: '   ', spoken: [] } as never);
  expect(onReplyLine).not.toHaveBeenCalled();
});
