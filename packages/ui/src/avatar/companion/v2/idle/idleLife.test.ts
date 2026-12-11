// Idle's three life layers, ported from the authoring pipeline. The table
// is data and holds the authoring pipeline's acts; the director keeps its rules (no repeats, nothing starts while it speaks, its
// clocks stand still); the stand fix is one named number; and a seeded half hour on the 200 clip dragon gives the
// Life director note's counts with nothing travelled and nothing cut.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { readManifest } from '../../package/manifestV2.ts';
import { seededRandom } from '../../machine.ts';
import { V2Engine } from '../engine.ts';
import { buildRoads, route } from '../routes.ts';
import { IdleDirector } from './director.ts';
import { LifeLayer } from './layer.ts';
import { idleTableFor } from './table.ts';

const DRAGON_DIR = new URL('../../../../../../../library/companions/winged-quadruped/dragon/', import.meta.url);
const MAN = readManifest(JSON.parse(readFileSync(new URL('companion.json', DRAGON_DIR), 'utf8'))).value!;
const T = idleTableFor('dragon')!;

describe('the act table is data per companion', () => {
  it("holds the authoring pipeline's 22 fidgets and 17 gags as ported, with no lying resettle", () => {
    expect(T.idle.fidgets.map((a) => a.id)).toEqual(['ear-radar', 'ear-flick', 'curious-perk', 'lazy-sway', 'tail-curl', 'weight-shift', 'paw-check', 'look-up', 'air-sniff', 'look-round', 'head-tilt', 'ground-sniff', 'sit-look-back', 'sit-wag', 'groom', 'scratch', 'chin-rest', 'knead', 'horn-twitch', 'head-lift', 'long-stretch', 'wing-stretch']);
    expect(T.idle.gags.map((a) => a.id)).toEqual(['nods-off', 'the-sneeze', 'tail-chase', 'saw-something', 'big-yawn', 'little-hop', 'on-hind-legs', 'waves-at-you', 'buried-treasure', 'play-bow', 'sits-pretty', 'gives-paw', 'belly-up', 'hind-legs-wobble', 'fire-cough', 'proud-hiccup', 'tail-tease']);
    expect(T.idle.gags.find((a) => a.id === 'proud-hiccup')).toEqual({ id: 'proud-hiccup', hub: 'stand', clips: ['proud_hiccup_v4'], w: 1.5, blink: [3.28] });
    expect([...T.idle.fidgets, ...T.idle.gags].flatMap((a) => a.clips).filter((n) => n.startsWith('lie_resettle'))).toEqual([]);
    expect(idleTableFor('fox')).toBeNull();
  });
  it('every act is one the dragon has and can reach by its roads from its posture', () => {
    const roads = buildRoads(MAN), by = new Map(MAN.clips.map((c) => [c.name, c]));
    for (const a of [...T.idle.fidgets, ...T.idle.gags]) {
      for (const n of a.clips) expect(by.has(n), n).toBe(true);
      const c = by.get(a.clips[0]!)!;
      expect(route(roads, T.postures[a.hub], c.loop ? c.name : c.from!), a.id).not.toBeNull();
      for (const n of a.clips) expect(by.get(n)!.travel ?? 0, n).toBe(0); // done on the spot
    }
  });
});

describe('the director', () => {
  it('starts nothing and keeps its clocks still while it speaks or is spoken to, then waits a few seconds', () => {
    const d = new IdleDirector(T.idle);
    d.start();
    d.attend('speaking');
    const t0 = d.t;
    for (let i = 0; i < 600; i++) { d.step(0.5); const it = d.next(); expect(it).toEqual({ do: 'quiet', posture: 'stand', seconds: 1.5, look: 'viewer' }); }
    expect(d.t).toBe(t0);
    d.attend('listening');
    expect(d.next()).toMatchObject({ do: 'quiet', look: 'viewer' });
    d.attend(null);
    expect(d.quietUntil - d.t).toBeGreaterThanOrEqual(3);
    expect(d.quietUntil - d.t).toBeLessThanOrEqual(6);
    expect(d.n.fidget + d.n.gag).toBe(0);
  });
});

describe('the stand fix: one named number', () => {
  it('a standing lean reads the foot lock tolerance as 12 mm against its own 4.5; never in a walk or a turn, nor off the lean', () => {
    expect(T.layer.shift.holdLiftMm).toBe(12);
    const bone = (n: string) => Object.assign(new THREE.Bone(), { name: n });
    const root = bone('Root'), node = new THREE.Object3D(); node.add(root);
    const layer = new LifeLayer({ bones: { Root: root }, addTurn: () => {}, look: null, node, height: 1 }, T.layer);
    expect(layer.liftToleranceMm(4.5, false)).toBe(4.5); // not leaning yet
    for (let i = 0; i < 30; i++) layer.after(1 / 30, { on: true, still: true, gaze: true, look: null, viewer: null });
    expect(layer.L.holding).toBe(true);
    expect(layer.liftToleranceMm(4.5, false)).toBe(12);
    expect(layer.liftToleranceMm(4.5, true)).toBe(4.5); // the lock holds them in a walk or a turn
    for (let i = 0; i < 90; i++) layer.after(1 / 30, { on: true, still: false, gaze: false, look: null, viewer: null });
    expect(layer.liftToleranceMm(4.5, false)).toBe(4.5); // an act lifts its paws freely
  });
});

const glb = async (url: URL) => { const b = readFileSync(url); return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, ''); };

describe('a seeded half hour on Idle (criterion 5)', () => {
  it('fidgets and gags as the Life director note counts them, 0 m travelled, no repeats, none cut, none started while speaking', async () => {
    const clips = new Map<string, THREE.AnimationClip>();
    await Promise.all(MAN.clips.map(async (c) => { const clip = (await glb(new URL(c.file, DRAGON_DIR))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
    const model = (await glb(new URL(`clips/${readdirSync(new URL('clips/', DRAGON_DIR)).sort()[0]!}`, DRAGON_DIR))).scene;
    const e = new V2Engine(MAN, clips, model, { random: seededRandom(7) });
    e.setViewer({ x: 0, y: 1, z: 6 });
    e.setEnergy('idle', 'ground');
    const IL = e.idleLife!, D = IL.director, b = e.body, actClips = new Set([...T.idle.fidgets, ...T.idle.gags].flatMap((a) => a.clips));
    const STEP = 1 / 30, MINUTES = 34, frames = MINUTES * 60 * 30;
    let travelled = 0, px = b.actor.x, pz = b.actor.z, startedSpeaking = 0, cut = 0, attending: 'speaking' | 'listening' | null = null;
    let last = b.clipName, lastLeft = 0, prevAct: string | null = null, repeatsAct = 0, repeatsClip = 0;
    const played: string[] = [];
    for (let f = 0; f < frames; f++) {
      const s = f * STEP;
      // the voice: it speaks 20 s of every 5 minutes, and is spoken to 10 s after that
      const m = s % 300, want = m >= 120 && m < 140 ? 'speaking' : m >= 140 && m < 150 ? 'listening' : null;
      if (want !== attending) { attending = want; e.setAttend(want); }
      const before = D.log.length;
      e.update(STEP);
      if (D.log.length > before && attending) startedSpeaking++;
      for (let i = before; i < D.log.length; i++) { const id = D.log[i]!.act; if (id === prevAct) repeatsAct++; prevAct = id; }
      travelled += Math.hypot(b.actor.x - px, b.actor.z - pz); px = b.actor.x; pz = b.actor.z;
      if (b.clipName !== last) {
        if (actClips.has(last) && lastLeft > 0.1) cut++;
        if (actClips.has(b.clipName)) { if (played.at(-1) === b.clipName) repeatsClip++; played.push(b.clipName); }
        last = b.clipName;
      }
      lastLeft = e.underWay()?.left ?? 0;
    }
    const gags = D.log.filter((x) => x.layer === 'gag').map((x) => x.t), closest = Math.min(...gags.slice(1).map((t, i) => t - gags[i]!));
    const L = IL.layer.L, perMin = (n: number) => +(n / (L.t / 60)).toFixed(1);
    const counts = {
      minutes: MINUTES, directorMinutes: +(D.t / 60).toFixed(1), fidgets: D.n.fidget, gags: D.n.gag, postures: D.n.posture, closestGapS: Math.round(closest),
      travelledM: +travelled.toFixed(4), repeatsAct, repeatsClip, cut, forced: IL.forced, givenUp: IL.givenUp, startedSpeaking,
      breathsPerMin: perMin(L.n.breaths), blinksPerMin: perMin(e.face?.blinks ?? 0), shifts: L.n.shifts, flicks: L.n.flicks, gazes: L.n.gazes, gazeBy: L.n.by,
    };
    console.log('IDLE-LIFE-COUNTS ' + JSON.stringify(counts));
    console.log('IDLE-LIFE-LOG ' + D.log.map((x) => `${x.t}:${x.act}`).join(' '));
    expect(D.t).toBeGreaterThanOrEqual(30 * 60);
    expect(travelled).toBeLessThan(1e-6);
    expect(repeatsAct).toBe(0);
    expect(repeatsClip).toBe(0);
    expect(cut).toBe(0);
    expect(IL.forced + IL.givenUp).toBe(0);
    expect(startedSpeaking).toBe(0);
    expect(D.n.fidget).toBeGreaterThanOrEqual(40);
    expect(D.n.gag).toBeGreaterThanOrEqual(5);
    expect(closest).toBeGreaterThanOrEqual(150);
  }, 600_000);
});
