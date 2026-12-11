import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons.tsx';
import { StatusPill } from './StatusPill.tsx';
import type { Tone } from './tone.ts';

/**
 * One row of a list: an icon in a well, a title and a detail line, its state, and its action on the right (one, or two
 * of the row's own, such as a helper's Start and Open CLI, which the row spaces). A setting
 * is the same row: its control (a toggle) is the action, `wrap` lets its sentence run to a second line instead of
 * being cut, and `below` holds a control that needs the row's full width (a slider). A cut detail line keeps its
 * full text as the tooltip. `onOpen` makes the whole row one press that opens what it names (a Settings panel), with
 * a chevron at its end; a row that opens has no action of its own.
 */
export function ListRow({ icon, title, detail, state, action, below, wrap = false, onOpen }: {
  icon: IconName;
  title: string;
  detail?: string;
  state?: { tone: Tone; label: string };
  action?: ReactNode;
  below?: ReactNode;
  wrap?: boolean;
  onOpen?: () => void;
}) {
  return (
    <div data-kit="list-row" className="flex flex-col gap-3 p-row rounded-control border border-line bg-surface-raised">
      <Top onOpen={onOpen}>
        <span className="shrink-0 size-10 rounded-control bg-accent/15 text-accent flex items-center justify-center">
          <Icon name={icon} size="lg" />
        </span>
        <span className="flex flex-col flex-1 min-w-0">
          <span className="text-body font-medium text-ink truncate">{title}</span>
          {detail && (
            <span title={wrap ? undefined : detail} className={`text-caption text-ink-muted ${wrap ? '' : 'truncate'}`}>{detail}</span>
          )}
        </span>
        {state && <StatusPill tone={state.tone} label={state.label} />}
        {!onOpen && action && <span className="flex items-center gap-2 shrink-0">{action}</span>}
        {onOpen && <span aria-hidden className="shrink-0 text-ink-muted"><Icon name="chevronRight" /></span>}
      </Top>
      {below}
    </div>
  );
}

/** The row's top line: a plain line, or one press when the row opens something. */
function Top({ onOpen, children }: { onOpen?: () => void; children: ReactNode }) {
  if (!onOpen) return <div className="flex items-center gap-3">{children}</div>;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex items-center gap-3 w-full text-left cursor-pointer rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
    >
      {children}
    </button>
  );
}
