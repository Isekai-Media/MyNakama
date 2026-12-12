/** The Personas section (Nakama talks B): every persona as a card plus one New persona card; its manual path is the
 *  tabbed editor on a blank persona, and Save goes through the daemon's existing POST, after which the list is read
 *  again so the new card appears. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const h = vi.hoisted(() => ({
  seed: [] as unknown[],
  effects: [] as Array<() => unknown>,
  brain: { state: { status: 'reading' } as unknown, read: vi.fn(async () => undefined), forget: vi.fn() },
  set: vi.fn(),
  load: undefined as unknown,
  daemon: 'connected',
  defaultPersona: { id: 'sable' as string | null | undefined, pending: false, error: null as string | null, make: vi.fn(async () => undefined) },
  defaultKey: [] as string[],
  personas: { byId: { sable: { id: 'sable', name: 'Sable' } }, order: ['sable'], loading: false, error: null, refresh: vi.fn(), update: vi.fn(), remove: vi.fn() },
  settings: { snapshot: { settings: { defaultCooldowns: { perPersonaSeconds: 30, perChatterSeconds: 60, globalCapPerHour: 120 } } } as unknown, load: vi.fn() },
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => [h.seed.length > 0 ? h.seed.shift() : init, h.set],
  useEffect: (effect: () => unknown) => { h.effects.push(effect); },
  useRef: (current: unknown) => ({ current }),
}));
vi.mock('../store/personas.ts', () => ({ usePersonas: (pick: (s: unknown) => unknown) => pick(h.personas) }));
vi.mock('../store/settings.ts', () => ({
  useSettings: Object.assign((pick: (s: unknown) => unknown) => pick(h.settings), { getState: () => h.settings }),
}));
vi.mock('../store/settingsBrain.ts', () => ({ useSettingsBrain: (pick: (s: unknown) => unknown) => pick(h.brain) }));
vi.mock('./personas/wizard/NewPersonaWizard.tsx', () => ({ NewPersonaWizard: () => null }));
vi.mock('./personas/PersonaTile.tsx', () => ({ PersonaTile: () => null }));
vi.mock('../store/connection.ts', () => ({ useConnection: (pick: (s: unknown) => unknown) => pick({ daemon: h.daemon }) }));
vi.mock('../store/species.ts', () => ({ useSpecies: (pick: (s: unknown) => unknown) => pick({ snapshot: { chosen: 'fox' } }) }));
vi.mock('./personas/defaultPersona.ts', () => ({ useDefaultPersona: (key: string) => { h.defaultKey.push(key); return h.defaultPersona; } }));
vi.mock('./brainLoad/useBrainLoad.ts', () => ({ useBrainLoadState: () => h.load }));
vi.mock('../shell/useStreamerFacts.ts', () => ({ useStreamerFacts: () => ({ setUp: false, streamingNow: false }) }));
import { NewPersonaCard, Personas, wizardDeps } from './Personas.tsx';
import { NewPersonaWizard } from './personas/wizard/NewPersonaWizard.tsx';
import { createPersona } from '../api/personas.ts';
import { PersonaTile as PersonaCard } from './personas/PersonaTile.tsx';
import { AppPage } from '../shell/AppPage.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}

beforeEach(() => { h.seed = []; h.effects = []; h.set.mockReset(); h.brain.state = { status: 'reading' }; h.brain.read.mockClear(); h.brain.forget.mockClear(); });

it('every persona is a card, and one New persona card closes the list', () => {
  const nodes = elements(Personas());
  expect(nodes.filter((n) => n.type === PersonaCard)).toHaveLength(1);
  expect(nodes.filter((n) => n.type === NewPersonaCard)).toHaveLength(1);
  expect(nodes.some((n) => n.type === NewPersonaWizard)).toBe(false);
});

it('the New persona card opens the step flow with the default cooldowns and the current companion', () => {
  const card = elements(Personas()).find((n) => n.type === NewPersonaCard)!;
  card.props.onOpen();
  expect(h.set).toHaveBeenCalledWith(true);
  h.seed = [null, null, true]; // toggle error, pending persona, then drafting
  const editor = elements(Personas()).find((n) => n.type === NewPersonaWizard)!;
  expect(editor.props.cooldowns).toEqual({ perPersonaSeconds: 30, perChatterSeconds: 60, globalCapPerHour: 120 });
  expect(editor.props.deps.currentCompanion).toBe('fox');
  expect(editor.props.deps.create).toBe(createPersona);
  expect(editor.props.deps.refresh).toBe(h.personas.refresh);
});
it('holds duplicate toggle clicks until the request settles and exposes its failure', async () => {
  let reject!: (error: Error) => void;
  h.personas.update.mockReset().mockReturnValue(new Promise((_resolve, fail) => { reject = fail; }));
  const card = elements(Personas()).find(n => n.type === PersonaCard)!;
  card.props.onPower('sable', false);
  card.props.onPower('sable', false);
  expect(h.personas.update).toHaveBeenCalledOnce();
  expect(h.set).toHaveBeenCalledWith({ id: 'sable', on: false });
  reject(Error('CLI did not exit'));
  await vi.waitFor(() => expect(h.set).toHaveBeenCalledWith('CLI did not exit'));
  h.seed = ['CLI did not exit', null, false];
  const page = elements(Personas()).find(n => n.type === AppPage)!;
  expect(page.props.issues).toContainEqual(expect.objectContaining({ severity: 'action', detail: 'CLI did not exit' }));
});

it('the flow saves through the existing create path, and names the current companion so an unchanged one is not written', () => {
  const refresh = vi.fn(async () => undefined);
  const deps = wizardDeps(null, refresh);
  expect(deps.create).toBe(createPersona);
  expect(deps.currentCompanion).toBeNull();
  expect(deps.refresh).toBe(refresh);
});

it('hands every card what it knows of the Settings brain (round 1 A)', () => {
  expect(elements(Personas()).find((n) => n.type === PersonaCard)!.props.settingsBrain).toEqual({ status: 'reading' });
  h.brain.state = { status: 'read', choice: { cli: 'codex', model: null, effort: null } };
  expect(elements(Personas()).find((n) => n.type === PersonaCard)!.props.settingsBrain).toBe(h.brain.state);
});

it('reads the Settings brain on every visit and forgets it on leaving (review round 1)', () => {
  Personas();
  expect(h.brain.read).not.toHaveBeenCalled();
  const cleanups = h.effects.map((effect) => effect());
  expect(h.brain.read).toHaveBeenCalledOnce();
  expect(cleanups).toContain(h.brain.forget);
});

it('an unreadable Settings brain says so in plain words, with one Try again that reads it again', () => {
  const issues = () => elements(Personas()).find((n) => n.type === AppPage)!.props.issues as Array<{ id: string; title: string; fix?: { label: string; run?: () => void } }>;
  expect(issues().some((i) => i.fix?.label === 'Try again')).toBe(false);
  h.brain.state = { status: 'unavailable' };
  const issue = issues().find((i) => i.id === 'settings-brain')!;
  expect(issue.title).toBe('The Settings brain could not be read');
  expect(issue.fix!.label).toBe('Try again');
  issue.fix!.run!();
  expect(h.brain.read).toHaveBeenCalledOnce();
});

// Phase 2 (the kit's Personas): the spool-up read reaches every card; a press is held while another is on its way.
it('with the daemon away and no list, it waits rather than saying there is no persona', () => {
  h.personas.order = []; h.daemon = 'disconnected';
  try {
    const nodes = elements(Personas());
    expect(nodes.some((n) => n.type === NewPersonaCard)).toBe(false);
    expect(nodes.find((n) => n.props?.title === 'Waiting for Nakama')).toBeTruthy();
  } finally { h.personas.order = ['sable']; h.daemon = 'connected'; }
});

it('hands every card the load read, the companion, and holds the power while a turn-on is on its way', () => {
  h.load = { v: 1, loaded: true, holding: [], seats: [], voice: 'waiting' };
  let card = elements(Personas()).find((n) => n.type === PersonaCard)!;
  expect(card.props.load).toBe(h.load);
  expect(card.props.companion).toBe('fox');
  expect(card.props.held).toBe(false);
  h.seed = [null, { id: 'sable', on: true }];
  const nodes = elements(Personas());
  card = nodes.find((n) => n.type === PersonaCard)!;
  expect(card.props).toMatchObject({ held: true, turningOn: true });
  expect(nodes.find((n) => n.type === AppPage)!.props.status.props.label).toBe('Turning Sable on…');
});

// The Default badge and Make default.
const twoPersonas = () => {
  h.personas.byId = { sable: { id: 'sable', name: 'Sable' }, tovar: { id: 'tovar', name: 'Tovar' } } as never;
  h.personas.order = ['sable', 'tovar'];
};
const tiles = () => elements(Personas()).filter((n) => n.type === PersonaCard);

it('the default persona (as the daemon resolves it) is the one card marked default; the read follows the list', () => {
  twoPersonas();
  h.defaultPersona = { ...h.defaultPersona, id: 'tovar' };
  h.defaultKey = [];
  expect(tiles().map((t) => [t.props.persona.id, t.props.isDefault])).toEqual([['sable', false], ['tovar', true]]);
  expect(h.defaultKey).toEqual(['sable,tovar']);
});

it('Make default on a card stores that persona through the hook; a press waits while one is on its way', () => {
  twoPersonas();
  h.defaultPersona = { ...h.defaultPersona, id: 'sable', pending: false };
  h.defaultPersona.make.mockClear();
  tiles()[1]!.props.onMakeDefault('tovar');
  expect(h.defaultPersona.make).toHaveBeenCalledWith('tovar');
  h.defaultPersona = { ...h.defaultPersona, pending: true };
  expect(tiles().every((t) => t.props.defaultHeld)).toBe(true);
});

it('while the default is unknown no card is marked and none offers Make default; a failed read is said plainly', () => {
  twoPersonas();
  h.defaultPersona = { ...h.defaultPersona, id: undefined, pending: false, error: 'The default persona could not be changed.' };
  for (const t of tiles()) { expect(t.props.isDefault).toBe(false); expect(t.props.onMakeDefault).toBeUndefined(); }
  const page = elements(Personas()).find((n) => n.type === AppPage)!;
  expect(page.props.issues).toContainEqual(expect.objectContaining({ id: 'default-persona', detail: 'The default persona could not be changed.' }));
  h.defaultPersona = { ...h.defaultPersona, id: 'sable', error: null };
});
