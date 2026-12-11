import { Icon, type IconName } from './icons.tsx';

/** An on/off switch with its label and, optionally, an icon before it and its state in words after it. The mic on a
 *  persona card and in the voice card is this switch with the mic icon (one mic state, shown wherever it is needed). */
export function Toggle({ checked, onChange, label, icon, showState = true, disabled = false, hint }: {
  checked: boolean;
  onChange?: (next: boolean) => void;
  label: string;
  icon?: IconName;
  showState?: boolean;
  disabled?: boolean;
  /** Why it cannot be used now, or what a press does: the switch's tooltip. */
  hint?: string;
}) {
  return (
    <span className="inline-flex items-center gap-2">
      {icon && <span className={checked ? 'text-accent' : 'text-ink-muted'}><Icon name={icon} /></span>}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        title={hint}
        data-kit="toggle"
        onClick={() => onChange?.(!checked)}
        className={[
          'relative inline-flex h-6 w-11 shrink-0 items-center rounded-pill border border-line cursor-pointer',
          'transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70',
          'disabled:opacity-40 disabled:cursor-not-allowed',
          checked ? 'bg-accent' : 'bg-surface-raised',
        ].join(' ')}
      >
        <span
          aria-hidden
          className={`inline-block size-4 rounded-pill shadow-control transition-transform duration-200 ${checked ? 'bg-on-accent translate-x-6' : 'bg-ink-muted translate-x-1'}`}
        />
      </button>
      {showState && <span className="text-caption text-ink-muted w-6">{checked ? 'On' : 'Off'}</span>}
    </span>
  );
}
