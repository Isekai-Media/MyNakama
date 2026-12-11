import type { ReactNode } from 'react';

/**
 * The talk box's two parts the kit does not have yet (no header, no close button; the field grows
 * to about five lines, then scrolls inside itself). Both draw with the kit's own theme tokens and nothing else. This
 * file leaves when the kit gains a headerless panel and a growing text field (the ask is on the trial card).
 */

/** The bubble: the kit Card's surface (padding, corner, line, raised shadow) with no title row and no close. */
export function TalkBubble({ children }: { children: ReactNode }) {
  return (
    <div data-talk-bubble="" className="flex flex-col gap-3 p-card rounded-card border border-line bg-surface shadow-raised min-w-0 overflow-hidden">
      {children}
    </div>
  );
}

/** The kit TextField's box, as a field that starts one line tall and grows with the words to five, then scrolls. */
const GROW_BOX = 'w-full min-w-0 px-3 py-2 rounded-control border border-line bg-surface-raised text-body text-ink '
  + 'placeholder:text-ink-muted focus:outline-none focus:border-accent disabled:opacity-50 disabled:cursor-not-allowed '
  + 'resize-none field-sizing-content min-h-[calc(1lh+1rem+2px)] max-h-[calc(5lh+1rem+2px)] overflow-y-auto';

export function GrowField({ label, value, placeholder, disabled, onChange }: {
  label: string;
  value: string;
  placeholder?: string;
  disabled?: boolean;
  onChange: (next: string) => void;
}) {
  return (
    <textarea
      data-talk-field=""
      aria-label={label}
      rows={1}
      autoFocus
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className={GROW_BOX}
    />
  );
}
