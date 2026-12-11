const BOX = 'w-full min-w-0 px-3 py-2 rounded-control border border-line bg-surface-raised text-body text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent disabled:opacity-50 disabled:cursor-not-allowed aria-invalid:border-action';

/**
 * A labelled box to type a value into: a name, a folder, a number, a time, or (multiline) a page of text. The label is
 * shown above it unless `hideLabel`, and is always what a screen reader reads. `hint` is one line under it; `error`
 * replaces the hint in the action role and marks the box invalid. `onCommit` fires when the person is done (Enter or
 * leaving the box), for a value that is saved to a service, not on every key. Without `value` the box keeps its own
 * text from `defaultValue` (a draft the service corrects on commit); `onCommit` gets the box, so a corrected value can
 * be written back into it. Finding things in a list is SearchField.
 */
export function TextField({
  label, value, defaultValue, onChange, onCommit, type = 'text', placeholder, hint, error, disabled = false, mono = false,
  multiline = false, hideLabel = false, min, max, step,
}: {
  label: string;
  value?: string;
  defaultValue?: string;
  onChange?: (next: string) => void;
  onCommit?: (value: string, box: { value: string }) => void;
  type?: 'text' | 'number' | 'time' | 'url' | 'password';
  placeholder?: string;
  hint?: string;
  error?: string | null;
  disabled?: boolean;
  /** A path, a file name or code: the mono face. */
  mono?: boolean;
  /** A page of text instead of one line. */
  multiline?: boolean;
  hideLabel?: boolean;
  min?: number;
  max?: number;
  step?: number;
}) {
  const note = error || hint;
  const shared = {
    value,
    defaultValue,
    disabled,
    placeholder,
    'aria-label': hideLabel ? label : undefined,
    'aria-invalid': error ? true : undefined,
    'data-kit': 'text-field',
    onBlur: (e: { currentTarget: { value: string } }) => onCommit?.(e.currentTarget.value, e.currentTarget),
  } as const;
  return (
    <label className="flex flex-col gap-1 min-w-0 w-full">
      {!hideLabel && <span className="text-caption text-ink-muted">{label}</span>}
      {multiline ? (
        <textarea {...shared} rows={10} onChange={(e) => onChange?.(e.target.value)} className={`${BOX} min-h-40 resize-y font-mono`} />
      ) : (
        <input
          {...shared}
          type={type}
          min={min}
          max={max}
          step={step}
          onChange={(e) => onChange?.(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') onCommit?.(e.currentTarget.value, e.currentTarget); }}
          className={`${BOX} ${mono ? 'font-mono' : ''}`}
        />
      )}
      {note && <span role={error ? 'alert' : undefined} className={`text-caption ${error ? 'text-action' : 'text-ink-muted'}`}>{note}</span>}
    </label>
  );
}
