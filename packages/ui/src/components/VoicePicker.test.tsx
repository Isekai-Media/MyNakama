/** The one voice dropdown (round 1 B), shared by the persona editor and the Companion Studio: the Voice Library's
 *  catalog as read, custom voices in their own group, and a saved voice the library no longer has shown as missing. */
import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { VoicePicker, missingVoiceLine, storedVoiceId, voiceGroups } from './VoicePicker.tsx';

const catalog = [
  { id: 'azelma', label: 'Azelma', custom: false },
  { id: 'marius', label: 'Marius', custom: false },
  { id: 'voice_owner', label: 'Owner', custom: true },
];
function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const render = (value: string, voices = catalog, onChange = vi.fn()) => elements(VoicePicker({ value, catalog: voices, onChange }));
const options = (nodes: ReactElement<any>[]) => nodes.filter((n) => n.type === 'option').map((n) => [n.props.value, n.props.children]);

describe('the groups', () => {
  it('stock voices and custom voices are kept apart, in the library’s order', () => {
    expect(voiceGroups(catalog, 'marius')).toEqual({ stock: catalog.slice(0, 2), custom: [catalog[2]], missing: null });
  });
  it('a selected id the library lacks is the missing one, and joins neither group', () => {
    expect(voiceGroups(catalog, 'af_heart')).toEqual({ stock: catalog.slice(0, 2), custom: [catalog[2]], missing: 'af_heart' });
  });
  it('while the catalog is empty (loading, or unreadable) the selected id is shown plainly and nothing is called missing', () => {
    expect(voiceGroups([], 'marius')).toEqual({ stock: [{ id: 'marius', label: 'marius' }], custom: [], missing: null });
  });
});

describe('the dropdown', () => {
  it('lists every catalog voice, the custom ones inside a group labelled Custom', () => {
    const nodes = render('marius');
    expect(nodes.find((n) => n.type === 'select')!.props.value).toBe('marius');
    const groups = nodes.filter((n) => n.type === 'optgroup');
    expect(groups.map((g) => g.props.label)).toEqual(['Pocket TTS', 'Custom']);
    expect(options(elements(groups[0]))).toEqual([['azelma', 'Azelma'], ['marius', 'Marius']]);
    expect(options(elements(groups[1]))).toEqual([['voice_owner', 'Owner']]);
    expect(nodes.some((n) => n.props.role === 'status')).toBe(false);
  });
  it('a library with no custom voices shows no Custom group', () => {
    expect(render('marius', catalog.slice(0, 2)).filter((n) => n.type === 'optgroup').map((g) => g.props.label)).toEqual(['Pocket TTS']);
  });
  it('choosing a voice reports its id', () => {
    const onChange = vi.fn();
    render('marius', catalog, onChange).find((n) => n.type === 'select')!.props.onChange({ target: { value: 'voice_owner' } });
    expect(onChange).toHaveBeenCalledWith('voice_owner');
  });
  it('a saved voice the library no longer has stays selected, marked missing, with a plain line naming the voice that speaks instead', () => {
    const nodes = render('af_heart');
    expect(nodes.find((n) => n.type === 'select')!.props.value).toBe('af_heart');
    expect(options(nodes)).toContainEqual(['af_heart', 'af_heart (missing)']);
    expect(nodes.find((n) => n.props.role === 'status')!.props.children)
      .toBe('“af_heart” is no longer in the Voice Library. Until you choose another voice, this is spoken with the default voice, Azelma.');
  });
});

describe('the plain line', () => {
  it('says nothing for a voice the library has, or while the catalog is not read', () => {
    expect(missingVoiceLine(catalog, 'voice_owner')).toBeNull();
    expect(missingVoiceLine([], 'af_heart')).toBeNull();
  });
  it('names the first stock voice when the default is gone from the library too', () => {
    expect(missingVoiceLine(catalog.slice(1), 'af_heart')).toContain('the default voice, Marius.');
  });
});

describe('the stored voice', () => {
  it('is the persona’s own id, kept even when the library lacks it; the default only when none is stored', () => {
    expect(storedVoiceId({ enabled: true, provider: 'local', voiceId: 'af_heart' })).toBe('af_heart');
    expect(storedVoiceId(undefined)).toBe('azelma');
  });
});
