/** The persona editor's Voice section picks the voice (round 1 B): the shared dropdown, fed by the Voice Library's
 *  catalog, saved on the persona as `avatar.voice.voiceId` through the editor's own Save. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
vi.mock('../components/ClaudeMdEditor.tsx', () => ({ ClaudeMdEditor: () => null }));
vi.mock('../components/CliPicker.tsx', () => ({ CliPicker: () => null }));
import { GROUP_BODY, PersonaTabBody, PersonaVoiceChoice, PersonaVoiceDials, PersonaVoiceField, VOICE_GROUP_HINT, VOICE_GROUP_STREAMER_HINT, VOICE_NOT_INSTALLED_LINE, WakeWordsGroup, isStreamerProfile, offeredVoices, openingPersonaTab, voiceSectionId, withPersonaVoice } from './PersonaEditor.tsx';
import { PERSONA_TABS } from '../lib/personaSections.ts';
import { SECTION_KEY_PREFIX, loadSectionOpen } from '@nakama/kit';
import { TEST_VOICE_IDLE, TestVoiceButton } from '../components/TestVoice.tsx';
import { linkedPersonaTab, personaTabPath } from '../lib/personaSections.ts';
import { VoicePicker } from '../components/VoicePicker.tsx';
import { WakeWordsBox } from './personas/WakeWordsBox.tsx';
import { blankPersona } from '../api/personas.ts';
import { VOICE_LIBRARY_MISSING } from '@nakama/contracts/voice';

const blank = blankPersona({ perPersonaSeconds: 30, perChatterSeconds: 60, globalCapPerHour: 120 });
const test = { state: TEST_VOICE_IDLE, test: vi.fn() };
const catalog = { voices: [{ id: 'azelma', label: 'Azelma', custom: false }, { id: 'voice_owner', label: 'Owner', custom: true }], loading: false, error: null };
function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}

it('the Voice, TTS & presence group holds the voice field', () => {
  const presence = GROUP_BODY.presence as (props: { draft: typeof blank; setDraft: () => void }) => ReactElement<any>;
  const body = elements(presence({ draft: blank, setDraft: vi.fn() }));
  expect(body.filter((n) => n.type === PersonaVoiceField)).toHaveLength(1);
});

it('the Wake words group holds the wake words box for this persona, starting with its display name (outside the Voice group)', () => {
  expect(GROUP_BODY.wake).toBe(WakeWordsGroup);
  expect(elements((GROUP_BODY.presence as any)({ draft: blank, setDraft: vi.fn() })).some((n) => n.type === WakeWordsBox)).toBe(false);
  const presence = GROUP_BODY.wake as (props: { draft: typeof blank; setDraft: () => void }) => ReactElement<any>;
  const draft = { ...blank, id: 'tovar', name: 'tovar', displayName: 'Tovar' };
  const boxes = elements(presence({ draft, setDraft: vi.fn() })).filter((n) => n.type === WakeWordsBox);
  expect(boxes).toHaveLength(1);
  expect(boxes[0]!.props).toEqual({ personaId: 'tovar', name: 'Tovar' });
  const unnamed = elements(presence({ draft: { ...draft, displayName: '' }, setDraft: vi.fn() })).find((n) => n.type === WakeWordsBox)!;
  expect(unnamed.props.name).toBe('tovar');
});

it('the field is the shared dropdown on the library’s catalog, selecting the persona’s stored voice', () => {
  const draft = withPersonaVoice(blank, 'voice_owner');
  const picker = elements(PersonaVoiceChoice({ draft, setDraft: vi.fn(), catalog, test }) as ReactElement<any>).find((n) => n.type === VoicePicker)!;
  expect(picker.props.catalog).toEqual(catalog.voices); // the stored custom voice stays listed
  expect(picker.props.value).toBe('voice_owner');
});

it('choosing a voice writes avatar.voice.voiceId on the draft and keeps the rest of the voice and the avatar', () => {
  const setDraft = vi.fn();
  const draft = { ...blank, avatar: { ...blank.avatar, voice: { enabled: false, provider: 'local' as const, voiceId: 'azelma', rate: 1.2, fx: 'radio' } } };
  elements(PersonaVoiceChoice({ draft, setDraft, catalog, test }) as ReactElement<any>).find((n) => n.type === VoicePicker)!.props.onChange('voice_owner');
  const saved = setDraft.mock.calls[0]![0];
  expect(saved.avatar.voice).toEqual({ enabled: false, provider: 'local', voiceId: 'voice_owner', rate: 1.2, fx: 'radio' });
  expect({ ...saved.avatar, voice: undefined }).toEqual({ ...draft.avatar, voice: undefined });
  expect(draft.avatar.voice.voiceId).toBe('azelma');
});

it('a persona with no voice block yet gets one, on Pocket, with the chosen id', () => {
  const { voice: _none, ...avatar } = blank.avatar as typeof blank.avatar & { voice?: unknown };
  expect(withPersonaVoice({ ...blank, avatar } as typeof blank, 'voice_owner').avatar.voice).toEqual({ enabled: true, provider: 'local', tier: 'lite', voiceId: 'voice_owner' });
});

it('a saved voice the library lacks stays the stored value: showing it rewrites nothing', () => {
  const setDraft = vi.fn();
  const draft = withPersonaVoice(blank, 'af_heart');
  const picker = elements(PersonaVoiceChoice({ draft, setDraft, catalog, test }) as ReactElement<any>).find((n) => n.type === VoicePicker)!;
  expect(picker.props.value).toBe('af_heart');
  expect(setDraft).not.toHaveBeenCalled();
});

it('while the library is being read, or cannot be, the field says so in plain words', () => {
  const text = (state: object) => JSON.stringify(elements(PersonaVoiceChoice({ draft: blank, setDraft: vi.fn(), catalog: { ...catalog, ...state }, test }) as ReactElement<any>).map((n) => n.props.children));
  expect(text({ voices: [], loading: true })).toContain('Reading the voices…');
  expect(text({ voices: [], error: VOICE_LIBRARY_MISSING })).toContain(VOICE_NOT_INSTALLED_LINE);
  expect(text({})).not.toContain('Reading the voices');
  expect(text({})).not.toContain(VOICE_NOT_INSTALLED_LINE);
});

// Round 2 A: the persona owns its voice.
const presenceBody = (draft = blank) => {
  const presence = GROUP_BODY.presence as (props: { draft: typeof blank; setDraft: () => void }) => ReactElement<any>;
  return elements(presence({ draft, setDraft: vi.fn() }));
};
const words = (nodes: ReactElement<any>[]) => JSON.stringify(nodes.map((n) => [n.props?.label, n.props?.hint, typeof n.props?.children === 'string' ? n.props.children : null]));

it('Test voice sits beside the dropdown and speaks the voice selected right now, before any Save', () => {
  const run = vi.fn();
  const draft = withPersonaVoice({ ...blank, avatar: { ...blank.avatar, voice: { enabled: true, provider: 'local' as const, voiceId: 'azelma', rate: 1.4, volume: 0.5, fx: 'radio' } } }, 'voice_owner');
  const body = elements(PersonaVoiceChoice({ draft, setDraft: vi.fn(), catalog, test: { state: TEST_VOICE_IDLE, test: run } }) as ReactElement<any>);
  const button = body.find((n) => n.type === TestVoiceButton)!;
  expect(button.props.state).toBe(TEST_VOICE_IDLE);
  button.props.onTest();
  expect(run).toHaveBeenCalledWith({ voice: 'voice_owner', rate: 1.4, volume: 0.5, fx: 'radio' });
});

it('the persona editor has no fourth-wall control any more', () => {
  const body = presenceBody();
  expect(words(body)).not.toMatch(/4th wall|fourth wall|Face the camera/i);
  expect(body.filter((n) => n.type === PersonaVoiceDials)).toHaveLength(1);
});

it('the dials that lived only in the Studio (playback rate, volume) are here and write the draft’s voice; voice effects are hidden', () => {
  const setDraft = vi.fn();
  const draft = withPersonaVoice(blank, 'voice_owner');
  const dials = elements(PersonaVoiceDials({ draft, setDraft }) as ReactElement<any>);
  const ranges = dials.filter((n) => n.type === 'input' && n.props.type === 'range');
  expect(ranges.map((n) => n.props['aria-label'])).toEqual(['Playback rate', 'Volume']);
  expect(ranges.map((n) => n.props.value)).toEqual([1, 1]);
  ranges[0]!.props.onChange({ target: { value: '1.35' } });
  expect(setDraft.mock.calls[0]![0].avatar.voice).toEqual({ ...draft.avatar.voice, rate: 1.35 });
  ranges[1]!.props.onChange({ target: { value: '0.4' } });
  expect(setDraft.mock.calls[1]![0].avatar.voice).toEqual({ ...draft.avatar.voice, volume: 0.4 });
  expect(dials.some((n) => n.type === 'select')).toBe(false);
});

it('the Studio’s link opens the editor on its Voice tab: the path carries the tab, and only a real tab id is honoured', () => {
  expect(personaTabPath('sable', 'voice')).toBe('/personas/sable?tab=voice');
  expect(personaTabPath('my persona', 'voice')).toBe('/personas/my%20persona?tab=voice');
  expect(linkedPersonaTab('voice')).toBe('voice');
  expect(linkedPersonaTab('nope')).toBeNull();
  expect(linkedPersonaTab(null)).toBeNull();
});

it('a link to the Voice tab wins over the remembered tab and opens the Voice section, even when this viewer had folded it', () => {
  const kept = new Map<string, string>([[SECTION_KEY_PREFIX + voiceSectionId(), 'closed'], ['nakama.personaEditor.tab.sable', 'stream']]);
  vi.stubGlobal('window', { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } });
  try {
    expect(voiceSectionId()).toBe('persona.voice');
    expect(openingPersonaTab('sable', null)).toBe('stream');
    expect(loadSectionOpen(voiceSectionId())).toBe(false);
    expect(openingPersonaTab('sable', 'voice')).toBe('voice');
    expect(loadSectionOpen(voiceSectionId())).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});

it('Reset dials puts the rate and the volume back to 1 and keeps the voice and the effect', () => {
  const setDraft = vi.fn();
  const draft = { ...blank, avatar: { ...blank.avatar, voice: { enabled: true, provider: 'local' as const, voiceId: 'voice_owner', rate: 1.6, volume: 0.3, fx: 'radio' } } };
  elements(PersonaVoiceDials({ draft, setDraft }) as ReactElement<any>).find((n) => n.type === 'button')!.props.onClick();
  expect(setDraft.mock.calls[0]![0].avatar.voice).toEqual({ ...draft.avatar.voice, rate: 1, volume: 1 });
});

// Overnight G: wake words findable, the voice from Nakama's own install, streamer words to a streamer only.
it('the Voice tab opens on the wake words, under their own heading, before the voice and its dials', () => {
  const voice = PERSONA_TABS.find((t) => t.id === 'voice')!;
  expect(voice.groups.map((g) => [g.id, g.title])).toEqual([['wake', 'Wake words'], ['presence', 'Voice'], ['alertFaces', 'Alert expressions'], ['thoughts', 'Idle thoughts & cues']]);
  const groups = elements(PersonaTabBody({ tab: 'voice', draft: blank, setDraft: vi.fn() }) as ReactElement<any>).filter((n) => n.type === WakeWordsGroup || n.type === GROUP_BODY.presence);
  expect(groups.map((n) => n.type)).toEqual([WakeWordsGroup, GROUP_BODY.presence]);
  expect(voiceSectionId()).toBe('persona.voice');
});

it('the picker offers the built-in voices only: a custom or cloned voice is never offered, unless it is the one already stored', () => {
  const lib = [{ id: 'alba', label: 'Alba' }, { id: 'azelma', label: 'Azelma', custom: false }, { id: 'clone_a', label: 'Clone A', custom: true }, { id: 'clone_b', label: 'Clone B', custom: true }];
  expect(offeredVoices(lib, 'alba').map((v) => v.id)).toEqual(['alba', 'azelma']);
  expect(offeredVoices(lib, 'clone_b').map((v) => v.id)).toEqual(['alba', 'azelma', 'clone_b']);
  const picker = elements(PersonaVoiceChoice({ draft: withPersonaVoice(blank, 'azelma'), setDraft: vi.fn(), catalog: { voices: lib, loading: false, error: null }, test }) as ReactElement<any>).find((n) => n.type === VoicePicker)!;
  expect(picker.props.catalog.map((v: { id: string }) => v.id)).toEqual(['alba', 'azelma']);
  expect(picker.props.disabled).toBe(false);
});

it('while voice is not installed the picker says so in one plain sentence, keeps the stored voice, and takes no choice', () => {
  const setDraft = vi.fn();
  const draft = withPersonaVoice(blank, 'azelma');
  const body = elements(PersonaVoiceChoice({ draft, setDraft, catalog: { voices: [], loading: false, error: 'Voice Library unavailable' }, test }) as ReactElement<any>);
  const picker = body.find((n) => n.type === VoicePicker)!;
  expect(picker.props.value).toBe('azelma');
  expect(picker.props.disabled).toBe(true);
  const line = body.find((n) => n.props?.['data-voice-not-installed'] !== undefined)!;
  expect(line.props.children).toBe(VOICE_NOT_INSTALLED_LINE);
  expect(line.props.title).toBe('Voice Library unavailable');
  expect(setDraft).not.toHaveBeenCalled();
});

it('the Streamer section is named only to a streamer: a desktop or unchosen profile reads the voice hints without it', () => {
  expect([isStreamerProfile('streamer'), isStreamerProfile(undefined), isStreamerProfile('desktop'), isStreamerProfile(null)]).toEqual([true, true, false, false]);
  const hints = (streamer: boolean) => {
    const nodes = elements(PersonaTabBody({ tab: 'voice', draft: blank, setDraft: vi.fn(), streamer }) as ReactElement<any>);
    const tabHint = nodes.find((n) => n.type === 'p')!.props.children as string;
    const group = elements((GROUP_BODY.presence as any)({ draft: blank, setDraft: vi.fn(), streamer }));
    return [tabHint, JSON.stringify(group.map((n) => n.props?.hint))];
  };
  const [tabStreamer, groupStreamer] = hints(true);
  expect(tabStreamer).toContain(VOICE_GROUP_STREAMER_HINT);
  expect(groupStreamer).toContain(VOICE_GROUP_STREAMER_HINT);
  const [tabDesktop, groupDesktop] = hints(false);
  expect(tabDesktop).not.toMatch(/streamer/i);
  expect(groupDesktop).not.toMatch(/streamer/i);
  expect(groupDesktop).toContain(VOICE_GROUP_HINT);
});
