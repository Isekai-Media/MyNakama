// docs/engine/contracts/JAW.md pinned to face/jaw.ts and voiceEnvelope.ts: the pin is the module's, every example reads
// clean, every invalid is refused.
import { describe, expect, it } from 'vitest';
import { readContractDoc } from '../contracts/testkit/docBlocks.ts';
import { JAW_DEFAULTS, MAX_JAW_DEG, readJawTuning } from './jaw.ts';
import { ENVELOPE_DEFAULTS } from '../speech/voiceEnvelope.ts';

const doc = readContractDoc('JAW.md');

describe('the jaw contract (JAW.md)', () => {
  it('the document pin equals the module', () => {
    const tuning = Object.keys(JAW_DEFAULTS);
    expect(doc.pin).toEqual({
      contract: 'jaw',
      version: 1,
      keys: ['bone', ...tuning],
      defaults: { ...JAW_DEFAULTS },
      maxOpenDeg: MAX_JAW_DEG,
      envelope: { ...ENVELOPE_DEFAULTS },
    });
  });
  it('every example reads clean', () => {
    expect(doc.examples.length).toBeGreaterThan(0);
    for (const e of doc.examples) expect(readJawTuning(e).errors).toEqual([]);
  });
  it('every invalid is refused', () => {
    expect(doc.invalids.length).toBeGreaterThan(0);
    for (const e of doc.invalids) expect(readJawTuning(e).errors.length).toBeGreaterThan(0);
  });
});
