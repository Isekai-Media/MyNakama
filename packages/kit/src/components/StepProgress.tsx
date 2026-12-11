import { Icon } from './icons.tsx';
import { StatusDot } from './StatusDot.tsx';

export type StepState = 'done' | 'active' | 'pending' | 'failed';

export interface Step {
  id: string;
  label: string;
  state: StepState;
  /** A short line under the label (the column layout shows it). */
  detail?: string;
}

/** One seat's spool-up step, the same words as Nakama's `SeatStep`. */
export type SeatStep = 'starting' | 'briefed' | 'ready' | 'silent';
/** The voice's part: off, waiting for its first line, or it spoke.
 *  `unheard`: it never spoke (the warm-up spoke nowhere, or waited past its limit); Ready anyway, and it says so. */
export type VoiceSpool = 'off' | 'waiting' | 'spoke' | 'unheard';

/**
 * The spool-up a companion goes through after On: every seat briefed, every seat
 * checked in, then Ready only once the voice has spoken its first line. A silent seat had checked in, so it counts as
 * checked in. With the persona off every step is pending.
 */
export function spoolUpSteps(seats: readonly SeatStep[], voice: VoiceSpool): Step[] {
  const on = voice !== 'off';
  const briefed = on && seats.length > 0 && seats.every((s) => s !== 'starting');
  const checkedIn = briefed && seats.every((s) => s === 'ready' || s === 'silent');
  const spoke = checkedIn && (voice === 'spoke' || voice === 'unheard');
  const state = (done: boolean, prev: boolean): StepState => (done ? 'done' : on && prev ? 'active' : 'pending');
  return [
    { id: 'briefed', label: 'Briefed', state: state(briefed, true) },
    { id: 'checked-in', label: 'Checked in', state: state(checkedIn, briefed) },
    { id: 'ready', label: 'Ready', detail: voice === 'unheard' ? 'the voice has not spoken yet' : 'when the voice speaks', state: state(spoke, checkedIn) },
  ];
}

/**
 * One seat as the per-seat spool-up shows it (Nakama's brain topology: Brain, Chat, Data Scientist each come up on
 * their own). `step` is the seat's own `SeatStep`, or null while Nakama has not reported it. `waitsForVoice`: this
 * seat is Ready only once the voice has spoken its first line too (the Brain's own voice).
 */
export interface SpoolSeat {
  id: string;
  label: string;
  step: SeatStep | null;
  waitsForVoice?: boolean;
}

/**
 * One seat's three steps: 1 Briefed, 2 Check-in, 3 Ready. Briefed once it has its brief, Check-in once its check-in
 * line is in, Ready once it is ready (and, for a seat that waits for the voice, once the voice spoke or will not be
 * heard). A silent seat had checked in, then went quiet: its Ready fails. With the persona off every step is pending.
 */
export function seatSteps(seat: SpoolSeat, voice: VoiceSpool): Step[] {
  const on = voice !== 'off';
  const step = on ? seat.step : null;
  const briefed = step === 'briefed' || step === 'ready' || step === 'silent';
  const checkedIn = step === 'ready' || step === 'silent';
  const voiced = !seat.waitsForVoice || voice === 'spoke' || voice === 'unheard';
  const state = (done: boolean, prev: boolean): StepState => (done ? 'done' : on && prev ? 'active' : 'pending');
  const ready: Step = step === 'silent'
    ? { id: 'ready', label: 'Ready', state: 'failed', detail: 'not heard from since its check-in' }
    : { id: 'ready', label: 'Ready', state: state(step === 'ready' && voiced, checkedIn),
      ...(seat.waitsForVoice ? { detail: voice === 'unheard' ? 'the voice has not spoken yet' : 'when the voice speaks' } : {}) };
  return [
    { id: 'briefed', label: 'Briefed', state: state(briefed, true) },
    { id: 'check-in', label: 'Check-in', state: state(checkedIn, briefed) },
    ready,
  ];
}

/**
 * A persona's start-up as ONE flow, whatever the number of CLIs behind it (2026-11-23: "one simple flow of like
 * booting up, loading, and then response or started … that's when the response is heard"): Booting until every CLI
 * has its brief, Loading until every one has checked in, Ready once the voice has been heard. The persona card shows
 * this; the per-seat rows (`SeatSpoolUp`) are the Helpers card's.
 */
export function personaFlow(seats: readonly Pick<SpoolSeat, 'step'>[], voice: VoiceSpool): Step[] {
  const [booted, loaded, ready] = spoolUpSteps(seats.map((s) => s.step ?? 'starting'), voice);
  return [
    { ...booted!, id: 'booting', label: 'Booting' },
    { ...loaded!, id: 'loading', label: 'Loading' },
    { ...ready!, label: 'Ready' },
  ];
}

/** Every seat on its own row: its name, then its three steps. The persona card and Nakama's Helpers card both show it. */
export function SeatSpoolUp({ seats, voice, label = 'Spool-up' }: {
  seats: readonly SpoolSeat[];
  voice: VoiceSpool;
  label?: string;
}) {
  return (
    <ul aria-label={label} data-kit="seat-spool-up" className="flex flex-col gap-2">
      {seats.map((s) => (
        <li key={s.id} data-seat={s.id} className="flex items-center gap-3 min-w-0">
          <span className="w-28 shrink-0 text-caption text-ink truncate">{s.label}</span>
          <span className="flex-1 min-w-0"><StepProgress steps={seatSteps(s, voice)} label={`${s.label} spool-up`} /></span>
        </li>
      ))}
    </ul>
  );
}

const DOT: Record<StepState, string> = {
  done: 'bg-ok text-on-accent border-ok',
  active: 'bg-accent/15 text-accent border-accent',
  pending: 'bg-surface-raised text-ink-muted border-line',
  failed: 'bg-action text-on-accent border-action',
};

/** Steps as a row (the slim spool-up on a card) or a numbered column (the guidance panel). */
export function StepProgress({ steps, label = 'Progress', layout = 'row' }: {
  steps: readonly Step[];
  label?: string;
  layout?: 'row' | 'column';
}) {
  const column = layout === 'column';
  return (
    <ol aria-label={label} data-kit="step-progress" className={column ? 'flex flex-col gap-3' : 'flex items-center gap-2'}>
      {steps.map((s, i) => (
        <li
          key={s.id}
          data-state={s.state}
          aria-current={s.state === 'active' ? 'step' : undefined}
          className={column ? 'flex items-start gap-3' : 'flex items-center gap-2 flex-1 min-w-0'}
        >
          <span className={`shrink-0 size-6 rounded-pill border flex items-center justify-center text-caption font-semibold ${DOT[s.state]}`}>
            {s.state === 'done' ? <Icon name="check" size="sm" /> : s.state === 'failed' ? <Icon name="x" size="sm" /> : s.state === 'active' ? <StatusDot state="loading" label="In progress" /> : i + 1}
          </span>
          <span className="flex flex-col min-w-0">
            <span className={`text-caption truncate ${s.state === 'pending' ? 'text-ink-muted' : 'text-ink font-medium'}`}>{s.label}</span>
            {column && s.detail && <span className="text-caption text-ink-muted">{s.detail}</span>}
          </span>
          {!column && i < steps.length - 1 && <span aria-hidden className={`h-px flex-1 min-w-2 ${s.state === 'done' ? 'bg-ok' : 'bg-line'}`} />}
        </li>
      ))}
    </ol>
  );
}
