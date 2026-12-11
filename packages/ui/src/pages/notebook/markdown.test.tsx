/**
 * The notebook's markdown: a note shows as headers, tables, lists and
 * paragraphs, built as React elements from a small parser, never as an HTML string. A note's own markup is text.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseInline, parseNote } from './markdown.ts';
import { NoteMarkdown } from './NoteMarkdown.tsx';

const html = (text: string, ext: 'md' | 'txt' = 'md') => renderToStaticMarkup(<NoteMarkdown text={text} ext={ext} />);

describe('criterion 2: a note never becomes markup', () => {
  const HOSTILE = '# Hi <script>alert(1)</script>\n\n<img src=x onerror="alert(2)">\n\n| a | b |\n|---|---|\n| <script>x</script> | **<img onerror=y>** |\n\n- <iframe src="javascript:alert(3)">\n\n[click](javascript:alert(4))';

  it('a <script> and an <img onerror> show as text: no element is made from them', () => {
    const out = html(HOSTILE);
    expect(out).not.toMatch(/<script|<img|<iframe|<a[\s>]/i);
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(out).toContain('&lt;img src=x onerror=&quot;alert(2)&quot;&gt;');
    expect(out).not.toMatch(/<[^>]*\son[a-z]+=/i);
    expect(out).not.toMatch(/<[^>]*href=/i);
  });

  it('a link reads as its text and its address, never a link', () => {
    expect(html('see [the wiki](https://example.com)')).toContain('the wiki (https://example.com)');
  });

  it('the screen never hands the browser an HTML string', () => {
    for (const f of ['NoteMarkdown.tsx', 'markdown.ts', 'NotebookPanel.tsx']) {
      const src = readFileSync(fileURLToPath(new URL(`./${f}`, import.meta.url)), 'utf8');
      expect(src, f).not.toMatch(/dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|DOMParser/);
    }
  });
});

describe('criterion 1: headers, tables, lists and paragraphs', () => {
  const NOTE = [
    '---', 'type: notebook-note', 'created: 2026-12-06T10:00', 'by: voice', '---',
    '# Zelda', '', '## Note', '', 'I like the **water** temple, and *Link* uses `hookshot`.', 'Second line.', '',
    '| Boss | Item |', '| --- | :-: |', '| Morpha | Longshot |', '', '1. first', '2. second', '',
    '## Added', '', '- 2026-12-06 10:05 (voice): the music', '  said: "add the music"', '',
  ].join('\n');
  const blocks = parseNote(NOTE);

  it('parses each block', () => {
    expect(blocks.map((b) => b.kind)).toEqual(['meta', 'heading', 'heading', 'paragraph', 'table', 'list', 'heading', 'list']);
    expect(blocks[1]).toMatchObject({ kind: 'heading', level: 1 });
    expect(blocks[4]).toEqual({ kind: 'table', columns: ['Boss', 'Item'], rows: [['Morpha', 'Longshot']] });
    expect(blocks[5]).toMatchObject({ kind: 'list', ordered: true });
    expect(blocks[7]).toMatchObject({ kind: 'list', ordered: false, items: [{ sub: ['said: "add the music"'] }] });
  });

  it('renders headings, a kit table, a list and a paragraph with bold, italic and code', () => {
    const out = html(NOTE);
    expect(out).toMatch(/<h2[^>]*>Zelda<\/h2>/);
    expect(out).toMatch(/<h3[^>]*>Note<\/h3>/);
    expect(out).toContain('data-kit="data-table"');
    expect(out).toMatch(/<th[^>]*>Boss<\/th>/);
    expect(out).toMatch(/<ol[^>]*>/);
    expect(out).toMatch(/<strong[^>]*>water<\/strong>/);
    expect(out).toMatch(/<em[^>]*>Link<\/em>/);
    expect(out).toMatch(/<code[^>]*>hookshot<\/code>/);
    expect(out).toContain('2026-12-06 10:05 · voice · ');
    expect(out).not.toContain('type: notebook-note\n# Zelda');
  });

  it('inline: escapes are literal, an unclosed mark is text', () => {
    expect(parseInline('\\# not a title *open')).toEqual([{ kind: 'text', text: '# not a title *open' }]);
    expect(parseInline('a **b** c')).toEqual([{ kind: 'text', text: 'a ' }, { kind: 'strong', text: 'b' }, { kind: 'text', text: ' c' }]);
  });
});

describe('criterion 4: old notes still open and read', () => {
  it('an old note (header, plain text, said:) reads as paragraphs', () => {
    const out = html('---\ntype: notebook-note\nby: voice\n---\ntake the pizza out\n\nsaid: "remember to take the pizza out"\n');
    expect(out).toContain('take the pizza out');
    expect(out).toContain('said: &quot;remember to take the pizza out&quot;');
  });
  it('an old note with appended dated lines keeps each line', () => {
    const out = html('first line\n- 2026-11-14 18:03 (voice): more\n  said: "add more"\n');
    expect(out).toContain('first line');
    expect(out).toContain('2026-11-14 18:03 · voice · ');
    expect(out).toContain('said: &quot;add more&quot;');
  });
  it('a .txt note is shown as its plain text, never read as markdown', () => {
    const out = html('# not a heading\n**not bold**', 'txt');
    expect(out).not.toMatch(/<h\d|<strong/);
    expect(out).toContain('# not a heading');
  });
});
