/**
 * The ONE note template (notebook markdown). A note the companion writes is its header, a title,
 * then its sections; the spoken words are content inside a section and never the shape: a line of them that would
 * read as a heading or a rule is escaped. The store applies it (`NotebookStore.putNote`, `NotebookStore.addEntry`);
 * the app's own edits and old notes are never reshaped by it.
 *
 *   ---            (the door's header, unchanged)
 *   # Title        (the note's name, or a changed note's own title)
 *   ## Note        (the words kept)
 *   ## Heard       (`said:` — the words he spoke), or ## Changed (`changed:` and `said:`) on a change
 *   ## Added       (the dated lines added later, one list item each)
 */

export const TEMPLATE_SECTIONS = { note: 'Note', heard: 'Heard', changed: 'Changed', added: 'Added' } as const;

export interface NoteDraft {
  /** The header block, `---` to `---` with its newline (the door's own fields). */
  front: string;
  /** The note's folded path; its last part names the title. */
  path: string;
  /** The words kept. */
  text: string;
  /** The spoken words the note was kept on, already JSON-quoted by the door (`saidOf`). */
  said: string;
  /** On a change: the note as it was (its title is kept) and `<when> (<by>)`. */
  old?: string;
  changed?: string;
}

const FRONT = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;
const TITLE = /^# (.+)$/m;

/** The title a note gets from its name: the last part of its path, a dash or underscore beside a letter as a space (a date keeps its dashes), first letter up. */
export function noteTitle(path: string): string {
  const leaf = path.slice(path.lastIndexOf('/') + 1).replace(/(?<=\p{L})[-_]+|[-_]+(?=\p{L})/gu, ' ').trim();
  return leaf ? leaf[0]!.toUpperCase() + leaf.slice(1) : 'Note';
}

/** Words go in as content: a line that would open a heading or draw a rule gets a backslash, so it reads as text. */
function asContent(words: string): string {
  return words.replace(/\r\n/g, '\n').split('\n')
    .map((l) => (/^\s{0,3}(#|-{3,}\s*$|\*{3,}\s*$|_{3,}\s*$)/.test(l) ? l.replace(/^(\s*)/, '$1\\') : l))
    .join('\n').trim();
}

const bodyOf = (text: string): string => text.replace(/\r\n/g, '\n').replace(FRONT, '');

/** A whole note in the template. */
export function renderNote(d: NoteDraft): string {
  const kept = d.old !== undefined ? TITLE.exec(bodyOf(d.old))?.[1]?.trim() : undefined;
  const front = d.front && !d.front.endsWith('\n') ? `${d.front}\n` : d.front;
  const tail = d.changed !== undefined
    ? [`## ${TEMPLATE_SECTIONS.changed}`, '', `changed: ${d.changed}`, `said: ${d.said}`]
    : [`## ${TEMPLATE_SECTIONS.heard}`, '', `said: ${d.said}`];
  return `${front}${[`# ${kept || noteTitle(d.path)}`, '', `## ${TEMPLATE_SECTIONS.note}`, '', asContent(d.text), '', ...tail, ''].join('\n')}`;
}

/** Is this note in the template (a title, then a Note section)? Old notes are not, and are never reshaped. */
export function isTemplated(text: string): boolean {
  const body = bodyOf(text);
  return /^# .+$/m.test(body) && new RegExp(`^## ${TEMPLATE_SECTIONS.note}$`, 'm').test(body);
}

/** One dated entry added to a note: under the Added section in a templated note (opened once), and at the very end
 *  of an old note exactly as before. */
export function addEntry(old: string, line: string): string {
  const sep = old.endsWith('\n') || old === '' ? '' : '\n';
  if (!isTemplated(old) || new RegExp(`^## ${TEMPLATE_SECTIONS.added}$`, 'm').test(old)) return `${old}${sep}${line}`;
  const open = old.endsWith('\n\n') ? '' : old.endsWith('\n') ? '\n' : '\n\n';
  return `${old}${open}## ${TEMPLATE_SECTIONS.added}\n\n${line}`;
}

/** The words a note keeps, without its header: the Note section of a templated note (its escapes undone), or an old
 *  note's text up to its `said:` line. The keeper speaks these as a reminder. */
export function noteWords(text: string): string {
  const body = bodyOf(text);
  if (!isTemplated(body)) return body.split('\nsaid: ')[0]!.trim();
  const lines = body.split('\n');
  const start = lines.indexOf(`## ${TEMPLATE_SECTIONS.note}`) + 1;
  const end = lines.findIndex((l, i) => i >= start && /^## /.test(l));
  return lines.slice(start, end < 0 ? undefined : end).map((l) => l.replace(/^(\s*)\\(?=[#*_-])/, '$1')).join('\n').trim();
}
