/**
 * The notebook's small markdown reader. Pure: a note's text in, plain data out; the page
 * builds elements from it (`NoteMarkdown.tsx`), so a note's text is only ever text: no HTML string is made here, and
 * markup inside a note (`<script>`, `<img onerror>`) stays characters. A link reads as its text and its address.
 *
 * Covers what the notebook writes and what a person types: the header block, headings, paragraphs, lists (with
 * indented lines under an item), tables, quotes, fenced code, rules; inline bold, italic and code, and `\` escapes.
 */

export type Inline = { kind: 'text' | 'strong' | 'em' | 'code'; text: string };
export interface ListItem { text: string; sub: string[] }
export type Block =
  | { kind: 'meta'; lines: string[] }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; lines: string[] }
  | { kind: 'list'; ordered: boolean; items: ListItem[] }
  | { kind: 'table'; columns: string[]; rows: string[][] }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'code'; text: string }
  | { kind: 'rule' };

const FRONT = /^---\n([\s\S]*?)\n---(?:\n|$)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^ {0,3}([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const FENCE = /^ {0,3}(```|~~~)/;
const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

/** One table row's cells (`| a | b |`); a `\|` stays in its cell. */
export function cells(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  const body = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c === '\\' && body[i + 1] === '|') { cur += '|'; i++; continue; }
    if (c === '|') { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out;
}

const isTableStart = (lines: string[], i: number): boolean =>
  lines[i]!.includes('|') && i + 1 < lines.length && lines[i + 1]!.includes('-') && TABLE_SEP.test(lines[i + 1]!) && lines[i + 1]!.includes('|');

/** A note's blocks. The header block (`---` … `---`) at the very top is kept apart as `meta`. */
export function parseNote(text: string): Block[] {
  let src = text.replace(/\r\n?/g, '\n');
  const blocks: Block[] = [];
  const front = FRONT.exec(src);
  if (front) {
    blocks.push({ kind: 'meta', lines: front[1]!.split('\n').filter((l) => l.trim()) });
    src = src.slice(front[0].length);
  }
  const lines = src.split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) { i++; continue; }
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trimStart().startsWith(fence[1]!)) body.push(lines[i++]!);
      i++;
      blocks.push({ kind: 'code', text: body.join('\n') });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) { blocks.push({ kind: 'heading', level: h[1]!.length, text: h[2]! }); i++; continue; }
    if (RULE.test(line)) { blocks.push({ kind: 'rule' }); i++; continue; }
    if (isTableStart(lines, i)) {
      const columns = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes('|')) {
        const row = cells(lines[i++]!);
        rows.push(columns.map((_, c) => row[c] ?? ''));
      }
      blocks.push({ kind: 'table', columns, rows });
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i]!)) quote.push(lines[i++]!.replace(/^ {0,3}> ?/, ''));
      blocks.push({ kind: 'quote', lines: quote });
      continue;
    }
    const first = ITEM.exec(line);
    if (first) {
      const ordered = /\d/.test(first[1]!);
      const items: ListItem[] = [];
      while (i < lines.length) {
        const m = ITEM.exec(lines[i]!);
        if (m && /\d/.test(m[1]!) === ordered) { items.push({ text: m[2]!, sub: [] }); i++; continue; }
        // An indented line under an item belongs to it (the notebook's `  said:` line).
        if (items.length && /^\s{2,}\S/.test(lines[i]!) && !ITEM.exec(lines[i]!)) { items[items.length - 1]!.sub.push(lines[i++]!.trim()); continue; }
        break;
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !HEADING.test(lines[i]!) && !ITEM.test(lines[i]!) && !FENCE.test(lines[i]!)
      && !/^ {0,3}>/.test(lines[i]!) && !(para.length && RULE.test(lines[i]!)) && !isTableStart(lines, i)) para.push(lines[i++]!);
    blocks.push({ kind: 'paragraph', lines: para });
  }
  return blocks;
}

/** One line's inline marks: `**bold**`, `*italic*` / `_italic_`, `` `code` ``, `\` escapes, and a link as
 *  "text (address)". An unclosed mark is text. */
export function parseInline(line: string): Inline[] {
  const out: Inline[] = [];
  const push = (kind: Inline['kind'], text: string) => {
    const last = out[out.length - 1];
    if (kind === 'text' && last?.kind === 'text') last.text += text;
    else if (text) out.push({ kind, text });
  };
  let i = 0;
  while (i < line.length) {
    const c = line[i]!;
    if (c === '\\' && i + 1 < line.length && /[!-/:-@[-`{-~]/.test(line[i + 1]!)) { push('text', line[i + 1]!); i += 2; continue; }
    if (c === '`') {
      const end = line.indexOf('`', i + 1);
      if (end > i + 1) { push('code', line.slice(i + 1, end)); i = end + 1; continue; }
    }
    if (line.startsWith('**', i) || line.startsWith('__', i)) {
      const mark = line.slice(i, i + 2);
      const end = line.indexOf(mark, i + 2);
      if (end > i + 2) { push('strong', unescape(line.slice(i + 2, end))); i = end + 2; continue; }
    }
    if ((c === '*' || c === '_') && line[i + 1] && line[i + 1] !== ' ') {
      const end = line.indexOf(c, i + 1);
      if (end > i + 1 && line[end - 1] !== ' ') { push('em', unescape(line.slice(i + 1, end))); i = end + 1; continue; }
    }
    if (c === '[') {
      const link = /^\[([^\]]*)\]\(([^)\s]*)\)/.exec(line.slice(i));
      if (link) { push('text', link[2] ? `${unescape(link[1]!)} (${link[2]})` : unescape(link[1]!)); i += link[0].length; continue; }
    }
    push('text', c);
    i++;
  }
  return out;
}

const unescape = (s: string): string => s.replace(/\\([!-/:-@[-`{-~])/g, '$1');

/** A table cell or other plain place: the marks dropped, the words kept. */
export const plainText = (line: string): string => parseInline(line).map((p) => p.text).join('');
