// From ui/src/components/ProBadge.tsx@8f73630, re-tokened. The app's original is deleted; this is the only one (SPEC.md, Primitives that came from the app).
/** A small "PRO" pill marking an ultra/premium feature. */
export function ProBadge({ className = '' }: { className?: string }) {
  return (
    <span
      title="Ultra / Pro feature"
      className={[
        'inline-flex items-center rounded px-1.5 py-0.5 text-badge font-bold uppercase tracking-wider',
        'bg-gradient-to-r from-accent to-accent-2 text-on-accent shadow-control',
        className,
      ].join(' ')}
    >
      Pro
    </span>
  );
}
