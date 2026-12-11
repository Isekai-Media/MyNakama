// One dragon source, frozen contract 4: while a studio watches (`studioWatch` on), the
// overlay page sends its engine state, its reactions and its load reports to the daemon as `studioState`,
// `studioReaction` and `studioLoad` telemetry, in the shapes the preview bridge carries; `studioWatch` off stops them.
// Unwatched, nothing is built or sent: the engine hub has no listener, so the renderer builds no state.
import { describe, it, expect } from 'vitest';
import { EngineStateHub, LoadHub, type EngineState } from './previewHooks.ts';
import { ReactionHub } from '../companion/reactionQueue.ts';
import { StudioWatch, type StudioTelemetry } from './studioWatch.ts';

const state = (clip = 'stand_idle'): EngineState => ({
  energy: 'calm', clip, idlePhase: null,
  reactions: { playing: null, pending: [], cooldownLeft: {}, dropped: 0, expired: 0 }, lastManeuver: null,
});
/** The page's hubs on a still clock (every state goes at once: the throttle is the hub's own, pinned in previewHooks). */
const rig = () => {
  let now = 0;
  const engine = new EngineStateHub(() => (now += 1000), () => 0, () => undefined);
  const reactions = new ReactionHub(), loads = new LoadHub(() => (now += 1000), () => 0, () => undefined);
  const sent: StudioTelemetry[] = [];
  const watch = new StudioWatch({ engine, reactions, loads }, (m) => sent.push(m));
  return { engine, reactions, loads, sent, watch };
};

describe('StudioWatch', () => {
  it('unwatched: nothing is sent, and the engine hub has no listener (the renderer builds no state)', () => {
    const { engine, reactions, loads, sent, watch } = rig();
    engine.offer(state());
    reactions.emit({ event: 'follow', variant: 'react_chirp' });
    loads.emit({ stage: 'model', state: 'done' });
    expect(sent).toEqual([]);
    expect(engine.listening).toBe(false);
    expect(watch.watching).toBe(false);
  });

  it('watched: the state, each reaction and each load report go out in the preview bridge\'s shapes', () => {
    const { engine, reactions, loads, sent, watch } = rig();
    watch.set(true);
    expect(engine.listening).toBe(true);
    engine.offer(state('walk'));
    reactions.emit({ event: 'follow', variant: 'react_chirp' });
    loads.emit({ stage: 'animations', state: 'progress', loaded: 3, total: 9, unit: 'clips' });
    expect(sent).toEqual([
      { v: 1, evt: 'studioState', ...state('walk') },
      { v: 1, evt: 'studioReaction', event: 'follow', variant: 'react_chirp' },
      { v: 1, evt: 'studioLoad', stage: 'animations', state: 'progress', loaded: 3, total: 9, unit: 'clips' },
    ]);
  });

  it('a studio that starts watching late hears the load so far at once (the load hub replays: the "ready" chip)', () => {
    const { loads, sent, watch } = rig();
    loads.emit({ stage: 'model', state: 'done' });
    loads.emit({ stage: 'stage', state: 'done' });
    watch.set(true);
    expect(sent).toEqual([{ v: 1, evt: 'studioLoad', stage: 'model', state: 'done' }, { v: 1, evt: 'studioLoad', stage: 'stage', state: 'done' }]);
  });

  it('off stops all three, and a second on or off changes nothing', () => {
    const { engine, reactions, loads, sent, watch } = rig();
    watch.set(true);
    watch.set(true);
    engine.offer(state('a'));
    expect(sent).toHaveLength(1); // one subscription, not two
    watch.set(false);
    watch.set(false);
    expect(engine.listening).toBe(false);
    engine.offer(state('b'));
    reactions.emit({ event: 'follow', variant: 'x' });
    loads.emit({ stage: 'model', state: 'done' });
    expect(sent).toHaveLength(1);
  });

  it('a send that throws (a closing socket) never breaks the hubs', () => {
    const engine = new EngineStateHub(() => 0, () => 0, () => undefined), reactions = new ReactionHub(), loads = new LoadHub();
    const watch = new StudioWatch({ engine, reactions, loads }, () => { throw new Error('closed'); });
    watch.set(true);
    expect(() => { engine.offer(state()); reactions.emit({ event: 'follow', variant: 'x' }); }).not.toThrow();
  });
});
