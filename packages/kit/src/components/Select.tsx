import { Icon } from './icons.tsx';

/**
 * One choice out of a list too long, or too changeable, for a Segmented row: a monitor, a companion, a scene's
 * behaviour, a group. The label is shown beside it unless `hideLabel`, and is always what a screen reader reads.
 * `value` null is a choice not known yet: the box shows `placeholder` and nothing is picked.
 */
export function Select<T extends string>({ label, value, choices, onChange, disabled = false, hideLabel = false, placeholder, hint }: {
  label: string;
  value: T | null;
  choices: ReadonlyArray<{ id: T; label: string }>;
  onChange: (next: T) => void;
  disabled?: boolean;
  hideLabel?: boolean;
  placeholder?: string;
  /** Why it cannot be used now, or what the choice does: the box's tooltip. */
  hint?: string;
}) {
  return (
    <label className="inline-flex items-center gap-2 min-w-0">
      {!hideLabel && <span className="text-caption text-ink-muted whitespace-nowrap">{label}</span>}
      <span className="relative inline-flex min-w-0">
        <select
          data-kit="select"
          aria-label={hideLabel ? label : undefined}
          value={value ?? ''}
          disabled={disabled}
          title={hint}
          onChange={(e) => onChange(e.target.value as T)}
          className="appearance-none min-w-0 max-w-full pl-3 pr-8 py-1.5 rounded-control border border-line bg-surface-raised text-body text-ink cursor-pointer focus:outline-none focus:border-accent disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {value === null && <option value="" disabled>{placeholder ?? 'Choose…'}</option>}
          {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        <span aria-hidden className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted"><Icon name="chevronDown" /></span>
      </span>
    </label>
  );
}
