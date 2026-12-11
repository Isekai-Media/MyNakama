import specMd from '../SPEC.md?raw';
import { parseGroupDocs, spans, type GroupDoc } from './specDocs.ts';
import type { Entry } from './registry.tsx';

/** The spec's Gallery groups, parsed once: the gallery holds no copy of these words (gallery/specDocs.ts). */
export const GROUP_DOCS: GroupDoc[] = parseGroupDocs(specMd);

/** A group's address slug: `#/group/<slug>`. */
export const groupSlug = (group: string) => group.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function groupDoc(group: string): GroupDoc | null {
  return GROUP_DOCS.find((d) => d.group === group) ?? null;
}

/** A page's one-sentence purpose, from its group's Pages list in the spec. */
export function purposeOf(entry: Entry): string | null {
  return groupDoc(entry.group)?.purposes[entry.title] ?? null;
}

/** One spec line, with `code` and **bold**; a bold page title of this group links to that page. */
function Line({ text, links }: { text: string; links: Record<string, string> }) {
  return (
    <>
      {spans(text).map((s, i) => {
        if (s.kind === 'code') return <code key={i} className="font-mono text-mono text-ink bg-surface-raised rounded-control px-1">{s.text}</code>;
        if (s.kind === 'bold') {
          const id = links[s.text];
          return id
            ? <a key={i} href={`#/${id}`} className="font-semibold text-accent hover:underline">{s.text}</a>
            : <strong key={i} className="font-semibold text-ink">{s.text}</strong>;
        }
        return <span key={i}>{s.text}</span>;
      })}
    </>
  );
}

/** A group's overview: what it is for, when to use which, its rules, what to avoid, and a link to each page. */
export function GroupPage({ group, entries }: { group: string; entries: Entry[] }) {
  const doc = groupDoc(group);
  const links = Object.fromEntries(entries.map((e) => [e.title, e.id]));
  if (!doc) return <p className="text-body text-ink-muted">This group has no section in SPEC.md yet.</p>;
  return (
    <div data-group-doc={groupSlug(group)} className="flex flex-col gap-6 max-w-3xl">
      {doc.intro.map((p, i) => <p key={i} className="text-body text-ink"><Line text={p} links={links} /></p>)}
      {(['When to use which', 'Rules', 'Avoid'] as const).map((part) => (
        <section key={part} className="flex flex-col gap-2">
          <h2 className="text-section text-ink">{part}</h2>
          <ul className="flex flex-col gap-1.5 list-disc pl-5 marker:text-ink-muted">
            {doc.parts[part].map((item, i) => <li key={i} className="text-body text-ink"><Line text={item} links={links} /></li>)}
          </ul>
        </section>
      ))}
      <section className="flex flex-col gap-2">
        <h2 className="text-section text-ink">Pages</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {entries.map((e) => (
            <a
              key={e.id}
              href={`#/${e.id}`}
              className="flex flex-col gap-1 rounded-card border border-line bg-surface p-4 hover:border-accent hover:bg-surface-raised"
            >
              <span className="text-card-title text-ink">{e.title}</span>
              <span className="text-caption text-ink-muted">{doc.purposes[e.title] ?? ''}</span>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}
