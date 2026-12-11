/**
 * The picker's fallback line for a package that says nothing about itself: one plain sentence per body
 * family (a creature card's `family`), never a species. A new family is one entry here.
 */
const FAMILY_LINES: Readonly<Record<string, string>> = {
  'winged-quadruped': 'Four legs and wings: it walks, sits, naps and flies.',
  quadruped: 'Four legs and a tail: it walks, sits and naps.',
  'ground-quadruped': 'Four legs, a tail and ears: it walks, runs, sits and naps.',
  'winged-biped': 'Two legs and wings: it hops, perches and flies.',
  biped: 'Two legs: it walks, sits and naps.',
};

export function familyLine(family: string | null): string | null {
  return family ? (FAMILY_LINES[family] ?? null) : null;
}
