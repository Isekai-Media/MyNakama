/**
 * Adapter: Overview's brain box. A companion thinks with exactly three CLIs (the brain topology): Brain, Chat, Data
 * Scientist, in that order, under the contract's names (`AGENT_ROLE_LABEL`, read through `lib/cliRoles.ts`). The box
 * shows the Brain under a Brain heading, then Chat and Data Scientist under a Helpers heading.
 *
 * A row's STATE is the spool-up only (2026-11-21): Off or Idle while the companion is off, then Starting (1
 * Briefed, 2 Check-in), then Ready, read from `GET /api/brain/load` (the same read the Persona page shows, through
 * `adapters/spool.ts`). The three start together with the companion and stop with it; no row starts a CLI of its own.
 * `/api/clis` gives only the row's words (whose CLI, its reply time, its pid) and whether a CLI exists at all (Off
 * against Idle). A row the daemon lists that is none of the three (a retired role such as the memory analyst) is not
 * shown.
 */
import type { IconName, SpoolSeat, Tone, VoiceSpool } from '@nakama/kit';
import type { CliInfo } from '../api/avatar.ts';
import { CLI_ROLE_IDS, cliRoleLabel, cliRoleOf, type CliRoleId } from '../lib/cliRoles.ts';
import type { BrainBrief } from '@nakama/contracts/brain';
import type { CompanionSeat } from './spool.ts';

/** What each seat does, in one line, and its icon. */
const COPY: Readonly<Record<CliRoleId, { detail: string; icon: IconName }>> = {
  brain: { detail: 'Hears your voice and decides what your companion does', icon: 'mic' },
  chat: { detail: 'Reads chat, questions and alerts and drafts the replies; it has no tools', icon: 'chat' },
  data: { detail: 'Keeps the record of viewers and sessions and answers the Brain; it has no tools', icon: 'layers' },
};

interface RowState { tone: Tone; label: string }

/** The spool-up's words for a row (and the box's own pill). */
export const SEAT_STATE = {
  /** No CLI behind it: no companion is on, so the daemon lists none for this role. */
  off: { tone: 'idle', label: 'Off' },
  /** A CLI is registered and waits for the companion to start. */
  idle: { tone: 'idle', label: 'Idle' },
  /** The companion started: it is being briefed or checking in. */
  starting: { tone: 'loading', label: 'Starting' },
  ready: { tone: 'ok', label: 'Ready' },
  /** The spool-up is over and it never checked in: the companion goes on without it (adapters/spool.ts `gaveUp`). */
  gaveUp: { tone: 'warning', label: 'No check-in' },
  /** It checked in, then went quiet. */
  silent: { tone: 'warning', label: 'Silent' },
  /** Its CLI failed while the companion is off. */
  error: { tone: 'error', label: 'Error' },
} as const satisfies Record<string, RowState>;

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const live = (c: CliInfo) => c.state === 'running' || c.state === 'spawning';

interface HelperRow {
  id: CliRoleId;
  /** The daemon's id for this CLI, when it lists one. */
  cliId: string | null;
  icon: IconName;
  title: string;
  detail: string;
  /** Its state while the companion is off: Off with no CLI behind it, Idle with one, Error when that one failed.
   *  While the companion is on, `seatState` reads the spool-up instead. */
  state: RowState;
  /** The route of the page that shows this CLI's window: its persona's CLI page. Null with no persona. */
  openCli: string | null;
}

/** The daemon's row for one role: the one that runs, else the first it lists. */
function rowFor(clis: readonly CliInfo[], role: CliRoleId): CliInfo | undefined {
  const mine = clis.filter((c) => cliRoleOf(c.role) === role);
  return mine.find(live) ?? mine[0];
}

/** Exactly Brain, Chat and Data Scientist, in that order. */
export function helperRows(clis: readonly CliInfo[]): HelperRow[] {
  return CLI_ROLE_IDS.map((role) => {
    const c = rowFor(clis, role);
    const copy = COPY[role];
    const base = { id: role, icon: copy.icon, title: cliRoleLabel(role) };
    if (!c) return { ...base, cliId: null, detail: copy.detail, state: SEAT_STATE.off, openCli: null };
    const latency = typeof c.avgMs === 'number' && (c.turns ?? 0) > 0
      ? `replies in about ${seconds(c.avgMs)} over ${c.turns} turns${c.queued ? `, ${c.queued} queued` : ''}`
      : '';
    return {
      ...base,
      cliId: c.cliId,
      detail: [copy.detail, c.personaId, latency, c.pid ? `pid ${c.pid}` : ''].filter(Boolean).join(' · '),
      state: c.state === 'error' ? SEAT_STATE.error : SEAT_STATE.idle,
      openCli: c.personaId ? `/personas/${encodeURIComponent(c.personaId)}/cli` : null,
    };
  });
}

/** The persona whose CLIs are up: the one whose Chat CLI (its own) runs or is starting; null when none is on. */
export function onPersona(clis: readonly CliInfo[]): string | null {
  return clis.find((c) => cliRoleOf(c.role) === 'chat' && live(c))?.personaId ?? null;
}

/** Whether a seat is Ready: it checked in, and a seat that waits for the voice also has the voice's first line (or
 *  the voice will not be heard). The same rule as the kit's `seatSteps`. */
function seatReady(seat: SpoolSeat, voice: VoiceSpool): boolean {
  return seat.step === 'ready' && (!seat.waitsForVoice || voice === 'spoke' || voice === 'unheard');
}

/**
 * A row's state. Off (the companion is not on): the row's own Off, Idle or Error. On: Starting until the seat is
 * Ready (a seat the daemon has not reported yet is Starting too, never Off), Silent when it went quiet.
 */
export function seatState(on: boolean, seat: SpoolSeat, voice: VoiceSpool, offState: RowState): RowState {
  if (!on) return offState;
  if (seat.step === 'silent') return SEAT_STATE.silent;
  if ((seat as CompanionSeat).gaveUp) return SEAT_STATE.gaveUp;
  return seatReady(seat, voice) ? SEAT_STATE.ready : SEAT_STATE.starting;
}

/** Whether a row shows its 1 Briefed, 2 Check-in, 3 Ready under it: while the companion is on and it is not Ready. */
export function showsSteps(on: boolean, seat: SpoolSeat, voice: VoiceSpool): boolean {
  return on && !seatReady(seat, voice);
}

/** The box's two headings: the Brain first, then its Helpers (2026-11-21). */
export const BRAIN_BOX_GROUPS: readonly { id: string; title: string; roles: readonly CliRoleId[] }[] = [
  { id: 'brain', title: 'Brain', roles: ['brain'] },
  { id: 'helpers', title: 'Helpers', roles: ['chat', 'data'] },
];

/** The box's own pill: Off while the companion is off, Spooling up until all three are Ready, then Ready; a
 *  silent seat says so. */
export function brainBoxStatus(on: boolean, seats: readonly SpoolSeat[], voice: VoiceSpool): RowState {
  if (!on) return SEAT_STATE.off;
  if (seats.some((s) => s.step === 'silent')) return { tone: 'warning', label: 'Held up' };
  return seats.every((s) => seatReady(s, voice)) ? SEAT_STATE.ready : { tone: 'loading', label: 'Spooling up' };
}

/** The brief flag's words; the read is `api/brainBrief.ts`. */
interface BriefLine { tone: Tone; label: string; detail: string }

/**
 * The line under the Brain row: green while the session holds the brief as it stands now, with "re-briefed: …" once
 * a change fired; amber while a change waits for the next turn; and a plain line for a brain that keeps no session.
 * Null while the companion is off or the flag is unknown.
 */
export function briefLine(on: boolean, brief: BrainBrief | null): BriefLine | null {
  if (!on || !brief || brief.mode === 'off') return null;
  if (brief.mode === 'every-turn') return { tone: 'idle', label: 'Brief every turn', detail: 'This brain keeps no session between turns, so the whole brief goes with every turn.' };
  if (brief.stale.length) return { tone: 'warning', label: 'Brief stale', detail: `changed: ${brief.stale.join(', ')}. The next turn re-briefs the Brain.` };
  if (!brief.current) return { tone: 'loading', label: 'Briefing', detail: 'The first turn gives the Brain its brief.' };
  return { tone: 'ok', label: 'Brief current', detail: brief.last ? `re-briefed: ${brief.last.what.join(', ')}` : 'Sent once, at start; your turns carry only your voice.' };
}
