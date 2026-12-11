/** One filter chosen of a few (All, Twitch, YouTube, Kick), each chip with an optional count. */
export function FilterChips<T extends string>({ label, chips, value, onPick }: {
  label: string;
  chips: ReadonlyArray<{ id: T; label: string; count?: number }>;
  value: T;
  onPick?: (id: T) => void;
}) {
  return (
    <div role="group" aria-label={label} data-kit="filter-chips" className="flex flex-wrap gap-2">
      {chips.map((c) => {
        const on = c.id === value;
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={on}
            onClick={() => onPick?.(c.id)}
            className={[
              'inline-flex items-center gap-1.5 rounded-pill border px-3 py-1 text-caption font-medium cursor-pointer',
              'transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70',
              on ? 'bg-accent text-on-accent border-accent' : 'bg-surface-raised text-ink border-line hover:bg-line',
            ].join(' ')}
          >
            {c.label}
            {c.count !== undefined && <span className={on ? 'opacity-80' : 'text-ink-muted'}>{c.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
