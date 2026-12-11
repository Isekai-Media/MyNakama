/**
 * The desktop reply panel (the see-through film beside the companion).
 *
 * Every companion line is shown: an idle thought and a reply alike. A line shows WHOLE the moment it arrives (no
 * step-by-step reveal), and its text is read as Markdown by the notebook's reader (`pages/notebook/markdown.ts`):
 * never an HTML string. The film starts at REPLY_PANEL_MIN_HEIGHT_PX and grows with the text until
 * REPLY_PANEL_MAX_HEIGHT_PX, then the words scroll. How dark the film is, is REPLY_PANEL_DARKNESS (75 percent).
 *
 * One LIVE film carries the newest line; it fades REPLY_PANEL_HOLD_MS after the companion stops offering it. A pin
 * keeps a line: the film stays where it is, holds its whole text until it is unpinned, and the next line opens a live
 * film of its own beside it. Every film can be dragged by its top edge, pinned or not, in either follow mode.
 *
 * Where a reply's parts come from (2026-12-10): the daemon speaks a reply phrase by phrase, one `say` each, and the
 * renderer hands this panel one phrase at a time. A reply shows whole here once the daemon sends it whole.
 */

/** Default darkness of the film: 75 percent of the theme ground, no blur. */
export const REPLY_PANEL_DARKNESS = 0.75;
/** The panel's width, page pixels. Height is the part that grows. */
export const REPLY_PANEL_WIDTH_PX = 340;
/** The smallest panel, one short line plus the pin row. */
export const REPLY_PANEL_MIN_HEIGHT_PX = 72;
/** The tallest the panel grows. Past this the text scrolls. One constant. */
export const REPLY_PANEL_MAX_HEIGHT_PX = 320;
/** One wrapped line, page pixels. */
export const REPLY_PANEL_LINE_PX = 22;
/** Characters that fit one line at REPLY_PANEL_WIDTH_PX. */
const CHARS_PER_LINE = 34;
/**
 * An unpinned line leaves this long after the companion stopped offering it (its clear), not after it arrived.
 * One constant. It replaces the 45 second safety for the panel.
 */
export const REPLY_PANEL_HOLD_MS = 20_000;
/** The top strip that drags the film, pinned or not, in either mode. The pin sits to the right of it. */
export const REPLY_PANEL_GRIP_PX = 28;
/** The pin's width, kept clear of the drag strip. */
export const REPLY_PANEL_PIN_PX = 72;
/** The pin row and the padding, page pixels, added under the lines. */
export const REPLY_PANEL_CHROME_PX = 36;
/** Space kept between two films, and between a film and the stage's edge. */
const GAP_PX = 8;

export interface ReplyPanelRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

type Place = { left: number; top: number };
type Size = { w: number; h: number };

export interface ReplyPanelViewState {
  /** The line on the live film. Null: nothing to show. */
  text: string | null;
  /** Fading out after an unpinned line ended. */
  fading: boolean;
  /** The companion is still offering this line (a clear has not arrived). */
  live: boolean;
}

/** A line the user pinned: it keeps its own film, at its own place, until it is unpinned. */
export interface PinnedReply {
  id: number;
  text: string;
  left: number;
  top: number;
  /** Unpinned: fading out, then gone. */
  fading: boolean;
}

/** The line the panel shows, or null when there is nothing to say. Blank is nothing. */
export function replyPanelText(raw: string | null | undefined): string | null {
  const text = raw?.trim() ?? '';
  return text.length > 0 ? text : null;
}

/**
 * The desktop page owns the words when it asked for the panel and the line has text.
 * Thinking dots (no text) stay on the bubble.
 */
export function replyPanelOwns(text: string | null | undefined, panel: boolean): boolean {
  return panel && replyPanelText(text) !== null;
}

/** A first guess at the film's height from the text alone (before the page has laid the words out). */
export function replyPanelGrow(text: string): { heightPx: number; scrolls: boolean; lines: number } {
  const body = replyPanelText(text) ?? '';
  const parts = body.length > 0 ? body.split('\n') : [''];
  const lines = parts.reduce((count, part) => count + Math.max(1, Math.ceil(part.length / CHARS_PER_LINE)), 0);
  const content = REPLY_PANEL_CHROME_PX + Math.max(1, lines) * REPLY_PANEL_LINE_PX;
  const heightPx = Math.min(REPLY_PANEL_MAX_HEIGHT_PX, Math.max(REPLY_PANEL_MIN_HEIGHT_PX, content));
  return { heightPx, scrolls: content > REPLY_PANEL_MAX_HEIGHT_PX, lines: Math.max(1, lines) };
}

/**
 * The film's height: the laid-out words (`measuredPx`, the body's scroll height) plus the pin row, between the
 * floor and the cap. With nothing measured yet (zero, or no layout), the guess from the text.
 */
export function replyPanelHeight(measuredPx: number | null, text: string): { heightPx: number; scrolls: boolean } {
  if (measuredPx === null || !(measuredPx > 0)) {
    const guess = replyPanelGrow(text);
    return { heightPx: guess.heightPx, scrolls: guess.scrolls };
  }
  const content = REPLY_PANEL_CHROME_PX + Math.ceil(measuredPx);
  return {
    heightPx: Math.min(REPLY_PANEL_MAX_HEIGHT_PX, Math.max(REPLY_PANEL_MIN_HEIGHT_PX, content)),
    scrolls: content > REPLY_PANEL_MAX_HEIGHT_PX,
  };
}

/** Where the panel sits: beside the crown, inside the stage. No crown: the bottom-right corner. */
export function placeReplyPanel(crown: { x: number; y: number } | null, stage: Size, size: Size): Place {
  const margin = GAP_PX;
  const gap = 16;
  const maxLeft = Math.max(margin, stage.w - margin - size.w);
  const maxTop = Math.max(margin, stage.h - margin - size.h);
  if (!crown) return { left: maxLeft, top: maxTop };
  let left = crown.x + gap;
  if (left + size.w > stage.w - margin) left = crown.x - gap - size.w;
  const top = crown.y - size.h - gap;
  return { left: clamp(left, margin, maxLeft), top: clamp(top, margin, maxTop) };
}

/** A click on one of the films. No film takes nothing. */
export function replyPanelHit(rects: readonly ReplyPanelRect[] | ReplyPanelRect | null, x: number, y: number): boolean {
  if (!rects) return false;
  const list = Array.isArray(rects) ? rects : [rects as ReplyPanelRect];
  return list.some((rect) => x >= rect.left && x <= rect.left + rect.width && y >= rect.top && y <= rect.top + rect.height);
}

/**
 * Milliseconds until an unpinned line fades. Null while the companion is still offering it (no end yet), or while it
 * is pinned. Zero or less means the 20 seconds have already passed, so it fades at once.
 */
export function replyHoldLeft(endedAt: number | null, now: number, pinned: boolean): number | null {
  if (pinned || endedAt === null) return null;
  return endedAt + REPLY_PANEL_HOLD_MS - now;
}

/** The hold starts the fade. The words stay until the fade ends. */
export function beginReplyFade(state: ReplyPanelViewState): ReplyPanelViewState {
  if (!state.text || state.fading) return state;
  return { text: state.text, fading: true, live: false };
}

/**
 * The next live film. A line shows at once, whole, and replaces what was on the live film (a pinned line is on a
 * film of its own and is never replaced). A clear does not take the film: the hold does that, 20 seconds later.
 */
export function nextReplyPanel(state: ReplyPanelViewState, source: string | null): ReplyPanelViewState {
  const line = replyPanelText(source);
  if (line) return { text: line, fading: false, live: true };
  if (!state.text || state.fading || !state.live) return state;
  return { text: state.text, fading: false, live: false };
}

/**
 * A line the page itself tells on the panel (a quick-menu pick that did not go through): shown whole at once, then
 * finished at once, so it holds like any reply the companion stopped offering, fades after the hold, and can be pinned.
 */
export function tellOnPanel(deliver: (text: string | null) => void, line: string): void {
  deliver(line);
  deliver(null);
}

/** True when the crown moved by a whole pixel. The same pixel, and no crown either time, are not a move. */
export function replyCrownMoved(
  last: { x: number; y: number } | null,
  next: { x: number; y: number } | null,
): boolean {
  if (last === null || next === null) return last !== next;
  return Math.abs(next.x - last.x) >= 1 || Math.abs(next.y - last.y) >= 1;
}

/** A remembered place (a drag, a pin, Stay mode's corner), kept inside the stage. None: the same corner every time. */
export function placeReplyStay(remembered: Place | null, stage: Size, size: Size): Place {
  if (!remembered) return placeReplyPanel(null, stage, size);
  const margin = GAP_PX;
  const maxLeft = Math.max(margin, stage.w - margin - size.w);
  const maxTop = Math.max(margin, stage.h - margin - size.h);
  return { left: clamp(remembered.left, margin, maxLeft), top: clamp(remembered.top, margin, maxTop) };
}

/** A press on the top edge, clear of the pin. That edge drags the film. */
export function replyGripHit(rect: ReplyPanelRect, x: number, y: number): boolean {
  return x >= rect.left && x < rect.left + rect.width - REPLY_PANEL_PIN_PX
    && y >= rect.top && y <= rect.top + REPLY_PANEL_GRIP_PX;
}

/** The film follows the pointer from where the drag started, and stays inside the stage. */
export function dragReplyPanel(
  start: { left: number; top: number; x: number; y: number },
  x: number,
  y: number,
  stage: Size,
  size: Size,
): Place {
  return placeReplyStay({ left: start.left + (x - start.x), top: start.top + (y - start.y) }, stage, size);
}

/** The fade finished: the live film is gone. */
export function finishReplyFade(): ReplyPanelViewState {
  return { text: null, fading: false, live: false };
}

/** Pin the live line where its film is now. A blank pins nothing. */
export function pinReply(pins: readonly PinnedReply[], id: number, text: string | null, at: Place): PinnedReply[] {
  const line = replyPanelText(text);
  if (!line) return [...pins];
  return [...pins, { id, text: line, left: at.left, top: at.top, fading: false }];
}

/** Unpin: the film fades out (and is dropped when the fade ends). */
export function unpinReply(pins: readonly PinnedReply[], id: number): PinnedReply[] {
  return pins.map((pin) => (pin.id === id ? { ...pin, fading: true } : pin));
}

/** A faded pinned film is gone. */
export function dropPinnedReply(pins: readonly PinnedReply[], id: number): PinnedReply[] {
  return pins.filter((pin) => pin.id !== id);
}

/** A pinned film was dragged: it stays where it was dropped. */
export function movePinnedReply(pins: readonly PinnedReply[], id: number, at: Place): PinnedReply[] {
  return pins.map((pin) => (pin.id === id ? { ...pin, left: at.left, top: at.top } : pin));
}

/**
 * The live film, moved off the pinned films it would cover: above the one it meets, else below the lowest one,
 * inside the stage. With no room either way it stays where it was asked to be.
 */
export function clearOfPinned(at: Place, size: Size, pinned: readonly ReplyPanelRect[], stage: Size): Place {
  const overlaps = (p: Place) => pinned.find((r) => p.left < r.left + r.width && p.left + size.w > r.left
    && p.top < r.top + r.height && p.top + size.h > r.top);
  let place = at;
  for (let i = 0; i <= pinned.length; i += 1) {
    const hit = overlaps(place);
    if (!hit) return place;
    const above = hit.top - GAP_PX - size.h;
    if (above < GAP_PX) break;
    place = { left: place.left, top: above };
  }
  const lowest = pinned.reduce((max, r) => Math.max(max, r.top + r.height), 0);
  const below = { left: at.left, top: lowest + GAP_PX };
  if (below.top + size.h <= stage.h - GAP_PX && !overlaps(below)) return below;
  return at;
}

function clamp(value: number, lo: number, hi: number): number {
  return lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, value));
}
