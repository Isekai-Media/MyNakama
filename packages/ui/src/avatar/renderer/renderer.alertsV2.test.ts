// Finding 4 of the first companion test (2026-11-14): "a Studio follow button makes the preview jump while the on-screen
// companion does nothing." The real renderer, the fox placed as the overlay places it: every stream event a Studio
// button (or Streamer.bot) sends as `{ cmd: 'intent' }` reaches the v2 engine and plays the companion's own reaction for
// it; a wire alias plays its event's reaction; a kind the manifest lacks plays the one named default, never silence. A
// spoken alert waits for its voice (the gesture lands with the line), then keeps time with it (moveWindow.ts). Only the
// GPU (a stub WebGLRenderer) and the network (the library read from disk) are replaced. Every file it reads is tracked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { haltedRenderers } from './renderer.halt.testkit.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';
import { foxModel } from '../companion/v2/testkit.ts';
import { MOVE_WINDOW_MIN_S, SPEECH_PAUSE_S } from '../stage/moves/moveWindow.ts';
import { celebrationKind, reactionNames } from '../companion/v2/celebrations.ts';
import type { AvatarCommand } from '@nakama/contracts/avatar';
import { plainObsStage } from '../stage/worlds.testkit.ts';

vi.mock('three', async (original) => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    shadowMap = {};
    domElement = {};
    setClearColor() {} setPixelRatio() {} setSize() {} render() {} setViewport() {} setScissor() {} setScissorTest() {}
  },
}));

const LIB = new URL('../../../../../library/', import.meta.url);
const AT = 'http://library.test/';
const FOX_REL = 'companions/ground-quadruped/fox/companion.json';
const FPS = 30;

// The shipped manifest is the pin: a kind plays one of its event's `alerts.reactions` entries (the alert map rotates
// them, dances first), and while a voice holds the alert the playing clip's variants take turns.
type FoxClip = { name: string; frames: number; fps?: number; variants?: string[] };
const FOX = JSON.parse(readFileSync(new URL(FOX_REL, LIB), 'utf8')) as { alerts: { reactions: Record<string, string | string[]> }; clips: FoxClip[] };
const FOX_CLIP = new Map(FOX.clips.map((c) => [c.name, c]));
/** The reactions a wire kind may play on the fox: its event's entries, through the engine's own alias and default. */
const reactionsFor = (kind: string): string[] => {
  const event = celebrationKind(FOX.alerts.reactions as never, kind);
  return event ? reactionNames(FOX.alerts.reactions[event]) : [];
};
/** A reaction and the variants it plays in turn while a voice holds it. */
const family = (clip: string): string[] => [clip, ...(FOX_CLIP.get(clip)?.variants ?? [])];
/** The longest take of a family, in seconds. */
const longestS = (clips: readonly string[]) => Math.max(...clips.map((n) => { const c = FOX_CLIP.get(n)!; return c.frames / (c.fps ?? 30); }));

type Internals = {
  loop(): void;
  placedProps: Map<string, { engine: unknown }>;
  loadProps(items: unknown[]): void;
  firePendingReaction(): boolean;
  stageHost: { speech(v: { speaking: boolean; level: number; live: boolean }): void; engine: { state: { clip: string; reacting: boolean } } | null };
};

const clipCache = new Map<string, Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }>>();
const parseFile = (rel: string) => {
  const b = readFileSync(new URL(rel, LIB));
  return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
};

let renderer: AvatarRenderer;
let r: Internals;
beforeEach(async () => {
  vi.stubGlobal('window', { devicePixelRatio: 1, location: { search: '' }, setTimeout, clearTimeout });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    try { const text = readFileSync(new URL(url.slice(AT.length), LIB), 'utf8'); return { ok: true, status: 200, json: async () => JSON.parse(text) }; }
    catch { return { ok: false, status: 404, json: async () => null }; }
  }));
  vi.spyOn(AvatarRenderer.prototype, 'applyAtmosphere').mockImplementation(() => {});
  vi.spyOn(AvatarRenderer.prototype as never as { setThinking(on: boolean): void }, 'setThinking').mockImplementation(() => {}); // the dots draw on a DOM canvas
  vi.spyOn(THREE.Clock.prototype, 'getDelta').mockReturnValue(1 / FPS);
  vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockImplementation(async () => new THREE.Texture());
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async (url: string) => {
    const rel = url.slice(AT.length);
    if (rel.includes('/model/')) return { scene: await foxModel(), animations: [] } as never;
    if (!clipCache.has(rel)) clipCache.set(rel, parseFile(rel));
    const g = await clipCache.get(rel)!;
    return { scene: g.scene, animations: g.animations.map((c) => c.clone()) } as never;
  });
  const world = plainObsStage();
  renderer = renderers.keep(new AvatarRenderer({ clientWidth: 1920, clientHeight: 1080 } as HTMLCanvasElement, { framing: 'full', ambient: false, stage: obsPresenter(world) }));
  r = renderer as unknown as Internals;
  renderer.resize();
  r.loadProps([{ id: 'fox', url: `${AT}${FOX_REL}`, creatureUrl: `${AT}${FOX_REL}`, pos: [0, 0, 0], facing: 0 }]);
  await vi.waitFor(() => expect(r.placedProps.get('fox')?.engine).toBeTruthy(), { timeout: 60_000 });
  for (let f = 0; f < FPS; f++) r.loop();
}, 90_000);
const renderers = haltedRenderers();
afterEach(() => { renderers.haltAll(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const intent = (kind: string, speak = false) => renderer.handleCommand({ v: 1, cmd: 'intent', id: `t_${kind}`, kind, user: 'Kit', speak } as AvatarCommand);
/** The clips the engine plays over the next `seconds`. */
const film = (seconds: number) => { const out: string[] = []; for (let f = 0; f < seconds * FPS; f++) { r.loop(); out.push(r.stageHost.engine!.state.clip); } return out; };

describe('a stream event on the on-screen v2 companion (finding 4)', () => {
  // The wire's kinds (the daemon's DEFAULT_REACTIONS and its granular aliases): each plays one of its event's reactions.
  const KINDS = ['follow', 'sub', 'resub', 'giftsub', 'member', 'raid', 'host', 'cheer', 'superchat', 'mention'];
  for (const kind of KINDS) {
    it(`'${kind}' plays one of its manifest reactions on the v2 engine`, () => {
      const allowed = reactionsFor(kind);
      expect(allowed.length).toBeGreaterThan(0);
      intent(kind);
      expect(film(1).some((c) => allowed.includes(c))).toBe(true);
    }, 30_000);
  }

  // The wake cue: a woken ask beginning plays the mention's cut-in, never a sleep.
  it("RED: 'wake' plays one of the mention's reactions, and never a sleep", () => {
    const allowed = reactionsFor('mention');
    expect(allowed.length).toBeGreaterThan(0);
    intent('wake');
    const clips = film(1);
    expect(clips.some((c) => allowed.includes(c))).toBe(true);
    expect(clips.some((c) => /sleep/i.test(c))).toBe(false);
  }, 30_000);

  it('a kind the manifest lacks (a donation) plays the one named default, never silence', () => {
    expect(FOX.alerts.reactions).not.toHaveProperty('donation');
    const allowed = reactionNames(FOX.alerts.reactions.follow);
    intent('donation');
    expect(film(1).some((c) => allowed.includes(c))).toBe(true);
  }, 30_000);

  // The say's onStart is the voice beginning: the renderer's own speaking flag (it hands the stage its VoiceState each frame).
  const voice = (on: boolean) => { (r as unknown as { speaking: boolean }).speaking = on; };
  const starts = (clips: string[], set: readonly string[]) => clips.filter((c, i) => set.includes(c) && c !== clips[i - 1]).length;
  /** The sub reaction the engine chose in `clips` and its family (the clip and its variants). */
  const subFamily = (clips: readonly string[]) => {
    const chosen = clips.find((c) => reactionsFor('sub').includes(c));
    expect(chosen).toBeTruthy();
    return family(chosen!);
  };

  it('a long spoken alert waits for its voice, then dances until the voice ends, and stops within one beat of it', () => {
    intent('sub', true);
    expect(film(0.5).some((c) => reactionsFor('sub').includes(c))).toBe(false); // the voice is still rendering: no gesture yet
    voice(true);
    r.firePendingReaction(); // the say's onStart (the audio begins)
    const during = film(7);
    voice(false);
    const after = film(5);
    const dance = subFamily(during);
    expect(starts(during, dance)).toBeGreaterThanOrEqual(3); // a ~2 s dance, its takes in turn through a 7 s line
    expect(during.slice(-FPS).some((c) => dance.includes(c))).toBe(true); // still dancing at the end of the line
    const last = Math.max(...dance.map((c) => after.lastIndexOf(c))) / FPS;
    expect(last).toBeLessThan(SPEECH_PAUSE_S + longestS(dance) + 0.1); // the dance under way finishes, no new one
    expect(dance).not.toContain(after.at(-1)); // back to its life
  }, 30_000);

  it('a short spoken alert dances through the minimum window, then goes back', () => {
    intent('sub', true);
    voice(true);
    r.firePendingReaction();
    const clips = film(0.5);
    voice(false);
    clips.push(...film(6));
    expect(reactionsFor('sub')).toContain(clips[2]);
    const dance = family(clips[2]!);
    expect(Math.max(...dance.map((c) => clips.lastIndexOf(c))) / FPS).toBeLessThan(MOVE_WINDOW_MIN_S + longestS(dance) + 0.1);
    expect(dance).not.toContain(clips.at(-1));
  }, 30_000);
});
