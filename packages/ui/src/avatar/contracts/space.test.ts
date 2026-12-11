import { describe, it, expect } from 'vitest';
import { readContractDoc } from './testkit/docBlocks.ts';
import { SPACE_PIN, yawToVector } from './space.ts';

describe('the space contract (docs/engine/contracts/README.md § Space)', () => {
  it('the document pin equals the module', () => {
    expect(readContractDoc('README.md').pin).toEqual(SPACE_PIN);
  });

  it('yaw 0 faces +Z (the viewer) and +90 faces +X (counter-clockwise from above, three.js rotation.y)', () => {
    const [x0, , z0] = yawToVector(0);
    expect(x0).toBeCloseTo(0);
    expect(z0).toBeCloseTo(1);
    const [x90, , z90] = yawToVector(90);
    expect(x90).toBeCloseTo(1);
    expect(z90).toBeCloseTo(0);
  });
});
