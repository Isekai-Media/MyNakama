/**
 * Nakama's day, by rules and the user's own words (no model, no voice):
 * - the morning hello: the first input after a night away queues `wake` → `stretch` and shows a
 *   greeting by the name the user gave the egg (`memory/first-meeting.md`), once a day;
 * - the welcome back: back after an hour or two in the day, a short `look_around` with no words;
 * - the bedtime settle: quiet hours beginning queue `settle` → `sleep` (a good-night line first when
 *   the user is still at the desk); ending, a gentle `wake`.
 * The scripts go to the choreographer's store; the greeting goes out through the companion's
 * thought bubble (the `think` avatar command).
 */
import type { CmdThink } from '../../avatar/types.js';
import type { NakamaProfile } from '../../settings/profile.js';
import { SCRIPT_VERSION, type BehaviourScript, type BehaviourStep, type ScriptStore } from './choreography.js';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** Away this long (5 hours or more, across the small hours) makes the next input a morning. */
export const MORNING_IDLE_MS = 5 * HOUR_MS;
/** The input that counts as "back": the user touched something within the last couple of minutes. */
const BACK_IDLE_MS = 2 * MINUTE_MS;
/** The small hours: an absence that covers any of these is a night. */
const NIGHT_FROM_HOUR = 1;
const NIGHT_TO_HOUR = 5;
const NIGHT_STEP_MS = 30 * MINUTE_MS;
const NAME_MAX = 40;
/** The welcome back: an absence this long, in the day. */
const WELCOME_MIN_MS = HOUR_MS;
const WELCOME_MAX_MS = 3 * HOUR_MS;
/** Good night only to someone who touched the desk this recently. */
const GOOD_NIGHT_ACTIVE_MS = 5 * MINUTE_MS;
/** How long the greeting stays in the thought bubble. */
export const GREETING_SHOW_MS = 7000;
const HOLD_SECONDS = 8;

const WITH_NAME = ['Good morning, {name}!', 'Morning, {name}! Did you sleep well?', 'There you are, {name}. Good morning!'];
const WITHOUT_NAME = ['Good morning!', 'Morning! Did you sleep well?', 'There you are. Good morning!'];
const NIGHT_WITH_NAME = ["I'm off to sleep, {name}. Good night!", 'Good night, {name}. See you tomorrow!', 'Sleepy time. Good night, {name}!'];
const NIGHT_WITHOUT_NAME = ["I'm off to sleep. Good night!", 'Good night. See you tomorrow!', 'Sleepy time. Good night!'];

/** Say good morning: unset, the profile decides (on at a desk, off on a stream). */
export function goodMorningOn(setting: boolean | null | undefined, profile: NakamaProfile | null | undefined): boolean {
  return setting ?? profile !== 'streamer';
}

/** Go to sleep in quiet hours: unset, on. */
export function bedtimeOn(setting: boolean | null | undefined): boolean {
  return setting ?? true;
}

/** Show a line in the companion's thought bubble (the `think` command), then close it. */
export function showInBubble(send: (cmd: CmdThink) => void, text: string, showMs = GREETING_SHOW_MS): void {
  send({ v: 1, cmd: 'think', on: true, text });
  setTimeout(() => send({ v: 1, cmd: 'think', on: false }), showMs).unref?.();
}

/** The name from the latest first meeting ("What should I call you?"), or null. */
export function nameFromFirstMeeting(text: string): string | null {
  const matches = [...text.matchAll(/\*\*[^*\n]*call you\?\*\*\n> ([^\n]+)/g)];
  const last = matches.at(-1)?.[1]?.trim();
  return last ? last.slice(0, NAME_MAX) : null;
}

const dayNumber = (d: Date) => Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / (24 * HOUR_MS));
const localDay = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

const byDay = (withName: readonly string[], without: readonly string[], name: string | null, at: Date) => {
  const set = name ? withName : without;
  return set[dayNumber(at) % set.length]!.replace('{name}', name ?? '');
};

/** A greeting from a small set, chosen by the day (so it varies, and stays put within a day). */
export function greeting(name: string | null, at: Date): string {
  return byDay(WITH_NAME, WITHOUT_NAME, name, at);
}

/** The good-night line, the same way. */
export function goodNightLine(name: string | null, at: Date): string {
  return byDay(NIGHT_WITH_NAME, NIGHT_WITHOUT_NAME, name, at);
}

/** Does this absence cover the small hours? */
export function spansNight(from: number, to: number): boolean {
  for (let t = from; t <= to; t += NIGHT_STEP_MS) {
    const h = new Date(t).getHours();
    if (h >= NIGHT_FROM_HOUR && h < NIGHT_TO_HOUR) return true;
  }
  return false;
}

const pad = (n: number) => String(n).padStart(2, '0');
function script(kind: string, at: number, steps: BehaviourStep[]): BehaviourScript {
  const d = new Date(at);
  const id = `${kind}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  return { version: SCRIPT_VERSION, id, createdAt: d.toISOString(), source: 'rules', steps };
}

interface MorningHelloDeps {
  scripts: Pick<ScriptStore, 'save'>;
  /** Settings → Companion → Say good morning (unset: on at a desk, off on a stream). */
  enabled: () => boolean;
  quiet: () => boolean;
  /** The name from the first meeting (read when needed). */
  readName: () => Promise<string | null>;
  /** The thought bubble. */
  say: (text: string) => void;
}

/** The time between the last input before an absence and the first one after it. */
interface Absence {
  from: number;
  to: number;
}

/** The user's last input, from the shell's idle samples (about once a minute). */
export class InputClock {
  private last: number | null = null;

  /** One sample; the absence it closes when the user is back now, else null. */
  sample(at: number, idleMs: number): Absence | null {
    const input = at - idleMs;
    const previous = this.last;
    this.last = previous === null ? input : Math.max(previous, input);
    if (previous === null || idleMs > BACK_IDLE_MS || input <= previous) return null;
    return { from: previous, to: input };
  }

  lastInput(): number | null {
    return this.last;
  }
}

/** Something the companion does when the user comes back; true when it acted. */
interface ReturnListener {
  readonly kind: string;
  onReturn(absence: Absence, at: number): Promise<boolean>;
}

/** Feeds each return to the listeners in order; the first that acts wins (never two at once). */
export class ReturnWatcher {
  constructor(private readonly clock: InputClock, private readonly listeners: readonly ReturnListener[]) {}

  async sample(at: number, idleMs: number): Promise<string | null> {
    const absence = this.clock.sample(at, idleMs);
    if (!absence) return null;
    for (const listener of this.listeners) if (await listener.onReturn(absence, at)) return listener.kind;
    return null;
  }
}

export class MorningHello implements ReturnListener {
  readonly kind = 'morning';
  private greetedDay: string | null = null;

  constructor(private readonly deps: MorningHelloDeps) {}

  async onReturn({ from, to }: Absence, at: number): Promise<boolean> {
    if (to - from < MORNING_IDLE_MS || !spansNight(from, to)) return false;
    if (!this.deps.enabled() || this.deps.quiet() || this.greetedDay === localDay(at)) return false;
    this.greetedDay = localDay(at);
    await this.deps.scripts.save(script('morning', at, [
      { atSeconds: 0, mood: 'bright', intent: 'wake', holdSeconds: HOLD_SECONDS },
      { atSeconds: HOLD_SECONDS, mood: 'bright', intent: 'stretch', holdSeconds: HOLD_SECONDS },
    ]));
    this.deps.say(greeting(await this.deps.readName().catch(() => null), new Date(at)));
    return true;
  }
}

interface WelcomeBackDeps {
  scripts: Pick<ScriptStore, 'save'>;
  /** Rides the good-morning switch: the same habit of noticing the user come back. */
  enabled: () => boolean;
  quiet: () => boolean;
}

/** Back after an hour or two in the day: a short look around, no words. */
export class WelcomeBack implements ReturnListener {
  readonly kind = 'welcome';

  constructor(private readonly deps: WelcomeBackDeps) {}

  async onReturn({ from, to }: Absence, at: number): Promise<boolean> {
    const gap = to - from;
    if (gap < WELCOME_MIN_MS || gap > WELCOME_MAX_MS || spansNight(from, to)) return false;
    if (!this.deps.enabled() || this.deps.quiet()) return false;
    await this.deps.scripts.save(script('welcome', at, [{ atSeconds: 0, mood: 'bright', intent: 'look_around', holdSeconds: HOLD_SECONDS }]));
    return true;
  }
}

interface BedtimeDeps {
  scripts: Pick<ScriptStore, 'save'>;
  /** Settings → Companion → Go to sleep in quiet hours (unset: on). */
  enabled: () => boolean;
  quiet: () => boolean;
  /** For the good-night line: the last input, the name, and the bubble (it must speak while quiet). */
  lastInput?: () => number | null;
  readName?: () => Promise<string | null>;
  say?: (text: string) => void;
}

/** Watches quiet hours begin and end (a minute tick) and queues the settle or the wake. */
export class Bedtime {
  private wasQuiet: boolean | null = null;

  constructor(private readonly deps: BedtimeDeps) {}

  async tick(at: number): Promise<'sleep' | 'wake' | null> {
    const quiet = this.deps.quiet();
    const was = this.wasQuiet;
    this.wasQuiet = quiet;
    if (was === null || was === quiet || !this.deps.enabled()) return null;
    if (quiet) {
      await this.sayGoodNight(at);
      await this.deps.scripts.save(script('bedtime', at, [
        { atSeconds: 0, mood: 'sleepy', intent: 'settle', holdSeconds: HOLD_SECONDS * 2 },
        { atSeconds: HOLD_SECONDS * 2, mood: 'sleepy', intent: 'sleep', holdSeconds: 600 },
      ]));
      return 'sleep';
    }
    await this.deps.scripts.save(script('wake', at, [{ atSeconds: 0, mood: 'calm', intent: 'wake', holdSeconds: HOLD_SECONDS }]));
    return 'wake';
  }

  private async sayGoodNight(at: number): Promise<void> {
    const { lastInput, readName, say } = this.deps;
    const last = lastInput?.();
    if (!say || last == null || at - last > GOOD_NIGHT_ACTIVE_MS) return;
    say(goodNightLine((await readName?.().catch(() => null)) ?? null, new Date(at)));
  }
}
