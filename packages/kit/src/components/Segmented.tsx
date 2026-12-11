// From ui/src/components/Segmented.tsx@8f73630, re-tokened. The app's original is deleted; this is the only one (SPEC.md, Primitives that came from the app).
/** A labelled row of radio buttons (Energy, Range): one choice of a few, each with its sentence, when it has one, as a title.
 *  `value` null is a choice not known yet (nothing is checked); `disabled` keeps the row readable and takes no press.
 *  `hideLabel`: the row it sits in already says its name (a settings row's title); the label stays its accessible name. */
const LABEL = 'text-eyebrow font-semibold text-ink-muted uppercase tracking-wider';

export function Segmented<T extends string | number>({ label, choices, value, isDefault, onPick, disabled = false, hideLabel = false }: {
  label: string;
  choices: ReadonlyArray<{ id: T; label: string; sentence?: string }>;
  value: T | null;
  isDefault: boolean;
  onPick: (id: T) => void;
  disabled?: boolean;
  hideLabel?: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      {hideLabel ? null : <span className={LABEL}>{label}</span>}
      <div role="radiogroup" aria-label={label} className="flex rounded-control border border-line overflow-hidden">
        {choices.map((c) => {
          const on = c.id === value;
          return (
            <button
              key={String(c.id)}
              type="button"
              role="radio"
              aria-checked={on}
              title={[c.sentence, on && isDefault ? '(the default for how you use Nakama)' : ''].filter(Boolean).join(' ') || undefined}
              disabled={disabled}
              onClick={() => onPick(c.id)}
              className={[
                'px-2.5 py-1.5 text-caption whitespace-nowrap border-l border-line first:border-l-0 disabled:opacity-50 disabled:cursor-not-allowed',
                on ? 'bg-accent text-on-accent' : 'bg-surface-raised text-ink hover:bg-line',
              ].join(' ')}
            >
              {c.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
