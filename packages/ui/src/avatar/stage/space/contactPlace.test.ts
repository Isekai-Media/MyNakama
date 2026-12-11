// A clip's declared contact on the real D3 (a fixture contact on one of its clips, until animation promotes its
// edge-sits and perches with theirs): read from the creature card, and the companion placed and yawed by it.
import { describe, it, expect } from 'vitest';
import { readCompanion } from '../../companion/behaviour.ts';
import { d3Card } from '../testkit/d3.ts';

const EDGE = { kind: 'edge', affordance: 'edge-sit', normal: [0, 0, 1], offset: 0.15, along: [-0.2, 0.2], hangs: ['tail'], basis: 'fixture' };
const withContact = (contact: unknown) => {
  const c = d3Card();
  c.clips = c.clips.map((r: { name: string }) => (r.name === 'sit_idle' ? { ...r, contact } : r));
  return c;
};

describe('reading a clip\'s contact from the creature card', () => {
  it('a valid contact is read; a refused one is left out, with the reason', () => {
    expect(readCompanion(withContact(EDGE)).data!.contacts?.sit_idle).toMatchObject({ kind: 'edge', offset: 0.15 });
    const bad = readCompanion(withContact({ ...EDGE, normal: [0, 1, 0] }));
    expect(bad.data!.contacts?.sit_idle).toBeUndefined();
    expect(bad.data!.contactNotes?.join()).toMatch(/sit_idle.*normal/);
  });
});
