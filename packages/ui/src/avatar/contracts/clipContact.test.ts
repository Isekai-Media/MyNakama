// Clip contact (an additive part of the SURFACE contract, approved): a creature card's
// clip entry may carry `contact`, exactly as the authoring tool's library/schema/clipContact.mjs defines it. Pinned to SURFACE.md.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { CLIP_CONTACT_PIN, validateClipContact, alongEdge } from './clipContact.ts';
import { readContractDoc } from './testkit/docBlocks.ts';

const doc = readFileSync(new URL('../../../../../docs/engine/contracts/SURFACE.md', import.meta.url), 'utf8');
const blocks = (tag: string) => [...doc.matchAll(new RegExp('```json[ \\t]+' + tag + '[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n```', 'g'))].map((m) => JSON.parse(m[1]!) as unknown);

describe('the clip contact pinned to SURFACE.md', () => {
  it('the SURFACE pin carries the clip contact vocabulary', () => {
    expect((readContractDoc('SURFACE.md').pin as Record<string, unknown>).clipContact).toEqual(CLIP_CONTACT_PIN);
  });
  it('every contact example is legal, every contact refusal refused', () => {
    const good = blocks('contact-example'), bad = blocks('contact-invalid');
    expect(good.length).toBeGreaterThanOrEqual(2);
    expect(bad.length).toBeGreaterThanOrEqual(1);
    for (const g of good) expect(validateClipContact(g)).toEqual([]);
    for (const b of bad) expect(validateClipContact(b).length).toBeGreaterThan(0);
  });
});

describe('validateClipContact (the authoring tool\'s rules, the region names taken as given)', () => {
  const edge = { kind: 'edge', affordance: 'edge-sit', normal: [0, 0, 1], offset: 0.12, along: [-0.2, 0.2], hangs: ['tail'], basis: 'measured' };
  it('an edge needs a unit horizontal normal, an offset and an along range; its affordance is edge-sit', () => {
    expect(validateClipContact(edge)).toEqual([]);
    expect(validateClipContact({ ...edge, normal: [0, 1, 0] }).join()).toMatch(/normal/);
    expect(validateClipContact({ ...edge, along: [0.2, -0.2] }).join()).toMatch(/along/);
    expect(validateClipContact({ ...edge, affordance: 'perch' }).join()).toMatch(/affordance/);
  });
  it('a footprint needs x and z ranges; its affordance is perch', () => {
    expect(validateClipContact({ kind: 'footprint', affordance: 'perch', x: [-0.1, 0.1], z: [-0.2, 0.15], hangs: [], basis: 'measured' })).toEqual([]);
    expect(validateClipContact({ kind: 'footprint', affordance: 'perch', x: [0.1, -0.1], z: [-0.2, 0.15], hangs: [], basis: 'measured' }).join()).toMatch(/x/);
  });
  it('hangs are distinct names; the basis is stated', () => {
    expect(validateClipContact({ ...edge, hangs: ['tail', 'tail'] }).join()).toMatch(/hangs/);
    expect(validateClipContact({ ...edge, basis: '' }).join()).toMatch(/basis/);
  });
  it('the edge direction is normal x up (the authoring tool\'s alongEdge)', () => {
    expect(alongEdge([0, 0, 1])).toEqual([-1, 0, 0]);
    expect(alongEdge([1, 0, 0])).toEqual([-0, 0, 1]);
  });
});
