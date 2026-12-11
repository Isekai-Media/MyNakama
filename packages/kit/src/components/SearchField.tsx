/** A box to find things in a list by typing (a viewer by name). Its label is read aloud and shown as the hint. */
export function SearchField({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <input
      type="search"
      data-kit="search-field"
      aria-label={label}
      placeholder={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full min-w-0 px-3 py-2 rounded-control border border-line bg-surface-raised text-body text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
    />
  );
}
