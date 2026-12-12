/**
 * The persona load state's client: `GET /api/brain/load`, v1, the shape in `@nakama/contracts/brain` (frozen, plus
 * the additive `voice`: the conversation voice's first line since the last On).
 *
 * A read that fails, times out, answers another version, breaks the shape or contradicts itself (loaded while a seat
 * is still listed in `holding`) is `null`: unknown, never ready. A seat left at starting or briefed once `holding` is
 * empty is kept: the daemon gave up on it and the cards read the boot as through. A daemon older than `voice` reads as off.
 */
import { BRAIN_LOAD_ROUTE, SEAT_STEPS, VOICE_SPOOL, type BrainLoad, type BrainLoadSeat, type SeatStep, type VoiceSpool } from '@nakama/contracts/brain';
import { daemonHttpUrl } from '../lib/daemon.ts';

export { BRAIN_LOAD_ROUTE };
export type { BrainLoad, BrainLoadSeat, VoiceSpool };
export type BrainLoadStep = SeatStep;
/** A read that has not answered by then is given up as unknown, so a stalled daemon never freezes the page. */
export const BRAIN_LOAD_TIMEOUT_MS = 4_000;

const BRAIN_LOAD_STEPS: readonly SeatStep[] = [...SEAT_STEPS, 'silent'];

const isSeat = (s: unknown): s is BrainLoadSeat => {
  const o = s as Record<string, unknown>;
  return typeof o === 'object' && o !== null && typeof o.id === 'string' && (BRAIN_LOAD_STEPS as readonly unknown[]).includes(o.step)
    && typeof o.text === 'string' && typeof o.forMs === 'number' && Number.isFinite(o.forMs) && typeof o.late === 'boolean';
};

function parse(body: unknown): BrainLoad | null {
  const o = body as Record<string, unknown>;
  if (typeof o !== 'object' || o === null || o.v !== 1 || typeof o.loaded !== 'boolean') return null;
  if (!Array.isArray(o.holding) || !o.holding.every((h) => typeof h === 'string')) return null;
  if (!Array.isArray(o.seats) || !o.seats.every(isSeat)) return null;
  // `silent` after loaded is legal (it checked in, then went quiet). Loaded while `holding` still names a seat
  // contradicts itself. A seat still starting or briefed with nothing held was given up on (`missed`): keep it.
  const voice = o.voice === undefined ? 'off' : o.voice;
  if (!(VOICE_SPOOL as readonly unknown[]).includes(voice)) return null;
  if (o.loaded && o.holding.length > 0) return null;
  return { v: 1, loaded: o.loaded, holding: o.holding as string[], seats: o.seats as BrainLoadSeat[], voice: voice as VoiceSpool };
}

/** The load state, or null when it cannot be known. Never throws. */
export async function readBrainLoad(signal?: AbortSignal, timeoutMs = BRAIN_LOAD_TIMEOUT_MS): Promise<BrainLoad | null> {
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const res = await fetch(daemonHttpUrl(BRAIN_LOAD_ROUTE), { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!res.ok) return null;
    return parse(await res.json());
  } catch {
    return null;
  }
}
