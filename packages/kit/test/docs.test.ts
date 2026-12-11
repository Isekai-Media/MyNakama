/** The gallery's documentation lives once, in SPEC.md's Gallery groups: every sidebar group has an overview there,
 *  every page has a purpose line there, and the gallery source holds no copy of those words. */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENTRIES } from '../gallery/registry.tsx';
import { DOC_PARTS, listItems, parseGroupDocs, partOrder, purposeOf, spans } from '../gallery/specDocs.ts';

const spec = readFileSync(new URL('../SPEC.md', import.meta.url), 'utf8');
const docs = parseGroupDocs(spec);
const groups = [...new Set(ENTRIES.map((e) => e.group))];

describe('SPEC.md documents every gallery group', () => {
  it('every sidebar group has an overview section, in the sidebar order, and no section names a group that does not exist', () => {
    expect(docs.map((d) => d.group)).toEqual(groups);
  });

  it('every group says what it is for and keeps the four parts, in order, each with at least one item', () => {
    for (const g of groups) {
      const d = docs.find((x) => x.group === g)!;
      expect(d.intro.length, g).toBeGreaterThan(0);
      expect(partOrder(spec, g), g).toEqual([...DOC_PARTS]);
      for (const p of DOC_PARTS) expect(d.parts[p].length, `${g} / ${p}`).toBeGreaterThan(0);
    }
  });

  it('every page has a one-sentence purpose line under its own group, and every purpose line names a real page', () => {
    for (const e of ENTRIES) {
      const purpose = docs.find((d) => d.group === e.group)?.purposes[e.title];
      expect(purpose, `${e.group} / ${e.title}`).toBeTruthy();
      expect(purpose!.trim().endsWith('.'), e.title).toBe(true);
    }
    for (const d of docs) {
      for (const title of Object.keys(d.purposes)) expect(ENTRIES.some((e) => e.group === d.group && e.title === title), `${d.group} / ${title}`).toBe(true);
      expect(d.parts.Pages.length, d.group).toBe(Object.keys(d.purposes).length);
    }
  });

  it('the gallery source holds no copy of the spec words (a sentence lives in one place)', () => {
    const dir = new URL('../gallery/', import.meta.url);
    const src = readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => readFileSync(new URL(f.replace(/\\/g, '/'), dir), 'utf8'))
      .join('\n');
    for (const d of docs) {
      for (const line of [...d.intro, ...Object.values(d.purposes)]) expect(src.includes(line), line).toBe(false);
    }
  });
});

describe('the spec reader', () => {
  it('joins wrapped list items, splits a purpose line, and reads code and bold spans', () => {
    expect(listItems('- one\n  wrapped\n- two')).toEqual(['one wrapped', 'two']);
    expect(purposeOf('**Buttons**: The one button.')).toEqual(['Buttons', 'The one button.']);
    expect(purposeOf('plain')).toBeNull();
    expect(spans('use `Icon` for **Icons** now')).toEqual([
      { kind: 'text', text: 'use ' }, { kind: 'code', text: 'Icon' }, { kind: 'text', text: ' for ' },
      { kind: 'bold', text: 'Icons' }, { kind: 'text', text: ' now' },
    ]);
  });
});
