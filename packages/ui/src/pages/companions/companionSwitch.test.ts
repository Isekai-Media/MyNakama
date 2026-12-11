/** A switch of companion in the Companion Studio (port S8, Part A): it is a new staged load. The overlay comes back,
 *  the preview loads again, and the studio unlocks when THAT load is done, never on what the last one reported. */
import { describe, expect, it } from 'vitest';
import { NOT_STAGED, detailIsFor, freshPreview, loadVerdict, lockView, mayUnlock, stageSwitch, wayBackShown, wayBackTo, wayOut, type StagedLoad } from './companionSwitch.ts';
import { NOTHING } from '../../lib/previewBridge.ts';

const staged = (companion: string | null, load: number, reloads = 0): StagedLoad => ({ companion, load, reloads });

describe('stageSwitch', () => {
  it('the first open stages a load and reloads nothing: the preview is loading for the first time', () => {
    expect(stageSwitch(NOT_STAGED, null, false)).toEqual(staged(null, 1));
    expect(stageSwitch(staged(null, 1), 'd3', false)).toEqual(staged('d3', 2));
  });

  it('a switch to another companion stages a new load and reloads the preview', () => {
    expect(stageSwitch(staged('d3', 2), 'fox', false)).toEqual(staged('fox', 3, 1));
    expect(stageSwitch(staged('fox', 3, 1), 'd3', false)).toEqual(staged('d3', 4, 2));
  });

  it('the same companion is the same load (the very object, so nothing renders again)', () => {
    const now = staged('d3', 2);
    expect(stageSwitch(now, 'd3', false)).toBe(now);
  });

  it('a switch made while the studio is hidden waits: it is staged when the studio is shown', () => {
    const now = staged('d3', 2);
    expect(stageSwitch(now, 'fox', true)).toBe(now);
    expect(stageSwitch(now, 'fox', false)).toEqual(staged('fox', 3, 1));
  });
});

describe('the lock', () => {
  it('unlocks only on the done of the load staged for the companion in use', () => {
    expect(mayUnlock(true, staged('fox', 3), 'fox')).toBe(true);
    expect(mayUnlock(false, staged('fox', 3), 'fox')).toBe(false);
    // The companion changed and its load is not staged yet: the last load's "done" unlocks nothing.
    expect(mayUnlock(true, staged('d3', 2), 'fox')).toBe(false);
    expect(mayUnlock(true, NOT_STAGED, null)).toBe(false);
  });

  it('is locked from the first paint, with the overlay up', () => {
    expect(lockView(NOT_STAGED, null, null, null)).toEqual({ unlocked: false, overlayGone: false });
    expect(lockView(staged('d3', 2), 'd3', null, null)).toEqual({ unlocked: false, overlayGone: false });
  });

  it('unlocked for a load: the overlay stays until its fade ends', () => {
    expect(lockView(staged('d3', 2), 'd3', 2, null)).toEqual({ unlocked: true, overlayGone: false });
    expect(lockView(staged('d3', 2), 'd3', 2, 2)).toEqual({ unlocked: true, overlayGone: true });
  });

  it('a switch locks the studio again and raises the overlay again, at once and after it is staged', () => {
    expect(lockView(staged('d3', 2), 'fox', 2, 2)).toEqual({ unlocked: false, overlayGone: false });
    expect(lockView(staged('fox', 3, 1), 'fox', 2, 2)).toEqual({ unlocked: false, overlayGone: false });
    expect(lockView(staged('fox', 3, 1), 'fox', 3, 2)).toEqual({ unlocked: true, overlayGone: false });
  });

  it('switching back before the load ends is a new load too: the first unlock does not cover it', () => {
    expect(lockView(staged('d3', 4, 2), 'd3', 2, 2)).toEqual({ unlocked: false, overlayGone: false });
  });
});

describe('detailIsFor', () => {
  it('the detail of the companion before the switch is not the app stage of the one after', () => {
    expect(detailIsFor({ id: 'd3' }, 'd3')).toBe(true);
    expect(detailIsFor({ id: 'd3' }, 'fox')).toBe(false);
    expect(detailIsFor(null, 'fox')).toBe(false);
  });

  it('with no companion there is no detail to wait for', () => {
    expect(detailIsFor(null, null)).toBe(true);
  });
});

describe('freshPreview', () => {
  const done = { model: { stage: 'model', state: 'done' } } as const;

  it('gives the pipeline the reports of the preview load under way', () => {
    expect(freshPreview({ attempt: 3, ready: true, can: { ...NOTHING, load: true }, loads: done }, 3)).toEqual({ ready: true, canLoad: true, loads: done });
  });

  it('reports that belong to the page before a reload are not this load', () => {
    expect(freshPreview({ attempt: 2, ready: true, can: { ...NOTHING, load: true }, loads: done }, 3)).toEqual({ ready: false, canLoad: false, loads: {} });
  });
});

/** Port S8, Part B: a load that fails must not leave the studio inert with the picker out of reach. */
describe('wayOut', () => {
  const failed = { id: 'model' } as const;

  it('a failed load offers the other companions while the studio is locked and there is another to choose', () => {
    expect(wayOut({ failed, unlocked: false, installed: 2 })).toBe(true);
    expect(wayOut({ failed: { id: 'app' }, unlocked: false, installed: 3 })).toBe(true);
  });

  it('no failure, an unlocked studio (its own picker is in reach), or nothing else to choose offers none', () => {
    expect(wayOut({ failed: null, unlocked: false, installed: 2 })).toBe(false);
    expect(wayOut({ failed, unlocked: true, installed: 2 })).toBe(false);
    expect(wayOut({ failed, unlocked: false, installed: 1 })).toBe(false);
    expect(wayOut({ failed, unlocked: false, installed: 0 })).toBe(false);
  });
});

/** Where the way back goes, when it is offered, and what the studio reports of a load. */
describe('the way back', () => {
  const species = [{ id: 'fox', name: 'Fox' }, { id: 'dragon', name: 'Dragon' }, { id: 'otter', name: 'An otter' }];
  const record = (over: Partial<{ lastGood: string | null; failed: string | null; wayBack: string | null }> = {}) => ({ lastGood: null, failed: null, wayBack: null, ...over });

  it("goes where the daemon says (the last good one, or the dragon), never to the companion in use; with no word, another installed one", () => {
    expect(wayBackTo(record({ lastGood: 'dragon', wayBack: 'dragon' }), species, 'fox')).toEqual({ id: 'dragon', name: 'Dragon', lastGood: true });
    expect(wayBackTo(record({ wayBack: 'dragon' }), species, 'fox')).toEqual({ id: 'dragon', name: 'Dragon', lastGood: false });
    expect(wayBackTo(record({ wayBack: 'fox' }), species, 'fox')).toEqual({ id: 'dragon', name: 'Dragon', lastGood: false });
    expect(wayBackTo(null, species, 'dragon')).toEqual({ id: 'fox', name: 'Fox', lastGood: false });
    expect(wayBackTo(record({ wayBack: 'wolf' }), [{ id: 'fox', name: 'Fox' }], 'fox')).toBeNull();
  });

  it('is offered while the studio is locked on a load that failed: now, on an earlier try (a Retry under way), or on the last run', () => {
    expect(wayBackShown({ unlocked: false, failed: true, triedBefore: false, failedLastRun: false })).toBe(true);
    expect(wayBackShown({ unlocked: false, failed: false, triedBefore: true, failedLastRun: false })).toBe(true);
    expect(wayBackShown({ unlocked: false, failed: false, triedBefore: false, failedLastRun: true })).toBe(true);
    expect(wayBackShown({ unlocked: false, failed: false, triedBefore: false, failedLastRun: false })).toBe(false);
    expect(wayBackShown({ unlocked: true, failed: true, triedBefore: true, failedLastRun: true })).toBe(false);
  });

  it("a load's word for the record: good once the previewed load is unlocked and done, failed when the model or its clips fail; else none", () => {
    expect(loadVerdict({ previewing: true, unlocked: true, done: true, failed: null })).toBe('ok');
    expect(loadVerdict({ previewing: true, unlocked: false, done: false, failed: { id: 'model' } })).toBe('failed');
    expect(loadVerdict({ previewing: true, unlocked: false, done: false, failed: { id: 'animations' } })).toBe('failed');
    // The app's read or the world is not the companion's body.
    expect(loadVerdict({ previewing: true, unlocked: false, done: false, failed: { id: 'app' } })).toBeNull();
    expect(loadVerdict({ previewing: true, unlocked: false, done: false, failed: { id: 'stage' } })).toBeNull();
    expect(loadVerdict({ previewing: true, unlocked: false, done: false, failed: null })).toBeNull();
  });

  it('no preview, no word (fox-load round 2): a desk, or a set-up streamer off air, loads no model in the studio', () => {
    expect(loadVerdict({ previewing: false, unlocked: true, done: true, failed: null })).toBeNull();
    expect(loadVerdict({ previewing: false, unlocked: false, done: false, failed: { id: 'app' } })).toBeNull();
  });

  it('going live with the studio already open: no word until the preview has loaded the model (round 2)', () => {
    // The lock stays open through the preview coming in; the stages under way are not yet a good load.
    expect(loadVerdict({ previewing: true, unlocked: true, done: false, failed: null })).toBeNull();
    expect(loadVerdict({ previewing: true, unlocked: true, done: false, failed: { id: 'model' } })).toBe('failed');
  });
});
