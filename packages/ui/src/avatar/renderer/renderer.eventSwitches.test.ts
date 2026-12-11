// Each event switch the settings screen
// writes (Mention, Follow, Sub or gift, Raid, Cheer: the companion prefs' `events`, `COMPANION_EVENTS`) stops that
// event's dance on the shipped Fox when it is off, and leaves it when it is on. End to end as the first-timer pin
// (renderer.firstChatterDance.test.ts): the daemon's real AvatarBrain on a hub that is the real renderer, the installed
// Fox placed as the overlay places it, the same switches handed to the renderer as the daemon's `companionPrefs`.
// The last case pins a hazard: a first-timer's dance and a real sub reach the renderer as the same
// intent, so the renderer alone cannot gate one and keep the other.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { AvatarRenderer } from './renderer.ts';
import { haltedRenderers } from './renderer.halt.testkit.ts';
import { obsPresenter } from '../stage/presenters/obsPresenter.ts';
import { foxModel } from '../companion/v2/testkit.ts';
import { celebrationKind, reactionNames } from '../companion/v2/celebrations.ts';
import type { AvatarCommand } from '@nakama/contracts/avatar';
import { normalizeCompanionEvents, type CompanionEvents } from '@nakama/contracts/settings';
import { AvatarBrain } from '../../../../daemon/src/avatar/brain.ts';
import { EventBus } from '../../../../daemon/src/core/eventBus.ts';
import { defaultAvatarConfig } from '../../../../daemon/src/avatar/types.ts';
import { companionPrefsCommand, defaultCompanionPrefs } from '../../../../daemon/src/settings/companionPrefs.ts';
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
const FOX = JSON.parse(readFileSync(new URL(FOX_REL, LIB), 'utf8')) as { alerts: { reactions: Record<string, string | string[]> } };
/** Every reaction the fox may play for a wire kind: its event's entries, through the engine's own alias and default. */
const reactionsFor = (kind: string): string[] => {
  const event = celebrationKind(FOX.alerts.reactions as never, kind);
  return event ? reactionNames(FOX.alerts.reactions[event]) : [];
};
/** Every reaction clip the fox owns: none of them may play when no dance is owed. */
const EVERY_REACTION = new Set(Object.values(FOX.alerts.reactions).flatMap((v) => reactionNames(v)));

type Internals = { loop(): void; placedProps: Map<string, { engine: unknown }>; loadProps(items: unknown[]): void; stageHost: { engine: { state: { clip: string } } | null } };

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
  vi.spyOn(AvatarRenderer.prototype as never as { setThinking(on: boolean): void }, 'setThinking').mockImplementation(() => {});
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

/**
 * The daemon's brain on a hub that is this renderer, with the streamer's event switches as set. The renderer gets the
 * same switches as the daemon's own `companionPrefs` command. Returns the bus and every command the hub carried. The
 * persona's voice is off: an alert that speaks waits for its audio before it dances (`speak: true`), and no audio plays
 * here, so with the voice on neither half of a measure would see a dance inside its film.
 */
function wire(events: Record<string, unknown>) {
  const settings: CompanionEvents = normalizeCompanionEvents(events);
  const prefs = { ...defaultCompanionPrefs(), events: settings };
  renderer.handleCommand(companionPrefsCommand(prefs, null) as unknown as AvatarCommand);
  const sent: AvatarCommand[] = [];
  const hub = { connected: true, send: (c: AvatarCommand) => { sent.push(c); renderer.handleCommand(c); } };
  const persona = { id: 'tovar', avatar: { ...defaultAvatarConfig(), enabled: true, voice: { ...defaultAvatarConfig().voice, enabled: false } } };
  const bus = new EventBus();
  new AvatarBrain({ bus, hub: hub as never, manager: { list: () => [{ persona, state: 'running' }] } as never, companionEvents: () => settings });
  return { bus, sent };
}
/** The clips the engine plays over the next `seconds`. */
const film = (seconds: number) => { const out: string[] = []; for (let f = 0; f < seconds * FPS; f++) { r.loop(); out.push(r.stageHost.engine!.state.clip); } return out; };


/** Each switch, and the stream alert that plays its dance. */
const EVENTS = [
  ['mention', 'mention'], ['follow', 'follow'], ['sub_or_gift', 'sub'], ['raid', 'raid'], ['cheer', 'cheer'],
] as const;
const alert = (kind: string, user = 'Viewer') => ({ type: 'alert' as const, kind, platform: 'twitch' as const, user, ts: Date.now() });

describe('each event switch gates its dance on the shipped Fox', () => {
  for (const [event, kind] of EVENTS) {
    it(`${event} off: a ${kind} alert plays no dance; on: it plays one`, () => {
      const off = wire({ [event]: { enabled: false } });
      off.bus.publish(alert(kind, 'Off'));
      expect(film(1).filter((c) => EVERY_REACTION.has(c)), `${event} off`).toEqual([]);
      const on = wire({ [event]: { enabled: true } });
      on.bus.publish(alert(kind, 'On'));
      const allowed = reactionsFor(kind);
      expect(allowed.length).toBeGreaterThan(0);
      expect(film(1).some((c) => allowed.includes(c)), `${event} on`).toBe(true);
    }, 30_000);
  }
});

describe('the hazard: what the renderer receives cannot tell a first-timer from a sub', () => {
  // With the voice on, `speak` differs only because a sub has a voice template and a first-timer has none: a persona's
  // template or its voice switch decides it, never the event, so it is not a marker the renderer may gate on.
  it("a first-timer's assigned dance and a real sub with no params are the same intent but for the id and the name", () => {
    const intents = (a: ReturnType<typeof alert>) => {
      const { bus, sent } = wire({ sub_or_gift: { enabled: true }, first_chatter: { enabled: true } });
      bus.publish(a);
      return sent.filter((c) => c.cmd === 'intent').map((c) => { const { id: _id, user: _user, ...rest } = c as { id: string; user?: string }; return rest; });
    };
    expect(intents(alert('first_chatter', 'Kit'))).toEqual(intents(alert('sub', 'Sam')));
  }, 30_000);
});
