/**
 * THE SPOOL-UP at persona On (shapes in `@nakama/contracts/brain`): every seat with a CLI behind it gets its role
 * brief once, through the CLI pool's own door, and answers it with one check-in line. The pool already knows when a
 * CLI's prompt is ready and when a line was delivered (pty/readiness, the input receipt), so nothing here judges a
 * terminal: `starting` is the pool waiting for the CLI, `briefed` is the pool's delivery receipt, `ready` is the
 * check-in line read from the CLI's own answer. A message each way, never "a process exists".
 *
 * THE THREE CORE SEATS: the Brain, Chat and the Data Scientist all check in. Chat and Data
 * are briefed here. The Brain is not: its warm-up turn is its brief and its answer is its check-in
 * (`ConversationService.warmUp`), so it is named in `elsewhere` and this module never gives up on it.
 *
 * A SEAT THAT CAME BACK (`respawned`): a helper's CLI that was started again after On (a crash, a new launch) holds no
 * brief. It is briefed again and checks in again, and the brain does not wait for it meanwhile.
 */
import { CHECK_IN_TIMEOUT_MS, parseCheckIn } from '@nakama/contracts/brain';
import { logger } from '../core/logger.js';
import type { BrainBus } from './bus.js';

const spoolLog = logger.child({ component: 'brain-spool-up' });

interface SpoolUpDeps {
  bus: Pick<BrainBus, 'spoolUp' | 'roleBrief' | 'briefed' | 'checkIn' | 'missed' | 'loaded' | 'holding'> & Partial<Pick<BrainBus, 'respawned'>>;
  /** One turn on a role's CLI, waiting for its prompt first: the CLI pool's `submit`, or the Chat CLI's own turn for the role `chat`. */
  submit: (role: string, prompt: string, opts: { awaitReadyMs: number; waitMs: number; onInputConfirmed: () => void }) => Promise<{ ok: boolean; reply?: string; error?: string }>;
  /** The seats to brief, each with the role its CLI runs as. */
  seats: ReadonlyArray<{ id: string; role: string }>;
  /** Seats that check in by their own road (the Brain, by its warm-up turn): never briefed here, never given up on here. */
  elsewhere?: readonly string[];
  timeoutMs?: number;
}

/** Brief one seat and take its check-in; a seat that did not check in is given up on and named. Never throws. */
async function briefSeat(deps: SpoolUpDeps, id: string, role: string): Promise<void> {
  const waitMs = deps.timeoutMs ?? CHECK_IN_TIMEOUT_MS;
  const brief = deps.bus.roleBrief(id);
  if (!brief) { deps.bus.missed(id); return; }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
    const r = await Promise.race([deps.submit(role, brief, { awaitReadyMs: waitMs, waitMs, onInputConfirmed: () => deps.bus.briefed(id) }), late]);
    const hit = r?.ok ? parseCheckIn(r.reply ?? '') : null;
    if (hit?.seat === id && deps.bus.checkIn(id, hit.briefV)) return;
    spoolLog.warn({ evt: 'spool.no-check-in', seat: id, role, timedOut: r === null, ok: r?.ok, err: r?.error }, 'A seat did not check in: the brain goes on without it.');
  } catch (error) {
    spoolLog.warn({ evt: 'spool.failed', seat: id, role, err: error instanceof Error ? error.message : String(error) }, 'A seat could not be briefed: the brain goes on without it.');
  } finally {
    clearTimeout(timer);
  }
  deps.bus.missed(id);
}

interface SeatBriefer {
  /** Persona On: brief every seat and take its check-in. Resolves when every seat answered, failed or ran out of time. */
  spoolUp(): Promise<{ loaded: boolean; holding: string[] }>;
  /**
   * The CLI behind `role` was started as a new process. After On it is briefed again and checks in again. False, and
   * nothing is sent, when no seat runs as that role, when the start IS this seat's own brief in flight (its first
   * start at On), or when a spool-up is already waiting for it.
   */
  respawned(role: string): Promise<boolean>;
}

/**
 * The one briefer of the persona's helper seats: the spool-up at On and the brief of a seat that came back share it,
 * so a seat is never briefed twice at once (a brief in flight is the brief).
 */
export function seatBriefer(deps: SpoolUpDeps): SeatBriefer {
  const flying = new Map<string, Promise<void>>();
  const brief = (id: string, role: string): Promise<void> => {
    const held = flying.get(id);
    if (held) return held;
    const run: Promise<void> = briefSeat(deps, id, role).finally(() => { if (flying.get(id) === run) flying.delete(id); });
    flying.set(id, run);
    return run;
  };
  return {
    async spoolUp() {
      deps.bus.spoolUp();
      await Promise.all(deps.seats.map(({ id, role }) => brief(id, role)));
      // Whatever is still waited for was never briefed here (a seat with no role yet): the wait ends for it too. A
      // seat that checks in by its own road is left to that road.
      for (const id of deps.bus.holding()) if (!deps.elsewhere?.includes(id)) deps.bus.missed(id);
      return { loaded: deps.bus.loaded(), holding: deps.bus.holding() };
    },
    async respawned(role) {
      const seat = deps.seats.find((s) => s.role === role);
      if (!seat || flying.has(seat.id) || !deps.bus.respawned?.(seat.id)) return false;
      spoolLog.info({ evt: 'spool.rebrief', seat: seat.id, role }, 'A seat came back as a new process: it is briefed again.');
      await brief(seat.id, seat.role);
      return true;
    },
  };
}

/**
 * Brief every seat and take its check-in. Resolves when every seat answered, failed or ran out of time (one bound
 * for the whole exchange); a seat that did not check in is given up on and named, so the wait always ends. Never throws.
 */
export function spoolUp(deps: SpoolUpDeps): Promise<{ loaded: boolean; holding: string[] }> {
  return seatBriefer(deps).spoolUp();
}
