/** The door's mouth: a free floor speaks the line; a held or busy floor, a live stream and a failed speak are not_said with why. */
import { describe, expect, it, vi } from 'vitest';
import type { PluginGrant } from '@nakama/contracts/plugin';
import { PluginMouth, TELL_UNAVAILABLE } from './doorMouth.js';

const grant = { id: 'g1' } as PluginGrant;
const said = (text: string, filtered = false) => ({ ok: true as const, tool: 'companion_say' as const, level: 'companion' as const, filtered, args: { text, kind: 'update' } });
const free = { userSpeaking: false, userTurnOpen: false, laneBusy: false, quiet: false };

describe('PluginMouth', () => {
  it('speaks on a free floor and keeps the line for its own grant', async () => {
    const speak = vi.fn(() => ({ said: true as const }));
    const m = new PluginMouth({ speak, floor: () => free, now: () => 5 });
    expect(await m.say(grant, said('hello'))).toEqual({ status: 'spoken' });
    expect(speak).toHaveBeenCalledWith('hello');
    expect(m.lines('g1')).toEqual([{ id: 'l1', tool: 'companion_say', kind: 'update', status: 'spoken', text: 'hello', at: 5 }]);
    expect(m.lines('g2')).toEqual([]);
    m.forget('g1');
    expect(m.lines('g1')).toEqual([]);
  });

  it('every not_said carries why, and nothing is spoken', async () => {
    const speak = vi.fn(() => ({ said: false as const, why: 'no companion page is open to speak it' }));
    const cases: [object, boolean, RegExp][] = [
      [{ ...free, quiet: true }, false, /quiet/], [{ ...free, laneBusy: true }, false, /speaking/], [{ ...free, userSpeaking: true }, false, /talking/],
      [free, true, /stream/],
    ];
    for (const [floor, filtered, why] of cases) {
      const m = new PluginMouth({ speak, floor: () => floor as typeof free });
      expect(await m.say(grant, said('x', filtered))).toEqual({ status: 'not_said', why: expect.stringMatching(why) });
    }
    expect(speak).not.toHaveBeenCalled();
    const m = new PluginMouth({ speak, floor: () => free });
    expect(await m.say(grant, said('x'))).toEqual({ status: 'not_said', why: 'no companion page is open to speak it' });
  });

  it('companion_tell is not offered: not_said, and why', async () => {
    const m = new PluginMouth({ speak: () => ({ said: true }), floor: () => free });
    expect(await m.tell(grant, { ...said('x'), tool: 'companion_tell' })).toEqual({ status: 'not_said', why: TELL_UNAVAILABLE });
  });
});
