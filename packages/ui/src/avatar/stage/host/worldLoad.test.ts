// L1 (the load emitter): the stage stage is done on the first frame drawn with the world and the companion, and failed
// when the world cannot load. The host says where its world's geometry load stands: none, loading, ready or failed.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { StageHost } from './stageHost.ts';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { libraryWorld as scene } from '../worlds.testkit.ts';

const url = (id: string) => `http://127.0.0.1:1420/api/avatar/library/asset?rel=worlds%2F${id}%2Fworld.glb`;
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('StageHost.worldLoad', () => {
  it('none before any world and for a world without geometry; loading, then ready, for one with geometry', async () => {
    let resolve: (o: THREE.Object3D) => void = () => undefined;
    const host = new StageHost(obsPresenter(), new THREE.Object3D(), { heightPx: 240, loadWorld: () => new Promise((r) => { resolve = r; }) });
    expect(host.worldLoad).toEqual({ state: 'none' });
    expect(host.takeManifest('http://127.0.0.1:1420/api/avatar/library/asset?rel=', scene('obs_stage_facecam'))).toBe(true);
    expect(host.worldLoad).toEqual({ state: 'none' });
    expect(host.takeManifest(url('obs_stage_stone'), scene('obs_stage_stone'))).toBe(true);
    expect(host.worldLoad).toEqual({ state: 'loading' });
    resolve(new THREE.Object3D());
    await settle();
    expect(host.worldLoad).toEqual({ state: 'ready' });
  });

  it('failed, with the loader\'s reason, when the geometry cannot load', async () => {
    const host = new StageHost(obsPresenter(), new THREE.Object3D(), { heightPx: 240, loadWorld: () => Promise.reject(new Error('HTTP 404')) });
    host.takeManifest(url('obs_stage_stone'), scene('obs_stage_stone'));
    await settle(); await settle();
    expect(host.worldLoad).toEqual({ state: 'failed', error: 'HTTP 404' });
  });

  it('a world replaced while it loads never reports for the stage it no longer is', async () => {
    let fail: (e: Error) => void = () => undefined;
    let n = 0;
    const host = new StageHost(obsPresenter(), new THREE.Object3D(), { heightPx: 240, loadWorld: () => (n++ === 0 ? new Promise((_, rej) => { fail = rej; }) : Promise.resolve(new THREE.Object3D())) });
    host.takeManifest(url('obs_stage_stone'), scene('obs_stage_stone'));
    host.takeManifest(url('obs_stage_stone'), scene('obs_stage_stone')); // the same world again: a new stage replaces the loading one
    await settle();
    fail(new Error('aborted'));
    await settle();
    expect(host.worldLoad).toEqual({ state: 'ready' });
  });
});
