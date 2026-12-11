// D3's shipped creature card after the stage contract's step 0 (its one data edit): the re-seated turns join
// the draw, cheer and superchat perk up (PROVISIONAL), thinking tilts the head, and the look-at and stage blocks are valid.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { readCompanion, validateBehaviour } from '../behaviour.ts';
import { validateStageBehaviour } from './stageSpec.ts';

const card = () => JSON.parse(readFileSync(new URL('../../../../../../packages/ui/src/avatar/companion/fixtures/legacy-d3/creature.json', import.meta.url), 'utf8'));

describe('the shipped D3 card (stage card, step 0)', () => {
  it('validates, and the turn clips are in the draw', () => {
    const c = card();
    expect(validateBehaviour(c.behaviour)).toEqual([]);
    const fidgets = c.behaviour.fidgets.map((f: { clip: string }) => f.clip);
    expect(fidgets).toEqual(expect.arrayContaining(['turn_in_place_left_90', 'turn_in_place_right_90']));
    expect(readCompanion(c).data!.turns).toMatchObject({ turn_in_place_left_90: 90, turn_in_place_right_90: -90 });
  });

  it('maps cheer and superchat to react_chirp, marked PROVISIONAL, and thinking to curious_tilt', () => {
    const b = card().behaviour;
    expect(b.interrupts.cheer).toEqual(['react_chirp', 'curious_tilt']);
    expect(b.interrupts.superchat).toEqual(['react_chirp', 'curious_tilt']);
    expect(b.interrupts.think).toEqual(['curious_tilt']);
    expect(b.interruptsBasis).toMatch(/PROVISIONAL/);
  });

  it('carries a look-at block in the LOOK_AT contract\'s shape and a stage block', () => {
    const b = card().behaviour;
    expect(b.lookAt.head.bone).toBe('Head');
    expect(validateStageBehaviour(b.stage)).toEqual([]);
  });
});

describe('validateBehaviour checks the new blocks', () => {
  const base = () => card().behaviour;
  it('refuses a look-at block the LOOK_AT contract refuses', () => {
    const b = base(); b.lookAt.head.yawDeg = [-75, 75];
    expect(validateBehaviour(b).join()).toMatch(/lookAt.head.yawDeg/);
  });
  it('refuses a stage block with a size under the contract minimum or an unknown return', () => {
    const b = base(); b.stage.heightPx = 10; b.stage.returns.ground = ['teleport'];
    const errors = validateBehaviour(b).join();
    expect(errors).toMatch(/stage.heightPx/);
    expect(errors).toMatch(/stage.returns.ground/);
  });
});
