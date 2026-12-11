/**
 * The Brain's brief flag client: `GET /api/brain/brief`, v1, the shape in `@nakama/contracts/brain`.
 * A read that fails, times out, answers another version or breaks the shape is null: the line is left out.
 */
import { BRAIN_BRIEF_ROUTE, BRIEF_MODES, type BrainBrief } from '@nakama/contracts/brain';
import { daemonHttpUrl } from '../lib/daemon.ts';

const BRAIN_BRIEF_TIMEOUT_MS = 4_000;

function parseBrief(body: unknown): BrainBrief | null {
  const o = body as Record<string, unknown>;
  if (typeof o !== 'object' || o === null || o.v !== 1 || !(BRIEF_MODES as readonly unknown[]).includes(o.mode) || typeof o.current !== 'boolean') return null;
  if (!Array.isArray(o.stale) || !o.stale.every((x) => typeof x === 'string')) return null;
  const last = o.last as Record<string, unknown> | null;
  if (last !== null && (typeof last !== 'object' || !Array.isArray(last.what) || !last.what.every((x) => typeof x === 'string') || typeof last.at !== 'number')) return null;
  return { v: 1, mode: o.mode as BrainBrief['mode'], current: o.current, stale: o.stale as string[], last: last as BrainBrief['last'] };
}

export type { BrainBrief };

/** The brief flag, or null when it cannot be known. Never throws. */
export async function readBrainBrief(signal?: AbortSignal, timeoutMs = BRAIN_BRIEF_TIMEOUT_MS): Promise<BrainBrief | null> {
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const res = await fetch(daemonHttpUrl(BRAIN_BRIEF_ROUTE), { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    return res.ok ? parseBrief(await res.json()) : null;
  } catch {
    return null;
  }
}

