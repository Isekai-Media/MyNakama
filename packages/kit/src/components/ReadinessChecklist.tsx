import { Icon, type IconName } from './icons.tsx';
import { StatusDot } from './StatusDot.tsx';
import { StatusPill } from './StatusPill.tsx';
import { TONE_TEXT, type Tone } from './tone.ts';

export type CheckState = 'ok' | 'attention' | 'blocked' | 'checking';

export interface ReadinessItem {
  id: string;
  label: string;
  detail: string;
  state: CheckState;
}

const CHECK: Record<CheckState, { tone: Tone; icon: IconName | null }> = {
  ok: { tone: 'ok', icon: 'check' },
  attention: { tone: 'warning', icon: 'alert' },
  blocked: { tone: 'error', icon: 'x' },
  checking: { tone: 'loading', icon: null },
};

/** The list's verdict comes from its items, so it can never say Ready over a blocked dependency. */
export function readinessOf(items: readonly ReadinessItem[]): { tone: Tone; label: string } {
  if (items.length === 0) return { tone: 'idle', label: 'Nothing to check' };
  if (items.some((i) => i.state === 'blocked')) return { tone: 'error', label: 'Not ready' };
  if (items.some((i) => i.state === 'checking')) return { tone: 'loading', label: 'Checking' };
  if (items.some((i) => i.state === 'attention')) return { tone: 'warning', label: 'Ready, with notes' };
  return { tone: 'ok', label: 'Ready' };
}

/** What a live stream needs, one line each, with the verdict on top. */
export function ReadinessChecklist({ items }: { items: readonly ReadinessItem[] }) {
  const verdict = readinessOf(items);
  return (
    <div data-kit="readiness-checklist" className="flex flex-col gap-2">
      <span className="self-start"><StatusPill tone={verdict.tone} label={verdict.label} /></span>
      <ul className="flex flex-col divide-y divide-line">
        {items.map((i) => {
          const c = CHECK[i.state];
          return (
            <li key={i.id} data-state={i.state} className="flex items-center gap-3 py-2">
              <span className={`shrink-0 ${TONE_TEXT[c.tone]}`}>{c.icon ? <Icon name={c.icon} /> : <StatusDot state="loading" label="Checking" />}</span>
              <span className="text-body font-medium text-ink flex-1">{i.label}</span>
              <span className="text-caption text-ink-muted text-right">{i.detail}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
