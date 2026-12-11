/** Click-through except on the companion. The shell watches the cursor in its own process and tells
 *  the page only when it moves; the page re-tests a still cursor itself (no IPC), and the window
 *  only flips its ignore-cursor state when the answer changes. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STILL_RETEST_MS, ClickThroughGate, type Cursor } from './clickThrough.ts';

/** The old design's rate: an IPC cursor read every 50 ms, a still cursor re-tested every fifth. */
const OLD_POLL_MS = 50;
const OLD_STILL_RETEST_TICKS = 5;

function setup(initial: Cursor, onCompanion: boolean) {
  const state = { onCompanion };
  let push: ((c: Cursor) => void) | null = null;
  const unsubscribe = vi.fn();
  const cursor = vi.fn(async () => initial);
  const setThrough = vi.fn(async () => undefined);
  const hitTest = vi.fn(() => state.onCompanion);
  const hand = vi.fn();
  const gate = new ClickThroughGate({
    cursor,
    onCursor: (cb) => {
      push = cb;
      return unsubscribe;
    },
    hitTest,
    setThrough,
    hand,
  });
  const move = (c: Cursor) => push?.(c);
  return { state, cursor, setThrough, hitTest, hand, gate, move, unsubscribe };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('ClickThroughGate', () => {
  it('a still cursor costs no IPC at all: one read at the start, then nothing while it rests', async () => {
    const t = setup([400, 300], false);
    t.gate.start();
    await vi.advanceTimersByTimeAsync(10_000);
    // The old poll made 200 cursor reads across IPC in these ten seconds.
    expect(t.cursor).toHaveBeenCalledTimes(1);
    expect(t.setThrough).not.toHaveBeenCalled();
    t.gate.stop();
  });

  it('re-tests a still cursor locally at the old cadence (the companion can walk under it)', () => {
    expect(STILL_RETEST_MS).toBeLessThanOrEqual(OLD_POLL_MS * OLD_STILL_RETEST_TICKS);
    expect(STILL_RETEST_MS).toBeGreaterThanOrEqual(100);
  });

  it('catches clicks only while the cursor is on the companion, on each move the shell reports', async () => {
    const t = setup(null, true);
    t.gate.start();
    await vi.advanceTimersByTimeAsync(0);
    t.move([400, 300]);
    expect(t.setThrough).toHaveBeenLastCalledWith(false);
    t.state.onCompanion = false;
    t.move([900, 300]);
    expect(t.setThrough).toHaveBeenLastCalledWith(true);
    expect(t.hitTest).toHaveBeenCalledWith(900, 300);
    t.gate.stop();
  });

  it('the companion walking away from a still cursor hands the click back within one re-test', async () => {
    const t = setup([400, 300], true);
    t.gate.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.setThrough).toHaveBeenLastCalledWith(false);
    t.state.onCompanion = false;
    await vi.advanceTimersByTimeAsync(STILL_RETEST_MS);
    expect(t.setThrough).toHaveBeenLastCalledWith(true);
    t.gate.stop();
  });

  it('the companion walking under a still cursor is caught within one re-test', async () => {
    const t = setup([400, 300], false);
    t.gate.start();
    await vi.advanceTimersByTimeAsync(0);
    t.state.onCompanion = true;
    await vi.advanceTimersByTimeAsync(STILL_RETEST_MS);
    expect(t.setThrough).toHaveBeenLastCalledWith(false);
    t.gate.stop();
  });

  it('flips only on a change (no IPC storm)', async () => {
    const t = setup(null, true);
    t.gate.start();
    await vi.advanceTimersByTimeAsync(0);
    t.move([400, 300]);
    t.move([401, 300]);
    t.move([402, 300]);
    await vi.advanceTimersByTimeAsync(STILL_RETEST_MS * 4);
    expect(t.setThrough).toHaveBeenCalledTimes(1);
    t.gate.stop();
  });

  it('a cursor outside the window passes clicks through without asking the engine, and nothing re-tests', async () => {
    const t = setup(null, true);
    t.gate.start();
    await vi.advanceTimersByTimeAsync(STILL_RETEST_MS * 8);
    expect(t.hitTest).not.toHaveBeenCalled();
    // It starts click-through, so nothing needs to flip.
    expect(t.setThrough).not.toHaveBeenCalled();
    t.gate.stop();
  });

  it('leaving the window hands the click back', async () => {
    const t = setup([400, 300], true);
    t.gate.start();
    await vi.advanceTimersByTimeAsync(0);
    t.move(null);
    expect(t.setThrough).toHaveBeenLastCalledWith(true);
    const tests = t.hitTest.mock.calls.length;
    await vi.advanceTimersByTimeAsync(STILL_RETEST_MS * 4);
    expect(t.hitTest).toHaveBeenCalledTimes(tests);
    t.gate.stop();
  });

  it('a move that arrives before the first read wins over it', async () => {
    const t = setup([10, 10], false);
    t.gate.start();
    t.move([400, 300]);
    await vi.advanceTimersByTimeAsync(0);
    expect(t.hitTest).toHaveBeenLastCalledWith(400, 300);
    t.gate.stop();
  });

  it('resting hands clicks back and stops asking; waking re-tests where the cursor is', async () => {
    const t = setup([400, 300], true);
    t.gate.start();
    await vi.advanceTimersByTimeAsync(0);
    t.gate.rest(true);
    expect(t.setThrough).toHaveBeenLastCalledWith(true);
    t.move([410, 300]);
    await vi.advanceTimersByTimeAsync(STILL_RETEST_MS * 4);
    expect(t.hitTest).toHaveBeenCalledTimes(1);
    t.gate.rest(false);
    expect(t.hitTest).toHaveBeenLastCalledWith(410, 300);
    expect(t.setThrough).toHaveBeenLastCalledWith(false);
    t.gate.stop();
  });

  it('while a menu holds the window, clicks are caught even off the companion; letting go hands them back', async () => {
    const t = setup([400, 300], false);
    t.gate.start();
    await vi.advanceTimersByTimeAsync(0);
    t.gate.hold(true);
    expect(t.setThrough).toHaveBeenLastCalledWith(false);
    t.move([900, 300]);
    expect(t.setThrough).toHaveBeenLastCalledWith(false);
    t.gate.hold(false);
    expect(t.setThrough).toHaveBeenLastCalledWith(true);
    t.gate.stop();
  });

  it('resting still hands clicks back while a menu is holding them', async () => {
    const t = setup([400, 300], true);
    t.gate.start();
    await vi.advanceTimersByTimeAsync(0);
    t.gate.hold(true);
    t.gate.rest(true);
    expect(t.setThrough).toHaveBeenLastCalledWith(true);
    t.gate.stop();
  });

  it('stopping unsubscribes and ends the re-test', async () => {
    const t = setup([400, 300], false);
    t.gate.start();
    await vi.advanceTimersByTimeAsync(0);
    t.gate.stop();
    const tests = t.hitTest.mock.calls.length;
    await vi.advanceTimersByTimeAsync(STILL_RETEST_MS * 4);
    expect(t.unsubscribe).toHaveBeenCalledTimes(1);
    expect(t.hitTest).toHaveBeenCalledTimes(tests);
  });

  // The hand cursor: the pointer is the system hand exactly when a click reaches the companion.
  describe('the hand cursor follows the one hit answer', () => {
    it('one hit answer drives both: taken means the hand, through means the arrow, and the engine is asked once per answer', async () => {
      const t = setup(null, true);
      t.gate.start();
      await vi.advanceTimersByTimeAsync(0);
      t.move([400, 300]);
      expect(t.hitTest).toHaveBeenCalledTimes(1);
      expect(t.setThrough).toHaveBeenLastCalledWith(false);
      expect(t.hand).toHaveBeenLastCalledWith(true);
      t.state.onCompanion = false;
      t.move([900, 300]);
      expect(t.hitTest).toHaveBeenCalledTimes(2);
      expect(t.setThrough).toHaveBeenLastCalledWith(true);
      expect(t.hand).toHaveBeenLastCalledWith(false);
      t.gate.stop();
    });

    it('the companion walking under a still cursor brings the hand with the click, within one re-test', async () => {
      const t = setup([400, 300], false);
      t.gate.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(t.hand).not.toHaveBeenCalled();
      t.state.onCompanion = true;
      await vi.advanceTimersByTimeAsync(STILL_RETEST_MS);
      expect(t.setThrough).toHaveBeenLastCalledWith(false);
      expect(t.hand).toHaveBeenLastCalledWith(true);
      t.gate.stop();
    });

    it('changes only on a change: moves across the companion set the hand once', async () => {
      const t = setup(null, true);
      t.gate.start();
      await vi.advanceTimersByTimeAsync(0);
      t.move([400, 300]);
      t.move([401, 300]);
      await vi.advanceTimersByTimeAsync(STILL_RETEST_MS * 4);
      expect(t.hand).toHaveBeenCalledTimes(1);
      t.gate.stop();
    });

    it('leaving the window, resting, or stopping drops the hand', async () => {
      const t = setup([400, 300], true);
      t.gate.start();
      await vi.advanceTimersByTimeAsync(0);
      t.move(null);
      expect(t.hand).toHaveBeenLastCalledWith(false);
      t.move([400, 300]);
      expect(t.hand).toHaveBeenLastCalledWith(true);
      t.gate.rest(true);
      expect(t.hand).toHaveBeenLastCalledWith(false);
      t.gate.rest(false);
      expect(t.hand).toHaveBeenLastCalledWith(true);
      t.gate.stop();
      expect(t.hand).toHaveBeenLastCalledWith(false);
    });

    it('while a menu holds the window the hand shows only over the companion; off it, the arrow', async () => {
      const t = setup([400, 300], false);
      t.gate.start();
      await vi.advanceTimersByTimeAsync(0);
      t.gate.hold(true);
      expect(t.setThrough).toHaveBeenLastCalledWith(false);
      expect(t.hand).not.toHaveBeenCalledWith(true);
      t.state.onCompanion = true;
      t.move([410, 300]);
      expect(t.hand).toHaveBeenLastCalledWith(true);
      t.gate.stop();
    });
  });
});
