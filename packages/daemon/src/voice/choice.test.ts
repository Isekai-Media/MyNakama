import { describe, expect, it } from 'vitest';
import { catalogVoice, isNoncommercial, shippableVoices, spokenVoice } from './choice.js';

const stock = (id: string) => ({ id, label: id, custom: false });
const voices = [stock('alba'), stock('azelma'), { id: 'voice_custom', label: 'My voice', custom: true }];

describe('the catalog entry the panel sees', () => {
  it('a stock voice is not custom; a profile with a reference clip is, and the clip path never leaves the daemon', () => {
    expect(catalogVoice({ id: 'azelma', label: 'Azelma', license: 'CC-BY-4.0', reference: null }))
      .toEqual({ id: 'azelma', label: 'Azelma', license: 'CC-BY-4.0', custom: false });
    const custom = catalogVoice({ id: 'voice_custom', label: 'My voice', reference: 'C:\\VoiceModels\\profiles\\my-voice.wav' });
    expect(custom).toEqual({ id: 'voice_custom', label: 'My voice', custom: true });
    expect(JSON.stringify(custom)).not.toMatch(/reference|\.wav|VoiceModels/);
  });
});

describe('which voice a line is spoken in', () => {
  it('the wanted voice when the library has it, stock or custom', () => {
    expect(spokenVoice(voices, 'alba', 'azelma')).toEqual({ voice: voices[0], missing: false });
    expect(spokenVoice(voices, 'voice_custom', 'azelma')).toEqual({ voice: voices[2], missing: false });
  });
  it('a wanted voice the library lacks falls back to the default, and says it was missing', () => {
    expect(spokenVoice(voices, 'af_heart', 'azelma')).toEqual({ voice: voices[1], missing: true });
  });
  it('no wanted voice is the default, and nothing is missing', () => {
    expect(spokenVoice(voices, undefined, 'azelma')).toEqual({ voice: voices[1], missing: false });
    expect(spokenVoice(voices, '', 'azelma')).toEqual({ voice: voices[1], missing: false });
  });
  it('a default the library lacks too falls to the first stock voice, then to any voice: never silence', () => {
    expect(spokenVoice(voices, 'af_heart', 'gone')).toEqual({ voice: voices[0], missing: true });
    expect(spokenVoice(voices, 'af_heart', undefined)).toEqual({ voice: voices[0], missing: true });
    expect(spokenVoice([voices[2]!], 'af_heart', 'gone')).toEqual({ voice: voices[2], missing: true });
  });
  it('an empty library has no voice to speak in', () => {
    expect(spokenVoice([], 'azelma', 'azelma')).toBeUndefined();
  });
});

describe('no noncommercial voice is ever offered or spoken', () => {
  const library = [
    { id: 'alba', label: 'Alba', license: 'CC-BY-4.0', reference: null },
    { id: 'cosette', label: 'Cosette (noncommercial)', license: 'CC-BY-NC-4.0', reference: null },
    { id: 'jean', label: 'Jean (noncommercial)', license: 'CC-BY-NC-4.0', reference: null },
    { id: 'eve', label: 'Eve', license: 'CC0-1.0', reference: null },
    { id: 'sold', label: 'Sold', license: 'CC-BY-NC-SA-4.0', reference: null },
    { id: 'mine', label: 'My voice', reference: 'C:\profiles\mine.wav' },
  ];
  it('a voice marked noncommercial is dropped, by its licence or its label, from any source; a commercial one is kept', () => {
    expect(shippableVoices(library).map(v => v.id)).toEqual(['alba', 'eve', 'mine']);
    expect(isNoncommercial({ label: 'Cosette (noncommercial)' })).toBe(true);
    expect(isNoncommercial({ label: 'X', license: 'cc-by-nc-nd-4.0' })).toBe(true);
    expect(isNoncommercial({ label: 'Alba', license: 'CC-BY-4.0' })).toBe(false);
    expect(isNoncommercial({ label: 'Nancy', license: 'CC0-1.0' })).toBe(false);
  });
  it('a persona whose stored voice is now dropped falls back to the default when it speaks, and says it was missing', () => {
    const choice = spokenVoice(shippableVoices(library).map(catalogVoice), 'cosette', 'eve');
    expect(choice).toMatchObject({ voice: { id: 'eve' }, missing: true });
  });
});
