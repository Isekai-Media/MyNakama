import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons.tsx';
import { StatusPill } from './StatusPill.tsx';
import type { Tone } from './tone.ts';

/**
 * A readable history: one entry per thing said or done, in order, with day dividers between days. Shaped after
 * Nakama's saved memory line (`RecordLine`: `ts`, `who`, `kind`, `text`, `test`, `hidden`). Every value is drawn as
 * text, so markup in a viewer's words shows as the characters they typed.
 */
export function Timeline({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <ol data-kit="timeline" aria-label={label} className="flex flex-col min-w-0">
      {children}
    </ol>
  );
}

/** Where one day ends and the next begins, worded already ("Tue 18 Nov 2026"). */
export function TimelineDay({ label }: { label: string }) {
  return (
    <li data-kit="timeline-day" role="separator" aria-label={label} className="flex items-center gap-3 py-2">
      <span className="text-eyebrow font-semibold uppercase tracking-wider text-ink-muted whitespace-nowrap">{label}</span>
      <span aria-hidden className="h-px flex-1 bg-line" />
    </li>
  );
}

/** Who said a line: the companion, or a person (the user or a viewer). */
export type TimelineSpeaker = 'companion' | 'person';
/** Literal classes, so Tailwind sees both. */
const SPEAKER_INK: Record<TimelineSpeaker, string> = { companion: 'text-speaker-companion', person: 'text-speaker-person' };

/**
 * One entry: when (a worded time and its machine time), who (a speaker or a source), what kind it is (words and an
 * icon), what was said or what happened, and its marks (test, hidden). `stream` names the stream it belongs to, for a
 * list that crosses streams. An empty `who` (a hidden line) leaves the name out; the marks still show. `speaker` tells who
 * said it (the companion, or a person: the user or a viewer) and draws the name in that speaker's theme colour
 * (`text.css`); the words stay the normal text colour, so only
 * the name is colour coded. With no speaker an entry reads as it always has.
 */
export function TimelineEntry({ time, dateTime, who, kind, text, marks = [], stream, speaker }: {
  time: string;
  /** ISO time, for the `<time>` element. */
  dateTime: string;
  who: string;
  kind: { label: string; icon: IconName; tone: Tone };
  text: string;
  marks?: readonly string[];
  stream?: string;
  speaker?: TimelineSpeaker;
}) {
  const ink = speaker ? SPEAKER_INK[speaker] : 'text-ink';
  return (
    <li data-kit="timeline-entry" data-speaker={speaker} className="flex gap-3 min-w-0">
      <span aria-hidden className="flex flex-col items-center shrink-0">
        <span className="size-8 rounded-pill bg-surface-raised border border-line text-ink-muted flex items-center justify-center">
          <Icon name={kind.icon} size="sm" />
        </span>
        <span className="w-px flex-1 bg-line" />
      </span>
      <span className="flex flex-col gap-1 flex-1 min-w-0 pb-4">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <time dateTime={dateTime} className="text-caption text-ink-muted whitespace-nowrap">{time}</time>
          {who && <span className={`text-body font-semibold ${ink} break-all`}>{who}</span>}
          <StatusPill tone={kind.tone} label={kind.label} dot={false} />
          {marks.map((m) => <StatusPill key={m} tone="idle" label={m} dot={false} />)}
          {stream && <span className="text-caption text-ink-muted whitespace-nowrap">{stream}</span>}
        </span>
        {text && <span className="text-body text-ink break-words whitespace-pre-wrap">{text}</span>}
      </span>
    </li>
  );
}
