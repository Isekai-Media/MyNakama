import { describe, expect, it, vi } from 'vitest';
import { CompanionMachine } from '../machine.ts';
import { FLYER_HELD, FLYER_LIFT, flyerData } from '../testkit/flyer.ts';
import { StageView } from '../../stage/host/stageView.ts';

function ground(depth?: [number, number]) {
  const machine = new CompanionMachine(flyerData(), FLYER_HELD, () => 0, { lift: FLYER_LIFT });
  machine.start(); machine.setLife(false); machine.setTempo({ flightDepth: depth });
  return machine;
}
function top(depth?: [number, number]) {
  const goTo = vi.fn(() => ({ ok: true, moves: [] }));
  const view = Object.create(StageView.prototype) as StageView;
  Object.assign(view, {
    current: { walk: { x: [-0.8, 0.8], z: [-0.25, 0.25] } },
    actor: { flightDepth: depth, swept: () => ({ z: 0 }), metrics: () => ({ air: { lift: FLYER_LIFT } }) },
    nav: { goTo },
  });
  return { view, goTo };
}
describe('directed flight depth admission, without a Jet profile', () => {
  for (const z of [undefined, 0, 10]) it(`refuses a disjoint band before directing or navigating (z=${z})`, () => {
    const m = ground([1, 2]), t = top([1, 2]);
    expect(m.directFlyTo(0, 0.8, z)).toMatchObject({ ok: false, reason: expect.stringMatching(/depth/) });
    expect(m.pendingDirective).toBe(false);
    expect(t.view.flyFromTop(0, 0.8, z)).toMatchObject({ ok: false, reason: expect.stringMatching(/depth/) });
    expect(t.goTo).not.toHaveBeenCalled();
  });
  for (const depth of [undefined, [-0.25, -0.25] as [number, number], [-0.1, 0.1] as [number, number]]) it(`keeps absent, point and overlapping bands legal (${depth})`, () => {
    const m = ground(depth), t = top(depth);
    const expected = depth?.[0] === depth?.[1] && depth ? depth[0] : 0;
    expect(m.directFlyTo(0, 0.8)).toMatchObject({ ok: true, z: expected });
    expect(t.view.flyFromTop(0, 0.8)).toMatchObject({ ok: true, z: expected });
  });
  for (const args of [[NaN, 1], [0, Infinity], [0, -1], [0, 1, NaN]]) it(`rejects nonfinite/negative requests at both entry points (${args})`, () => {
    const m = ground(), t = top();
    expect(m.directFlyTo(args[0]!, args[1]!, args[2]).ok).toBe(false);
    expect(t.view.flyFromTop(args[0]!, args[1]!, args[2]).ok).toBe(false);
    expect(t.goTo).not.toHaveBeenCalled();
  });
});
