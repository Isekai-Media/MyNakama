import { describe, it, expect } from 'vitest';
import { readContractDoc } from './testkit/docBlocks.ts';
import { STAGE_PIN, validateStage, resolveStageSize, canMoveOffstage, type StageConfig } from './stage.ts';

const doc = readContractDoc('STAGE.md');
const obs = (over: Partial<StageConfig> = {}): StageConfig => ({
  presenter: 'obs', size: '720p', companionHeightPx: 120, groundLinePx: 0, ceilingPx: 0,
  edges: { left: 'open', right: 'open', top: 'open' }, ...over,
});

describe('the stage contract pinned to docs/engine/contracts/STAGE.md', () => {
  it('the document pin equals the module', () => expect(doc.pin).toEqual(STAGE_PIN));
  it('has examples and refusals, and every example is legal', () => {
    expect(doc.examples.length).toBeGreaterThan(0);
    for (const ex of doc.examples) expect(validateStage(ex)).toEqual([]);
  });
  it('every refusal in the document is refused', () => {
    expect(doc.invalids.length).toBeGreaterThan(0);
    for (const bad of doc.invalids) expect(validateStage(bad).length).toBeGreaterThan(0);
  });
});

describe('validateStage', () => {
  it('accepts each presenter at each preset', () => {
    for (const presenter of STAGE_PIN.presenters) for (const size of Object.keys(STAGE_PIN.presets)) {
      expect(validateStage(obs({ presenter, size: size as StageConfig['size'] }))).toEqual([]);
    }
  });
  it('refuses an unknown presenter, preset and edge policy', () => {
    expect(validateStage({ ...obs(), presenter: 'phone' }).join()).toMatch(/presenter/);
    expect(validateStage({ ...obs(), size: '480p' }).join()).toMatch(/size/);
    expect(validateStage({ ...obs(), edges: { left: 'open', right: 'ajar', top: 'open' } }).join()).toMatch(/edges.right/);
  });
  it('refuses a custom size outside 320x180 .. 7680x4320 or not whole pixels', () => {
    expect(validateStage(obs({ size: { widthPx: 200, heightPx: 720 } })).join()).toMatch(/size/);
    expect(validateStage(obs({ size: { widthPx: 8000, heightPx: 720 } })).join()).toMatch(/size/);
    expect(validateStage(obs({ size: { widthPx: 1280.5, heightPx: 720 } })).join()).toMatch(/size/);
    expect(validateStage(obs({ size: { widthPx: 1080, heightPx: 1920 } }))).toEqual([]); // portrait is legal
  });
  it('holds the companion size at 24 px up to half the stage height', () => {
    expect(validateStage(obs({ companionHeightPx: 20 })).join()).toMatch(/companionHeightPx/);
    expect(validateStage(obs({ companionHeightPx: 361 })).join()).toMatch(/companionHeightPx/);
    expect(validateStage(obs({ companionHeightPx: 360 }))).toEqual([]);
  });
  it('refuses a ground line and ceiling that leave no room for the companion', () => {
    expect(validateStage(obs({ groundLinePx: 400, ceilingPx: 250 })).join()).toMatch(/room/);
    expect(validateStage(obs({ groundLinePx: -1 })).join()).toMatch(/groundLinePx/);
  });
  it('reports every error, not just the first', () => {
    expect(validateStage({ presenter: 'x', size: 'y', companionHeightPx: 0, groundLinePx: -1, ceilingPx: -1, edges: {} }).length).toBeGreaterThanOrEqual(5);
    expect(validateStage(null)).toEqual(['stage must be an object']);
  });
});

describe('resolveStageSize', () => {
  it('turns a preset into pixels and passes a custom size through', () => {
    expect(resolveStageSize('1440p')).toEqual({ widthPx: 2560, heightPx: 1440 });
    expect(resolveStageSize({ widthPx: 1000, heightPx: 600 })).toEqual({ widthPx: 1000, heightPx: 600 });
  });
});

describe('the out-of-bounds moves', () => {
  it('allows exactly the published moves', () => {
    const allowed = new Set(STAGE_PIN.offstageMoves.map(([a, b]) => `${a}>${b}`));
    for (const a of STAGE_PIN.offstageStates) for (const b of STAGE_PIN.offstageStates) {
      expect(canMoveOffstage(a, b)).toBe(allowed.has(`${a}>${b}`));
    }
  });
  it('never jumps from offstage straight back on stage (the return is scripted)', () => {
    expect(canMoveOffstage('offstage', 'onstage')).toBe(false);
  });
});
