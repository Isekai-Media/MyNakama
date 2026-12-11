import { Btn } from './Btn.tsx';
import { Icon, type IconName } from './icons.tsx';

export type BannerTone = 'action' | 'attention' | 'info';

const SURFACE: Record<BannerTone, string> = {
  action: 'bg-action/10 border-action/50',
  attention: 'bg-attention/10 border-attention/50',
  info: 'bg-info/10 border-info/40',
};
const ICON_TONE: Record<BannerTone, string> = {
  action: 'text-action',
  attention: 'text-attention',
  info: 'text-info',
};
const ICON: Record<BannerTone, IconName> = { action: 'alert', attention: 'alert', info: 'info' };

/**
 * The one place a screen says "action needed": one banner under the header, one issue, one action. A screen shows at
 * most one; more issues wait in the notification drawer behind the bell (SPEC.md, Status roles). An error reads as an
 * alert to assistive tech; attention and info are polite.
 */
export function ActionBanner({ tone = 'action', title, body, action }: {
  tone?: BannerTone;
  title: string;
  body?: string;
  action?: { label: string; icon?: IconName; onClick?: () => void; loading?: boolean };
}) {
  return (
    <div
      data-kit="action-banner"
      data-tone={tone}
      role={tone === 'action' ? 'alert' : 'status'}
      className={`flex flex-col sm:flex-row sm:items-center gap-3 rounded-card border px-4 py-3 ${SURFACE[tone]}`}
    >
      <span className={`shrink-0 ${ICON_TONE[tone]}`}><Icon name={ICON[tone]} size="xl" /></span>
      <span className="flex flex-col flex-1 min-w-0">
        <span className="text-card-title text-ink">{title}</span>
        {body && <span className="text-body text-ink-muted">{body}</span>}
      </span>
      {action && (
        <Btn
          variant="primary"
          size="md"
          icon={action.icon && <Icon name={action.icon} />}
          loading={action.loading}
          onClick={action.onClick}
          className="self-start sm:self-auto"
        >
          {action.label}
        </Btn>
      )}
    </div>
  );
}
