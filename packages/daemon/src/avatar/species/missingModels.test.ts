/** A companion package without its model is a named fault (NAK-LOAD-001), never a silent empty species list. */
import { describe, expect, it } from 'vitest';
import { companionsWithoutModel, type PropPackage } from './catalog.js';
import { MISSING_MODEL_CODE, missingModelLine, reportMissingModels } from './missingModels.js';

const pkg = (id: string, hasModel: boolean, meta: Record<string, unknown>): PropPackage => ({ id, hasModel, meta });
const companion = (id: string, name?: string) => ({ ...(name ? { name } : {}), category: 'companion', creature: { id } });

describe('companionsWithoutModel', () => {
  it('names each companion package that has no model, by its folder and its own name', () => {
    const missing = companionsWithoutModel([
      pkg('d3', false, companion('d3', 'Baby dragon (D3)')),
      pkg('pup', true, companion('pup', 'Pup')),
      pkg('chair', false, { category: 'furniture' }),
      pkg('half', false, { category: 'companion' }),
      pkg('nameless', false, companion('n')),
    ]);
    expect(missing).toEqual([
      { propId: 'd3', name: 'Baby dragon (D3)' },
      { propId: 'nameless', name: 'nameless' },
    ]);
  });

  it('a library whose companions all have their models misses nothing', () => {
    expect(companionsWithoutModel([pkg('d3', true, companion('d3'))])).toEqual([]);
  });
});

describe('reportMissingModels', () => {
  it('logs ONE [load] error line per missing companion, with the code, and notes it in the diagnostics ring', async () => {
    const lines: Array<{ obj: object; msg: string }> = [];
    const notes: Array<{ kind: string; detail: Record<string, unknown> }> = [];
    const missing = await reportMissingModels({
      list: async () => [{ propId: 'd3', name: 'Baby dragon (D3)' }],
      log: { error: (obj, msg) => lines.push({ obj, msg }) },
      note: (kind, detail) => notes.push({ kind, detail }),
    });
    expect(missing).toHaveLength(1);
    expect(lines).toEqual([{ obj: { code: MISSING_MODEL_CODE, propId: 'd3' }, msg: '[load] error NAK-LOAD-001 companion d3 has no model file' }]);
    expect(notes).toEqual([{ kind: 'loadError', detail: { code: MISSING_MODEL_CODE, propId: 'd3', message: missingModelLine({ propId: 'd3', name: 'Baby dragon (D3)' }) } }]);
  });

  it('says nothing when every companion has its model', async () => {
    const lines: string[] = [];
    await reportMissingModels({ list: async () => [], log: { error: (_o, msg) => lines.push(msg) }, note: () => lines.push('note') });
    expect(lines).toEqual([]);
  });

  it('a library that cannot be read is logged once, not thrown', async () => {
    const lines: string[] = [];
    const missing = await reportMissingModels({ list: async () => { throw new Error('EACCES'); }, log: { error: (_o, msg) => lines.push(msg) }, note: () => undefined });
    expect(missing).toEqual([]);
    expect(lines).toEqual(['[load] error the companion library could not be read']);
  });
});
