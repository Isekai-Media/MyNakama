import { describe, expect, it, vi } from 'vitest';
import { loadWakeConfig, resolveWakeConfig, toGateConfig } from './wakeConfig.ts';
import { WakeGate } from './wakeGate.ts';

const DRAGGY = { id: 'p1', displayName: 'Draggy' };

describe('the wake config: settings in, the gate\'s plain values out', () => {
  it('off unless a stored true (or the profile) turns it on', () => {
    expect(resolveWakeConfig(undefined, DRAGGY)).toBeNull();
    expect(resolveWakeConfig({}, DRAGGY)).toBeNull();
    expect(resolveWakeConfig({ on: false }, DRAGGY)).toBeNull();
  });

  it('on: the active persona\'s name, then ITS heard-as names; another persona\'s list is not read', () => {
    expect(resolveWakeConfig({ on: true, heardAs: { p1: ['Draggie', 'Dragi'], p2: ['Other'] } }, DRAGGY))
      .toEqual({ names: ['Draggy', 'Draggie', 'Dragi'] });
  });

  it('PIN (D6, retired): stored wake words and general names still load and are ignored', () => {
    expect(resolveWakeConfig({ on: true, words: ['hey', 'oi'], general: { bot: false, agent: true } }, DRAGGY)).toEqual({ names: ['Draggy'] });
  });

  it('the gate is built from those values alone: a heard-as entry is an exact extra name', () => {
    const cfg = resolveWakeConfig({ on: true, heardAs: { p1: ['Toddy'] } }, { id: 'p1', displayName: 'Tovar' })!;
    expect(toGateConfig(cfg)).toEqual({ name: 'Tovar', heardAs: ['Toddy'] });
    const gate = new WakeGate(toGateConfig(cfg));
    expect(gate.update({ id: 1, text: 'what do you think Toddy', at: 0, final: true }).kind).toBe('wake');
    expect(gate.update({ id: 2, text: 'hey agent fly up', at: 0, final: true }).kind).toBe('none');
  });

  it('the name follows the persona: a switch to Draggy makes "Draggy" the word, with nothing set by hand', async () => {
    const settings = vi.fn(async () => ({ settings: { conversation: { wake: { on: true } } } }));
    const personas: Record<string, { id: string; displayName: string }> = { p1: { id: 'p1', displayName: 'Tovar' }, p2: { id: 'p2', displayName: 'Draggy' } };
    const persona = vi.fn(async (id: string) => personas[id]!);
    expect(await loadWakeConfig('p1', { settings: settings as never, persona })).toEqual({ names: ['Tovar'] });
    expect(await loadWakeConfig('p2', { settings: settings as never, persona })).toEqual({ names: ['Draggy'] });
  });

  it('loads from the daemon; an unreadable daemon is wake off; off reads no persona', async () => {
    const persona = vi.fn(async () => ({ id: 'p1', displayName: 'Draggy' }));
    expect(await loadWakeConfig('p1', { settings: (async () => { throw new Error('down'); }) as never, persona: persona as never })).toBeNull();
    expect(await loadWakeConfig('p1', { settings: (async () => ({ settings: { conversation: {} } })) as never, persona: persona as never })).toBeNull();
    expect(persona).not.toHaveBeenCalled();
  });

  it('unset, the profile decides: off at a desk, on a stream and on an undecided install; turned on, the name wakes', async () => {
    expect(resolveWakeConfig({}, DRAGGY, 'desktop')).toBeNull();
    expect(resolveWakeConfig({ on: true }, DRAGGY, 'desktop')).toEqual({ names: ['Draggy'] });
    expect(resolveWakeConfig({}, DRAGGY, 'streamer')).toBeNull();
    expect(resolveWakeConfig({}, DRAGGY, null)).toBeNull();
    expect(resolveWakeConfig({ on: false }, DRAGGY, 'desktop')).toBeNull();
    expect(resolveWakeConfig({ on: true }, DRAGGY, 'streamer')).not.toBeNull();
  });

  it('a persona with a blank name is wake off, never a gate that throws', () => {
    expect(resolveWakeConfig({ on: true }, { id: 'p1', displayName: '  ' })).toBeNull();
  });
});
