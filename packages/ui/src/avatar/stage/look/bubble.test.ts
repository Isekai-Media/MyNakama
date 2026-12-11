// The thought bubble on a stage: anchored to the companion's head bone (the species names it,
// `behaviour.anchors.bubble`), above the crown by a gap scaled to its on-screen size, sized for the companion (readable at
// 240 px and at 131 px), kept inside the frame (it changes sides and slides near an edge, its tail still at the head),
// hidden off stage. Pure placement first, then the real D3 on the stage host.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { bubbleSizePx, placeBubble, readBubbleAnchor, BUBBLE_MIN_DOTS_PX, BUBBLE_MIN_TEXT_PX } from './bubble.ts';

const STAGE = { w: 1920, h: 1080 };
const D3_ANCHOR = { bone: 'Head', offset: [0, 0.2, 0] as [number, number, number], gap: 0.08, width: 0.8 };
afterEach(() => vi.restoreAllMocks());

describe('placeBubble (pure)', () => {
  const size = { w: 192, h: 132 };
  const at = (x: number, y: number, text = false) => placeBubble({ crown: { x, y }, stage: STAGE, size, gapPx: 19, text, onStage: true });

  it('mid-stage the dots float up and to the right of the crown, a gap above it, the tail toward the head', () => {
    const p = at(960, 600);
    expect(p.visible).toBe(true);
    expect(p.cx).toBeGreaterThan(960);
    expect(p.cy + size.h / 2).toBeLessThanOrEqual(600 - 19 + 1e-6);
    expect(p.tail).toBeLessThan(0.5); // the tail on the cloud's left, toward the head below-left of it
  });

  it('near the right edge it changes sides (the tail toward the head on its right) and stays inside the frame', () => {
    const p = at(1880, 600);
    expect(p.cx).toBeLessThan(1880);
    expect(p.cx + size.w / 2).toBeLessThanOrEqual(STAGE.w);
    expect(p.tail).toBeGreaterThan(0.5);
  });

  it('near the top it slides down along the head rather than clipping; at the very edge it is still all inside', () => {
    const p = at(960, 40);
    expect(p.cy - size.h / 2).toBeGreaterThanOrEqual(0);
    const corner = at(5, 5);
    expect(corner.cx - size.w / 2).toBeGreaterThanOrEqual(0);
    expect(corner.cy - size.h / 2).toBeGreaterThanOrEqual(0);
  });

  it('a thought in words is centred over the head (the tail under its middle), clamped the same way', () => {
    const p = at(960, 600, true);
    expect(p.cx).toBeCloseTo(960, 6);
    expect(p.tail).toBeCloseTo(0.5, 6);
    expect(at(1900, 600, true).cx + size.w / 2).toBeLessThanOrEqual(STAGE.w);
  });

  it('off stage it hides', () => {
    expect(placeBubble({ crown: { x: 2400, y: 600 }, stage: STAGE, size, gapPx: 19, text: false, onStage: false }).visible).toBe(false);
  });
});

describe('bubbleSizePx and the anchor data', () => {
  it('sized for the companion: grows with it, and never below the readable floor (240 px and 131 px)', () => {
    const big = bubbleSizePx(240, 0.8, null), small = bubbleSizePx(131, 0.8, null);
    expect(big.w).toBeCloseTo(192, 6);
    expect(small.w).toBe(BUBBLE_MIN_DOTS_PX);
    expect(big.h / big.w).toBeCloseTo(352 / 512, 6);
    const words = bubbleSizePx(131, 0.8, 'I wonder what that link is about');
    expect(words.w).toBeGreaterThanOrEqual(BUBBLE_MIN_TEXT_PX);
    expect(bubbleSizePx(240, 0.8, 'x'.repeat(150)).w).toBeGreaterThan(bubbleSizePx(240, 0.8, 'short').w);
  });

  it('the anchor is read field by field; a bad one is refused with its reasons', () => {
    expect(readBubbleAnchor(D3_ANCHOR)).toEqual({ anchor: D3_ANCHOR, errors: [] });
    expect(readBubbleAnchor({ bone: '', offset: [0, 'up'], gap: -1, width: 0 }).errors.length).toBe(4);
    expect(readBubbleAnchor(undefined)).toEqual({ anchor: null, errors: [] });
  });
});
