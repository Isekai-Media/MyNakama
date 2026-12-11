/**
 * Adapter: one read of `GET /api/brain/load` as the per-seat spool-up (the brain topology, S3). A companion comes up
 * with exactly three seats, Brain, Chat and Data Scientist, each going 1 Briefed, 2 Check-in, 3 Ready; the persona
 * card and Overview's Helpers card both show them through the kit's `SeatSpoolUp`. The Brain's Ready also waits for
 * the voice's first line, as the persona's Ready always did.
 */
import type { SeatStep, SpoolSeat, VoiceSpool } from '@nakama/kit';
import type { LoadRead } from '../pages/brainLoad/loadView.ts';
import { CLI_ROLE_IDS, cliRoleLabel, cliRoleOf, type CliRoleId } from '../lib/cliRoles.ts';

/** The voice on a card. `unheard`: every CLI is in and the voice will not be heard, because the poll waited past its
 *  limit (`voiceUnheard`) or the daemon gave up on the greeting (`off` while on). Ready anyway, with a warning. */
export function spoolVoice(on: boolean, load: LoadRead | null | undefined): VoiceSpool {
  if (!on || !load) return 'off';
  if (load.voice === 'waiting' && load.voiceUnheard) return 'unheard';
  if (load.voice === 'off' && load.loaded && load.seats.length > 0) return 'unheard';
  return load.voice;
}

/**
 * One seat as the companion's spool-up reads it. `gaveUp`: the spool-up is over (the hello was spoken, or will not be
 * heard) and the daemon is not waiting for this seat, but it never checked in (it answered its brief with something
 * else, or its CLI came back and is being briefed again). The daemon goes on without it (brain/spoolUp.ts), so the
 * start-up reads it as through (`step: 'ready'`) and the seat's own row says it did not check in.
 */
export type CompanionSeat = SpoolSeat & { gaveUp?: true };

/**
 * The three seats, in order, each at the step the daemon reports for it (null: not reported yet, or off). A seat the
 * daemon names by another word (`conversation`, the persona's `main`) is read through `cliRoleOf`; a seat that is no
 * CLI role is not shown. A daemon whose bus has no Brain seat yet (before brain topology S1) reports the Brain only by
 * its voice: it reads ready once the voice spoke or will not be heard.
 *
 * THE SPOOL-UP IS OVER ONCE THE VOICE HAS SPOKEN (2026-11-28): the daemon greets only after every seat checked in or was given up on, so from the hello on, a seat
 * the daemon is not waiting for is `gaveUp` and through, never back at Booting. The voice is the latch: a stop then a
 * start sets it back to waiting, and the steps run again.
 */
export function spoolSeats(on: boolean, load: LoadRead | null | undefined): CompanionSeat[] {
  const steps = new Map<CliRoleId, SeatStep>(), gaveUp = new Set<CliRoleId>();
  if (on && load) {
    const voice = spoolVoice(on, load), over = voice === 'spoke' || voice === 'unheard', held = new Set(load.holding);
    for (const seat of load.seats) {
      const role = cliRoleOf(seat.id);
      if (!role || steps.has(role)) continue;
      const through = seat.step === 'ready' || seat.step === 'silent';
      if (over && !through && !held.has(seat.id)) { steps.set(role, 'ready'); gaveUp.add(role); } else steps.set(role, seat.step);
    }
    if (!steps.has('brain') && over) steps.set('brain', 'ready');
  }
  return CLI_ROLE_IDS.map((role) => ({
    id: role,
    label: cliRoleLabel(role),
    step: steps.get(role) ?? null,
    ...(role === 'brain' ? { waitsForVoice: true } : {}),
    ...(gaveUp.has(role) ? { gaveUp: true as const } : {}),
  }));
}

/** The companion's spool-up: THE one state the Persona page and the Overview's brain box both read (never two derivations). */
interface CompanionSpool { on: boolean; seats: CompanionSeat[]; voice: VoiceSpool; gaveUp: CliRoleId[] }
export function companionSpool(on: boolean, load: LoadRead | null | undefined): CompanionSpool {
  const seats = spoolSeats(on, load);
  return { on, seats, voice: spoolVoice(on, load), gaveUp: seats.filter((s) => s.gaveUp).map((s) => s.id as CliRoleId) };
}

/** Whether a read shows the seats still coming up (any of the three not Ready yet) while the companion is on. */
export function spoolingUp(seats: readonly SpoolSeat[], voice: VoiceSpool): boolean {
  if (voice === 'off') return false;
  return seats.some((s) => s.step !== 'ready' || (s.waitsForVoice === true && voice === 'waiting'));
}
