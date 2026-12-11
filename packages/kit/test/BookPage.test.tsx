/** The book page (the companion's Spellbook, read only): its words as the book writes them, and each command line
 *  plain and copyable. Rendered to markup (no DOM, no daemon); the copy press is read off the element tree. */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BookPage, Btn, bookLines } from '../src/index.ts';

const html = (node: ReactElement) => renderToStaticMarkup(node);
function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  // A component is walked through what it renders (its children are inside that); a button is a leaf.
  if (typeof node.type === 'function') return node.type === Btn ? [node] : [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}

const page = {
  title: 'Walk and run',
  text: ['It walks when calm and runs when lively.', '• `walk` at a stroll', '• `run` at a gallop', 'Ask by name.'],
  commands: ['SKILL move walk', 'SKILL move run'],
};

describe('the book page', () => {
  it('reads its lines as the book writes them: a paragraph, or a "• " bullet, with `names` set apart', () => {
    expect(bookLines(page.text)).toEqual([
      { kind: 'para', parts: [{ text: 'It walks when calm and runs when lively.', name: false }] },
      { kind: 'bullets', items: [[{ text: 'walk', name: true }, { text: ' at a stroll', name: false }], [{ text: 'run', name: true }, { text: ' at a gallop', name: false }]] },
      { kind: 'para', parts: [{ text: 'Ask by name.', name: false }] },
    ]);
  });

  it('shows its title, its paragraphs, its bullets as one list and each name in mono', () => {
    const out = html(<BookPage {...page} />);
    expect(out).toContain('data-kit="book-page"');
    expect(out).toContain('Walk and run');
    expect((out.match(/<li/g) ?? []).length).toBe(2);
    expect((out.match(/<ul/g) ?? []).length).toBe(1);
    expect(out).toMatch(/<code[^>]*font-mono[^>]*>walk<\/code>/);
  });

  it('shows each command line as it is, with its own Copy, which hands back that line', () => {
    const onCopy = vi.fn();
    const out = html(<BookPage {...page} onCopy={onCopy} />);
    expect(out).toContain('SKILL move walk');
    expect(out).toContain('SKILL move run');
    expect(out).toContain('aria-label="Copy SKILL move run"');
    const copies = elements(BookPage({ ...page, onCopy })).filter((n) => n.type === Btn);
    expect(copies).toHaveLength(2);
    copies[1]!.props.onClick();
    expect(onCopy).toHaveBeenCalledWith('SKILL move run');
  });

  it('says Copied on the line just copied, and only that one', () => {
    const out = html(<BookPage {...page} onCopy={() => undefined} copied="SKILL move walk" />);
    expect((out.match(/>Copied</g) ?? []).length).toBe(1);
    expect((out.match(/>Copy</g) ?? []).length).toBe(1);
  });

  it('a page with nothing to ask for (an alert, a rule) has no command block; with no onCopy the lines show but no button', () => {
    const none = html(<BookPage title="Alerts" text={['They play by themselves.']} />);
    expect(none).not.toContain('data-kit-part="commands"');
    const plain = html(<BookPage {...page} />);
    expect(plain).toContain('SKILL move walk');
    expect(plain).not.toContain('>Copy<');
  });
});
