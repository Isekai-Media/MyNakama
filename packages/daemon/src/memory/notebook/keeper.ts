/**
 * The time note's keeper (§ D10): "remember something at six pm".
 *
 * - A TIME COMES FROM THE DOOR, OR FROM THE OWNER'S OWN HAND: `remind:` is honoured in a file whose frontmatter says
 *   `by: voice`. The voice's text can never forge frontmatter (`markdownSafe` folds its line breaks), an owner edit
 *   through the app keeps the door's time fields as they were and drops any it brings (`keepTimeFields`), and a time
 *   in a note's text schedules nothing (security, threat 20). A file placed BY HAND in the folder with `by: voice` and
 *   a `remind:` line IS scheduled and its text spoken (quoted): that is the same local trust as the accepted race (the
 *   owner of the machine can write the folder), not something the door signs (review finding 7).
 * - THE FILES ARE THE TRUTH: no second store. The keeper rescans the frontmatter after every write and at start, so a
 *   restart loses nothing. One 60-second tick reads the wall clock (it survives sleep, a clock change, and timers past
 *   24.8 days).
 * - BRINGING IT UP is one report on the companion's bus (`ReminderBus`: the
 *   seam is `post(report)`, resolving to whether the brain answered it). The gate gives it a brain turn after the
 *   streamer's sentence; that turn carries NO spoken-turn token, so it can read and write nothing here. At most one
 *   report per 5 minutes, each logged. Answered: `reminded:` is written. Unanswered: it rides once more, then `missed:`.
 * - QUIET HOURS DO NOT HOLD IT (ruling: a default the owner can overrule):
 *   the streamer asked for that time. Quiet hours hold only the companion's own unprompted lines. A reminder that lands
 *   during the BRB scene or while the streamer is talking waits for the next gap, and is never skipped: that wait is
 *   the bus gate's, which holds a `needs: 'reply'` report until it can give it a turn.
 * - NOT THERE AT THAT TIME: at most 12 h late it is brought up as late ("this was for 18:00"); later, it is marked
 *   `missed:` and shown in the Notebook page, never spoken.
 */
import { quoteLine } from './quote.js';
import type { NotebookStore } from './store.js';
import { noteWords } from './template.js';
import { localIso } from './time.js';
import type { NotebookLog } from './voice.js';

export interface ReminderReport { from: 'notebook'; kind: 'reminder'; needs: 'reply'; key: string; text: string; at: string }
/** The companion's bus, as the keeper needs it: post one report; it resolves when the gate's turn is over. */
export interface ReminderBus { post(report: ReminderReport): Promise<'answered' | 'unanswered'> }
export interface ReminderRow { path: string; remind: string; state: 'pending' | 'reminded' | 'missed' }

export const TICK_MS = 60_000;
const REMINDER_GAP_MS = 5 * 60_000;
const LATE_MAX_MS = 12 * 3_600_000;
/** Later than this past its minute, a reminder is worded as late. */
const LATE_WORDING_MS = 15 * 60_000;
const PENDING_MAX = 20;
const AHEAD_MAX_MS = 30 * 24 * 3_600_000;
const REMINDER_TEXT_MAX = 400;
const TIME_FIELDS = ['remind', 'reminded', 'missed', 'dismissed'] as const;

export interface Keeper {
  start(bus: ReminderBus): void;
  stop(): void;
  /** One look at the clock (the 60-second tick calls this). */
  tick(): Promise<void>;
  rescan(): Promise<void>;
  rows(): ReminderRow[];
  dismiss(path: string): Promise<void>;
  resolve(at: string, now: Date): { remind: string } | 'bad_time' | 'no_clock' | 'full';
}

interface Held { path: string; remind: Date; remindIso: string; state: 'pending' | 'reminded' | 'missed' | 'dismissed'; text: string }

const FRONT = /^---\n([\s\S]*?)\n---\n?/;
const field = (front: string, name: string): string | null => new RegExp(`^${name}: *(.+?)\\s*$`, 'm').exec(front)?.[1] ?? null;

/** An owner write keeps the door's time fields from the old file and drops any the new text brings. */
export function keepTimeFields(oldText: string | null, newText: string): string {
  const norm = newText.replace(/\r\n/g, '\n');
  const oldFront = oldText ? FRONT.exec(oldText.replace(/\r\n/g, '\n'))?.[1] ?? '' : '';
  const kept = oldFront.split('\n').filter((l) => TIME_FIELDS.some((f) => l.startsWith(`${f}:`)));
  if (kept.length > 0 && !/^by: *voice\s*$/m.test(oldFront)) kept.length = 0;
  const m = FRONT.exec(norm);
  const strip = (front: string) => front.split('\n').filter((l) => !TIME_FIELDS.some((f) => l.startsWith(`${f}:`)) && !(kept.length && l.startsWith('by:')));
  if (!m) return kept.length ? ['---', 'by: voice', ...kept, '---', norm].join('\n') : norm;
  const front = strip(m[1]!);
  const lines = kept.length ? [...front, 'by: voice', ...kept] : front;
  return `---\n${lines.join('\n')}\n---\n${norm.slice(m[0].length)}`;
}

const hhmm = (d: Date): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export function createKeeper(deps: { store: NotebookStore; clock: () => Date; log: NotebookLog }): Keeper {
  const held = new Map<string, Held>();
  const tries = new Map<string, number>();
  /** Brought up, but its mark could not be written: never brought up again this session. */
  const handled = new Set<string>();
  let bus: ReminderBus | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let lastFired = -Infinity;
  let ticking: Promise<void> | null = null;

  /** Add `name: value` to a file's frontmatter, in the store's queue. */
  const mark = async (path: string, name: 'reminded' | 'missed' | 'dismissed'): Promise<void> => {
    await deps.store.serial(async () => {
      const e = deps.store.get(path);
      if (!e || e.skipped) return;
      const text = (await deps.store.read(path)).replace(/\r\n/g, '\n');
      const m = FRONT.exec(text);
      if (!m) return;
      const next = `---\n${m[1]}\n${name}: ${localIso(deps.clock())}\n---\n${text.slice(m[0].length)}`;
      await deps.store.put(path, e.ext, next);
    });
    await rescan();
  };

  async function rescan(): Promise<void> {
    held.clear();
    for (const e of deps.store.list()) {
      if (e.skipped || e.ext !== 'md') continue;
      const text = (await deps.store.read(e.path).catch(() => '')).replace(/\r\n/g, '\n');
      const m = FRONT.exec(text);
      if (!m || !/^by: *voice\s*$/m.test(m[1]!)) continue;
      const remindIso = field(m[1]!, 'remind');
      const remind = remindIso ? new Date(remindIso) : null;
      if (!remindIso || !remind || Number.isNaN(remind.getTime())) continue;
      const state = field(m[1]!, 'dismissed') ? 'dismissed' : field(m[1]!, 'missed') ? 'missed' : field(m[1]!, 'reminded') ? 'reminded' : 'pending';
      held.set(e.path, { path: e.path, remind, remindIso, state, text: noteWords(text) });
    }
  }

  const pendingCount = (): number => [...held.values()].filter((h) => h.state === 'pending').length;

  async function bringUp(h: Held, now: Date): Promise<void> {
    if (!bus) return;
    lastFired = now.getTime();
    const late = now.getTime() - h.remind.getTime() > LATE_WORDING_MS;
    const words = quoteLine(h.text.slice(0, REMINDER_TEXT_MAX));
    const report: ReminderReport = {
      from: 'notebook', kind: 'reminder', needs: 'reply', key: `reminder:${h.path}`,
      text: `${words} (${late ? `this was for ${hhmm(h.remind)}` : `due ${hhmm(h.remind)}`})`, at: localIso(now),
    };
    deps.log.info({ event: 'notebook.reminder', path: h.path, late }, 'a reminder brought up');
    const outcome = await bus.post(report).catch(() => 'unanswered' as const);
    // A mark that fails (the disk) must not leave the note pending, brought up every 5 minutes: it is held as handled
    // for this session and logged; the next start reads the file again (review finding 5).
    const settle = async (as: 'reminded' | 'missed'): Promise<void> => {
      await mark(h.path, as).catch((err: unknown) => {
        handled.add(h.path);
        deps.log.warn({ event: 'notebook.reminder', path: h.path, outcome: `${as}_not_written`, err: String(err) }, 'a reminder could not be marked');
      });
    };
    if (outcome === 'answered') { tries.delete(h.path); await settle('reminded'); return; }
    const n = (tries.get(h.path) ?? 0) + 1;
    tries.set(h.path, n);
    if (n >= 2) { tries.delete(h.path); await settle('missed'); }
  }

  async function tickOnce(): Promise<void> {
    const now = deps.clock();
    const due = [...held.values()].filter((h) => h.state === 'pending' && !handled.has(h.path) && h.remind.getTime() <= now.getTime())
      .sort((a, b) => a.remind.getTime() - b.remind.getTime() || a.path.localeCompare(b.path));
    for (const h of due.filter((d) => now.getTime() - d.remind.getTime() > LATE_MAX_MS)) {
      deps.log.info({ event: 'notebook.reminder', path: h.path, outcome: 'missed' }, 'a reminder too late to speak');
      await mark(h.path, 'missed').catch(() => { handled.add(h.path); });
    }
    const next = due.find((d) => now.getTime() - d.remind.getTime() <= LATE_MAX_MS);
    if (next && bus && now.getTime() - lastFired >= REMINDER_GAP_MS) await bringUp(next, now);
  }

  return {
    start(b) {
      bus = b;
      timer ??= setInterval(() => { void this.tick(); }, TICK_MS);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      bus = null;
    },
    tick() {
      ticking ??= tickOnce().catch((err: unknown) => {
        deps.log.warn({ event: 'notebook.reminder', err: String(err) }, 'the reminder tick failed');
      }).finally(() => { ticking = null; });
      return ticking;
    },
    rescan,
    rows: () => [...held.values()].filter((h) => h.state !== 'dismissed')
      .sort((a, b) => a.remind.getTime() - b.remind.getTime())
      .map(({ path, remindIso, state }) => ({ path, remind: remindIso, state: state as ReminderRow['state'] })),
    async dismiss(path) {
      if (!held.has(path)) throw Object.assign(new Error('no such reminder'), { why: 'no_such_note' });
      await mark(path, 'dismissed');
    },
    resolve(at, now) {
      const m = /^(?:(\d{4})-(\d{2})-(\d{2}) )?(\d{1,2}):(\d{2})$/.exec(at);
      if (!m) return 'bad_time';
      const [h, mi] = [Number(m[4]), Number(m[5])];
      if (h > 23 || mi > 59) return 'bad_time';
      let when: Date;
      if (m[1]) {
        const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
        when = new Date(y, mo - 1, d, h, mi);
        if (when.getFullYear() !== y || when.getMonth() !== mo - 1 || when.getDate() !== d) return 'bad_time';
      } else {
        when = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, mi);
        if (when.getTime() <= now.getTime()) when = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, h, mi);
      }
      if (when.getTime() <= now.getTime() || when.getTime() - now.getTime() > AHEAD_MAX_MS) return 'bad_time';
      if (pendingCount() >= PENDING_MAX) return 'full';
      return { remind: localIso(when) };
    },
  };
}
