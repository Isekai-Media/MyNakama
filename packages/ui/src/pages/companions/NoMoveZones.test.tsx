/** The Studio draws every no-movement zone of the contract over the preview: the face cam's follows its live frame,
 *  a drawn box or circle sits where its fractions say, and each one is the kit's no-entry mark with the plain label. */
import { describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { NoEntryMark } from '@nakama/kit';
import { NO_MOVE_ZONES, type NoMoveZone } from '@nakama/contracts/places';
import { STUDIO_COPY } from '../../lib/companionStudio.ts';
import { noMoveMarks } from './noMoveZones.ts';
import { NoMoveZones } from './NoMoveZones.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const canvas = { w: 1920, h: 1080 };
const facecam = { x: 1000, y: 500, w: 480, h: 270 };

describe('the no-movement marks', () => {
  it('the contract list today: one mark, on the face cam frame', () => {
    expect(noMoveMarks(NO_MOVE_ZONES, facecam, canvas)).toEqual([{ id: 'facecam', shape: 'box', rect: facecam }]);
  });

  it('no face cam frame shown: its zone is not drawn', () => {
    expect(noMoveMarks(NO_MOVE_ZONES, null, canvas)).toEqual([]);
  });

  it('a drawn zone joins with the same mark: a box from its bottom-left corner, a circle in its square', () => {
    const drawn: NoMoveZone[] = [
      ...NO_MOVE_ZONES,
      { id: 'plant', from: 'drawn', area: { shape: 'box', x: 0.25, y: 0.5, w: 0.25, h: 0.25 } },
      { id: 'lamp', from: 'drawn', area: { shape: 'circle', across: 0.5, up: 0.5, r: 0.1 } },
    ];
    expect(noMoveMarks(drawn, facecam, canvas)).toEqual([
      { id: 'facecam', shape: 'box', rect: facecam },
      { id: 'plant', shape: 'box', rect: { x: 480, y: 270, w: 480, h: 270 } },
      { id: 'lamp', shape: 'circle', rect: { x: 768, y: 348, w: 384, h: 384 } },
    ]);
  });

  it('each mark is the kit no-entry mark with the plain label, at the preview scale, under no pointer', () => {
    const marks = noMoveMarks(NO_MOVE_ZONES, facecam, canvas);
    const nodes = elements(NoMoveZones({ marks, scale: 0.5 }));
    expect(nodes[0]!.props.className).toContain('pointer-events-none');
    const placed = nodes.filter((n) => n.type === NoEntryMark);
    expect(placed.map((n) => n.key)).toEqual(['facecam']);
    expect(placed[0]!.props).toEqual({ label: STUDIO_COPY.noMovement, shape: 'box', at: { left: 500, top: 250, width: 240, height: 135 } });
    expect(STUDIO_COPY.noMovement).toBe('No movement');
  });
});
