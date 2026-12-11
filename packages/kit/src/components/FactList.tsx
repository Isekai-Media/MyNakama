/** Facts read from a service, a label and its value in words each ("Version 0.1.0", "Commit unknown"). A fact not
 *  known says so in its value; the list never guesses. */
export function FactList({ items }: { items: ReadonlyArray<{ id: string; label: string; value: string }> }) {
  return (
    <dl data-kit="fact-list" className="grid grid-cols-3 gap-x-3 gap-y-1 min-w-0">
      {items.map((i) => (
        <div key={i.id} className="contents">
          <dt className="text-caption text-ink-muted min-w-0">{i.label}</dt><dd className="col-span-2 text-body text-ink break-words min-w-0">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}
