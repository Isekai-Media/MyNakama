import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readContractDoc } from './testkit/docBlocks.ts';
import { LOOK_AT_PIN, validateLookAtRig, validateOwns, type LookAtRig } from './lookAt.ts';

const doc = readContractDoc('LOOK_AT.md');
const rig = (over: Partial<LookAtRig> = {}): LookAtRig => ({
  neck: [{ bone: 'Neck1', share: 0.5, yawDeg: [-10, 10], pitchDeg: [-5, 5], rollDeg: [0, 0] }],
  head: { bone: 'Head', share: 0.5, yawDeg: [-15, 15], pitchDeg: [-8, 8], rollDeg: [-20, 20] },
  ...over,
});

describe('the look-at contract pinned to docs/engine/contracts/LOOK_AT.md', () => {
  it('the document pin equals the module', () => expect(doc.pin).toEqual(LOOK_AT_PIN));
  it('every example is legal and every refusal is refused', () => {
    expect(doc.examples.length).toBeGreaterThan(0);
    expect(doc.invalids.length).toBeGreaterThan(0);
    for (const ex of doc.examples) expect(validateLookAtRig(ex)).toEqual([]);
    for (const bad of doc.invalids) expect(validateLookAtRig(bad).length).toBeGreaterThan(0);
  });
  it('every role and shape maps to a channel the owns vocabulary knows', () => {
    for (const role of LOOK_AT_PIN.roles) expect(LOOK_AT_PIN.channels).toContain(LOOK_AT_PIN.roleChannel[role]);
    for (const shape of LOOK_AT_PIN.shapes) expect(LOOK_AT_PIN.channels).toContain(LOOK_AT_PIN.shapeChannel[shape]);
  });
});

describe('validateLookAtRig', () => {
  it('needs a head', () => {
    const { head: _h, ...noHead } = rig();
    expect(validateLookAtRig(noHead).join()).toMatch(/head/);
  });
  it('needs the shares of the neck and head to sum to 1', () => {
    expect(validateLookAtRig(rig({ head: { ...rig().head, share: 0.4 } })).join()).toMatch(/shares/);
  });
  it('needs each limit to hold 0 and stay under the ceiling', () => {
    expect(validateLookAtRig(rig({ head: { ...rig().head, yawDeg: [5, 15] } })).join()).toMatch(/head.yawDeg/);
    expect(validateLookAtRig(rig({ head: { ...rig().head, yawDeg: [-61, 15] } })).join()).toMatch(/head.yawDeg/);
    expect(validateLookAtRig(rig({ head: { ...rig().head, pitchDeg: [-10, 46] } })).join()).toMatch(/head.pitchDeg/);
    expect(validateLookAtRig(rig({ head: { ...rig().head, rollDeg: [-31, 0] } })).join()).toMatch(/head.rollDeg/);
    expect(validateLookAtRig(rig({ eyes: { left: 'L', right: 'R', yawDeg: [-46, 20], pitchDeg: [-10, 10] } })).join()).toMatch(/eyes.yawDeg/);
  });
  it('takes eyes and lids in pairs, and a bone only once', () => {
    expect(validateLookAtRig({ ...rig(), lids: { left: 'Lid_L' } }).join()).toMatch(/lids/);
    expect(validateLookAtRig(rig({ jaw: 'Head' })).join()).toMatch(/twice/);
  });
  it('knows only the published shapes', () => {
    expect(validateLookAtRig(rig({ shapes: { blink: 'blink' } }))).toEqual([]);
    expect(validateLookAtRig({ ...rig(), shapes: { wink: 'wink' } }).join()).toMatch(/shapes.wink/);
  });
  it('holds the yield fade in (0, 1] seconds', () => {
    expect(validateLookAtRig(rig({ yieldFadeSeconds: 0 })).join()).toMatch(/yieldFadeSeconds/);
    expect(validateLookAtRig(rig({ yieldFadeSeconds: 1.5 })).join()).toMatch(/yieldFadeSeconds/);
  });
});

describe('validateOwns (a clip row\'s owns)', () => {
  it('knows the published channels and refuses others', () => {
    expect(validateOwns(['head', 'jaw'])).toEqual([]);
    expect(validateOwns([])).toEqual([]);
    expect(validateOwns(['tail']).join()).toMatch(/tail/);
    expect(validateOwns('head').join()).toMatch(/list/);
  });

  // D3's shipped card is read, never written (a Promote rewrites it tonight): every owns there must already be legal.
  it('every owns in D3\'s shipped creature card is a known channel', () => {
    const card = JSON.parse(readFileSync(new URL('../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8')) as { clips: Array<{ name: string; owns?: unknown }> };
    for (const row of card.clips) expect(validateOwns(row.owns ?? []), row.name).toEqual([]);
  });
});
