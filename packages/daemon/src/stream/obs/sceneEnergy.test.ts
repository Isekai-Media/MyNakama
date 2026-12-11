/**
 * A mapped scene sets its energy: once on entering the scene, through the body's checked door, with the source
 * written by this code path and never carried in the request.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { MoveCheck, MoveRequest, MoveSource } from '@nakama/contracts/body';
import type { ObsSceneSnapshot } from '@nakama/contracts/obs';
import { SceneEnergy } from './sceneEnergy.js';

const snapshot = (over: Partial<ObsSceneSnapshot> = {}): ObsSceneSnapshot => ({
  revision: 1, state: 'connected', scene: 'BRB', scenes: ['BRB', 'Gaming'], behaviour: 'default', mapping: {},
  live: false, recording: false, energies: { BRB: 'idle', Gaming: 'lively' }, ...over,
});

let asked: Array<[MoveRequest, MoveSource]>, outcome: MoveCheck, scenes: SceneEnergy;
beforeEach(() => {
  asked = [];
  outcome = 'sent';
  scenes = new SceneEnergy({ move: (req, source) => { asked.push([req, source]); return outcome; } });
});

describe('a mapped scene`s energy', () => {
  it('is asked once on entering the scene, as an energy and nothing else, from the source `scene`', () => {
    scenes.apply(snapshot());
    expect(asked).toEqual([[{ field: 'energy', name: 'idle' }, 'scene']]);
    expect(Object.keys(asked[0]![0])).toEqual(['field', 'name']);
    // The same scene again (OBS went live, the scene list changed): nothing is asked twice.
    scenes.apply(snapshot({ revision: 2, live: true }));
    scenes.apply(snapshot({ revision: 3, scenes: ['BRB'] }));
    expect(asked).toHaveLength(1);
  });

  it('follows the scene: another mapped scene asks its own, an unmapped one asks nothing, and coming back asks again', () => {
    scenes.apply(snapshot());
    scenes.apply(snapshot({ scene: 'Gaming' }));
    scenes.apply(snapshot({ scene: 'Intermission' }));
    scenes.apply(snapshot());
    expect(asked.map(([req]) => req.name)).toEqual(['idle', 'lively', 'idle']);
  });

  it('a new energy for the scene it is on is asked at once; taking the energy away asks nothing', () => {
    scenes.apply(snapshot());
    scenes.apply(snapshot({ energies: { BRB: 'calm' } }));
    scenes.apply(snapshot({ energies: {} }));
    expect(asked.map(([req]) => req.name)).toEqual(['idle', 'calm']);
  });

  it('nothing is asked while OBS is not connected or no scene is known', () => {
    scenes.apply(snapshot({ state: 'unknown', scene: null }));
    scenes.apply(snapshot({ scene: null }));
    expect(asked).toEqual([]);
  });

  it('a scene named like an object`s own member is read as data', () => {
    const energies = JSON.parse('{"__proto__":"idle"}') as Record<string, string>;
    scenes.apply(snapshot({ scene: 'constructor', energies }));
    scenes.apply(snapshot({ scene: 'toString', energies }));
    expect(asked).toEqual([]);
    scenes.apply(snapshot({ scene: '__proto__', energies }));
    expect(asked.map(([req]) => req.name)).toEqual(['idle']);
  });
});

describe('when the body could not take it', () => {
  it('a request dropped for no body is asked again when a body connects', () => {
    outcome = 'not connected';
    scenes.apply(snapshot());
    expect(asked).toHaveLength(1);
    outcome = 'sent';
    scenes.bodyConnected();
    expect(asked.map(([req, source]) => [req.name, source])).toEqual([['idle', 'scene'], ['idle', 'scene']]);
  });

  it('a body that connects later is told the scene it missed, and one that reconnects is told again', () => {
    scenes.apply(snapshot());
    scenes.bodyConnected();
    expect(asked).toHaveLength(2);
    // No mapped scene in force: a connecting body is asked nothing.
    scenes.apply(snapshot({ scene: 'Intermission' }));
    scenes.bodyConnected();
    expect(asked).toHaveLength(2);
  });

  it('an energy the body does not have is not asked over and over', () => {
    outcome = 'unknown energy';
    scenes.apply(snapshot());
    scenes.apply(snapshot({ revision: 2, live: true }));
    expect(asked).toHaveLength(1);
  });
});
