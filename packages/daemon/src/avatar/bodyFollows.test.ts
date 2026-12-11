/**
 * The daemon follows the energy and the distance the engine is actually in: every
 * change of the engine's mood reaches `SessionEnergy` through the body's ONE energy hook, whoever made it (the brain,
 * an OBS scene's mapped energy, the engine's own scene hold); the energy a renderer is TOLD stays the session's
 * preference, so a hold never outlives its scene and a told value never echoes back as a change; the distance level
 * the stage reports is read and told on a real change.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { CompanionBody, type BodyEnergyReport } from './body.js';
import { SceneEnergy } from '../stream/obs/sceneEnergy.js';
import { SessionEnergy } from '../settings/sessionEnergy.js';
import { defaultCompanionPrefs } from '../settings/companionPrefs.js';
import type { ObsSceneSnapshot } from '@nakama/contracts/obs';

const REGISTRY = {
  v: 1,
  actions: [{ name: 'walk', does: 'walks along the ground' }, { name: 'close_up', does: 'walks up to the camera' }],
  places: [{ name: 'floor', is: 'the ground', holds: 'lands' }],
  energies: ['idle', 'calm', 'lively', 'hyper'].map((name) => ({ name, is: 'a mood' })),
  words: [{ name: 'stay', is: 'holds where it was sent until another command' }],
  body: { walk: true, fly: false, hover: false, land: false },
  scene: [{ name: 'floor', kind: 'floor', lands: true }],
};
/** The renderer's state, as the move lane spreads its `MoveStateLine` into the telemetry ctx. */
const state = (energy: string, more: Record<string, unknown> = {}) => ({ kind: 'bodyState', line: `centre, resting, ${energy}`, zone: 'centre', activity: 'resting', hold: null, energy, ...more });
const answer = (name: string, energy: string) => ({ kind: 'moveAnswer', field: 'energy', name, outcome: 'accepted', reason: `set to ${name}`, state: state(energy) });
/** What a renderer is told (a reconnect's greeting, a Settings save's broadcast): the saved prefs under the session. */
const told = (session: SessionEnergy, saved: 'calm' | 'lively' = 'calm') => session.over({ ...defaultCompanionPrefs(), energy: saved }).energy;
const obs = (scene: string, energies: Record<string, string>): ObsSceneSnapshot => ({ state: 'connected', scene, energies } as unknown as ObsSceneSnapshot);

let session: SessionEnergy, sent: unknown[], reports: BodyEnergyReport[], levels: Array<string | null>, changes: unknown[], body: CompanionBody;
beforeEach(() => {
  session = new SessionEnergy(); sent = []; reports = []; levels = []; changes = [];
  session.onChange((e) => changes.push(e));
  body = new CompanionBody({
    send: (cmd) => sent.push(cmd),
    onEnergy: (r) => { reports.push(r); session.follow(r); },
    onDistance: (level) => levels.push(level),
  });
  body.ingest({ kind: 'moveRegistry', registry: REGISTRY });
  body.ingest(state('calm'));
  reports.length = 0; changes.length = 0; // the first state is a real change from no body: the tests start after it
  for (const fn of Object.values(log)) fn.mockClear();
});

describe('the session follows the engine`s mood, whoever changed it', () => {
  it('an OBS scene`s mapped energy, accepted by the renderer, is the session`s energy and what a reconnect is told', () => {
    const scenes = new SceneEnergy({ move: (req, source) => body.move(req, source) });
    scenes.apply(obs('Just Chatting', { 'Just Chatting': 'hyper' }));
    expect(sent).toEqual([{ v: 1, cmd: 'move', energy: 'hyper' }]);
    body.ingest(answer('hyper', 'hyper'));
    expect(session.current()).toBe('hyper'); // the page shows it (companion.live)
    expect(told(session)).toBe('hyper'); // a mapped scene's energy stays until changed: a reconnect keeps it
  });

  it('the engine`s own scene hold (BRB holds idle) is shown, and never becomes what a renderer is told', () => {
    body.ingest(state('idle'));
    expect(session.current()).toBe('idle');
    expect(told(session)).toBe('calm'); // the streamer's word, not the hold's
    body.ingest(state('calm')); // the scene ends, the hold lets go
    expect(session.current()).toBe('calm');
  });

  it('the brain`s accepted energy goes through the same one hook, once, as taken', () => {
    expect(body.move({ field: 'energy', name: 'lively' }, 'brain')).toBe('sent');
    reports.length = 0;
    body.ingest(answer('lively', 'lively'));
    expect(reports).toEqual([{ mood: 'lively', taken: 'lively' }]);
    expect(session.current()).toBe('lively');
    expect(told(session)).toBe('lively');
  });

  it('an accepted energy nobody asked for, or a refused one, is never taken', () => {
    body.ingest(answer('hyper', 'calm'));
    body.move({ field: 'energy', name: 'idle' }, 'brain');
    body.ingest({ ...answer('idle', 'calm'), outcome: 'refused', reason: 'over the cap' });
    expect(reports.every((r) => r.taken === null)).toBe(true);
    expect(told(session)).toBe('calm');
  });
});

describe('no echo, no fight', () => {
  it('a renderer reporting back the energy it was told is no change: no report, no onChange, nothing sent', () => {
    body.ingest(state('calm'));
    body.ingest(state('calm', { line: 'left, walking, calm', zone: 'left' }));
    expect(reports).toEqual([]);
    expect(changes).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('a renderer that reconnects mid-hold is told the preference and keeps its hold: the hold never becomes the preference', () => {
    body.move({ field: 'energy', name: 'lively' }, 'brain');
    body.ingest(answer('lively', 'lively'));
    body.ingest(state('idle')); // BRB holds idle
    body.disconnected();
    expect(session.current()).toBe('lively'); // no engine: the session's preference is what is in force
    body.ingest({ kind: 'moveRegistry', registry: REGISTRY });
    expect(told(session)).toBe('lively'); // the greeting: the preference, so the hold still lets go to lively
    body.ingest(state('idle')); // the new renderer's scene still holds idle
    expect(told(session)).toBe('lively');
    expect(session.current()).toBe('idle');
  });
});

describe('the distance level', () => {
  it('is read from the state`s ctx and told on a real change only; between stops it is null', () => {
    body.ingest(state('calm', { distance: 'close_up' }));
    expect(body.distance()).toBe('close_up');
    body.ingest(state('calm', { distance: 'close_up', zone: 'left' }));
    body.ingest(state('calm')); // walking between stops: absent
    expect(body.distance()).toBeNull();
    body.ingest(state('calm', { distance: 'far' }));
    body.ingest(state('calm', { distance: 'nose' })); // not a level: unknown
    expect(levels).toEqual(['close_up', null, 'far', null]);
  });

  it('rides an answer`s state too, and a body that leaves knows no level', () => {
    body.move({ field: 'action', name: 'close_up' }, 'brain');
    body.ingest({ kind: 'moveAnswer', field: 'action', name: 'close_up', outcome: 'accepted', reason: '', state: state('calm', { distance: 'close_up' }) });
    expect(body.distance()).toBe('close_up');
    body.disconnected();
    expect(body.distance()).toBeNull();
    expect(levels).toEqual(['close_up', null]);
  });
});
