/** The no-entry mark (the Studio's no-movement zones): an X across the area and a short plain label, in the action
 *  role, never taking the pointer. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NoEntryMark } from '../src/index.ts';

const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

describe('the no-entry mark', () => {
  it('draws an X of two strokes and the label, named for a screen reader, and lets the pointer through', () => {
    const html = renderToStaticMarkup(<NoEntryMark label="No movement" />);
    expect(count(html, /<line /g)).toBe(2);
    expect(html).toContain('>No movement<');
    expect(html).toContain('aria-label="No movement"');
    expect(html).toContain('pointer-events-none');
    expect(html).toContain('text-action');
    expect(html).toContain('data-no-entry="box"');
  });

  it('a box is crossed corner to corner; a circle is round and its X stays inside it', () => {
    const box = renderToStaticMarkup(<NoEntryMark label="No movement" />);
    expect(box).toContain('x1="0" y1="0" x2="100" y2="100"');
    const circle = renderToStaticMarkup(<NoEntryMark label="No movement" shape="circle" />);
    expect(circle).toContain('rounded-pill');
    expect(circle).toContain('data-no-entry="circle"');
    const x1 = Number(/x1="([\d.]+)"/.exec(circle)![1]);
    expect(Math.hypot(x1 - 50, x1 - 50)).toBeCloseTo(50, 5);
  });

  it('fills its parent, or sits where it is placed', () => {
    const outer = (html: string) => /^<span[^>]*>/.exec(html)![0];
    expect(outer(renderToStaticMarkup(<NoEntryMark label="No movement" />))).toContain('absolute inset-0');
    const placed = outer(renderToStaticMarkup(<NoEntryMark label="No movement" at={{ left: 500, top: 250, width: 240, height: 135 }} />));
    expect(placed).toContain('style="left:500px;top:250px;width:240px;height:135px"');
    expect(placed).not.toContain('inset-0');
  });
});
