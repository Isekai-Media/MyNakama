/**
 * Reads SPEC.md's "Gallery groups" section, so every group overview page and every page's purpose line render from
 * the spec's own words: a sentence lives in one place. Pure text parsing, shared with the tests (test/docs.test.ts).
 *
 * The shape it reads: `## Gallery groups`, then one `### <Group>` per sidebar group, whose first paragraphs say what
 * the group is for, followed by four `#### ` parts in this order: When to use which, Rules, Avoid, Pages. Each part is
 * a `- ` list; a Pages item is `- **<page title>**: <purpose>`.
 */
export const DOC_SECTION = 'Gallery groups';
export const DOC_PARTS = ['When to use which', 'Rules', 'Avoid', 'Pages'] as const;
export type DocPart = (typeof DOC_PARTS)[number];

export interface GroupDoc {
  group: string;
  /** What the group is for: its paragraphs, each joined onto one line. */
  intro: string[];
  /** Each part's list items, each joined onto one line (an item may wrap in the file). */
  parts: Record<DocPart, string[]>;
  /** Page title → its one-sentence purpose, from the Pages part. */
  purposes: Record<string, string>;
}

/** The body of a `## <title>` section, up to the next `## ` heading. */
export function section(md: string, title: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => l.trim() === `## ${title}`);
  if (start < 0) return '';
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n');
}

/** Paragraphs (blank-line separated), each joined onto one line. */
function paragraphs(text: string): string[] {
  return text.split(/\n\s*\n/).map((p) => p.split('\n').map((l) => l.trim()).join(' ').trim()).filter(Boolean);
}

/** A `- ` list's items, with wrapped continuation lines joined onto their item. */
export function listItems(text: string): string[] {
  const items: string[] = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    if (t.startsWith('- ')) items.push(t.slice(2).trim());
    else if (items.length > 0) items[items.length - 1] += ` ${t}`;
  }
  return items;
}

/** `**Title**: purpose` → [title, purpose]; anything else → null. */
export function purposeOf(item: string): [string, string] | null {
  const m = /^\*\*(.+?)\*\*:\s*(.+)$/.exec(item);
  return m ? [m[1]!, m[2]!] : null;
}

/** Every group of SPEC.md's Gallery groups section, in the file's order. */
export function parseGroupDocs(md: string): GroupDoc[] {
  const body = section(md, DOC_SECTION);
  return body.split(/^### /m).slice(1).map((chunk) => {
    const [head, ...rest] = chunk.split('\n');
    const text = rest.join('\n');
    const [intro = '', ...partChunks] = text.split(/^#### /m);
    const parts = Object.fromEntries(DOC_PARTS.map((p) => [p, [] as string[]])) as Record<DocPart, string[]>;
    for (const pc of partChunks) {
      const [name, ...lines] = pc.split('\n');
      const key = DOC_PARTS.find((p) => p === name!.trim());
      if (key) parts[key] = listItems(lines.join('\n'));
    }
    const purposes = Object.fromEntries(parts.Pages.flatMap((i) => {
      const p = purposeOf(i);
      return p ? [p] : [];
    }));
    return { group: head!.trim(), intro: paragraphs(intro), parts, purposes };
  });
}

/** The part names as written in the file, under each group, in order (the test checks every group keeps all four). */
export function partOrder(md: string, group: string): string[] {
  const body = section(md, DOC_SECTION);
  const chunk = body.split(/^### /m).find((c) => c.split('\n')[0]!.trim() === group) ?? '';
  return [...chunk.matchAll(/^#### (.+)$/gm)].map((m) => m[1]!.trim());
}

/** Inline spans of a spec line: plain text, `code` and **bold**, in order. */
export type Span = { kind: 'text' | 'code' | 'bold'; text: string };
export function spans(line: string): Span[] {
  const out: Span[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let last = 0;
  for (const m of line.matchAll(re)) {
    if (m.index! > last) out.push({ kind: 'text', text: line.slice(last, m.index) });
    out.push(m[1] !== undefined ? { kind: 'code', text: m[1] } : { kind: 'bold', text: m[2]! });
    last = m.index! + m[0].length;
  }
  if (last < line.length) out.push({ kind: 'text', text: line.slice(last) });
  return out;
}
