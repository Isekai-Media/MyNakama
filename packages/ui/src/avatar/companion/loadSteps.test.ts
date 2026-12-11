// LT1 on the companion's load (the load timer card): `loadCompanion` times the creature card's fetch, the actor's build
// and the blink atlases, each at its real start and end, and sends nothing for a step that never ended.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { loadCompanion } from './actor.ts';
import { seededRandom } from './machine.ts';
import { LoadTimer, type LoadStepMessage } from '../loadTimer.ts';

const card = () => JSON.parse(readFileSync(new URL('../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));

function timer() {
  const sent: LoadStepMessage[] = [];
  const lt = new LoadTimer({ source: 'overlay', run: 'r', origin: 0, now: () => performance.now() });
  lt.setSink((m) => { sent.push(m); return true; });
  return { lt, sent };
}

/** A bare body holding only the base loop; `face` puts the blink's material (with a base map) on it. */
function body(face: boolean) {
  const scene = new THREE.Object3D();
  const mat = new THREE.MeshStandardMaterial({ map: face ? new THREE.Texture() : null });
  mat.name = 'Material_0';
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat));
  const clips = [new THREE.AnimationClip('stand_idle', 2, [])];
  return { scene, clips, mixer: new THREE.AnimationMixer(scene) };
}

const okFetch = () => vi.stubGlobal('fetch', async (url: string) => (String(url).includes('tolerances.json') ? { ok: false, json: async () => null } : { ok: true, json: async () => card() }));

afterEach(() => { vi.unstubAllGlobals(); });

describe('the companion load steps', () => {
  it('the card fetch, then the actor build, each once, with a cache word from resource timing', async () => {
    okFetch();
    const { lt, sent } = timer();
    const { scene, clips, mixer } = body(false);
    const actor = await loadCompanion('creature.json', mixer, clips, () => undefined, seededRandom(1), { object: scene }, lt);
    expect(actor).not.toBeNull();
    expect(sent.map((m) => m.step)).toEqual(['card.fetch', 'actor.build']);
    expect(sent[0]!.detail).toEqual({ cache: 'unknown' }); // no resource timing entry here: never a guess
    for (const m of sent) expect(m.durationMs).toBeGreaterThanOrEqual(0);
  });
  it('a card that does not load sends nothing (its fetch never ended; no actor was built)', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, json: async () => null }));
    const { lt, sent } = timer();
    const { scene, clips, mixer } = body(false);
    expect(await loadCompanion('creature.json', mixer, clips, () => undefined, seededRandom(1), { object: scene }, lt)).toBeNull();
    expect(sent).toEqual([]);
  });
  it('the blink atlases are timed from their load to their settling (here they fail: still settled, still one step)', async () => {
    okFetch();
    const { lt, sent } = timer();
    const { scene, clips, mixer } = body(true);
    const actor = await loadCompanion('creature.json', mixer, clips, () => undefined, seededRandom(1), { object: scene }, lt);
    expect(actor?.blinkLayer).toBeTruthy();
    await vi.waitFor(() => expect(actor!.blinkLayer!.settled).toBe(true));
    await vi.waitFor(() => expect(sent.map((m) => m.step)).toContain('blink.atlases'));
    expect(sent.filter((m) => m.step === 'blink.atlases')).toHaveLength(1);
  });
  it('with no timer (every caller before LT1) the load is as before', async () => {
    okFetch();
    const { scene, clips, mixer } = body(false);
    expect(await loadCompanion('creature.json', mixer, clips, () => undefined, seededRandom(1), { object: scene })).not.toBeNull();
  });
});
