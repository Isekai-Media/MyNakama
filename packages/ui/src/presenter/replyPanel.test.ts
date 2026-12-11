import { expect, it } from 'vitest';
import {
  REPLY_PANEL_DARKNESS,
  REPLY_PANEL_MAX_HEIGHT_PX,
  REPLY_PANEL_MIN_HEIGHT_PX,
  REPLY_PANEL_WIDTH_PX,
  REPLY_PANEL_GRIP_PX,
  REPLY_PANEL_HOLD_MS,
  REPLY_PANEL_PIN_PX,
  REPLY_PANEL_CHROME_PX,
  beginReplyFade,
  clearOfPinned,
  dropPinnedReply,
  movePinnedReply,
  pinReply,
  replyPanelHeight,
  unpinReply,
  dragReplyPanel,
  finishReplyFade,
  nextReplyPanel,
  placeReplyPanel,
  placeReplyStay,
  replyCrownMoved,
  replyGripHit,
  replyHoldLeft,
  replyPanelGrow,
  replyPanelHit,
  replyPanelOwns,
  replyPanelText,
  tellOnPanel,
  type ReplyPanelViewState,
} from './replyPanel.ts';

const idle: ReplyPanelViewState = { text: null, fading: false, live: false };

it('shows every line, short or long, and drops a blank', () => {
  expect(replyPanelText('Hi')).toBe('Hi');
  expect(replyPanelText('  a short line  ')).toBe('a short line');
  expect(replyPanelText('x'.repeat(400))).toHaveLength(400);
  expect(replyPanelText('   ')).toBeNull();
  expect(replyPanelText(null)).toBeNull();
  expect(replyPanelText(undefined)).toBeNull();
});

it('the panel owns words only, and only when the page asked for it', () => {
  expect(replyPanelOwns('hello', true)).toBe(true);
  expect(replyPanelOwns('  ', true)).toBe(false);
  expect(replyPanelOwns(null, true)).toBe(false);
  expect(replyPanelOwns('hello', false)).toBe(false);
});

it('starts at the small height, grows as the words get longer, and scrolls at the cap', () => {
  const short = replyPanelGrow('Hi');
  const medium = replyPanelGrow('One two three four five six seven eight nine ten eleven twelve thirteen.');
  const long = replyPanelGrow(`${'word '.repeat(200)}\n${'more '.repeat(80)}`);
  expect(short.heightPx).toBe(REPLY_PANEL_MIN_HEIGHT_PX);
  expect(short.scrolls).toBe(false);
  expect(medium.heightPx).toBeGreaterThan(short.heightPx);
  expect(medium.heightPx).toBeLessThan(REPLY_PANEL_MAX_HEIGHT_PX);
  expect(medium.scrolls).toBe(false);
  expect(long.heightPx).toBe(REPLY_PANEL_MAX_HEIGHT_PX);
  expect(long.scrolls).toBe(true);
  expect(REPLY_PANEL_DARKNESS).toBe(0.75);
});

it('a line shows whole the moment it arrives: no step-by-step reveal', () => {
  const full = 'The companion answers in words that keep arriving until the thought is done.';
  expect(nextReplyPanel(idle, full)).toEqual({ text: full, fading: false, live: true });
});

it('the laid-out words size the film; with nothing laid out yet, the guess from the text', () => {
  expect(replyPanelHeight(null, 'Hi')).toEqual({ heightPx: REPLY_PANEL_MIN_HEIGHT_PX, scrolls: false });
  expect(replyPanelHeight(0, 'Hi')).toEqual({ heightPx: REPLY_PANEL_MIN_HEIGHT_PX, scrolls: false });
  expect(replyPanelHeight(140, 'a table')).toEqual({ heightPx: REPLY_PANEL_CHROME_PX + 140, scrolls: false });
  expect(replyPanelHeight(10, 'x')).toEqual({ heightPx: REPLY_PANEL_MIN_HEIGHT_PX, scrolls: false });
  expect(replyPanelHeight(900, 'long')).toEqual({ heightPx: REPLY_PANEL_MAX_HEIGHT_PX, scrolls: true });
});

it('adding characters never shrinks the panel', () => {
  let previous = replyPanelGrow('a').heightPx;
  let text = 'a';
  for (let i = 0; i < 800; i += 1) {
    text += i % 17 === 0 ? ' word' : 'x';
    const height = replyPanelGrow(text).heightPx;
    expect(height).toBeGreaterThanOrEqual(previous);
    expect(height).toBeLessThanOrEqual(REPLY_PANEL_MAX_HEIGHT_PX);
    previous = height;
  }
  expect(previous).toBe(REPLY_PANEL_MAX_HEIGHT_PX);
});

it('sits beside the crown, flips to stay on stage, and uses the corner with no crown', () => {
  const size = { w: REPLY_PANEL_WIDTH_PX, h: 120 };
  const stage = { w: 1920, h: 1080 };
  const mid = placeReplyPanel({ x: 800, y: 700 }, stage, size);
  expect(mid.left).toBeGreaterThan(800);
  expect(mid.top).toBeLessThan(700);
  const edge = placeReplyPanel({ x: 1800, y: 200 }, stage, size);
  expect(edge.left + size.w).toBeLessThanOrEqual(stage.w);
  expect(edge.left).toBeLessThan(1800);
  expect(edge.top).toBeGreaterThanOrEqual(8);
  const corner = placeReplyPanel(null, stage, size);
  expect(corner.left + size.w).toBeLessThanOrEqual(stage.w);
  expect(corner.top + size.h).toBeLessThanOrEqual(stage.h);
});

it('takes a click on its own box and nowhere else', () => {
  const rect = { left: 100, top: 40, width: 340, height: 72 };
  const pinned = { left: 600, top: 40, width: 340, height: 120 };
  expect(replyPanelHit([rect, pinned], 700, 150)).toBe(true);
  expect(replyPanelHit([rect, pinned], 500, 150)).toBe(false);
  expect(replyPanelHit([], 100, 40)).toBe(false);
  expect(replyPanelHit(rect, 100, 40)).toBe(true);
  expect(replyPanelHit(rect, 440, 112)).toBe(true);
  expect(replyPanelHit(rect, 99, 40)).toBe(false);
  expect(replyPanelHit(rect, 200, 200)).toBe(false);
  expect(replyPanelHit(null, 200, 80)).toBe(false);
});

it('a line the page tells is shown whole and finished at once, so it holds, fades and pins like any reply', () => {
  let view: ReplyPanelViewState = idle;
  tellOnPanel((source) => { view = nextReplyPanel(view, source); }, "Couldn't reach the brain, try again");
  expect(view).toEqual({ text: "Couldn't reach the brain, try again", fading: false, live: false });
  expect(replyHoldLeft(1_000, 1_000, false)).toBe(REPLY_PANEL_HOLD_MS);
  const pinned = pinReply([], 1, view.text, { left: 40, top: 60 });
  expect(pinned.map((pin) => pin.text)).toEqual(["Couldn't reach the brain, try again"]);
});

it('a clear keeps the line; the hold fades it, and a new line replaces it', () => {
  const shown = nextReplyPanel(idle, 'hello there');
  expect(shown).toEqual({ text: 'hello there', fading: false, live: true });
  expect(nextReplyPanel(shown, null)).toEqual({ text: 'hello there', fading: false, live: false });
  expect(nextReplyPanel(shown, null)).toEqual({ text: 'hello there', fading: false, live: false });
  const fading = beginReplyFade(shown);
  expect(fading).toEqual({ text: 'hello there', fading: true, live: false });
  expect(beginReplyFade(fading)).toBe(fading);
  expect(finishReplyFade()).toEqual(idle);
  const held = nextReplyPanel(shown, null);
  expect(nextReplyPanel(held, null)).toBe(held);
  expect(nextReplyPanel(held, 'a longer answer that arrived later').text).toBe('a longer answer that arrived later');
  expect(nextReplyPanel(idle, null)).toBe(idle);
});

it('an unpinned line is due 20 seconds after the companion stopped offering it, and a pin holds it', () => {
  expect(REPLY_PANEL_HOLD_MS).toBe(20_000);
  const done = 1_000;
  expect(replyHoldLeft(null, done, false)).toBeNull();
  expect(replyHoldLeft(done, done, true)).toBeNull();
  expect(replyHoldLeft(done, done, false)).toBe(20_000);
  expect(replyHoldLeft(done, done + 19_000, false)).toBe(1_000);
  expect(replyHoldLeft(done, done + 20_000, false)).toBe(0);
  expect(replyHoldLeft(done, done + 25_000, false)).toBe(-5_000);
  expect(replyHoldLeft(done, done + 25_000, true)).toBeNull();
});

it('stay opens in the same corner, and a drag leaves it where the pointer went', () => {
  const stage = { w: 1920, h: 1080 };
  const size = { w: REPLY_PANEL_WIDTH_PX, h: 120 };
  const first = placeReplyStay(null, stage, size);
  expect(placeReplyStay(null, stage, size)).toEqual(first);
  expect(first).toEqual(placeReplyPanel(null, stage, size));
  const dragged = dragReplyPanel({ left: 400, top: 300, x: 100, y: 80 }, 140, 150, stage, size);
  expect(dragged).toEqual({ left: 440, top: 370 });
  expect(placeReplyStay(dragged, stage, size)).toEqual(dragged);
  const pushed = dragReplyPanel({ left: first.left, top: first.top, x: 0, y: 0 }, 80, 80, stage, size);
  expect(pushed).toEqual(first);
  const off = dragReplyPanel({ left: 10, top: 10, x: 0, y: 0 }, -800, -800, stage, size);
  expect(off).toEqual({ left: 8, top: 8 });
});

it('the top edge is the grip, and the pin is not', () => {
  const rect = { left: 100, top: 40, width: REPLY_PANEL_WIDTH_PX, height: 120 };
  expect(replyGripHit(rect, 120, 40)).toBe(true);
  expect(replyGripHit(rect, 120, 40 + REPLY_PANEL_GRIP_PX)).toBe(true);
  expect(replyGripHit(rect, 120, 40 + REPLY_PANEL_GRIP_PX + 1)).toBe(false);
  expect(replyGripHit(rect, 100 + REPLY_PANEL_WIDTH_PX - REPLY_PANEL_PIN_PX, 50)).toBe(false);
  expect(replyGripHit(rect, 100 + REPLY_PANEL_WIDTH_PX - REPLY_PANEL_PIN_PX - 1, 50)).toBe(true);
});

it('reports the crown only when it moves a whole pixel', () => {
  expect(replyCrownMoved(null, null)).toBe(false);
  expect(replyCrownMoved(null, { x: 1, y: 2 })).toBe(true);
  expect(replyCrownMoved({ x: 1, y: 2 }, null)).toBe(true);
  expect(replyCrownMoved({ x: 10, y: 20 }, { x: 10.4, y: 20.4 })).toBe(false);
  expect(replyCrownMoved({ x: 10, y: 20 }, { x: 11, y: 20 })).toBe(true);
});

it('a pin keeps the line on a film of its own where it was, and unpinning fades only that film', () => {
  const one = pinReply([], 1, 'keep this whole reply', { left: 100, top: 200 });
  expect(one).toEqual([{ id: 1, text: 'keep this whole reply', left: 100, top: 200, fading: false }]);
  expect(pinReply(one, 2, '  ', { left: 0, top: 0 })).toEqual(one);
  const two = pinReply(one, 2, 'another', { left: 500, top: 200 });
  expect(two.map((p) => p.text)).toEqual(['keep this whole reply', 'another']);
  // A new line never touches a pinned one: it goes to the live film.
  expect(nextReplyPanel(idle, 'the next reply').text).toBe('the next reply');
  expect(two[0]!.text).toBe('keep this whole reply');
  const moved = movePinnedReply(two, 1, { left: 40, top: 60 });
  expect(moved[0]).toMatchObject({ left: 40, top: 60 });
  expect(moved[1]).toEqual(two[1]);
  const off = unpinReply(moved, 1);
  expect(off[0]!.fading).toBe(true);
  expect(off[1]!.fading).toBe(false);
  expect(dropPinnedReply(off, 1).map((p) => p.id)).toEqual([2]);
});

it('the live film steps off a pinned film it would cover: above it, else below', () => {
  const stage = { w: 1920, h: 1080 };
  const size = { w: REPLY_PANEL_WIDTH_PX, h: 100 };
  const pinned = [{ left: 500, top: 400, width: REPLY_PANEL_WIDTH_PX, height: 120 }];
  expect(clearOfPinned({ left: 900, top: 400 }, size, pinned, stage)).toEqual({ left: 900, top: 400 });
  const above = clearOfPinned({ left: 520, top: 420 }, size, pinned, stage);
  expect(above.top + size.h).toBeLessThanOrEqual(400);
  const high = [{ left: 500, top: 20, width: REPLY_PANEL_WIDTH_PX, height: 120 }];
  const below = clearOfPinned({ left: 520, top: 30 }, size, high, stage);
  expect(below.top).toBeGreaterThanOrEqual(140);
});
