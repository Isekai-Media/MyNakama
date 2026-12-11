// Animator.play's property writes, which the mixer-call golden cannot see: the start time, `enabled`,
// `clampWhenFinished`, and the two rate branches (the drawn speed and amplitude, or an authored rate at full weight).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Animator } from './animator.ts';

function rig() {
  const root = new THREE.Object3D();
  const clip = new THREE.AnimationClip('fake', 2, [new THREE.NumberKeyframeTrack('.position[x]', [0, 2], [0, 1])]);
  const mixer = new THREE.AnimationMixer(root);
  return { animator: new Animator(mixer), action: () => mixer.clipAction(clip), clip };
}

describe('Animator.play', () => {
  it('starts at startAt, enabled, and clamps a one-shot (not a loop)', () => {
    const once = rig();
    once.animator.play(once.clip, { fade: 0, loop: false, startAt: 0.4 }, { speed: 1, amplitude: 1 });
    expect(once.action().time).toBe(0.4);
    expect(once.action().enabled).toBe(true);
    expect(once.action().clampWhenFinished).toBe(true);

    const loop = rig();
    loop.animator.play(loop.clip, { fade: 0, loop: true }, { speed: 1, amplitude: 1 });
    expect(loop.action().time).toBe(0);
    expect(loop.action().clampWhenFinished).toBe(false);
  });

  it('plays the drawn speed and amplitude, the amplitude capped at 1', () => {
    const a = rig();
    a.animator.play(a.clip, { fade: 0, loop: true }, { speed: 1.3, amplitude: 0.7 });
    expect(a.action().getEffectiveTimeScale()).toBe(1.3);
    expect(a.action().getEffectiveWeight()).toBe(0.7);

    const b = rig();
    b.animator.play(b.clip, { fade: 0, loop: true }, { speed: 1, amplitude: 1.5 });
    expect(b.action().getEffectiveWeight()).toBe(1);
  });

  it('an authored rate overrides the draw and plays at full weight', () => {
    const a = rig();
    a.animator.play(a.clip, { fade: 0, loop: false, rate: 0.5 }, { speed: 1.3, amplitude: 0.7 });
    expect(a.action().getEffectiveTimeScale()).toBe(0.5);
    expect(a.action().getEffectiveWeight()).toBe(1);
    expect(a.animator.rate).toBe(0.5);
  });
});
