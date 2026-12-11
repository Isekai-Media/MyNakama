/** R1: the one line under the canvas that says what the engine is doing. */
import { expect, it } from 'vitest';
import { engineReadoutLine, READOUT_COPY } from './engineReadout.ts';
import type { PreviewEngineState } from './previewBridge.ts';

const state = (over: Partial<PreviewEngineState> = {}): PreviewEngineState => ({
  energy: 'lively',
  clip: 'fly_forward',
  idlePhase: null,
  reactions: { playing: null, pending: [], cooldownLeft: {}, dropped: 0, expired: 0 },
  lastManeuver: null,
  ...over,
});

it('an engine build without the emitter says so, like the loading overlay', () => {
  expect(engineReadoutLine(null, false)).toBe(`Engine: ${READOUT_COPY.notReported}`);
  expect(engineReadoutLine(state(), false)).toBe(`Engine: ${READOUT_COPY.notReported}`);
});

it('an emitter that has not reported yet says it is waiting', () => {
  expect(engineReadoutLine(null, true)).toBe(`Engine: ${READOUT_COPY.waiting}`);
});

it('a quiet engine: energy · clip · awake · an empty queue · no maneuver yet', () => {
  expect(engineReadoutLine(state(), true)).toBe('Engine: lively · fly_forward · awake · queue empty, no cooldown, 0 dropped, 0 expired · no maneuver yet');
});

it('a busy engine: the idle phase, what plays, what waits, what cools down (whole seconds), the counters', () => {
  const line = engineReadoutLine(state({
    energy: 'idle',
    clip: 'sleep_curl',
    idlePhase: 'sleep',
    reactions: { playing: { kind: 'sub_or_gift', variant: 'event_sub_or_gift_big_welcome' }, pending: ['raid', 'cheer'], cooldownLeft: { follow: 3.2, raid: 0 }, dropped: 2, expired: 1 },
  }), true);
  expect(line).toBe('Engine: idle · sleep_curl · idle sleep · playing sub or gift (Big welcome), 2 pending (raid, cheer), cooldown follow 4 s, 2 dropped, 1 expired · no maneuver yet');
});

it('the last maneuver: played, or refused with the engine reason in words', () => {
  expect(engineReadoutLine(state({ lastManeuver: { clip: 'fly_roll', ok: true } }), true)).toMatch(/ · Roll played$/);
  expect(engineReadoutLine(state({ lastManeuver: { clip: 'fly_flip', ok: false, reason: 'no-room' } }), true)).toMatch(/ · Flip refused: no room$/);
  expect(engineReadoutLine(state({ lastManeuver: { clip: 'fly_flip', ok: false } }), true)).toMatch(/ · Flip refused$/);
  expect(engineReadoutLine(state({ lastManeuver: { clip: 'loop_de_loop', ok: true } }), true)).toMatch(/ · loop_de_loop played$/);
});

it('a v2 companion says where it is on the frame, and when it is away on purpose', () => {
  const at = (stage: NonNullable<PreviewEngineState['stage']>) => engineReadoutLine(state({ stage }), true);
  expect(at({ where: 'inside', edge: null, away: null })).toMatch(/ · no maneuver yet · in frame$/);
  expect(at({ where: 'crossing', edge: 'left', away: null })).toMatch(/ · at the left edge$/);
  expect(at({ where: 'outside', edge: 'right', away: null })).toMatch(/ · out of frame \(right\)$/);
  expect(at({ where: 'crossing', edge: 'right', away: 'leaving' })).toMatch(/ · leaving by the right on purpose$/);
  expect(at({ where: 'outside', edge: 'right', away: 'out' })).toMatch(/ · off screen on purpose \(right\)$/);
  expect(at({ where: 'outside', edge: 'right', away: 'returning' })).toMatch(/ · coming back$/);
  expect(engineReadoutLine(state(), true)).toMatch(/ · no maneuver yet$/); // an engine that does not report it: nothing added
});
