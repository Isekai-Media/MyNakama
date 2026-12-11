// Port S4, the voice chain as the renderer drives it: each frame the renderer hands the stage the voice state from
// voiceEnvelope (`speech`), then steps it (`update`). A live envelope (the conversation agent's Pocket TTS) opens the v2
// companion's jaw and mouth with its level; silence shuts them; the synthetic flap stands in only when the envelope is
// not live (web speech). Spoken to, its head looks at the viewer. Every file read is tracked in git (the fox).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from './stageHost.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { foxClips, foxModel } from '../../companion/v2/testkit.ts';
import { seededRandom } from '../../companion/machine.ts';
import type { VoiceState } from '../../face/jaw.ts';

const STEP = 1 / 60, VIEWER = { x: 0.4, y: 1.1, z: 3 };
async function fox(): Promise<V2Engine> {
  const { man, clips } = await foxClips();
  const e = new V2Engine(man, clips, await foxModel(), { random: seededRandom(5) });
  e.dress(new THREE.Texture());
  return e;
}
async function staged(): Promise<{ host: StageHost; e: V2Engine; twin: V2Engine }> {
  const host = new StageHost(obsPresenter(), new THREE.Object3D(), { viewer: () => VIEWER });
  const e = await fox(), twin = await fox();
  host.attachEngine(e);
  // Both held on their base: these pins are the voice and the gaze, not the life. Since package 1.1.0 the stage's calm pool
  // can open on a clip that owns the head (`lookAt.off`, idle_air_sniff) while the twin stands on its authored day.
  e.hold(true); twin.hold(true);
  return { host, e, twin };
}
/** One renderer frame: the voice, then the step (renderer.ts: `stageHost.speech(...)` then `stageHost.update(dt)`); the twin steps silent. */
function frames(n: number, host: StageHost, twin: V2Engine, v: VoiceState): void {
  for (let f = 0; f < n; f++) { host.speech(v); host.update(STEP); twin.update(STEP); }
}
const jawDeg = (a: V2Engine, b: V2Engine) => THREE.MathUtils.radToDeg(a.pose.bones.Jaw!.quaternion.angleTo(b.pose.bones.Jaw!.quaternion));
const mouthShown = (e: V2Engine) => e.face!.patches.find((p) => p.name === 'mouth')!.mesh.visible;

describe('the stage feeds a v2 companion its voice and its gaze', () => {
  it('a live envelope opens the jaw and the mouth with its level; silence shuts them', async () => {
    const { host, e, twin } = await staged();
    frames(30, host, twin, { speaking: true, level: 0.9, live: true });
    expect(host.engineVoiceSource).toBe('voice');
    expect(e.loudness.level).toBe(0.9); // the level as it is, once a frame
    expect(e.face!.mouth).toBe('open');
    expect(mouthShown(e)).toBe(true);
    expect(jawDeg(e, twin)).toBeGreaterThan(15); // jaw.open 18° at the level
    frames(60, host, twin, { speaking: false, level: 0, live: false });
    expect(host.engineVoiceSource).toBe('silent');
    expect(e.loudness.level).toBe(0);
    expect(e.face!.mouth).toBeNull();
    expect(mouthShown(e)).toBe(false);
    expect(jawDeg(e, twin)).toBeLessThan(0.05);
  }, 30_000);

  it('the synthetic flap is used only when the envelope is not live, and never at silence', async () => {
    const { host, e, twin } = await staged(), flap = new Set<number>();
    for (let f = 0; f < 60; f++) { frames(1, host, twin, { speaking: true, level: 0.9, live: false }); flap.add(+e.loudness.level.toFixed(3)); }
    expect(host.engineVoiceSource).toBe('flap');
    expect(flap.has(0.9)).toBe(false); // the dead envelope's level is not used
    expect(flap.size).toBeGreaterThan(10); // a syllabic open and close
    expect(Math.max(...flap)).toBeGreaterThan(0.5);
    frames(1, host, twin, { speaking: true, level: 0.42, live: true });
    expect(host.engineVoiceSource).toBe('voice');
    expect(e.loudness.level).toBe(0.42);
    frames(1, host, twin, { speaking: false, level: 0.42, live: true }); // a decaying tail after the line: shut
    expect(e.loudness.level).toBe(0);
  }, 30_000);

  it('spoken to, it looks at the viewer; not spoken to, at nothing (the cursor waits for its stage frame)', async () => {
    const { host, e, twin } = await staged();
    host.spokenTo(true);
    frames(30, host, twin, { speaking: false, level: 0, live: false });
    expect(e.lookTarget).toEqual(VIEWER);
    expect(Math.abs(e.look!.yaw) + Math.abs(e.look!.pitch)).toBeGreaterThan(1);
    host.spokenTo(false);
    frames(1, host, twin, { speaking: false, level: 0, live: false });
    expect(e.lookTarget).toBeNull();
    host.lookAt('camera'); // the lookAt command holds the viewer too
    frames(1, host, twin, { speaking: false, level: 0, live: false });
    expect(e.lookTarget).toEqual(VIEWER);
  }, 30_000);
});
