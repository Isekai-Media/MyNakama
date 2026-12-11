import { EmptyState } from './EmptyState.tsx';
import { IconBtn } from './IconBtn.tsx';
import { StatusPill } from './StatusPill.tsx';
import type { Tone } from './tone.ts';

/** A SYSTEM notice (a connection, a build, a setting). Stream events are EventRow's, never the drawer's. */
export type NoticeSeverity = 'action' | 'attention' | 'info';

export const SEVERITY: Record<NoticeSeverity, { tone: Tone; label: string }> = {
  action: { tone: 'error', label: 'Action needed' },
  attention: { tone: 'warning', label: 'Attention' },
  info: { tone: 'info', label: 'Info' },
};

export interface Notice {
  id: string;
  severity: NoticeSeverity;
  title: string;
  detail?: string;
  /** Already worded ("Just now", "8 min ago"). */
  time: string;
  read?: boolean;
}

/** The one drawer behind the bell: every system notice, new first, then earlier. Where it sits on the screen is the
 *  caller's; the drawer is only its panel. */
export function NotificationDrawer({ notices, onClose, onOpen }: {
  notices: readonly Notice[];
  onClose?: () => void;
  onOpen?: (id: string) => void;
}) {
  const fresh = notices.filter((n) => !n.read);
  const earlier = notices.filter((n) => n.read);
  return (
    <aside
      data-kit="notification-drawer"
      aria-label="Notifications"
      className="flex flex-col gap-3 w-full sm:w-96 max-h-[80vh] overflow-y-auto p-card rounded-card border border-line bg-surface shadow-overlay"
    >
      <header className="flex items-center gap-2">
        <h2 className="text-section text-ink flex-1">Notifications</h2>
        {onClose && <IconBtn icon="x" label="Close notifications" onClick={onClose} />}
      </header>
      {notices.length === 0 ? (
        <EmptyState icon="bell" title="All quiet" body="Nothing needs you. Connection and build notices land here." />
      ) : (
        <>
          {fresh.length > 0 && <Group title={`New (${fresh.length})`} notices={fresh} onOpen={onOpen} />}
          {earlier.length > 0 && <Group title="Earlier" notices={earlier} onOpen={onOpen} />}
        </>
      )}
    </aside>
  );
}

function Group({ title, notices, onOpen }: { title: string; notices: readonly Notice[]; onOpen?: (id: string) => void }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-eyebrow uppercase tracking-wider text-ink-muted">{title}</h3>
      {notices.map((n) => <Item key={n.id} notice={n} onOpen={onOpen} />)}
    </section>
  );
}

function Item({ notice, onOpen }: { notice: Notice; onOpen?: (id: string) => void }) {
  const s = SEVERITY[notice.severity];
  return (
    <button
      type="button"
      data-kit="notification-item"
      data-severity={notice.severity}
      onClick={() => onOpen?.(notice.id)}
      className="w-full text-left flex flex-col gap-1 p-row rounded-control border border-line bg-surface-raised hover:bg-line cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
    >
      <span className="flex items-center gap-2">
        <StatusPill tone={s.tone} label={s.label} dot={!notice.read} />
        <span className="text-caption text-ink-muted ml-auto">{notice.time}</span>
      </span>
      <span className="text-body font-semibold text-ink">{notice.title}</span>
      {notice.detail && <span className="text-caption text-ink-muted">{notice.detail}</span>}
    </button>
  );
}
