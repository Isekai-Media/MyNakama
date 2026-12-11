import { Icon, type IconName } from './icons.tsx';
import { StatusPill } from './StatusPill.tsx';
import type { Tone } from './tone.ts';
import type { ChatPlatform } from './ChatLine.tsx';

/** A STREAM event, with the field names of Nakama's `AlertEvent` (kind, user, platform, ts, test). System alerts never
 *  come here: they are the action banner's and the notification drawer's (SPEC.md, Status roles). `kind` takes the
 *  daemon's words; an unknown word still shows, with the star. */
export type AlertKind = 'follow' | 'sub' | 'resub' | 'giftsub' | 'raid' | 'cheer' | 'host' | 'member' | 'superchat';
/** How soon the companion reacts: now (a celebration), queued (when it is free), noted (no reaction). */
export type EventUrgency = 'now' | 'queued' | 'noted';

const KIND: Record<AlertKind, { icon: IconName; label: string }> = {
  follow: { icon: 'userPlus', label: 'Follow' },
  sub: { icon: 'star', label: 'Sub' },
  resub: { icon: 'star', label: 'Resub' },
  giftsub: { icon: 'gift', label: 'Gift sub' },
  raid: { icon: 'users', label: 'Raid' },
  cheer: { icon: 'zap', label: 'Cheer' },
  host: { icon: 'users', label: 'Host' },
  member: { icon: 'star', label: 'Member' },
  superchat: { icon: 'chat', label: 'Super Chat' },
};

export const URGENCY: Record<EventUrgency, { tone: Tone; label: string }> = {
  now: { tone: 'active', label: 'React now' },
  queued: { tone: 'info', label: 'Queued' },
  noted: { tone: 'idle', label: 'Noted' },
};

export function EventRow({ kind, user, platform, detail, time, urgency, test = false }: {
  kind: AlertKind | (string & {});
  user: string;
  platform: ChatPlatform;
  /** Already worded from the alert's params ("5 months", "42 viewers", "500 bits"). */
  detail?: string;
  /** Already worded ("12:03", "2 min ago"). */
  time: string;
  /** How soon the companion reacts, when the app knows it; absent, no urgency is shown (never a guess). */
  urgency?: EventUrgency;
  test?: boolean;
}) {
  const k = KIND[kind as AlertKind] ?? { icon: 'star' as IconName, label: kind };
  const u = urgency ? URGENCY[urgency] : null;
  return (
    <div data-kit="event-row" data-kind={kind} data-platform={platform} className="flex items-center gap-3 p-row rounded-control border border-line bg-surface-raised">
      <span className="shrink-0 size-9 rounded-control bg-accent-2/15 text-accent-2 flex items-center justify-center" aria-label={k.label}>
        <Icon name={k.icon} size="lg" />
      </span>
      <span className="flex flex-col flex-1 min-w-0">
        <span className="text-body text-ink truncate"><span className="font-semibold">{user}</span> · {k.label}</span>
        {detail && <span className="text-caption text-ink-muted truncate">{detail}</span>}
      </span>
      <span className="flex flex-col items-end gap-1 shrink-0">
        <span className="flex gap-1">
          {test && <StatusPill tone="idle" label="Test" dot={false} />}
          {u && <StatusPill tone={u.tone} label={u.label} dot={false} />}
        </span>
        <span className="text-caption text-ink-muted">{time}</span>
      </span>
    </div>
  );
}
