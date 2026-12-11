/** Overnight I: the event reactions and their cooldowns moved out of the Studio's Movements tab into ONE place, the
 *  persona editor's Stream tab, right after "Cooldowns & limits", so every reaction and chat cooldown is edited in one
 *  tab. The stored keys are the same (`settings.companion.events.<event>`), they still save at once, and the group says
 *  they are the companion's, shared by every persona. A desktop user does not see the Stream tab, as before. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ settings: {} as Record<string, any> }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useState: (v: unknown) => [v, () => undefined], useContext: () => true, useEffect: (fn: () => unknown) => { fn(); } }));
vi.mock('../store/settings.ts', () => {
  const useSettings = (pick: (s: any) => unknown) => pick(h.settings);
  useSettings.getState = () => h.settings;
  return { useSettings };
});
vi.mock('../components/ClaudeMdEditor.tsx', () => ({ ClaudeMdEditor: () => null }));
vi.mock('../components/CliPicker.tsx', () => ({ CliPicker: () => null }));
import { GROUP_BODY, PersonaTabBody, personaTabItems } from './PersonaEditor.tsx';
import { PERSONA_TABS } from '../lib/personaSections.ts';
import { blankPersona } from '../api/personas.ts';
import { EventReactions } from './companions/EventReactions.tsx';
import { SecondsField } from './companions/MovementSection.tsx';
import { Btn, Toggle } from '@nakama/kit';
import { DEFAULT_COMPANION_EVENTS } from '@nakama/contracts/settings';
import { STUDIO_COPY } from '../lib/companionStudio.ts';
import { EVENT_CHOICES } from '../lib/companionBehaviour.ts';

const draft = blankPersona({ perPersonaSeconds: 30, perChatterSeconds: 60, globalCapPerHour: 120 });
const props = { draft, setDraft: vi.fn() };
/** Every element, function components rendered (the kit's own components left as they are). */
function deep(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(deep);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function' && node.type !== SecondsField && node.type !== Toggle && node.type !== Btn && !String(node.type.name).match(/^(ListRow|Collapsible|TextField)$/)) return [node, ...deep(node.type(node.props))];
  return [node, ...deep(node.props?.children), ...deep(node.props?.action)];
}
const text = (n: any): string => typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : '';

beforeEach(() => {
  h.settings = { snapshot: { settings: { companion: { events: structuredClone(DEFAULT_COMPANION_EVENTS) } } }, save: vi.fn() };
});

it('the Stream tab has an Event reactions group right after Cooldowns & limits', () => {
  const ids = PERSONA_TABS.find((t) => t.id === 'stream')!.groups.map((g) => g.id);
  expect(ids.indexOf('reactions')).toBe(ids.indexOf('pacing') + 1);
  expect(PERSONA_TABS.find((t) => t.id === 'stream')!.groups.find((g) => g.id === 'reactions')!.title).toBe(STUDIO_COPY.reactionsTitle);
  expect(PERSONA_TABS.flatMap((t) => [...t.groups] as Array<{ id: string }>).filter((g) => g.id === 'reactions')).toHaveLength(1);
});

it('the group shows the event reactions, saying they are shared by every persona and save at once', () => {
  const body = deep((GROUP_BODY as Record<string, any>).reactions(props));
  expect(body.some((n) => n.type === EventReactions)).toBe(true);
  expect(text(body)).toContain(STUDIO_COPY.reactionsSentence);
  expect(STUDIO_COPY.reactionsSentence).toMatch(/every persona/);
  const shallow = (n: any): any[] => Array.isArray(n) ? n.flatMap(shallow) : n && typeof n === 'object' ? [n, ...shallow(n.props?.children)] : [];
  expect(shallow(PersonaTabBody({ tab: 'stream', ...props })).some((n) => n.type === (GROUP_BODY as Record<string, unknown>).reactions)).toBe(true);
});

it('a reaction cooldown saves under the same key as before, for that event only', () => {
  const field = deep(EventReactions()).filter((n) => n.type === SecondsField)[EVENT_CHOICES.findIndex((c) => c.id === 'raid')]!;
  field.props.onSave(77);
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { events: { raid: { cooldownSeconds: 77 } } } });
});

it('the event reactions carry their own "Use the defaults", which resets the events only, shown once one is tuned', () => {
  const reset = () => deep(EventReactions()).find((n) => n.type === Btn && text(n) === 'Use the defaults');
  expect(reset()).toBeUndefined();
  h.settings.snapshot.settings.companion.events.raid.cooldownSeconds = 77;
  reset()!.props.onClick();
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { events: DEFAULT_COMPANION_EVENTS } });
});

it('opened straight on the persona page (no settings read yet), the reactions read the stored settings themselves', () => {
  const load = vi.fn(async () => undefined);
  h.settings = { snapshot: null, save: vi.fn(), load };
  EventReactions();
  expect(load).toHaveBeenCalledTimes(1);
  h.settings = { snapshot: { settings: { companion: {} } }, save: vi.fn(), load };
  EventReactions();
  expect(load).toHaveBeenCalledTimes(1);
});

it('a desktop user still has no Stream tab, so no event reactions', () => {
  expect(personaTabItems(false).some((t) => t.id === 'stream')).toBe(false);
});
