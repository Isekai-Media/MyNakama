/**
 * The door's voice side (§ D2, § D3): the four entries, checked by the daemon in this order, never by the
 * model. 1 the token, 2 the turn's budget, 3 the keep-cue (writes), 4 the words are the streamer's (writes), 5 a time
 * note's cue and bounds, 6 the name, 7 the caps and the rate; then ask before keeping (D3.9) or the write.
 * No entry replaces or deletes. Each call is logged as one `notebook.<entry>` event: the outcome and the path, never
 * the words.
 */
import { markdownSafe } from '../knowledge/markdownSafe.js';
import { hasKeepCue, hasTimeCue, isStreamersWords, namesAPerson, refusesKeep, saidYes } from './checks.js';
import { atText, type NotebookDoor, type NotebookRefusal, type NotebookResult } from './door.js';
import { foldNotePath } from './names.js';
import { COMPANIONS_FOLDER } from './seed.js';
import { FILE_MAX_BYTES, refusalOf, type NotebookStore } from './store.js';
import { renderNote, type NoteDraft } from './template.js';
import { localIso, localMinute, noteStamp } from './time.js';
import { READS_PER_TURN, registerSettler, turnState, WRITES_PER_TURN, type SpokenTurn, type TurnState } from './token.js';

/** The book's cut (`SKILL_WORDS_MAX_CHARS`); a longer argument is refused, not cut, here. */
const WORDS_MAX = 200;
const SAID_MAX = 200;
const WRITES_PER_HOUR = 30;
const PENDING_TTL_MS = 60_000;
/**
 * The carried cue: a write whose own sentence holds no keep-word still has its cue when
 * one of the streamer's spoken turns minted this recently had one ("add to note", then the list dictated a turn
 * later). 120 s is the spoken token's own life, two or three turns of talk. Only minted transcripts set it (the
 * settler below), so chat, an alert, a reminder or the companion's own reply never can; a carried cue always asks.
 */
export const CUE_CARRY_MS = 120_000;
const READ_ANSWER_MAX = 2_000;
const LIST_ANSWER_MAX = 40;
const HOUR_MS = 3_600_000;
const NOTES_FOLDER = 'notes';
const REMINDERS_FOLDER = 'reminders';

export interface NotebookLog {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/** The time note's side (`keeper.ts`): resolve a parsed `at`, and count what is pending. */
interface TimeSide {
  resolve(at: string, now: Date): { remind: string } | 'bad_time' | 'no_clock' | 'full';
}

interface VoiceDeps {
  store: NotebookStore;
  clock: () => Date;
  log: NotebookLog;
  ask: () => boolean;
  knownNames: () => Iterable<string>;
  time: TimeSide;
  /** After a write lands: the block's cache and the keeper's rescan. */
  changed: () => Promise<void>;
}

interface Parsed { at?: string; path?: string; text: string }

/** `[at HH:MM | at YYYY-MM-DD HH:MM] [[<path>]] <text>`: brackets are outside the name charset, so a path can never be
 *  read out of the text. */
const AT = /^at\s+((?:\d{4}-\d{2}-\d{2}\s+)?\d{1,2}:\d{2})\s+/i;
const BRACKET = /^\[([^\]\n]*)\]\s*/;
function parse(words: string, withTime: boolean): Parsed {
  let rest = words.trim();
  let at: string | undefined;
  if (withTime) {
    const m = AT.exec(rest);
    if (m) { at = m[1]!.replace(/\s+/g, ' '); rest = rest.slice(m[0].length); }
  }
  const b = BRACKET.exec(rest);
  const path = b ? b[1]! : undefined;
  if (b) rest = rest.slice(b[0].length);
  return { ...(at ? { at } : {}), ...(path !== undefined ? { path } : {}), text: rest.trim() };
}

type Entry = 'remember' | 'add_to_note';
/** AMENDMENT 3: the two entries that change a note that exists; always asked first. */
type Change = 'update_note' | 'delete_note';
/** The notebook's two seeded pages: never updated or deleted from a spoken turn (only from the Notebook page). */
const NOTEBOOK_PROTECTED = new Set(['about-user', 'about-companion']);
/** Whose words a note carries: the streamer's (`voice`), or the companion's own spoken suggestion (`companion`). */
type By = 'voice' | 'companion';

interface Pending {
  entry: Entry | Change;
  path: string;
  text: string;
  said: string;
  by: By;
  remind?: string;
  at: number;
}

const no = (why: NotebookRefusal): NotebookResult => ({ ok: false, why });
const saidOf = (transcript: string): string => JSON.stringify(markdownSafe(transcript).trim().slice(0, SAID_MAX));
const stripFront = (text: string): string => text.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n?/, '');

export class VoiceDoor implements NotebookDoor {
  private pending: Pending | null = null;
  /** What the newest mint's yes kept: the same row called again on that yes turn answers kept, never asks again. */
  private justKept: { path: string; text: string } | null = null;
  /** When a minted spoken turn last held each entry's keep-cue (the carried cue). */
  private cueAt: Record<Entry, number> = { remember: -Infinity, add_to_note: -Infinity };
  private writes: number[] = [];
  private readonly unregister: () => void;

  constructor(private readonly deps: VoiceDeps) {
    this.unregister = registerSettler((t) => this.settle(t));
  }

  dispose(): void { this.unregister(); this.pending = null; }

  async remember(turn: SpokenTurn, words: string, reply?: string): Promise<NotebookResult> {
    return this.logged('remember', () => this.write('remember', turn, words, reply));
  }
  async addToNote(turn: SpokenTurn, words: string, reply?: string): Promise<NotebookResult> {
    return this.logged('add_to_note', () => this.write('add_to_note', turn, words, reply));
  }
  async readNote(turn: SpokenTurn, words: string): Promise<NotebookResult> {
    return this.logged('read_note', () => this.read(turn, words));
  }
  async listNotes(turn: SpokenTurn, words: string): Promise<NotebookResult> {
    return this.logged('list_notes', () => this.list(turn, words));
  }
  async updateNote(turn: SpokenTurn, words: string, reply?: string): Promise<NotebookResult> {
    void reply; // an update is always asked first: whose words they are changes nothing
    return this.logged('update_note', () => this.change('update_note', turn, words));
  }
  async deleteNote(turn: SpokenTurn, words: string): Promise<NotebookResult> {
    return this.logged('delete_note', () => this.change('delete_note', turn, words));
  }

  /**
   * AMENDMENT 3: an update (`[folder/name] TEXT`) or a delete (`folder/name`) of a note that exists. Never done here:
   * it waits, like a keep, for the streamer's next spoken yes (`settle`), and a newer ask replaces it. A seeded page
   * and the companions' folder are refused. One write per turn, like the other entries.
   */
  private async change(entry: Change, turn: SpokenTurn, words: unknown): Promise<NotebookResult> {
    const state = turnState(turn);
    if (!state) return no('not_spoken_turn');
    if (state.wrote >= WRITES_PER_TURN) return no('turn_spent');
    if (typeof words !== 'string') return no('empty');
    if (words.length > WORDS_MAX) return no('too_long');
    if (refusesKeep(state.transcript)) return no('no_cue');
    const p = entry === 'update_note' ? parse(words, false) : { path: words.trim().replace(/^\[|\]$/g, ''), text: '' };
    const path = p.path === undefined ? null : foldNotePath(p.path);
    if (path === null) return no('bad_name');
    if (NOTEBOOK_PROTECTED.has(path) || path === COMPANIONS_FOLDER || path.startsWith(`${COMPANIONS_FOLDER}/`)) return no('protected');
    const e = this.deps.store.get(path);
    if (!e) return no('no_such_note');
    if (e.skipped) return no('bad_name');
    const text = entry === 'update_note' ? markdownSafe(p.text).trim() : '';
    if (entry === 'update_note' && !text) return no('empty');
    const now = this.deps.clock();
    const pending: Pending = { entry, path, text, said: saidOf(state.transcript), by: isStreamersWords(text, state.transcript) ? 'voice' : 'companion', at: now.getTime() };
    const cap = this.capsFor(pending);
    if (cap) return no(cap);
    state.wrote += 1;
    this.pending = pending;
    return { ok: true, entry, path, asked: text };
  }

  private async logged(entry: string, run: () => Promise<NotebookResult>): Promise<NotebookResult> {
    const r = await run().catch((err: unknown) => no(refusalOf(err)));
    const path = r.ok ? ('path' in r ? r.path : r.folder) : undefined;
    const outcome = r.ok ? ('asked' in r ? 'asked' : 'kept' in r ? 'kept' : 'read') : r.why;
    this.deps.log.info({ event: `notebook.${entry}`, outcome, ...(path !== undefined ? { path } : {}) }, 'notebook entry');
    return r;
  }

  // ---- writes ----

  /**
   * THE THREE SOURCES (the provenance rule), told apart by where the door gets each text, never by what it says:
   * the streamer's voice is the token's transcript (and the carried cue, set only at mint from those transcripts); the
   * companion's own turn is `reply`, the text the conversation service spoke aloud before the row; chat has no way in
   * (no chat turn mints a token, and the bus calls a seat only from the streamer's voice). A note resting on `reply` or
   * on a carried cue is always asked first, and is kept only by the streamer's next spoken yes.
   * Since 2026-11-21 the keep-cue is retired and words that are not the streamer's own are asked
   * first, never refused: see RETIRED below.
   */
  private async write(entry: Entry, turn: SpokenTurn, words: unknown, reply?: unknown): Promise<NotebookResult> {
    const state = turnState(turn);
    if (!state) return no('not_spoken_turn');
    if (state.wrote >= WRITES_PER_TURN) return no('turn_spent');
    const now = this.deps.clock();
    if (typeof words !== 'string') return no('empty');
    // "do not jot this down": the one word check that still refuses (the keep-cue is no longer required, see below).
    if (refusesKeep(state.transcript)) return no('no_cue');
    // No keep-word of his own: the note is not refused, it is asked first, and kept only on his spoken yes.
    const unasked = !hasKeepCue(state.transcript, entry);
    const p = parse(words.slice(0, WORDS_MAX + 1), entry === 'remember');
    const text = markdownSafe(p.text).trim();
    // The yes turn: the row the yes just kept, called again, is that keep (the walk's re-call), not a second ask.
    const k = this.justKept;
    if (k && text && state.settled?.startsWith('kept:') && (k.text === text || (p.path !== undefined && foldNotePath(p.path) === k.path))) {
      return { ok: true, entry, path: k.path, kept: k.text };
    }
    if (words.length > WORDS_MAX) return no('too_long');
    if (!text) return no('empty');
    // RETIRED (after a live test): two refusals turned his own spoken note away. A missing
    // keep-word no longer refuses ("start a folder games and a file game-idea" holds none): it asks first (above), and a
    // negated one still refuses. Words that are not the streamer's own (the Brain's wording, or what it read aloud)
    // are no longer refused: they are the companion's (`by: companion`), always asked first, and kept only on the
    // streamer's next spoken yes, so nothing from chat is ever kept on its own. A time note stays the streamer's own.
    void reply; // whose words they are is told by the transcript alone; a reply never makes a note the streamer's
    const by: By = isStreamersWords(text, state.transcript) ? 'voice' : 'companion';
    if (p.at !== undefined && by !== 'voice') return no('not_in_transcript');
    let remind: string | undefined;
    if (p.at !== undefined) {
      if (!hasTimeCue(state.transcript, p.at)) return no('no_time_cue');
      const r = this.deps.time.resolve(p.at, now);
      if (typeof r === 'string') return no(r);
      remind = r.remind;
    }
    let path: string;
    if (entry === 'remember') {
      if (p.path !== undefined) {
        const folded = foldNotePath(p.path);
        if (folded === null) return no('bad_name');
        if (this.deps.store.get(folded)) return no('exists');
        path = folded;
      } else {
        path = this.freeStamp(remind ? REMINDERS_FOLDER : NOTES_FOLDER, now);
      }
    } else {
      const folded = p.path === undefined ? null : foldNotePath(p.path);
      if (folded === null) return no('bad_name');
      const e = this.deps.store.get(folded);
      if (!e) return no('no_such_note');
      if (e.skipped) return no('bad_name');
      path = folded;
    }
    const pending: Pending = { entry, path, text, said: saidOf(state.transcript), by, ...(remind ? { remind } : {}), at: now.getTime() };
    const cap = this.capsFor(pending);
    if (cap) return no(cap);
    state.wrote += 1;
    // Asked first for the companion's words, by the streamer's own setting (ask before keeping), for a named path (the
    // security floor), a time, or a named person.
    // HIS OWN ADD: an added line
    // loses nothing he wrote, so an add_to_note on his own mic turn (the token: only his mic mints one, whatever its
    // words say) that his own sentence asked for is kept at once, named note or not, his words or the Brain's wording,
    // whatever the setting; the turn says aloud what it added and where (`brain/notebookSeat.ts`). An add his sentence
    // did not ask for (a cue carried by chat or the Brain) and a line that names a person still ask.
    const ownAdd = entry === 'add_to_note' && !unasked;
    const ask = unasked || remind !== undefined || namesAPerson(text, this.deps.knownNames())
      || (!ownAdd && (by === 'companion' || this.deps.ask() || p.path !== undefined));
    if (ask) {
      this.pending = pending; // a newer keep replaces an older one
      return { ok: true, entry, path, asked: text, ...(remind ? { remind } : {}) };
    }
    await this.keep(pending);
    return { ok: true, entry, path, kept: text, ...(remind ? { remind } : {}) };
  }

  /** `notes/2026-11-14 1803`, then ` 2`, ` 3`, … when that minute already holds a note. */
  private freeStamp(folder: string, now: Date): string {
    const stem = `${folder}/${noteStamp(now)}`;
    let path = stem;
    for (let n = 2; this.deps.store.get(path) || this.pending?.path === path; n++) path = `${stem} ${n}`;
    return path;
  }

  /** Checks 6 and 7 again, against the listing as it is now: the reason, or null when the keep may go ahead. */
  private capsFor(p: Pending): NotebookRefusal | null {
    const store = this.deps.store;
    const e = store.get(p.path);
    if (p.entry === 'update_note' || p.entry === 'delete_note') {
      if (!e || e.skipped) return e ? 'bad_name' : 'no_such_note';
      if (p.entry === 'update_note' && Buffer.byteLength(p.text, 'utf8') + 512 > FILE_MAX_BYTES) return 'full';
      const ago = this.deps.clock().getTime() - HOUR_MS;
      this.writes = this.writes.filter((t) => t > ago);
      return this.writes.length >= WRITES_PER_HOUR ? 'rate' : null;
    }
    if (p.entry === 'remember' && e) return 'exists';
    if (p.entry === 'add_to_note' && (!e || e.skipped)) return e ? 'bad_name' : 'no_such_note';
    const bytes = p.entry === 'remember' ? Buffer.byteLength(this.noteText(p), 'utf8') : (e?.bytes ?? 0) + Buffer.byteLength(this.lineText(p), 'utf8') + 1;
    if (bytes > FILE_MAX_BYTES || !store.capsAllow(p.path, bytes)) return 'full';
    const hourAgo = this.deps.clock().getTime() - HOUR_MS;
    this.writes = this.writes.filter((t) => t > hourAgo);
    if (this.writes.length >= WRITES_PER_HOUR) return 'rate';
    return null;
  }

  /** The note as the template takes it (`template.ts`); the store renders it (`putNote`). */
  private noteDraft(p: Pending): NoteDraft {
    const front = ['---', 'type: notebook-note', `created: ${localIso(new Date(p.at))}`, `by: ${p.by}`, ...(p.remind ? [`remind: ${p.remind}`] : []), '---', ''].join('\n');
    return { front, path: p.path, text: p.text, said: p.said };
  }

  private noteText(p: Pending): string {
    return renderNote(this.noteDraft(p));
  }

  private lineText(p: Pending): string {
    return `- ${localMinute(new Date(p.at))} (${p.by}): ${p.text}\n  said: ${p.said}\n`;
  }

  /** The write itself, in the store's queue; the append reads the file inside the queue, so two never race. */
  private keep(p: Pending): Promise<void> {
    this.writes.push(this.deps.clock().getTime());
    const store = this.deps.store;
    return store.serial(async () => {
      if (p.entry === 'delete_note') {
        await store.deleteFile(p.path);
        if (store.state().active === p.path) await store.setState({ active: null });
      } else if (p.entry === 'update_note') {
        const e = store.get(p.path);
        if (!e || e.skipped) throw new Error('the note went away');
        const old = await store.read(p.path);
        // The note's own header stays; its text is replaced, with the yes it was changed on. A markdown note is
        // written in the template (its own title kept); a hand .txt keeps its plain shape.
        const front = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(old.replace(/\r\n/g, '\n'))?.[0] ?? '';
        const changed = `${localMinute(new Date(p.at))} (${p.by})`;
        if (e.ext === 'md') await store.putNote(p.path, e.ext, { front, path: p.path, text: p.text, said: p.said, old, changed });
        else await store.put(p.path, e.ext, `${front}${p.text}\n\nchanged: ${changed}\nsaid: ${p.said}\n`);
      } else if (p.entry === 'remember') {
        await store.putNote(p.path, 'md', this.noteDraft(p));
      } else {
        const e = store.get(p.path);
        if (!e || e.skipped) throw new Error('the note went away');
        await store.addEntry(p.path, this.lineText(p));
      }
      await this.deps.changed();
    });
  }

  /**
   * Called when a new spoken turn is minted, with the daemon's own transcript of the streamer's mic (nothing else mints):
   * it notes that turn's keep-cues (the carried cue), then a yes keeps what waited and anything else drops it. A note on
   * the companion's words records the yes it was kept on as its `said:`.
   */
  private settle(transcript: string): string | null {
    const at = this.deps.clock().getTime();
    for (const entry of ['remember', 'add_to_note'] as const) if (hasKeepCue(transcript, entry)) this.cueAt[entry] = at;
    this.justKept = null;
    const p = this.pending;
    if (!p) return null;
    this.pending = null;
    if (this.deps.clock().getTime() - p.at > PENDING_TTL_MS || !saidYes(transcript)) return 'not kept: no yes';
    const cap = this.capsFor(p);
    if (cap) return `not kept: ${cap.replace(/_/g, ' ')}`;
    if (p.by === 'companion' || p.entry === 'update_note' || p.entry === 'delete_note') p.said = saidOf(transcript);
    if (p.entry === 'update_note' || p.entry === 'delete_note') {
      this.keep(p).catch((err: unknown) => {
        this.deps.log.warn({ event: 'notebook.settle', outcome: refusalOf(err), path: p.path }, 'a change that had its yes failed to write');
      });
      return `${p.entry === 'delete_note' ? 'deleted' : 'changed'}: ${p.path}`;
    }
    this.justKept = { path: p.path, text: p.text };
    this.keep(p).catch((err: unknown) => {
      this.deps.log.warn({ event: 'notebook.settle', outcome: refusalOf(err), path: p.path }, 'a keep that had its yes failed to write');
    });
    return `kept: ${p.path}${p.remind ? ` at ${atText(p.remind)}` : ''}`;
  }

  // ---- reads ----

  private spendRead(turn: SpokenTurn): TurnState | NotebookRefusal {
    const state = turnState(turn);
    if (!state) return 'not_spoken_turn';
    if (state.reads >= READS_PER_TURN) return 'reads_spent';
    state.reads += 1;
    return state;
  }

  private async read(turn: SpokenTurn, words: unknown): Promise<NotebookResult> {
    const s = this.spendRead(turn);
    if (typeof s === 'string') return no(s);
    const path = foldNotePath(typeof words === 'string' ? words.trim() : words);
    if (path === null) return no('bad_name');
    const e = this.deps.store.get(path);
    if (!e || e.skipped) return no('no_such_note');
    const body = stripFront(await this.deps.store.read(path)).trimEnd();
    if (body.length <= READ_ANSWER_MAX) return { ok: true, entry: 'read_note', path, text: body, cut: false };
    const end = body.lastIndexOf('\n', READ_ANSWER_MAX);
    const kept = body.slice(0, end > 0 ? end : READ_ANSWER_MAX);
    return { ok: true, entry: 'read_note', path, text: `${kept}\n(${body.length - kept.length} more characters, in the Notebook page)`, cut: true };
  }

  private async list(turn: SpokenTurn, words: unknown): Promise<NotebookResult> {
    const s = this.spendRead(turn);
    if (typeof s === 'string') return no(s);
    const folder = foldNotePath(typeof words === 'string' ? words.trim() : words, { folder: true });
    if (folder === null) return no('bad_name');
    const store = this.deps.store;
    if (!store.hasFolder(folder)) return no('no_such_note');
    const prefix = folder ? `${folder}/` : '';
    const direct = (p: string) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/');
    const files = store.list().filter((e) => !e.skipped && direct(e.path))
      .map((e) => ({ path: e.path, kind: 'file' as const, bytes: e.bytes, updated: localIso(new Date(e.updated)), at: e.updated }));
    const folders = store.folderList().filter(direct).map((p) => ({ path: p, kind: 'folder' as const, at: Infinity }));
    const all = [...folders, ...files].sort((a, b) => b.at - a.at || a.path.localeCompare(b.path));
    const items = all.slice(0, LIST_ANSWER_MAX).map(({ at: _at, ...item }) => item);
    return { ok: true, entry: 'list_notes', folder, items, more: all.length - items.length };
  }
}
