import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { JAW_DEFAULTS, JawDriver, JawLayer, MAX_JAW_DEG, jawTarget, readJawTuning, syntheticFlap, type VoiceState } from './jaw.ts';

const FRAME = 1 / 60;
const quiet: VoiceState = { speaking: false, level: 0, live: false };
const live = (level: number): VoiceState => ({ speaking: true, level, live: true });
const notLive: VoiceState = { speaking: true, level: 0, live: false };

describe('the jaw mapping (open with the level, the flap without audio, shut when not speaking)', () => {
  it('speaking with live audio: follows the level above the closed floor, scaled to 0..1', () => {
    const f = JAW_DEFAULTS.closedBelow;
    expect(jawTarget(live(1), 0.5, f)).toBeCloseTo(1, 9);
    expect(jawTarget(live(f), 0.5, f)).toBe(0);
    expect(jawTarget(live(f / 2), 0.5, f)).toBe(0); // a word gap reads closed
    expect(jawTarget(live((1 + f) / 2), 0.5, f)).toBeCloseTo(0.5, 9);
  });
  it('speaking with no audio graph (web-speech, mouth-only): the synthetic flap', () => {
    expect(jawTarget(notLive, 0.37, JAW_DEFAULTS.closedBelow)).toBe(0.37);
  });
  it('not speaking: shut, whatever the envelope says', () => {
    expect(jawTarget({ speaking: false, level: 1, live: true }, 0.9, JAW_DEFAULTS.closedBelow)).toBe(0);
  });
  it('the synthetic flap is the renderer\'s lip-flap: in 0..0.95, and it varies (never a metronome)', () => {
    const v = Array.from({ length: 600 }, (_, i) => syntheticFlap(i * FRAME * 12));
    expect(Math.min(...v)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...v)).toBeLessThanOrEqual(0.95);
    expect(Math.max(...v) - Math.min(...v)).toBeGreaterThan(0.5);
  });
});

describe('JawDriver (eased open, eased shut)', () => {
  it('opens within one frame of live sound and reaches most of it in a few', () => {
    const d = new JawDriver();
    expect(d.update(FRAME, live(1), JAW_DEFAULTS)).toBeGreaterThan(0.2);
    for (let i = 0; i < 8; i++) d.update(FRAME, live(1), JAW_DEFAULTS);
    expect(d.open).toBeGreaterThan(0.95);
  });
  it('flaps while speaking without audio: it opens and closes', () => {
    const d = new JawDriver();
    const seen: number[] = [];
    for (let i = 0; i < 120; i++) seen.push(d.update(FRAME, notLive, JAW_DEFAULTS));
    expect(Math.max(...seen)).toBeGreaterThan(0.4);
    expect(Math.min(...seen.slice(30))).toBeLessThan(Math.max(...seen) - 0.3);
  });
  it('eases shut when the speech ends, and never stays open after it', () => {
    const d = new JawDriver();
    for (let i = 0; i < 30; i++) d.update(FRAME, live(1), JAW_DEFAULTS);
    const after1 = d.update(FRAME, quiet, JAW_DEFAULTS);
    expect(after1).toBeLessThan(1);
    expect(after1).toBeGreaterThan(0.3); // eased, never a snap
    for (let t = FRAME; t < 0.4; t += FRAME) d.update(FRAME, quiet, JAW_DEFAULTS);
    expect(d.open).toBe(0); // shut exactly (no residual crack)
  });
});

describe('the jaw tuning (code defaults behind an optional data reader)', () => {
  it('no data: the defaults, no complaint', () => {
    expect(readJawTuning(undefined)).toEqual({ tuning: { ...JAW_DEFAULTS }, bone: null, errors: [] });
  });
  it('a valid block overrides key by key', () => {
    const r = readJawTuning({ bone: 'Mandible', openDeg: 8, closedBelow: 0.1 });
    expect(r.errors).toEqual([]);
    expect(r.bone).toBe('Mandible');
    expect(r.tuning).toEqual({ ...JAW_DEFAULTS, openDeg: 8, closedBelow: 0.1 });
  });
  it('a bad key keeps its default and says why', () => {
    const r = readJawTuning({ openDeg: MAX_JAW_DEG + 1, attackSeconds: -1, closedBelow: 1 });
    expect(r.tuning).toEqual({ ...JAW_DEFAULTS });
    expect(r.errors.length).toBe(3);
  });
  it('not an object: the defaults, and the reason', () => {
    expect(readJawTuning(7).errors).toEqual(['jaw must be an object']);
  });
});

/** A head with a jaw: the jaw points along +z (the snout), the model faces +z. */
function rig(withJaw = true) {
  const object = new THREE.Group();
  const head = new THREE.Bone(); head.name = 'Head'; head.position.set(0, 1, 0); object.add(head);
  if (withJaw) { const jaw = new THREE.Bone(); jaw.name = 'Jaw'; jaw.position.set(0, 0, 0.1); head.add(jaw); const tip = new THREE.Bone(); tip.name = 'JawTip'; tip.position.set(0, 0, 0.2); jaw.add(tip); }
  return object;
}
const tipY = (object: THREE.Object3D) => { object.updateMatrixWorld(true); const v = new THREE.Vector3(); object.getObjectByName('JawTip')!.getWorldPosition(v); return v.y; };
const card = (behaviour: Record<string, unknown>) => ({ id: 'test', behaviour });

describe('JawLayer on a skeleton', () => {
  it('opens DOWN (about the model\'s left) by up to openDeg, and restores the clip\'s pose', () => {
    const object = rig();
    const logs: string[] = [];
    const layer = JawLayer.for(card({ lookAt: { jaw: 'Jaw' } }), object, '+z', (_l, m) => logs.push(m))!;
    expect(layer).not.toBeNull();
    expect(logs).toEqual([]);
    const rest = tipY(object);
    const before = object.getObjectByName('Jaw')!.quaternion.clone();
    for (let i = 0; i < 30; i++) { layer.restore(); layer.update(FRAME, live(1), []); }
    expect(tipY(object)).toBeLessThan(rest - 0.01);
    expect(layer.angleDeg).toBeCloseTo(JAW_DEFAULTS.openDeg, 1);
    layer.restore();
    expect(object.getObjectByName('Jaw')!.quaternion.angleTo(before)).toBeLessThan(1e-6);
  });
  it('stands down while a clip owns the jaw (a yawn), and comes back after', () => {
    const object = rig();
    const layer = JawLayer.for(card({ lookAt: { jaw: 'Jaw' } }), object, '+z')!;
    for (let i = 0; i < 30; i++) { layer.restore(); layer.update(FRAME, live(1), ['head', 'jaw']); }
    expect(layer.angleDeg).toBeLessThan(0.01);
    for (let i = 0; i < 30; i++) { layer.restore(); layer.update(FRAME, live(1), []); }
    expect(layer.angleDeg).toBeGreaterThan(JAW_DEFAULTS.openDeg * 0.9);
  });
  it('a creature without a jaw bone degrades to no mouth, and says so once', () => {
    const logs: string[] = [];
    expect(JawLayer.for(card({ lookAt: {} }), rig(false), '+z', (_l, m) => logs.push(m))).toBeNull();
    expect(logs.length).toBe(1);
    expect(logs[0]).toMatch(/no jaw bone/);
    const logs2: string[] = [];
    expect(JawLayer.for(card({ lookAt: { jaw: 'Jaw' } }), rig(false), '+z', (_l, m) => logs2.push(m))).toBeNull();
    expect(logs2.length).toBe(1);
    expect(logs2[0]).toMatch(/'Jaw'.*not in the model/);
  });
  it('the data block\'s bone wins over lookAt.jaw, and its openDeg is used', () => {
    const object = rig();
    object.getObjectByName('Jaw')!.name = 'Mandible';
    const layer = JawLayer.for(card({ lookAt: { jaw: 'Jaw' }, jaw: { bone: 'Mandible', openDeg: 6 } }), object, '+z')!;
    for (let i = 0; i < 30; i++) { layer.restore(); layer.update(FRAME, live(1), []); }
    expect(layer.angleDeg).toBeCloseTo(6, 1);
  });
});
