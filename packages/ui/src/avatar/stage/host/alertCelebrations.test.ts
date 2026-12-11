// Finding 4's follow-up slice (criteria 4 and 5), on the installed Fox (its real dances, its real `dance_pop`):
// each stream event plays its OWN dance for as long as the voice reads it, then the body returns. One time-with-the-voice
// rule (stage/moveWindow.ts) times it, never a second timer. A long line (longer than the clip) repeats the dance and is
// over within one beat of the audio's end; a short one (shorter than the clip) plays it once and returns. A raid that
// waits behind a follow dances its own dance, never the follow's. A single name in `alerts.reactions` still reads.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CompanionManifest } from '@nakama/contracts/companion';
import { obsPresenter } from '../presenters/obsPresenter.ts';
import { StageHost } from './stageHost.ts';
import { BEAT_S } from '../moves/moveWindow.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { reactionNames } from '../../companion/v2/celebrations.ts';
import { readManifest } from '../../companion/package/manifestV2.ts';
import { seededRandom } from '../../companion/machine.ts';
import { plainObsStage } from '../worlds.testkit.ts';

const DIR = new URL('../../../../../../library/companions/ground-quadruped/fox/', import.meta.url);
const WORLD = plainObsStage();
const RAW = JSON.parse(readFileSync(new URL('companion.json', DIR), 'utf8')) as Record<string, unknown> & { alerts: { reactions: Record<string, string | string[]> } };
const FPS = 60, DT = 1 / FPS;
const QUIET = { speaking: false, level: 0, live: false };

async function parse(url: URL): Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }> {
  const b = readFileSync(url);
  const g = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
  return { scene: g.scene, animations: g.animations };
}
let clipCache: Promise<Map<string, THREE.AnimationClip>> | null = null;
/** The fox's clips by name, parsed once per file (its tracked GLBs). */
function foxClips(man: CompanionManifest): Promise<Map<string, THREE.AnimationClip>> {
  clipCache ??= (async () => {
    const clips = new Map<string, THREE.AnimationClip>();
    await Promise.all(man.clips.map(async (c) => { const clip = (await parse(new URL(c.file, DIR))).animations[0]!; clip.name = c.name; clips.set(c.name, clip); }));
    return clips;
  })();
  return clipCache;
}
/** The manifest as installed, or with `reactions` overridden (the single-name fixture), through the v2 reader. */
function manifest(reactions?: Record<string, string | string[]>): CompanionManifest {
  const raw = reactions ? { ...RAW, alerts: { ...RAW.alerts, reactions } } : RAW;
  const r = readManifest(structuredClone(raw));
  if (!r.value) throw new Error(`the fox manifest is refused: ${r.reasons.join('; ')}`);
  return r.value;
}
const KIND = (k: string) => reactionNames(RAW.alerts.reactions[k]);

let ms = 7_000_000;
beforeEach(() => { ms = 7_000_000; vi.spyOn(Date, 'now').mockImplementation(() => ms); });
afterEach(() => { vi.restoreAllMocks(); });

async function stage(reactions?: Record<string, string | string[]>) {
  const man = manifest(reactions);
  const first = readdirSync(new URL('clips/', DIR)).sort()[0]!;
  const e = new V2Engine(man, await foxClips(man), (await parse(new URL(`clips/${first}`, DIR))).scene, { random: seededRandom(5) });
  const host = new StageHost(obsPresenter(WORLD), new THREE.Object3D(), { log: () => {} } as never);
  host.setEnergy('lively', 'everywhere');
  host.attachEngine(e);
  host.layout({ widthPx: 1920, heightPx: 1080 });
  const w = host.v2Frame!.walk!;
  host.v2Commands!.goTo(0, (w.z[0] + w.z[1]) / 2);
  for (let f = 0; f < 20 * FPS && e.going; f++) { ms += DT * 1000; host.update(DT); }
  for (let f = 0; f < FPS / 2; f++) { ms += DT * 1000; host.update(DT); }
  return { host, e };
}
/** Frames from now: the voice speaks `speakS` seconds and reports its planned end (the audio's end) from the start. */
function film(host: StageHost, e: V2Engine, seconds: number, speakS: number): string[] {
  const clips: string[] = [], end = ms + speakS * 1000;
  for (let f = 0; f < seconds * FPS; f++) {
    host.speech(f * DT < speakS ? { speaking: true, level: 0.5, live: true, endsAt: end } : QUIET);
    ms += DT * 1000;
    host.update(DT);
    clips.push(e.state.clip);
  }
  return clips;
}
/** How many times a clip of `names` comes on (a frame it plays that the frame before did not). */
const starts = (clips: string[], names: ReadonlySet<string>) => clips.filter((c, i) => names.has(c) && (i === 0 || clips[i - 1] !== c)).length;
/** Seconds into the film of the last frame that plays one of `names`. */
const lastOf = (clips: string[], names: ReadonlySet<string>) => { for (let i = clips.length - 1; i >= 0; i--) if (names.has(clips[i]!)) return (i + 1) * DT; return 0; };
/** A repeat of the same one-shot is no clip change: the window's repeats are counted by the engine's `play` calls. */
function counted(e: V2Engine) {
  const names: string[] = [];
  const play = e.play.bind(e);
  vi.spyOn(e, 'play').mockImplementation((n: string) => { names.push(n); return play(n); });
  return names;
}

describe('the fox: an alert dances its own dance as long as the voice reads it (finding 4, criteria 4 and 5)', () => {
  it('a long line (6.5 s, a 2 s dance): the ONE dance repeats, and it is over within a beat of the audio\'s end', async () => {
    const { host, e } = await stage();
    const replays = counted(e);
    const SAY = 6.5;
    host.speech({ speaking: true, level: 0.5, live: true, endsAt: ms + SAY * 1000 });
    expect(host.v2Commands!.alert('sub').ok).toBe(true);
    const first = e.state.clip;
    expect(KIND('sub')).toContain(first);
    const clips = film(host, e, SAY + 4, SAY);
    const own = new Set([first, 'dance_pop']);
    expect(new Set(clips.filter((c) => c.startsWith('dance_'))).size).toBeLessThanOrEqual(own.size); // never another sub dance
    for (const c of clips) if (c.startsWith('dance_')) expect(own.has(c), c).toBe(true);
    const repeats = 1 + replays.filter((n) => n === first).length;
    expect(repeats).toBeGreaterThanOrEqual(2);
    const end = lastOf(clips, own);
    expect(Math.abs(end - SAY)).toBeLessThanOrEqual(BEAT_S);
    expect(own.has(clips.at(-1)!)).toBe(false); // it came back
  });

  it('a short line (1.2 s, a 1.6 s follow): it plays once, never repeats, and returns within a beat of the audio\'s end', async () => {
    const { host, e } = await stage();
    const replays = counted(e);
    const SAY = 1.2;
    host.speech({ speaking: true, level: 0.5, live: true, endsAt: ms + SAY * 1000 });
    expect(host.v2Commands!.alert('follow').ok).toBe(true);
    const first = e.state.clip, follow = new Set(KIND('follow'));
    expect(follow.has(first)).toBe(true);
    const clips = film(host, e, SAY + 4, SAY);
    expect(replays.filter((n) => follow.has(n))).toEqual([]); // no second play of any follow reaction
    expect(starts(clips, follow)).toBe(1);
    const end = lastOf(clips, follow);
    expect(end - SAY).toBeLessThanOrEqual(BEAT_S);
    expect(follow.has(clips.at(-1)!)).toBe(false);
  });

  it('a raid waiting behind a follow dances its own raid dance when its turn comes, never the follow\'s again', async () => {
    const { host, e } = await stage();
    const SAY = 9;
    host.speech({ speaking: true, level: 0.5, live: true, endsAt: ms + SAY * 1000 });
    expect(host.v2Commands!.alert('follow').ok).toBe(true);
    expect(host.v2Commands!.alert('raid').reason).toMatch(/waits/);
    const clips = film(host, e, SAY + 4, SAY), follow = new Set(KIND('follow')), raid = new Set(KIND('raid'));
    const at = clips.findIndex((c) => raid.has(c));
    expect(at).toBeGreaterThan(0);
    expect(clips.slice(at).some((c) => follow.has(c))).toBe(false); // not "follow, follow, follow"
    expect(Math.abs(lastOf(clips, new Set([...raid, 'dance_pop'])) - SAY)).toBeLessThanOrEqual(BEAT_S);
  });
});

describe('a single name in alerts.reactions still reads (the fixture: sub is one name)', () => {
  it('every sub alert plays that one dance, looped through a long line', async () => {
    const ONE = 'dance_thunder_bounce';
    const { host, e } = await stage({ ...RAW.alerts.reactions, sub: ONE });
    const replays = counted(e);
    for (let i = 0; i < 2; i++) {
      host.speech({ speaking: true, level: 0.5, live: true, endsAt: ms + 5000 });
      expect(host.v2Commands!.alert('sub').ok).toBe(true);
      expect(e.state.clip).toBe(ONE);
      film(host, e, 7, 5);
    }
    expect(replays.filter((n) => n === ONE).length).toBeGreaterThanOrEqual(2); // looped inside the windows
  });
});
