/** The walk-in (design § 11 step 2): once, on the first open after the first run, from the screen's edge. */
import { describe, expect, it, vi } from 'vitest';
import { bodySpan, BODY_TIMEOUT_MS, EDGE_X, SCAN_MS, STILL_SCANS, EDGE_TIMEOUT_MS, walkIn, type WalkInDeps } from './walkIn.ts';

const W = 1000, H = 600;

/** A body that walks right from x=550 by `step` px per scan until x=900, 60 px wide, on the ground. */
function walker(step = 100) {
  let x = 550, scans = 0;
  const hitTest = vi.fn((px: number, py: number) => py > H * 0.7 && px >= x && px <= x + 60);
  return { hitTest, scan: () => { scans++; x = Math.min(900, x + step); }, get scans() { return scans; } };
}

function deps(over: Partial<WalkInDeps> & { walking?: ReturnType<typeof walker> } = {}) {
  const w = over.walking ?? walker();
  const fired: unknown[] = [];
  const order: string[] = [];
  const d: WalkInDeps = {
    owed: async () => true,
    fire: async (cmd) => { fired.push(cmd); order.push(`fire:${(cmd as { cmd: string }).cmd}`); },
    hitTest: w.hitTest,
    size: () => ({ width: W, height: H }),
    show: () => { order.push('show'); },
    sleep: async () => { w.scan(); },
    ...over,
  };
  return { d, fired, order, w };
}

describe('bodySpan', () => {
  it('finds the body on the ground, as fractions of the width', () => {
    const span = bodySpan((x, y) => y > 400 && x >= 800 && x <= 900, W, H);
    expect(span).not.toBeNull();
    expect(span!.left).toBeCloseTo(0.8, 1);
    expect(span!.right).toBeCloseTo(0.9, 1);
  });
  it('finds a body narrower than a column and lower than the old rows\' gap (the hit test is the body\'s own outline)', () => {
    // A 3072x1728 page: the old 41x7 grid looked at x = 998.4 and 1075.2, y = 1555 and 1693 only.
    const W4 = 3072, H4 = 1728, body = (x: number, y: number) => x >= 1010 && x <= 1040 && y >= 1580 && y <= 1600;
    const span = bodySpan(body, W4, H4);
    expect(span).not.toBeNull();
    expect(span!.left).toBe(13 / 40);
    expect(span!.right).toBe(13 / 40);
  });
  it('nothing there: null', () => {
    expect(bodySpan(() => false, W, H)).toBeNull();
  });
});

describe('walkIn', () => {
  it('owed: hidden, walks to the edge, shows there, walks in and looks at the cursor', async () => {
    const { d, fired, order } = deps();
    expect(await walkIn(d)).toBe('played');
    expect(fired).toEqual([
      { cmd: 'locomote', to: [EDGE_X, 0], speed: 'walk' },
      { cmd: 'locomote', to: [0, 0], speed: 'walk' },
      { cmd: 'lookAt', target: 'cursor' },
    ]);
    expect(order.indexOf('show')).toBeGreaterThan(order.indexOf('fire:locomote'));
    expect(order.indexOf('show')).toBeLessThan(order.lastIndexOf('fire:locomote'));
  });

  it('waits until the body has stood still at the edge before it shows', async () => {
    const { d, w, order } = deps();
    await walkIn(d);
    // One scan finds the body; 650 → 900 is three scans of walking, then STILL_SCANS still ones.
    expect(w.scans).toBe(4 + STILL_SCANS);
    expect(order.filter((o) => o === 'show')).toHaveLength(1);
  });

  it('not owed (arrivedAt is set): shows at once and fires nothing, so it never replays', async () => {
    const { d, fired, order } = deps({ owed: async () => false });
    expect(await walkIn(d)).toBe('not owed');
    expect(fired).toEqual([]);
    expect(order).toEqual(['show']);
  });

  it('the daemon unreadable: shows at once, no walk-in', async () => {
    const { d, fired } = deps({ owed: async () => { throw new Error('down'); } });
    expect(await walkIn(d)).toBe('not owed');
    expect(fired).toEqual([]);
  });

  it('waits for the body before it asks for the walk (a walk asked before the body exists is dropped)', async () => {
    let sleeps = 0;
    const w = walker();
    const { d, order } = deps({ walking: w, hitTest: (x, y) => sleeps > 5 && w.hitTest(x, y), sleep: async () => { sleeps++; w.scan(); } });
    expect(await walkIn(d)).toBe('played');
    expect(order[0]).toBe('fire:locomote');
    expect(sleeps).toBeGreaterThan(5);
  });

  it('no body ever comes: shows after its timeout and fires nothing', async () => {
    let sleeps = 0;
    const { d, fired, order } = deps({ hitTest: () => false, sleep: async () => { sleeps++; } });
    expect(await walkIn(d)).toBe('no body');
    expect(fired).toEqual([]);
    expect(order).toEqual(['show']);
    expect(sleeps).toBe(Math.ceil(BODY_TIMEOUT_MS / SCAN_MS));
  });

  it('a body that never stands still at the edge: shows after the timeout, and still walks in', async () => {
    let sleeps = 0, x = 100;
    const { d, fired } = deps({ hitTest: (px, py) => py > H * 0.7 && px >= x && px <= x + 60, sleep: async () => { sleeps++; x = (x + 97) % 900; } });
    expect(await walkIn(d)).toBe('timed out');
    expect(fired).toHaveLength(3);
    expect(sleeps).toBe(1 + Math.ceil(EDGE_TIMEOUT_MS / SCAN_MS));
  });

  it('a body standing still mid-screen before it sets off is not "at the edge"', async () => {
    const still = { hitTest: vi.fn((px: number, py: number) => py > H * 0.7 && px >= 600 && px <= 660), scan: () => {}, scans: 0 };
    const { d } = deps({ walking: still as unknown as ReturnType<typeof walker> });
    expect(await walkIn(d)).toBe('timed out');
  });

  it('a refused first command: shows, fires nothing more', async () => {
    const { d, order } = deps({ fire: async () => { order.push('fire'); throw new Error('avatar command 403'); } });
    expect(await walkIn(d)).toBe('failed');
    expect(order).toEqual(['fire', 'show']);
  });

  it('stopped (the page went): no show, no further command', async () => {
    const stop = { stopped: false };
    const { d, fired, order } = deps({ sleep: async () => { stop.stopped = true; } });
    expect(await walkIn(d, stop)).toBe('stopped');
    expect(fired).toHaveLength(0);
    expect(order).not.toContain('show');
  });
});
