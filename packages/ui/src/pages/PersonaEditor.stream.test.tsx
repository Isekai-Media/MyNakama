/** Overnight G2: the persona editor's Stream tab is a streamer's only. A desktop user never sees it, nor lands on it
 *  through a link or a remembered tab; a streamer sees every tab as before. */
import { expect, it, vi } from 'vitest';
vi.mock('../components/ClaudeMdEditor.tsx', () => ({ ClaudeMdEditor: () => null }));
vi.mock('../components/CliPicker.tsx', () => ({ CliPicker: () => null }));
import { personaTabItems, shownPersonaTab } from './PersonaEditor.tsx';
import { PERSONA_TABS } from '../lib/personaSections.ts';

it('a streamer sees every tab, Stream included, in the order they always had', () => {
  expect(personaTabItems(true).map((t) => t.id)).toEqual(PERSONA_TABS.map((t) => t.id));
  expect(personaTabItems(true).some((t) => t.id === 'stream')).toBe(true);
});

it('a desktop user never sees the Stream tab, and every other tab is still there', () => {
  expect(personaTabItems(false).map((t) => t.id)).toEqual(PERSONA_TABS.map((t) => t.id).filter((id) => id !== 'stream'));
});

it('a desktop user sent to Stream (a link or a remembered tab) lands on General; a streamer stays on it', () => {
  expect(shownPersonaTab('stream', false)).toBe(PERSONA_TABS[0].id);
  expect(shownPersonaTab('stream', true)).toBe('stream');
  expect(shownPersonaTab('voice', false)).toBe('voice');
});
