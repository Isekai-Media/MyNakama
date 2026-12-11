import { describe, it, expect } from 'vitest';
import {
  composePropPlacements,
  extractAffordances,
  classifyAffordance,
  type SceneSlot,
  type PropToPlace,
} from './props.ts';

describe('composePropPlacements', () => {
  const chair: PropToPlace = { id: 'chair', url: 'chair.glb', tags: ['seat'] };
  const plant: PropToPlace = { id: 'plant', url: 'plant.glb', tags: ['decor'] };

  it('falls back to a centered row when there are no slots (v1 behavior)', () => {
    const out = composePropPlacements([chair, plant]);
    expect(out[0]!.pos).toEqual([-1.1, 0, 0.2]);
    expect(out[1]!.pos).toEqual([-1.8, 0, 0.2]); // -1.1 - 0.7
    expect(out[0]!.facing).toBe(180);
  });

  it('places a prop into a matching slot (slot-aware placement)', () => {
    const slots: SceneSlot[] = [{ id: 'corner', pos: [2, 0, -1], facing: 90, accepts: ['seat'] }];
    const out = composePropPlacements([chair], slots);
    expect(out[0]!.pos).toEqual([2, 0, -1]);
    expect(out[0]!.facing).toBe(90);
  });

  it('respects slot `accepts` — a non-matching prop rows instead', () => {
    const slots: SceneSlot[] = [{ id: 'seatslot', pos: [2, 0, -1], accepts: ['seat'] }];
    const out = composePropPlacements([plant], slots); // plant is 'decor', slot wants 'seat'
    expect(out[0]!.pos).toEqual([-1.1, 0, 0.2]); // rowed
  });

  it('overflows to the row when there are more props than slots', () => {
    const slots: SceneSlot[] = [{ id: 's1', pos: [2, 0, -1] }]; // wildcard (no accepts)
    const out = composePropPlacements([chair, plant], slots);
    expect(out[0]!.pos).toEqual([2, 0, -1]); // chair → slot
    expect(out[1]!.pos).toEqual([-1.1, 0, 0.2]); // plant → row
  });

  it('carries collision + anchors through to the placement', () => {
    const sofa: PropToPlace = {
      id: 'sofa',
      url: 'sofa.glb',
      collision: { solid: true, radius: 0.6 },
      anchors: [{ id: 'seat', type: 'sit', pos: [0, 0.45, 0.2], clip: 'sit_down' }],
    };
    const out = composePropPlacements([sofa]);
    expect(out[0]!.collision).toEqual({ solid: true, radius: 0.6 });
    expect(out[0]!.anchors?.[0]!.clip).toBe('sit_down');
  });
});

describe('classifyAffordance', () => {
  it('normalizes anchor types to affordance verbs', () => {
    expect(classifyAffordance('sit')).toBe('sit');
    expect(classifyAffordance('seat')).toBe('sit');
    expect(classifyAffordance('hold')).toBe('grab');
    expect(classifyAffordance('lean')).toBe('lean');
    expect(classifyAffordance('read')).toBe('use');
    expect(classifyAffordance(undefined)).toBe('use');
    expect(classifyAffordance('mystery')).toBe('use'); // unknown → use
  });
});

describe('extractAffordances', () => {
  it('maps each prop anchor to an affordance (kind/clip/offset)', () => {
    const out = extractAffordances([
      {
        id: 'chair',
        anchors: [{ id: 'seat', type: 'sit', pos: [0, 0.45, 0.2], clip: 'sit_down' }],
      },
      { id: 'rug', anchors: [] }, // no anchors → no affordance
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({
      propId: 'chair',
      kind: 'sit',
      anchorId: 'seat',
      clip: 'sit_down',
      offset: [0, 0.45, 0.2],
    });
  });

  it('defaults a typeless anchor to a use affordance at the origin offset', () => {
    const out = extractAffordances([{ id: 'desk', anchors: [{ id: 'a' }] }]);
    expect(out[0]!.kind).toBe('use');
    expect(out[0]!.offset).toEqual([0, 0, 0]);
  });
});
