import { TONE_DOT, TONE_PILL, type Tone } from './tone.ts';

/** A state in words, on the thing it belongs to: a dot (it pulses while loading) and a short label. */
export function StatusPill({ tone, label, dot = true }: { tone: Tone; label: string; dot?: boolean }) {
  return (
    <span
      data-kit="status-pill"
      data-tone={tone}
      className={`inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-0.5 text-caption font-medium whitespace-nowrap ${TONE_PILL[tone]}`}
    >
      {dot && <span aria-hidden className={`w-1.5 h-1.5 rounded-pill ${TONE_DOT[tone]}`} />}
      {label}
    </span>
  );
}
