import { NO_BRAIN_LINE, OUTCOME_LINES } from '../talkBox/TalkBoxPage.tsx';
import type { SendOutcome } from '../talkBox/talkShell.ts';
import { quickMenuRows, type MenuRow } from './rows.ts';

/**
 * The quick menu's state. A button sends its sentence through the shell (`presenter_menu_send`), the same typed
 * send the talk box uses. This module holds no token and does not talk to the daemon itself.
 */

export interface MenuFacts {
  /** Onboarding says no Brain is chosen. */
  noBrain: boolean;
  /** The shell holds a token and can post. False when this launch cannot send. */
  canSend: boolean;
  /** The can-send ask itself failed. */
  unread: boolean;
  /** The companion package, raw, or null when it could not be read. */
  manifest: unknown;
}

export interface MenuShell {
  send(text: string): Promise<SendOutcome>;
  canSend(): Promise<boolean>;
}

export interface MenuSnap {
  open: boolean;
  x: number;
  y: number;
  line: string | null;
  sending: boolean;
  rows: MenuRow[];
}

const CLOSED: MenuSnap = { open: false, x: 0, y: 0, line: null, sending: false, rows: [] };

/** The line shown when the menu opens, before anyone picks a row. Null when a send can be tried. */
export function openLine(facts: MenuFacts): string | null {
  if (facts.noBrain) return NO_BRAIN_LINE;
  if (facts.unread) return OUTCOME_LINES.failed.line;
  if (!facts.canSend) return OUTCOME_LINES['no-token'].line;
  return null;
}

/**
 * What a pick that did not go through says, on the reply panel, as one plain line the user can pin like any reply.
 * The menu is closed by then, so the panel tells it.
 */
export const PICK_FAILED_LINE = "Couldn't reach the brain, try again";
/**
 * A pick with the persona off says so and how to turn it on, never the failure line: the same words
 * the companion speaks for a spoken or typed turn (`daemon/src/avatar/conversation.ts` PERSONA_OFF_LINE).
 */
export const PICK_PERSONA_OFF_LINE = "I'm not switched on right now. Turn me on with the switch in my talk box.";
/** A pick sent just after On, while the seats still check in: not a failure, a moment's wait. */
export const PICK_WAKING_LINE = 'Still waking up, pick that again in a moment';

/** The reply panel line for a pick that did not go through: off, waking and unreachable each have their own words. */
export function pickNotThroughLine(outcome: SendOutcome): string {
  if (outcome.kind === 'persona-off') return PICK_PERSONA_OFF_LINE;
  if (outcome.kind === 'waking') return PICK_WAKING_LINE;
  return PICK_FAILED_LINE;
}

/**
 * True when the pick's sentence reached the Brain: it answered, chose quiet, or the safety layer took it in (held or
 * set aside). Every other end (busy, in flight, no Brain, no token, failed…) did not go through.
 */
export function pickWentThrough(outcome: SendOutcome): boolean {
  return outcome.kind === 'reply' || outcome.kind === 'silent' || outcome.kind === 'held' || outcome.kind === 'dropped';
}

/** The line a finished send shows. A reply is "Sent." so the menu does not stay silent. */
export function sendLine(outcome: SendOutcome): string {
  return outcome.kind === 'reply' ? 'Sent.' : OUTCOME_LINES[outcome.kind].line;
}

export class QuickMenuModel {
  private gen = 0;
  private last: string | null = null;
  private snap: MenuSnap = CLOSED;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly shell: MenuShell,
    private readonly read: () => Promise<MenuFacts>,
    /** Where a pick that did not go through is told: the page hands it the reply panel's line sink. */
    private readonly tell: (line: string) => void = () => {},
  ) {}

  get = (): MenuSnap => this.snap;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  open(x: number, y: number): void {
    const gen = ++this.gen;
    this.snap = { open: true, x, y, line: null, sending: false, rows: quickMenuRows(null) };
    this.emit();
    void this.read().then(
      (facts) => this.applyFacts(gen, facts),
      () => this.applyFacts(gen, { noBrain: false, canSend: false, unread: true, manifest: null }),
    );
  }

  close(): void {
    this.gen += 1;
    if (!this.snap.open) return;
    this.snap = { ...this.snap, open: false, sending: false };
    this.emit();
  }

  /**
   * Choosing a row closes the menu at once, then sends its sentence through the shell. The answer
   * comes back as the companion's own line on the reply panel. A send that did not go through has no menu left to show
   * on, so it is told on the reply panel (`pickNotThroughLine`: the persona off, waking, or unreachable each in its
   * own words); `lastSend` keeps the exact outcome line.
   */
  async pick(id: string): Promise<void> {
    const row = this.snap.rows.find((item) => item.id === id);
    if (!row || !this.snap.open || this.snap.sending) return;
    this.close();
    let outcome: SendOutcome;
    try {
      outcome = await this.shell.send(row.sentence);
    } catch {
      outcome = { kind: 'failed' };
    }
    this.last = sendLine(outcome);
    if (!pickWentThrough(outcome)) this.tell(pickNotThroughLine(outcome));
  }

  /** What the last pick's send came to, once it finished ("Sent." for a reply). Null before any pick. */
  lastSend = (): string | null => this.last;

  private applyFacts(gen: number, facts: MenuFacts): void {
    if (gen !== this.gen || !this.snap.open) return;
    this.snap = { ...this.snap, rows: quickMenuRows(facts.manifest), line: openLine(facts) };
    this.emit();
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}

/** Who the page tells when a right click wants the menu. The view binds one opener. */
const openers = new Set<(x: number, y: number) => void>();

export function onQuickMenuOpen(fn: (x: number, y: number) => void): () => void {
  openers.add(fn);
  return () => openers.delete(fn);
}

export function openQuickMenu(x: number, y: number): void {
  for (const fn of openers) fn(x, y);
}
