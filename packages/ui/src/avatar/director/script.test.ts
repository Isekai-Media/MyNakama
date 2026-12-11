// The engine reads a BehaviourScript with the daemon's rules: the lists are the contract's, the validator the engine's.
import { describe, it, expect } from 'vitest';
import { BEHAVIOUR_INTENTS, BEHAVIOUR_MOODS } from '@nakama/contracts/agents';
import { validateScript } from './script.ts';

describe('the BehaviourScript contract', () => {
  const oneStep = (step: Record<string, unknown>) => ({ version: 1, id: 'a', createdAt: '2026-10-16T15:00:00.000Z', source: 'rules', steps: [{ atSeconds: 0, ...step }] });
  it('every intent the contract declares is accepted', () => {
    expect(BEHAVIOUR_INTENTS.length).toBeGreaterThan(0);
    for (const intent of BEHAVIOUR_INTENTS) expect(validateScript(oneStep({ intent }))).toEqual([]);
  });
  it('every mood the contract declares is accepted', () => {
    expect(BEHAVIOUR_MOODS.length).toBeGreaterThan(0);
    for (const mood of BEHAVIOUR_MOODS) expect(validateScript(oneStep({ intent: 'idle', mood }))).toEqual([]);
  });

  const ok = { version: 1, id: 'stretch-20261016-1500', createdAt: '2026-10-16T15:00:00.000Z', source: 'rules', steps: [{ atSeconds: 0, mood: 'bright', intent: 'stretch', holdSeconds: 8 }, { atSeconds: 8, intent: 'settle' }] };
  it('a script the daemon writes is accepted', () => expect(validateScript(ok)).toEqual([]));
  it('refuses what the daemon refuses, with every reason', () => {
    expect(validateScript({ ...ok, version: 2 }).join()).toMatch(/version/);
    expect(validateScript({ ...ok, id: 'Bad Id' }).join()).toMatch(/id/);
    expect(validateScript({ ...ok, steps: [] }).join()).toMatch(/steps/);
    expect(validateScript({ ...ok, steps: [{ atSeconds: 5, intent: 'idle' }, { atSeconds: 2, intent: 'idle' }] }).join()).toMatch(/in order/);
    expect(validateScript({ ...ok, steps: [{ atSeconds: 0, intent: 'dance' }] }).join()).toMatch(/intent/);
    expect(validateScript({ ...ok, steps: [{ atSeconds: 0, intent: 'idle', mood: 'grumpy' }] }).join()).toMatch(/mood/);
  });
});
