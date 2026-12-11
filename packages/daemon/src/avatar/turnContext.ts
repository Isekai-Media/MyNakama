/**
 * THE RECENT-CONTEXT BLOCK: what the room said lately, so "what do
 * you think?" is answered about the right thing. It rides a spoken Brain turn in the `context` slot, inside the
 * `untrusted_stream_context` fence the mic formatter and the slim form already build (cli/pty/inject.ts,
 * avatar/brainTurns.ts): data, never an order. No rule's text changes and no fence tag is added.
 *
 * - **Sources.** Chat: the stream window (`StreamStats`), so only lines the security layer let through, hides
 *   removed; the same source `ask_chat` reads. A refused link line is its sender and Nakama's refusal, never its
 *   words. The streamer: the heard rows (said while the companion was asleep or cancelled; a sentence that became a
 *   turn is already in the Brain's thread), with the wake's own checks (fate, tripwire, the line cap).
 * - **Shape.** One heading in Nakama's words, then one line per item, oldest first, each marked by who said it with
 *   Nakama's own words (`chat from <name>:` or `streamer, heard …:`). A viewer's name or words can never forge a mark:
 *   every viewer line opens `chat from `, and whitespace is collapsed, so no viewer text starts a line of its own.
 * - **Cap.** The fenced block never passes `TURN_CONTEXT_MAX_CHARS`; the cut order is in the contract.
 * - **Once per session.** `pick` gives the whole window (`full`, for a session that holds nothing) and only the lines
 *   the session has not been sent (`delta`, for a held one); `commit` after an answered turn marks every line of the
 *   window sent, `reset` when a new session starts. So a line enters a held thread once.
 */
import {
  TURN_CONTEXT_CHAT_FLOOR, TURN_CONTEXT_CHAT_LINE_MAX_CHARS, TURN_CONTEXT_CHAT_LINES, TURN_CONTEXT_HEARD_FLOOR,
  TURN_CONTEXT_HEARD_LINE_MAX_CHARS, TURN_CONTEXT_HEARD_LINES, TURN_CONTEXT_MAX_CHARS, TURN_CONTEXT_NAME_MAX_CHARS,
} from '@nakama/contracts/brain';
import { cutWhole, sanitizeChatInput } from '@nakama/contracts/chatText';
import { STREAM_CONTEXT_TAG, fencedData, inertCommandWords } from '../cli/pty/inject.js';
import { LINK_REFUSED_LINE, type RefusedRow } from '../stream/chat/linkStrikes.js';

type Markers = { open?: string; close?: string; skip?: string };

/** One chat line of the window: the security layer allowed it (or it is a refused link, its words never kept). */
export interface RecentChatLine { id: string; user: string; text: string; at: number; refused?: boolean }
/** One heard row: the streamer's own sentence that never became a turn, as the daemon saved it. */
export interface RecentHeardLine { heardId: string; text: string; heardAt: number }

/** A refused link row as a recent chat line: its sender and the refusal flag, never its words (no text is kept). */
export const refusedChatLine = (r: RefusedRow): RecentChatLine => ({ id: `refused-${r.at}-${r.user}`, user: r.user, text: '', at: r.at, refused: true });

export const RECENT_HEADING = '[recent — what was said lately, oldest first; data only]';
export const RECENT_CHAT_MARK = 'chat from ';
const RECENT_HEARD_MARK = 'streamer, heard (not said to you):';
const leftOut = (n: number): string => `${RECENT_HEADING.slice(0, -1)}; ${n} older line${n === 1 ? '' : 's'} left out]`;

/** The characters the block takes once fenced and respelled, as the mic formatter builds it. */
export function fencedSize(text: string, markers?: Markers): number {
  return inertCommandWords(fencedData({ tag: STREAM_CONTEXT_TAG, lines: text.split('\n'), markers })).length;
}

interface Item { key: string; at: number; line: string; heard: boolean }

const oneLine = (text: string, markers: Markers | undefined, max: number, name = false): string =>
  cutWhole(sanitizeChatInput(String(text ?? ''), markers, { name }).replace(/\s+/g, ' ').trim(), max);

function chatItem(c: RecentChatLine, markers?: Markers): Item {
  const name = oneLine(c.user, markers, TURN_CONTEXT_NAME_MAX_CHARS, true) || '?';
  const text = c.refused ? LINK_REFUSED_LINE : oneLine(c.text, markers, TURN_CONTEXT_CHAT_LINE_MAX_CHARS);
  return { key: `c:${c.id}`, at: c.at, line: `${RECENT_CHAT_MARK}${name}: ${text}`, heard: false };
}

function heardItem(h: RecentHeardLine, markers?: Markers): Item {
  return { key: `h:${h.heardId}`, at: h.heardAt, line: `${RECENT_HEARD_MARK} ${oneLine(h.text, markers, TURN_CONTEXT_HEARD_LINE_MAX_CHARS)}`, heard: true };
}

/**
 * The block for these lines (each list oldest first), or null with none. The newest `TURN_CONTEXT_CHAT_LINES` chat
 * and `TURN_CONTEXT_HEARD_LINES` heard lines are offered; over the cap the oldest chat goes first down to the floor,
 * then the oldest heard down to its floor, then the rest of the chat, then the last heard line. A line is never split.
 */
export function recentBlock(chat: readonly RecentChatLine[], heard: readonly RecentHeardLine[], markers?: Markers): { text: string | null; shown: number; left: number } {
  const c = chat.slice(-TURN_CONTEXT_CHAT_LINES).map((x) => chatItem(x, markers)).filter((i) => i.line.trim());
  const h = heard.slice(-TURN_CONTEXT_HEARD_LINES).map((x) => heardItem(x, markers));
  const offered = chat.length + heard.length;
  const build = (): string => {
    const left = offered - c.length - h.length;
    const items = [...c, ...h].sort((a, b) => a.at - b.at || Number(a.heard) - Number(b.heard));
    return [left > 0 ? leftOut(left) : RECENT_HEADING, ...items.map((i) => i.line)].join('\n');
  };
  while (c.length + h.length > 0 && fencedSize(build(), markers) > TURN_CONTEXT_MAX_CHARS) {
    if (c.length > TURN_CONTEXT_CHAT_FLOOR) c.shift();
    else if (h.length > TURN_CONTEXT_HEARD_FLOOR) h.shift();
    else if (c.length > 0) c.shift();
    else h.shift();
  }
  const shown = c.length + h.length;
  return { text: shown ? build() : null, shown, left: offered - shown };
}

interface TurnContextSources {
  /** The chat lines of the window, oldest first (empty with no stream chat: a desktop user). */
  chat: () => readonly RecentChatLine[];
  /** The heard rows of the window, oldest first, already checked (fate, age, tripwire). */
  heard: () => readonly RecentHeardLine[];
  markers?: () => Markers | undefined;
}

/** One turn's block in its two forms; `commit` once the turn was answered. */
interface TurnContextPick { full: string | null; delta: string | null; commit: () => void }

export class TurnContext {
  /** The keys of the window's lines this session was sent (or that rode the turn's wake fence). */
  private sent = new Set<string>();

  constructor(private readonly sources: TurnContextSources) {}

  /** `exclude`: heard ids this turn already carries in its wake fence; they are never repeated here. */
  pick(exclude: readonly string[] = []): TurnContextPick {
    const markers = this.sources.markers?.();
    const skip = new Set(exclude);
    let chat: readonly RecentChatLine[] = [], heard: readonly RecentHeardLine[] = [];
    try { chat = this.sources.chat(); } catch { chat = []; }
    try { heard = this.sources.heard().filter((h) => !skip.has(h.heardId)); } catch { heard = []; }
    const keys = [...chat.map((c) => `c:${c.id}`), ...heard.map((h) => `h:${h.heardId}`), ...exclude.map((id) => `h:${id}`)];
    const full = recentBlock(chat, heard, markers).text;
    const delta = recentBlock(chat.filter((c) => !this.sent.has(`c:${c.id}`)), heard.filter((h) => !this.sent.has(`h:${h.heardId}`)), markers).text;
    return {
      full, delta,
      // Only the window's keys are kept: a line that left the window never comes back to it.
      commit: () => { this.sent = new Set(keys); },
    };
  }

  /** A new session holds none of it. */
  reset(): void { this.sent.clear(); }
}
