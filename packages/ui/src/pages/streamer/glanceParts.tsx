import type { ReactNode } from 'react';

/**
 * The At a glance card's one type standard, on the kit's text rules (`packages/kit` README,
 * "Text rules"; `src/theme/text.css`): a group's title is a real heading (`type-subheader`, an h3), a fact's label is
 * a hint (`type-hint`), its value is body text (`type-body`), and a note under the facts is a hint. A heading reads
 * louder than its values; no size or colour is set here beside a role.
 */
export function GlanceGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section data-part="glance-group" aria-label={title} className="flex flex-col gap-2 min-w-0">
      <h3 className="type-subheader">{title}</h3>
      {children}
    </section>
  );
}

/** A group's facts: a label and its value in words each. A fact not known says so in its value; it never guesses. */
export function GlanceFacts({ items }: { items: ReadonlyArray<{ id: string; label: string; value: string }> }) {
  return (
    <dl data-part="glance-facts" className="grid grid-cols-3 gap-x-3 gap-y-1 min-w-0">
      {items.map((i) => (
        <div key={i.id} className="contents">
          <dt className="type-hint min-w-0">{i.label}</dt>
          <dd className="type-body col-span-2 break-words min-w-0">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A quiet line under a group's facts: what the numbers cover, where a fact comes from. */
export const GlanceNote = ({ children }: { children: ReactNode }) => <p className="type-hint">{children}</p>;
