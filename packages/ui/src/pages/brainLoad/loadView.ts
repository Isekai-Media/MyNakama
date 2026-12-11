/**
 * The spool-up as the page says it: pure, from one read of `GET /api/brain/load` (or `null`, unknown). The daemon's
 * `text` is shown as it is; each step adds one short description. A seat is named as holding things up when the
 * daemon lists it in `holding`, when it is `late`, or when it is `silent`. Unknown is never ready, and neither is a
 * persona whose voice has not spoken its first line since its On (slice A, 2026-11-18).
 */
import type { BrainLoad, BrainLoadStep, VoiceSpool } from '../../api/brainLoad.ts';
import { VOICE_UNHEARD_LINE } from '../../adapters/personas.ts';
import { seatLabel } from '../../lib/cliRoles.ts';

export const STEP_DESCRIPTION: Record<BrainLoadStep, string> = {
  starting: 'Its CLI is opening; Nakama waits for its prompt.',
  briefed: 'It has been given its brief and is reading it; it checks in when it has.',
  ready: 'It checked in and is ready to answer.',
  silent: 'It checked in earlier but has not been heard from in two minutes.',
};

type LoadStatus = 'loading' | 'ready' | 'holding' | 'unknown';

interface SeatRow {
  id: string;
  /** The seat's name on the page: the contract's (`AGENT_ROLE_LABEL`, "Data Scientist") for a CLI role. */
  label: string;
  step: BrainLoadStep;
  text: string;
  description: string;
  forText: string;
  holding: boolean;
}

export interface LoadView {
  status: LoadStatus;
  /** The Streamer page's one line. */
  line: string;
  rows: SeatRow[];
  holding: string[];
  /** The voice's part: `off` before an On (or from an older daemon), `waiting`, then `spoke`. */
  voice: VoiceSpool;
}

/** While `loaded` is false, how often the route is read; after a failed read, how long before the next; once loaded,
 *  the slow read that catches a seat going silent or a persona switch (ruling). */
export const LOAD_POLL_MS = 1_000;
export const LOAD_RETRY_MS = 5_000;
export const LOAD_IDLE_MS = 15_000;
/** How long the page waits for the voice's first line once every CLI has checked in. Past it the persona reads Ready
 *  with a warning: audio that never plays (muted, no engine, a dropped greeting) must not keep it loading for good. */
export const VOICE_UNHEARD_MS = 30_000;

/** One read as the poll hands it on: the route's answer, marked `voiceUnheard` once the voice waited past its limit. */
export type LoadRead = BrainLoad & { voiceUnheard?: true };

function forText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min`;
}

export function describeLoad(state: LoadRead | null): LoadView {
  if (!state) return { status: 'unknown', line: 'Load state unknown.', rows: [], holding: [], voice: 'off' };
  // `holding` (not checked in yet) is still loading; it is named as holding things up once `late`, as the contract says.
  const rows: SeatRow[] = state.seats.map((s) => ({
    id: s.id, label: seatLabel(s.id), step: s.step, text: s.text, description: STEP_DESCRIPTION[s.step], forText: forText(s.forMs),
    holding: s.late || s.step === 'silent',
  }));
  const voice = state.voice;
  // The spool-up is over once the voice spoke (or will not be heard) and nothing is waited for: a late seat then was
  // given up on, and the companion is Ready without it (adapters/spool.ts reads the same rule for the two cards).
  const over = state.loaded && (voice === 'spoke' || (voice === 'waiting' && !!state.voiceUnheard));
  if (over) {
    const gaveUp = rows.filter((r) => r.step !== 'ready' && r.step !== 'silent' && !state.holding.includes(r.id));
    for (const r of gaveUp) r.holding = false;
    if (gaveUp.length && !rows.some((r) => r.holding)) {
      const said = voice === 'spoke' ? 'the voice has spoken' : VOICE_UNHEARD_LINE.toLowerCase().replace(/\.$/, '');
      return { status: 'ready', line: `Ready: ${said}. ${gaveUp.map((r) => r.label).join(', ')} did not check in; Nakama goes on without ${gaveUp.length > 1 ? 'them' : 'it'}.`, rows, holding: [], voice };
    }
  }
  const holding = rows.filter((r) => r.holding).map((r) => r.id);
  if (holding.length > 0) {
    const first = rows.find((r) => r.holding)!;
    return { status: 'holding', line: `Held up by ${rows.filter((r) => r.holding).map((r) => r.label).join(', ')}: ${first.text} (${first.forText}).`, rows, holding, voice };
  }
  if (state.loaded && voice === 'waiting' && state.voiceUnheard) {
    return { status: 'ready', line: `Ready: every CLI has checked in. ${VOICE_UNHEARD_LINE}`, rows, holding, voice };
  }
  if (state.loaded && voice === 'waiting') {
    return { status: 'loading', line: "Loading: waiting for the voice's first line.", rows, holding, voice };
  }
  if (state.loaded) {
    const line = voice === 'spoke' ? 'Ready: every CLI has checked in and the voice has spoken.'
      : rows.length ? 'Ready: every CLI has checked in.' : 'Ready: nothing is loading.';
    return { status: 'ready', line, rows, holding, voice };
  }
  const waiting = rows.find((r) => r.step !== 'ready');
  return {
    status: 'loading',
    line: waiting ? `Loading: ${waiting.label}: ${waiting.text} (${waiting.forText}).` : 'Loading: waiting for the CLIs to report.',
    rows,
    holding,
    voice,
  };
}

interface PollDeps {
  read: () => Promise<BrainLoad | null>;
  onState: (state: LoadRead | null) => void;
  /** Run `fn` after `ms`; returns a cancel. */
  schedule?: (fn: () => void, ms: number) => () => void;
  /** The clock, for the voice's limit. */
  now?: () => number;
}

const timeout = (fn: () => void, ms: number): (() => void) => {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
};

/** Read now, then every second while `loaded` is false or the voice is still waiting (up to `VOICE_UNHEARD_MS`), every 5 s after a failed read, every 15 s once loaded; it
 *  never stops while mounted. Returns the stop. */
export function pollBrainLoad({ read, onState, schedule = timeout, now = Date.now }: PollDeps): () => void {
  let stopped = false;
  /** When this poll first saw every CLI in and the voice waiting; cleared when that ends. */
  let waitingSince: number | null = null;
  let cancel: (() => void) | null = null;
  const once = async (): Promise<void> => {
    const raw = await read();
    if (stopped) return;
    const waiting = !!raw && raw.loaded && raw.voice === 'waiting';
    if (!waiting) waitingSince = null; else waitingSince ??= now();
    const state: LoadRead | null = raw && waiting && now() - waitingSince! >= VOICE_UNHEARD_MS ? { ...raw, voiceUnheard: true } : raw;
    onState(state);
    const settled = !!state && state.loaded && (state.voice !== 'waiting' || !!state.voiceUnheard);
    cancel = schedule(() => { cancel = null; void once(); }, !state ? LOAD_RETRY_MS : settled ? LOAD_IDLE_MS : LOAD_POLL_MS);
  };
  void once();
  return () => { stopped = true; cancel?.(); cancel = null; };
}
