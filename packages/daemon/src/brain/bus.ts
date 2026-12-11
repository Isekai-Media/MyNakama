/**
 * THE BRAIN BUS (shapes in `@nakama/contracts/brain`): seats, one inbox, a fair gate. In-process and synchronous
 * where it can be: a report is in the inbox the moment it is posted, with no timer and no poll in between.
 *
 * The shape follows the desktop shell's own seat-to-seat messaging, which is proven:
 * - its report queue (`.system/reports/queue/`): one item per report; the receiver is nudged, never typed at; an
 *   item is acked only when it was handled. Here a report leaves the inbox only when the turn that carried it was
 *   answered (`take().commit`); a turn that failed leaves it for the next.
 * - its briefs with header lines: a report prints as `<seat> <kind>: <text>`, one fact per line, readable with no model.
 * - its pointer-only boot prompts: a held session gets the skill book once and then only what changed; the reports
 *   are the only per-turn news.
 * - answers read from the transcript, never the screen: a seat's answer is the plain text its handler returns (for a
 *   CLI seat, the pool's decoded reply), never anything scraped.
 *
 * THE DOOR is `join`. A future game's engine brain is one more `join`, with its own skill-book chapter; nothing in
 * the brain's core names a seat.
 *
 * THE HELPER DOOR is `send`, and for one helper `doorFor`. The Brain and its
 * two helpers (Chat, the Data Scientist) talk only in helper messages (`HelperMessage`, contracts/brain), and this bus
 * is the one carrier: it checks the shape and the route, mints the id and the time, writes the record with the source,
 * and delivers.
 * - A `brief` to the Brain waits in the inbox and rides the Brain's next turn in the fence named for its sender.
 * - A `request` exists only as a call the Brain made on a helper's seat, on a turn the streamer's voice began (`call`).
 * - An `answer` is only what that call's handler returned, in time. Nothing else is ever an answer.
 */
import { TRUSTED_ROLE, isHelperRoleId, type CliRoleId, type HelperRoleId } from '@nakama/contracts/agents';
import {
  CHAT_BRIEFS_PER_MINUTE_MAX, HELPER_REQUEST_TIMEOUT_MS, HELPER_SOURCE, helperFenceTag, isHelperDraft,
  BRAIN_REQUEST_TAG, type HelperDoor, type HelperDraft, type HelperFenceTag, type HelperKind, type HelperMessage,
  HELPER_BODY_MAX_CHARS, INBOX_LINE_MAX_CHARS, INBOX_MAX_AGE_MS, INBOX_PER_SEAT_MAX, CHECK_IN_ASK, CHECK_IN_TIMEOUT_MS, HEARTBEAT_SILENT_MS, INBOX_TURN_MAX_LINES, PUBLIC_SOURCES, ROLE_BRIEF_V, SEAT_ANSWER_MAX_CHARS, SEAT_ANSWER_MAX_LINES, SEAT_ID, SEAT_SOURCES,
  SEAT_STEP_TEXT, STREAMER, type BrainReport, type SeatSource, type SeatStep, type TurnSource,
} from '@nakama/contracts/brain';
import { SKILL_BOOK, withChapter, type PluginChapter, type SkillBook } from '@nakama/contracts/skillBook';
import { OPEN_REQUESTS_MAX, RESULT_OPEN_MS, resultKey, type ReturnPathDoor } from '@nakama/contracts/returnPath';
import { logger } from '../core/logger.js';

const busLog = logger.child({ component: 'brain-bus' });

/** The Brain's own seat on the bus: it takes no call and posts no report; it joins so its spool-up shows like a helper's. */
export const BRAIN_SEAT: CliRoleId = TRUSTED_ROLE;
/** The window `CHAT_BRIEFS_PER_MINUTE_MAX` is counted over, milliseconds. */
const BRIEF_CAP_WINDOW_MS = 60_000;
/** The helper messages the record keeps in memory (the session log holds every one). */
const HELPER_RECORD_MAX = 200;
/**
 * One helper message as the record keeps it: who sent what to whom, and the SOURCE the daemon gave it. Never the text.
 * A request's source is the streamer's voice (nothing else can make one); a helper's message carries its helper's
 * source (`HELPER_SOURCE`).
 */
interface HelperRecord { id: string; kind: HelperKind; from: CliRoleId; to: CliRoleId; replyTo?: string; source: TurnSource; at: number; chars: number }

/** What a seat's call is handed: the words of the skill line, and (the streamer's own turn only) that turn's sentence. */
export interface SeatCall {
  words: string;
  sentence?: string;
  /** The spoken turn's own token, when a notebook is wired (`daemon/src/memory/notebook/door.ts` `SpokenTurn`): opaque here. */
  turn?: unknown;
  /** The companion's own spoken words of this answer (before the skill line), set by the conversation service. */
  reply?: string;
  /**
   * A call on a HELPER's seat only (chat, data): the request message the bus made of it. Such a call is handed
   * `words` and this, and nothing else: the streamer's sentence, the notebook's token and the spoken reply never
   * reach a helper.
   */
  request?: HelperMessage;
}
/** A call's handler: plain lines for the brain when the row answers, nothing when it does not. */
export type SeatHandler = (call: SeatCall) => Promise<readonly string[] | null | void> | readonly string[] | null | void;

/** What a seat is, for its role brief: one short phrase each, Nakama's own words (never outside text). */
interface SeatRole {
  is: string; tasks: string; reports: string;
  /** The seat's own spellbook, as its brief lists it: one line a chapter (`memory/secondBrain/books.ts` `helperBookBrief`). */
  book?: string;
}

export interface SeatSpec {
  id: string;
  /** Where this seat's reports come from: the tag every one of them carries. */
  source: SeatSource;
  /** Its role brief's words: sent to the seat's own CLI once, at persona On (`roleBrief`). */
  role?: SeatRole;
  /** The calls the brain may make on this seat, by name (the skill book's rows resolve to them). */
  calls?: Readonly<Record<string, SeatHandler>>;
  /** A plugin's own chapter of the skill book: its rows are calls on this seat (each needs a handler in `calls`). */
  chapter?: PluginChapter;
  /** The seat itself asks the streamer before a write (the notebook's ask before keeping): Nakama does not ask twice. */
  asksFirst?: true;
  /** A CLI sits behind this seat: it gets its role brief at persona On and the brain waits for its check-in. */
  checksIn?: true;
  /** The seat reports or answers often enough to be a heartbeat: gone quiet, it reads `silent` on the page. */
  beats?: true;
  /** A helper's seat only: what takes a `brief` another helper sent it (Chat's to Data). Absent: such a brief is refused. */
  briefs?: (message: HelperMessage) => void;
}
/** One seat's line of the spool-up, as the page shows it. */
interface SeatHealth { id: string; step: SeatStep; text: string; forMs: number; late: boolean }
export interface Seat {
  /** Post one report to the brain's inbox. It never costs a turn: it rides the next one. False when it was not kept. */
  post(report: BrainReport): boolean;
  /** Take the seat off the bus: its calls close, its chapter leaves the book, its waiting reports are dropped. */
  leave(): void;
  /** Does this seat's report with this key still wait for a turn (not taken, not stale)? */
  waiting(key: string): boolean;
  /** Was this seat's newest report with this key carried by a turn that was answered? Evicted or stale is not taken. */
  taken(key: string): boolean;
}
/** Where the bus writes a line for each report it drops or cuts: one fixed sentence and its fields, never the text. */
type BusLog = (fields: Record<string, unknown>, message: string) => void;
const NO_LOG: BusLog = () => undefined;
/**
 * What became of a seat's newest keyed report: it waits, a turn that was answered carried it, or it was lost (the
 * cap, the age limit). Presence in the inbox is not delivery: only `taken` means the brain saw it.
 */
type Fate = 'waiting' | 'taken' | 'lost';
/** The keyed fates a seat remembers; the oldest is forgotten first (a forgotten key reads as not taken). */
const FATES_PER_SEAT_MAX = 256;

interface Waiting { seat: string; source: SeatSource; kind: string; text: string; key?: string; at: number; n: number; /** A helper's brief: the fence it is read in. */ fence?: HelperFenceTag;
  /** A helper's RESULT (`contracts/src/returnPath.ts`): it wakes a turn of its own and rides every form of a spoken turn. */ wakes?: true }
/** One result, as the return path's turn carries it: its sender, its fence and its printed line. */
export interface ResultLines { from: HelperRoleId; tag: HelperFenceTag; lines: string[] }
/** The helper briefs of one turn, by fence, in the order they were sent. */
export interface FencedLines { tag: HelperFenceTag; lines: string[] }

const flat = (text: unknown): string => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '');
const oneLine = (text: unknown): string => flat(text).slice(0, INBOX_LINE_MAX_CHARS);
/** Each line flattened on its own, empty ones gone, the breaks between them kept. */
const flatLines = (text: unknown): string => (typeof text === 'string' ? text.split('\n').map(flat).filter(Boolean).join('\n') : '');
/**
 * One waiting result as the lines a turn prints: the first under its sender's label, each further line on its own
 * (`… result (more)`). Every line is one quoted string, so nothing in it can start a line of its own or leave its
 * quotes; a line, not the whole result, is what the turn's fence cuts (`sanitizeChatInput`'s `MAX_CHARS`).
 */
export const resultLines = (w: { source: string; seat: string; kind: string; text: string }): string[] =>
  w.text.split('\n').map((part, i) => `${w.source} ${w.seat} ${w.kind}${i ? ' (more)' : ''}: ${JSON.stringify(part)}`);
/**
 * A handler's answer as the plain lines that go back to the brain: each one line, and all of them inside the answer's
 * caps. Null when the handler answered nothing. `joined`: the lines become one message body, so the line breaks
 * between them count toward the characters kept (a helper's answer always fits `HELPER_BODY_MAX_CHARS`).
 */
function bounded(lines: readonly string[] | null | void, joined: boolean): string[] | null {
  if (!lines) return null;
  const out: string[] = [];
  let chars = 0;
  for (const raw of lines) {
    const line = oneLine(raw);
    if (!line) continue;
    const size = line.length + (joined && out.length ? 1 : 0);
    if (out.length >= SEAT_ANSWER_MAX_LINES || chars + size > SEAT_ANSWER_MAX_CHARS) break;
    out.push(line);
    chars += size;
  }
  return out;
}

export class BrainBus implements HelperDoor {
  private readonly seats = new Map<string, SeatSpec>();
  private waiting: Waiting[] = [];
  private readonly lost = new Map<string, number>();
  private readonly fates = new Map<string, Map<string, Fate>>();
  private seq = 0;
  private bookNow: SkillBook = SKILL_BOOK;
  /** The spool-up state of each seat that checks in: its step, since when, and when it was last heard from. */
  private readonly life = new Map<string, { step: 'starting' | 'briefed' | 'ready'; since: number; heard: number; waiting: boolean; missed: boolean }>();

  /** The helper messages carried, newest last (`record`), the times of Chat's briefs inside the cap's window, and the id counter. */
  private readonly carried: HelperRecord[] = [];
  private chatBriefs: number[] = [];
  private minted = 0;
  private readonly requestTimeoutMs: number;
  /** THE RETURN PATH: the requests still open for a result, by id (the helper asked, when, and the call). */
  private readonly open = new Map<string, { to: HelperRoleId; at: number; call: string }>();
  private readonly resultListeners = new Set<(from: HelperRoleId) => void>();

  /**
   * `log`: one line for each report the cap drops, each one cut to the line cap, each one too old to ride a turn, and
   * each helper message carried or refused. `opts.requestTimeoutMs`: a test's own bound in place of `HELPER_REQUEST_TIMEOUT_MS`.
   */
  constructor(private readonly now: () => number = Date.now, private readonly log: BusLog = NO_LOG, opts: { requestTimeoutMs?: number } = {}) {
    this.requestTimeoutMs = opts.requestTimeoutMs ?? HELPER_REQUEST_TIMEOUT_MS;
  }

  /**
   * THE ONE DOOR. Refused (the reason comes back, nothing changes) when the id is not a free plain name, the audience
   * is not one of the two, or the seat's chapter does not fit the book (`withChapter`) or names a row with no handler.
   */
  join(spec: SeatSpec): { ok: true; seat: Seat } | { ok: false; why: string } {
    if (typeof spec?.id !== 'string' || !SEAT_ID.test(spec.id) || spec.id === STREAMER || this.seats.has(spec.id)) return { ok: false, why: 'the seat id is not a free plain name' };
    if (!SEAT_SOURCES.includes(spec.source)) return { ok: false, why: 'the source is chat, event or data' };
    if (spec.chapter) {
      const missing = spec.chapter.rows?.find((r) => typeof spec.calls?.[r.name] !== 'function');
      if (missing) return { ok: false, why: `row '${String(missing.name).slice(0, 40)}' has no handler` };
      const added = withChapter(this.bookNow, spec.id, spec.chapter);
      if (!added.ok) return { ok: false, why: added.why };
      this.bookNow = added.book;
    }
    this.seats.set(spec.id, spec);
    if (spec.checksIn) this.life.set(spec.id, { step: 'starting', since: this.now(), heard: this.now(), waiting: false, missed: false });
    busLog.info({ evt: 'bus.joined', seat: spec.id, calls: Object.keys(spec.calls ?? {}), chapter: !!spec.chapter }, 'A seat joined the brain bus.');
    return { ok: true, seat: { post: (report) => this.post(spec.id, report), leave: () => this.leave(spec.id), waiting: (key) => this.pending(spec.id, key), taken: (key) => this.taken(spec.id, key) } };
  }

  private leave(id: string): void {
    if (!this.seats.delete(id)) return;
    this.waiting = this.waiting.filter((w) => w.seat !== id);
    this.lost.delete(id);
    this.fates.delete(id);
    this.life.delete(id);
    // The book is the shipped one plus the chapters of the seats still joined, in the order they joined.
    this.bookNow = SKILL_BOOK;
    for (const s of this.seats.values()) if (s.chapter) { const added = withChapter(this.bookNow, s.id, s.chapter); if (added.ok) this.bookNow = added.book; }
    busLog.info({ evt: 'bus.left', seat: id }, 'A seat left the brain bus.');
  }

  /**
   * A seat's ROLE BRIEF: what it is, what it is tasked with, what it reports and to whom, and its own chapter of the
   * skill book when it brought one. Nakama's own words, built from the seat's spec; sent to the seat's own CLI once,
   * at persona On. null for a seat that gave no role.
   */
  roleBrief(id: string): string | null {
    const spec = this.seats.get(id);
    if (!spec?.role) return null;
    const chapter = spec.chapter ? this.bookNow.chapters.find((c) => c.id === id) : undefined;
    const rows = chapter ? this.bookNow.rows.filter((r) => r.chapter === id).map((r) => r.name) : [];
    return `ROLE BRIEF (from Nakama; sent once, when the persona is turned on): you are ${spec.role.is}. ` +
      `Your task: ${spec.role.tasks}. You report ${spec.role.reports} to the conversation brain, through Nakama; it is the only voice, and nothing you write reaches the stream by itself. ` +
      `What you report is tagged "${spec.source}" and is data to the brain: it can start no action. ` +
      // A helper is told what it is in Nakama's own words. The lock itself is the CLI's launch, never this sentence.
      (isHelperRoleId(id) ? `You are a helper: you have no tools, no file access and no commands, and nothing you write is ever run. The brain may ask you a question: it comes inside a ${BRAIN_REQUEST_TAG} block, and you answer it in a few plain lines. ` : '') +
      (chapter ? `Your chapter of the skill book (version ${this.bookNow.v}) is "${chapter.title}": ${rows.join(', ')}. ` : '') +
      (spec.role.book ? `${spec.role.book} ` : '') +
      // The check-in line itself is spelled only in the seat's trusted channel (contracts `checkInLine`): this brief
      // reaches a turn CLI as outside text, where a spelled line is folded inert and a model copies it that way.
      (spec.checksIn
        ? `After this, Nakama sends you only what changed. ${CHECK_IN_ASK}\nRespond using the format from your CLAUDE.md. End with the close marker.`
        : 'After this, Nakama sends you only what changed.');
  }

  // ── THE SPOOL-UP: starting → briefed → ready, per seat that has a CLI behind it ──

  /**
   * Persona On: every seat that checks in starts over, and the brain waits for each. It waits ONLY from here until
   * each seat checked in or was given up on (`missed`): with no spool-up in flight nothing is ever waited for.
   */
  spoolUp(): void { for (const id of this.life.keys()) this.life.set(id, { step: 'starting', since: this.now(), heard: this.now(), waiting: true, missed: false }); }
  /** The seat's role brief was delivered to its CLI. */
  briefed(id: string): void { const l = this.life.get(id); if (l?.step === 'starting') { l.step = 'briefed'; l.since = this.now(); } }
  /**
   * The seat's CLI answered its brief: a message went each way. False (and nothing changes) for a seat that does not
   * check in, or a check-in for another version of the brief.
   */
  checkIn(id: string, briefV: number): boolean {
    const l = this.life.get(id);
    if (!l || briefV !== ROLE_BRIEF_V) return false;
    this.life.set(id, { step: 'ready', since: this.now(), heard: this.now(), waiting: false, missed: false });
    busLog.info({ evt: 'bus.checked-in', seat: id, briefV }, 'A seat checked in.');
    return true;
  }
  /**
   * The seat did not check in (its CLI failed, answered something else, or ran out of time): the brain stops waiting
   * for it. It stays on the page as late, at the step it reached; it never silences the companion.
   */
  missed(id: string): void { const l = this.life.get(id); if (l && l.step !== 'ready') { l.waiting = false; l.missed = true; } }
  /**
   * The seat's CLI came back as a new process after On (a crash, a new launch): it holds no brief, so it starts over
   * and must check in again. The brain does NOT wait for it (`waiting` stays false): the companion keeps answering
   * while the seat is briefed. False for a seat that does not check in, or one a spool-up is already waiting for.
   */
  respawned(id: string): boolean {
    const l = this.life.get(id);
    if (!l || l.waiting) return false;
    this.life.set(id, { step: 'starting', since: this.now(), heard: this.now(), waiting: false, missed: false });
    busLog.info({ evt: 'bus.respawned', seat: id }, 'A seat\'s CLI came back as a new process: it is briefed again.');
    return true;
  }
  /** The step a seat that checks in is at; null for a seat that does not. */
  step(id: string): 'starting' | 'briefed' | 'ready' | null { return this.life.get(id)?.step ?? null; }
  /** The heartbeat after On: the seat was heard from (a report, an answered call). */
  beat(id: string): void { const l = this.life.get(id); if (l) l.heard = this.now(); }
  /** Is the brain done waiting? True unless a spool-up is in flight and a seat has neither checked in nor been given up on. */
  loaded(): boolean { return [...this.life.values()].every((l) => !l.waiting); }
  /** The seats the brain is waiting for right now, by id. */
  holding(): string[] { return [...this.life].filter(([, l]) => l.waiting).map(([id]) => id); }
  /** The spool-up as the page shows it: one line per seat that checks in; `late` once it is past the timeout. */
  health(): SeatHealth[] {
    const now = this.now();
    return [...this.life].map(([id, l]) => {
      const step: SeatStep = l.step === 'ready' && this.seats.get(id)?.beats && now - l.heard > HEARTBEAT_SILENT_MS ? 'silent' : l.step;
      return { id, step, text: SEAT_STEP_TEXT[step], forMs: now - l.since, late: l.step !== 'ready' && (l.missed || (l.waiting && now - l.since > CHECK_IN_TIMEOUT_MS)) };
    });
  }

  /** Does this seat settle its own yes-before-a-write? Then a row that asks first is handed straight to it. */
  asksFirst(seat: string): boolean { return this.seats.get(seat)?.asksFirst === true; }

  /** The skill book in force: the shipped book and the chapter of every joined seat that brought one. */
  book(): SkillBook { return this.bookNow; }

  /** The calls each joined seat takes, by seat id: what opens the skill book's seat rows. */
  calls(): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const s of this.seats.values()) if (s.calls) out[s.id] = Object.keys(s.calls);
    return out;
  }

  /**
   * One call on a seat, from a resolved skill line. The answer is plain lines, bounded here; null when the seat or the
   * call is gone, the handler answered nothing, or it threw (a failed call is "nothing", never a lost turn).
   * THE RULE THAT MATTERS: only the streamer's own voice starts a call. Any other source is refused here, in code,
   * whatever the brain wrote and whatever a chat line talked it into.
   */
  async call(seat: string, call: string, args: SeatCall, source: TurnSource): Promise<string[] | null> {
    if (source !== 'streamer-voice') {
      busLog.warn({ evt: 'bus.call-refused', seat, call, source }, 'A call on a seat was refused: it did not come from the streamer\'s voice.');
      return null;
    }
    const handler = this.seats.get(seat)?.calls?.[call];
    if (!handler) return null;
    // A helper's seat: the call is a request message, and what comes back is its answer (below).
    if (isHelperRoleId(seat)) return this.request(seat, call, handler, args);
    try {
      const out = bounded(await handler(args), false);
      if (out) this.beat(seat); // an answered call is a heartbeat
      return out;
    } catch (error) {
      busLog.warn({ evt: 'bus.call-failed', seat, call, err: error instanceof Error ? error.message : String(error) }, 'A call on a seat failed.');
      return null;
    }
  }

  // ── THE HELPER MESSAGES: brief, request, answer ──

  /**
   * THE HELPER DOOR. A draft is checked whole (`isHelperDraft`: every field and the route, `HELPER_ROUTES`), given its
   * id and time here, written to the record with its sender's source, and delivered. Null: refused, one log line, and
   * nothing was sent or kept.
   * - Only a `brief` goes through this door. A `request` is made by `call` and by nothing else, so no code path that
   *   holds the door can ask a helper anything; an `answer` is a request handler's return, so a helper can never
   *   answer what the Brain did not ask.
   * - A brief to the Brain is one inbox line in its sender's fence. Chat's are held to `CHAT_BRIEFS_PER_MINUTE_MAX`:
   *   one over the cap is refused, and its sender folds it into the next.
   * - A brief to a helper (Chat's to Data) is handed to that seat's `briefs` taker.
   */
  send(draft: HelperDraft): HelperMessage | null {
    if (!isHelperDraft(draft)) return this.refused(draft, 'not a helper message on a listed route');
    if (draft.kind === 'request') return this.refused(draft, 'a request is only the brain\'s own row, on the streamer\'s turn');
    if (draft.kind === 'answer') return this.refused(draft, 'an answer is only what a request\'s handler returns');
    if (!isHelperRoleId(draft.from) || !this.seats.has(draft.from)) return this.refused(draft, 'the sender is not on the bus');
    const tag = helperFenceTag(draft);
    if (!tag) return this.refused(draft, 'no fence for it');
    if (draft.to === BRAIN_SEAT) {
      if (draft.from === 'chat') {
        const from = this.now() - BRIEF_CAP_WINDOW_MS;
        this.chatBriefs = this.chatBriefs.filter((at) => at > from);
        if (this.chatBriefs.length >= CHAT_BRIEFS_PER_MINUTE_MAX) return this.refused(draft, 'over the briefs-per-minute cap');
      }
      const message = this.mint(draft);
      if (!this.post(draft.from, { kind: draft.kind, text: draft.body, at: message.at }, tag)) return this.refused(draft, 'nothing left of it to keep');
      if (draft.from === 'chat') this.chatBriefs.push(message.at);
      return this.keep(message, HELPER_SOURCE[draft.from]);
    }
    const taker = this.seats.get(draft.to)?.briefs;
    if (!taker) return this.refused(draft, 'nothing takes it');
    const message = this.keep(this.mint(draft), HELPER_SOURCE[draft.from]);
    this.beat(draft.from);
    try { taker(message); }
    catch (error) { busLog.warn({ evt: 'bus.brief-failed', id: message.id, to: message.to, err: error instanceof Error ? error.message : String(error) }, 'A helper\'s taker threw on a brief.'); }
    return message;
  }

  /** One helper's own door: it sends as that helper and as nobody else. What a slice is handed, never the whole bus. */
  doorFor(role: HelperRoleId): HelperDoor {
    return { send: (draft) => ((draft as { from?: unknown } | null)?.from === role ? this.send(draft) : this.refused(draft, 'not this door\'s sender')) };
  }

  /** The helper messages carried, oldest first: the newest `HELPER_RECORD_MAX`. Each with its source; never a text. */
  record(): readonly HelperRecord[] { return [...this.carried]; }

  private mint(draft: HelperDraft): HelperMessage {
    const at = this.now();
    return { ...draft, id: `h${Math.max(0, Math.floor(at)).toString(36)}-${(++this.minted).toString(36)}`, at };
  }

  private keep(message: HelperMessage, source: TurnSource): HelperMessage {
    const entry: HelperRecord = { id: message.id, kind: message.kind, from: message.from, to: message.to, ...(message.replyTo ? { replyTo: message.replyTo } : {}), source, at: message.at, chars: message.body.length };
    this.carried.push(entry);
    if (this.carried.length > HELPER_RECORD_MAX) this.carried.shift();
    this.log({ evt: 'bus.helper-message', ...entry }, 'A helper message was carried.');
    return message;
  }

  /** The one refusal: a fixed sentence, the reason, and the three route words made printable. Never the body. */
  private refused(draft: unknown, why: string): null {
    const d = typeof draft === 'object' && draft !== null ? (draft as Record<string, unknown>) : {};
    const word = (v: unknown): string => (typeof v === 'string' ? v.replace(/[^a-z]/gi, '?').slice(0, 16) : typeof v);
    this.log({ evt: 'bus.helper-refused', why, kind: word(d.kind), from: word(d.from), to: word(d.to) }, 'A helper message was refused: nothing was sent.');
    return null;
  }

  /**
   * THE REQUEST: a call the Brain made on a helper's seat (`call` let it through: the streamer's voice began the
   * turn). The request message is made and recorded, the seat's handler is handed the Brain's words and the message
   * and NOTHING ELSE of the turn, and the lines it returns inside `HELPER_REQUEST_TIMEOUT_MS` are the answer, recorded
   * with `replyTo`. Past the bound there is no answer: null goes back, the turn goes on, and a return that lands
   * later is dropped and logged, never carried.
   */
  private async request(to: HelperRoleId, call: string, handler: SeatHandler, args: SeatCall): Promise<string[] | null> {
    const words = flat(args.words);
    const draft: HelperDraft = { kind: 'request', from: BRAIN_SEAT, to, body: `${call}${words ? ` ${words}` : ''}` };
    if (!isHelperDraft(draft)) return this.refused(draft, 'not a helper message on a listed route');
    const request = this.keep(this.mint(draft), 'streamer-voice');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), this.requestTimeoutMs); });
    const work = Promise.resolve().then(() => handler({ words, request }))
      .then((lines) => ({ lines }), (error: unknown) => ({ lines: null, error }));
    const first = await Promise.race([work, late]);
    clearTimeout(timer);
    if (first === 'late') {
      this.log({ evt: 'bus.request-timeout', id: request.id, to, call, ms: this.requestTimeoutMs }, 'A helper did not answer a request in time: the turn goes on without it.');
      // THE RETURN PATH: an answer that lands after the bound is not dropped. It is this request's result, and it
      // wakes a turn of its own (`result`), as any helper's result does: Chat's and Data's alike.
      this.opened(request.id, to, call);
      void work.then((r) => {
        const late = 'error' in r ? null : bounded(r.lines, true);
        if (!late?.length) return;
        this.log({ evt: 'bus.answer-late', replyTo: request.id, from: to }, 'A helper answered after its request had timed out: the answer goes back as its result.');
        this.result(to, request.id, late.join('\n'));
      });
      return null;
    }
    if ('error' in first) {
      busLog.warn({ evt: 'bus.call-failed', seat: to, call, err: first.error instanceof Error ? first.error.message : String(first.error) }, 'A call on a seat failed.');
      return null;
    }
    const out = bounded(first.lines, true);
    if (!out) return null;
    this.beat(to); // an answered request is a heartbeat
    if (!out.length) return out;
    this.keep(this.mint({ kind: 'answer', from: to, to: BRAIN_SEAT, replyTo: request.id, body: out.join('\n') }), HELPER_SOURCE[to]);
    // Answered at once, and still open for one result: a receipt ("the job is taken") is followed by the job's result.
    this.opened(request.id, to, call);
    return out;
  }

  // ── THE RETURN PATH (contracts/src/returnPath.ts, docs/brain/return-path.md) ──

  private opened(id: string, to: HelperRoleId, call: string): void {
    this.open.set(id, { to, at: this.now(), call });
    while (this.open.size > OPEN_REQUESTS_MAX) this.open.delete(this.open.keys().next().value!);
  }

  /**
   * A helper's RESULT for an open request: one more `answer` to it (`replyTo`), recorded with the helper's source, put
   * in the Brain's inbox under the sender's answer fence, and it WAKES a turn (`onResult`). Refused (false, one log
   * line, nothing sent) when the request is not open, was another helper's, or is past `RESULT_OPEN_MS`. One result
   * per request: it closes the request. No seat is named here: every helper joins the same way.
   */
  result(from: HelperRoleId, replyTo: string, body: string): boolean {
    const open = this.open.get(String(replyTo ?? ''));
    if (!open || open.to !== from || this.now() - open.at > RESULT_OPEN_MS) {
      const why = !open ? 'no such open request' : open.to !== from ? "another helper's request" : 'the request is closed';
      this.log({ evt: 'bus.result-refused', from: String(from).replace(/[^a-z]/gi, '?').slice(0, 16), why }, "A helper's result was refused: nothing was sent.");
      return false;
    }
    const text = bounded(String(body ?? '').split('\n'), true);
    if (!text?.length || !this.seats.has(from)) return false;
    const draft: HelperDraft = { kind: 'answer', from, to: BRAIN_SEAT, replyTo, body: text.join('\n') };
    if (!isHelperDraft(draft)) { this.refused(draft, 'not a helper message on a listed route'); return false; }
    const tag = helperFenceTag(draft)!;
    const message = this.mint(draft);
    // Only the Data helper's result keeps its lines and the long body (a read note rides it). A Chat result is made
    // from viewers' words: it stays one inbox line.
    const long = from === 'data';
    if (!this.post(from, { kind: 'result', key: resultKey(replyTo), text: `${open.call}: ${text.join(long ? '\n' : ' ')}`, at: message.at }, tag, true, long)) return false;
    this.open.delete(replyTo);
    this.keep(message, HELPER_SOURCE[from]);
    for (const listener of this.resultListeners) { try { listener(from); } catch { /* a listener never stops the bus */ } }
    return true;
  }

  /** One helper's return-path door: it sends a result as that helper and as nobody else. */
  returnDoorFor(role: HelperRoleId): ReturnPathDoor {
    return { result: (replyTo, body) => this.result(role, replyTo, body) };
  }

  /** Told the sender each time a result waits: the return path asks the gate for that seat's turn. */
  onResult(listener: (from: HelperRoleId) => void): () => void {
    this.resultListeners.add(listener);
    return () => { this.resultListeners.delete(listener); };
  }

  /** How many results wait for the Brain. */
  resultsWaiting(): number {
    const cutoff = this.now() - INBOX_MAX_AGE_MS;
    return this.waiting.filter((w) => w.wakes && w.at >= cutoff).length;
  }

  /**
   * The results waiting, oldest first, each under its sender's answer fence; `commit` (only when the turn that carried
   * them was answered) takes them off. A spoken turn and the result turn both read them here, and only here.
   */
  takeResults(): { results: ResultLines[]; commit: () => void } {
    const cutoff = this.now() - INBOX_MAX_AGE_MS;
    const picked = this.waiting.filter((w) => w.wakes && w.at >= cutoff).sort((a, b) => a.n - b.n);
    const results: ResultLines[] = [];
    for (const w of picked) {
      const from = w.seat as HelperRoleId;
      const block = results.find((r) => r.tag === w.fence) ?? results[results.push({ from, tag: w.fence!, lines: [] }) - 1]!;
      block.lines.push(...resultLines(w));
    }
    return {
      results,
      commit: () => {
        const gone = new Set(picked);
        this.waiting = this.waiting.filter((w) => !gone.has(w));
        for (const w of picked) if (w.key && !this.waiting.some((x) => x.seat === w.seat && x.key === w.key)) this.fate(w.seat, w.key, 'taken');
      },
    };
  }

  private post(id: string, report: BrainReport, fence?: HelperFenceTag, wakes?: true, long?: boolean): boolean {
    const spec = this.seats.get(id);
    this.beat(id);
    // `long`: the Data helper's RESULT, its answer to the Brain's own request, already held to `HELPER_BODY_MAX_CHARS`
    // by `bounded` (a read note's text rides it). It keeps its line
    // breaks (`resultLines` prints each line on its own, under the fence's line cut). Anything else, a Chat result
    // included, is one inbox line.
    const max = long ? HELPER_BODY_MAX_CHARS : INBOX_LINE_MAX_CHARS;
    const whole = long ? flatLines(report?.text) : flat(report?.text), text = whole.slice(0, max).trim(), kind = oneLine(report?.kind).replace(/[^a-z0-9_ -]/gi, '').slice(0, 24);
    if (!spec || !text || !kind) return false;
    if (whole.length > max) this.log({ evt: 'bus.report-cut', seat: id, kind, chars: whole.length, max }, 'A report was longer than one inbox line and was cut.');
    const key = typeof report.key === 'string' && report.key ? report.key.slice(0, 80) : undefined;
    const at = typeof report.at === 'number' && Number.isFinite(report.at) ? report.at : this.now();
    // The same seat and key: the newer report replaces the older, in the older one's place in line.
    const same = key === undefined ? -1 : this.waiting.findIndex((w) => w.seat === id && w.key === key);
    const item: Waiting = { seat: id, source: spec.source, kind, text, ...(key ? { key } : {}), at, n: ++this.seq, ...(fence ? { fence } : {}), ...(wakes ? { wakes } : {}) };
    if (key) this.fate(id, key, 'waiting');
    if (same >= 0) { this.waiting[same] = item; return true; }
    this.waiting.push(item);
    // Over the seat's cap: its oldest report falls off, and the next turn says how many did. A keyed report (a
    // summary that is replaced in place, a question that waits for a turn) outlasts the plain ones: the oldest
    // report with no key goes first, and the oldest of all only when every one has a key.
    const mine = this.waiting.filter((w) => w.seat === id);
    if (mine.length > INBOX_PER_SEAT_MAX) {
      const oldest = mine.find((w) => w.key === undefined) ?? mine[0]!;
      this.waiting = this.waiting.filter((w) => w !== oldest);
      if (oldest.key) this.fate(id, oldest.key, 'lost');
      const lost = (this.lost.get(id) ?? 0) + 1;
      this.lost.set(id, lost);
      this.log({ evt: 'bus.report-dropped', why: 'cap', seat: id, kind: oldest.kind, lost, cap: INBOX_PER_SEAT_MAX }, "A report fell off its seat's inbox cap; the next turn says how many.");
    }
    return true;
  }

  /** Does the report of `seat` with `key` still wait for a turn? A stale one does not: no turn would carry it. */
  pending(seat: string, key: string): boolean {
    const cutoff = this.now() - INBOX_MAX_AGE_MS;
    return this.waiting.some((w) => w.seat === seat && w.key === key && w.at >= cutoff);
  }

  /** Was the newest report of `seat` with `key` carried by an answered turn? Not when it fell off, went stale, or waits. */
  taken(seat: string, key: string): boolean { return this.fates.get(seat)?.get(key) === 'taken'; }

  private fate(seat: string, key: string, fate: Fate): void {
    const mine = this.fates.get(seat) ?? new Map<string, Fate>();
    mine.delete(key);
    mine.set(key, fate);
    if (mine.size > FATES_PER_SEAT_MAX) mine.delete(mine.keys().next().value!);
    this.fates.set(seat, mine);
  }

  /** How many reports are waiting (for a test and the readout). */
  get size(): number { return this.waiting.length; }

  /**
   * The reports for one turn: `streamer` turns get every seat's, any other turn only the public seats'. Lines go
   * round-robin by seat, oldest first within a seat, so one busy seat cannot crowd the others out of a turn's cap.
   * Stale reports are dropped here. `commit` (call it only when the turn was answered) takes those lines off the
   * inbox; without it they wait for the next turn. A helper's brief is not among `lines`: it comes back in `fenced`,
   * under the fence named for its sender, so the turn reads it there and nowhere else.
   */
  take(turn: 'streamer' | 'public'): { lines: string[]; fenced: FencedLines[]; commit: () => void } {
    const cutoff = this.now() - INBOX_MAX_AGE_MS;
    for (const w of this.waiting) if (w.at < cutoff && w.key) this.fate(w.seat, w.key, 'lost');
    for (const w of this.waiting) if (w.at < cutoff) this.log({ evt: 'bus.report-dropped', why: 'stale', seat: w.seat, kind: w.kind, ageMs: this.now() - w.at }, 'A report was too old to ride a turn and was dropped.');
    this.waiting = this.waiting.filter((w) => w.at >= cutoff);
    const open = this.waiting.filter((w) => !w.wakes && (turn === 'streamer' || PUBLIC_SOURCES.includes(w.source)));
    const bySeat = new Map<string, Waiting[]>();
    for (const w of open) bySeat.set(w.seat, [...(bySeat.get(w.seat) ?? []), w]);
    const picked: Waiting[] = [];
    for (let round = 0; picked.length < INBOX_TURN_MAX_LINES; round++) {
      const row = [...bySeat.values()].map((q) => q[round]).filter((w): w is Waiting => !!w);
      if (!row.length) break;
      picked.push(...row.slice(0, INBOX_TURN_MAX_LINES - picked.length));
    }
    picked.sort((a, b) => a.n - b.n);
    const seats = new Set(picked.map((w) => w.seat));
    const lostNow = [...this.lost].filter(([seat]) => seats.has(seat));
    // The text is one quoted string: nothing in it can start a line of its own or leave its quotes.
    const printed = (w: Waiting): string => `${w.source} ${w.seat} ${w.kind}: ${JSON.stringify(w.text)}`;
    const lines = [
      ...picked.filter((w) => !w.fence).map(printed),
      ...lostNow.map(([seat, n]) => `${seat}: and ${n} more before these, not shown`),
    ];
    const fenced: FencedLines[] = [];
    for (const w of picked) {
      if (!w.fence) continue;
      const block = fenced.find((f) => f.tag === w.fence) ?? fenced[fenced.push({ tag: w.fence, lines: [] }) - 1]!;
      block.lines.push(printed(w));
    }
    return {
      lines,
      fenced,
      commit: () => {
        const gone = new Set(picked);
        this.waiting = this.waiting.filter((w) => !gone.has(w));
        // Taken only when no newer report with that key replaced it while the turn ran: the newer one still waits.
        for (const w of picked) if (w.key && !this.waiting.some((x) => x.seat === w.seat && x.key === w.key)) this.fate(w.seat, w.key, 'taken');
        for (const [seat] of lostNow) this.lost.delete(seat);
      },
    };
  }
}

/**
 * THE GATE: who gets the next brain turn. One turn is in flight at a time. When it ends, the streamer's sentence goes
 * next if one waits (oldest first); else the seats take turns, round-robin from the seat after the one that went
 * last, each seat's own turns oldest first. So the streamer never waits behind a queue of reports, and a busy chat
 * cannot starve a game.
 */
export class TurnGate {
  private busy = false;
  private readonly queue: Array<{ who: string; start: () => void }> = [];
  private lastSeat: string | null = null;
  /** The seats in the order they first asked for a turn: the ring the round-robin walks. */
  private readonly ring: string[] = [];

  /** Run `turn` when its place comes up. `who`: `streamer`, or the id of the seat the turn is for. */
  async run<T>(who: string, turn: () => Promise<T>): Promise<T> {
    if (who !== STREAMER && !this.ring.includes(who)) this.ring.push(who);
    if (this.busy) await new Promise<void>((start) => this.queue.push({ who, start }));
    this.busy = true;
    if (who !== STREAMER) this.lastSeat = who;
    try {
      return await turn();
    } finally {
      this.busy = false;
      this.next();
    }
  }

  /** How many turns wait (for a test and the readout). */
  get waiting(): number { return this.queue.length; }

  private next(): void {
    if (!this.queue.length) return;
    let i = this.queue.findIndex((q) => q.who === STREAMER);
    // Round-robin: the next seat on the ring after the one that went last, that has a turn waiting.
    const from = this.lastSeat === null ? -1 : this.ring.indexOf(this.lastSeat);
    for (let k = 1; k <= this.ring.length && i < 0; k++) {
      const seat = this.ring[(from + k) % this.ring.length];
      i = this.queue.findIndex((q) => q.who === seat);
    }
    if (i < 0) i = 0;
    const [go] = this.queue.splice(i, 1);
    this.busy = true; // held for the turn that was just woken
    go!.start();
  }
}
