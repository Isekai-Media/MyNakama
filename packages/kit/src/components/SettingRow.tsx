import type { ReactNode } from 'react';

/**
 * One setting: its label, one plain sentence of help, and its control (a toggle, a select, a text field, a
 * segmented row) on the right. A control that needs the row's full width (a slider, a pair of times) goes `below`.
 * `note` is the one line under it that says why it is locked, or what just happened. When the ROW is narrow (a phone,
 * or a half-width column on a wide window) the control drops under the words instead of squeezing them, so a row
 * never scrolls sideways: the row is its own size container (`@container`, Tailwind's container queries).
 */
export function SettingRow({ label, help, control, below, note }: {
  label: string;
  help?: string;
  control?: ReactNode;
  below?: ReactNode;
  note?: ReactNode;
}) {
  return (
    <div data-kit="setting-row" className="@container flex flex-col gap-3 p-row rounded-control border border-line bg-surface-raised min-w-0">
      <div className="flex flex-col gap-3 @sm:flex-row @sm:items-center min-w-0">
        <span className="flex flex-col flex-1 min-w-0">
          <span className="text-body font-medium text-ink">{label}</span>
          {help && <span className="text-caption text-ink-muted">{help}</span>}
        </span>
        {control && <span className="flex items-center gap-2 shrink-0 min-w-0">{control}</span>}
      </div>
      {below && <div className="min-w-0">{below}</div>}
      {note && <div className="text-caption text-ink-muted">{note}</div>}
    </div>
  );
}
