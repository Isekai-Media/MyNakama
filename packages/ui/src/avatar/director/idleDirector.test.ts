import { expect, it } from 'vitest';
import type { CompanionActor } from '../companion/actor.ts';
import type { StageScene } from './stageDirector.ts';
import { IdleDirector } from './idleDirector.ts';

it('reads actual sleep, stir, wake and reaction states without advancing the cycle', () => {
  const state = { posture: 'sleep', mode: 'rest', flying: false };
  const actor = { state, avoidPosture() {}, setLife() {}, direct() {} } as unknown as CompanionActor;
  const director = new IdleDirector(actor, {} as StageScene, { lapSeconds: 60, restSeconds: 300, wakeEverySeconds: 90, wakeSeconds: 8, sleepPosture: 'sleep', sitPosture: 'sit' }, null);
  expect(director.idlePhase()).toBe('sleep');
  state.mode = 'fidget'; expect(director.idlePhase()).toBe('stir');
  director.reaction(true); expect(director.idlePhase()).toBe('wake');
  state.mode = 'interrupt'; expect(director.idlePhase()).toBeNull();
  director.reaction(false); director.cycle.update(0, false);
  director.cycle.update(90, false); state.mode = 'edge'; expect(director.idlePhase()).toBe('wake');
  state.posture = 'sit'; state.mode = 'rest'; expect(director.idlePhase()).toBe('sit');
  director.cycle.update(300, false); expect(director.idlePhase()).toBe('lap');
});
