import { describe, it, expect } from 'vitest';
import { readContractDoc } from './testkit/docBlocks.ts';
import { VARIATION_PIN, NO_VARIATION, validateTolerances, resolveTolerance, type Tolerances } from './variation.ts';

const doc = readContractDoc('VARIATION.md');
const file = (clips: Record<string, unknown>): unknown => ({ version: 1, companion: 'd3', clips });

describe('the variation contract pinned to docs/engine/contracts/VARIATION.md', () => {
  it('the document pin equals the module', () => expect(doc.pin).toEqual(VARIATION_PIN));
  it('every example is legal and every refusal is refused', () => {
    expect(doc.examples.length).toBeGreaterThan(0);
    expect(doc.invalids.length).toBeGreaterThan(0);
    for (const ex of doc.examples) expect(validateTolerances(ex)).toEqual([]);
    for (const bad of doc.invalids) expect(validateTolerances(bad).length).toBeGreaterThan(0);
  });
});

describe('validateTolerances', () => {
  it('needs version 1, a companion id and a clips map', () => {
    expect(validateTolerances({ version: 2, companion: 'd3', clips: {} }).join()).toMatch(/version/);
    expect(validateTolerances({ version: 1, clips: {} }).join()).toMatch(/companion/);
    expect(validateTolerances({ version: 1, companion: 'd3' }).join()).toMatch(/clips/);
  });
  it('refuses an unknown kind or knob', () => {
    expect(validateTolerances(file({ a: { kind: 'dance' } })).join()).toMatch(/kind/);
    expect(validateTolerances(file({ a: { kind: 'loop', wobble: true } })).join()).toMatch(/wobble/);
  });
  it('holds speed inside [0.5, 2] and around 1', () => {
    expect(validateTolerances(file({ a: { kind: 'loop', speed: [0.4, 1.1] } })).join()).toMatch(/speed/);
    expect(validateTolerances(file({ a: { kind: 'loop', speed: [1.1, 1.3] } })).join()).toMatch(/speed/);
    expect(validateTolerances(file({ a: { kind: 'loop', speed: [0.5, 2] } }))).toEqual([]);
  });
  it('holds amplitude inside [0, 1.5] and refuses it on edges, turns and locomotion', () => {
    expect(validateTolerances(file({ a: { kind: 'oneshot', amplitude: [0.8, 1.6] } })).join()).toMatch(/amplitude/);
    for (const kind of VARIATION_PIN.amplitudeRefusedFor) {
      expect(validateTolerances(file({ a: { kind, amplitude: [0.9, 1.1] } })).join()).toMatch(/amplitude/);
    }
  });
  it('refuses mirror on a turn and phase outside loops and locomotion', () => {
    expect(validateTolerances(file({ a: { kind: 'turn', mirror: true } })).join()).toMatch(/mirror/);
    expect(validateTolerances(file({ a: { kind: 'oneshot', phase: true } })).join()).toMatch(/phase/);
    expect(validateTolerances(file({ a: { kind: 'locomotion', phase: true } }))).toEqual([]);
  });
  it('a row that refuses variation carries no knobs', () => {
    expect(validateTolerances(file({ a: { kind: 'loop', vary: false } }))).toEqual([]);
    expect(validateTolerances(file({ a: { kind: 'loop', vary: false, speed: [0.9, 1.1] } })).join()).toMatch(/vary/);
  });
});

describe('resolveTolerance', () => {
  const t = file({
    idle: { kind: 'loop', speed: [0.9, 1.1], phase: true },
    turn: { kind: 'turn', vary: false },
  }) as Tolerances;
  it('a clip with no row, or a refusing row, is never varied', () => {
    expect(resolveTolerance(t, 'unlisted')).toEqual(NO_VARIATION);
    expect(resolveTolerance(t, 'turn')).toEqual(NO_VARIATION);
    expect(resolveTolerance(undefined, 'idle')).toEqual(NO_VARIATION);
  });
  it('a knob left out stays at its authored value', () => {
    expect(resolveTolerance(t, 'idle')).toEqual({ speed: [0.9, 1.1], amplitude: [1, 1], mirror: false, phase: true });
  });
});
