/** The live range: one range in force, set by the brain or a save, clamped to what the
 *  companion can reach; a walker (the fox) has Ground only; the Studio hears every change on `companion.live`. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clampRange, companionReach, rangesFor } from '@nakama/contracts/companionReach';
import { SKILL_BOOK, openRows, resolveSkill } from '@nakama/contracts/skillBook';
import type { CompanionReach } from '@nakama/contracts/companionReach';
import { SessionRange } from './sessionRange.js';
import { SessionEnergy } from './sessionEnergy.js';
import { SettingsStore } from './store.js';
import { defaultSettings } from './defaults.js';
import { normalizeCompanionPrefs } from './companionPrefs.js';
import { settingsRoutes } from '../server/routes/settings.js';
import { EventBus } from '../core/eventBus.js';
import type { DaemonEvent } from '../core/events.js';

const DRAGON = { locomotion: { flight: { clip: 'fly_forward' } }, energy: { idle: 'rests', calm: 'potters', lively: 'plays', hyper: 'zooms' } };
const FOX = { locomotion: { flight: false }, energy: { calm: 'sniffs about', lively: 'bounds' } };
const REGISTRY = {
  actions: [{ name: 'default_depth', does: 'x' }, { name: 'farthest', does: 'x' }],
  places: [],
  energies: [{ name: 'calm', is: 'x' }, { name: 'lively', is: 'x' }, { name: 'hyper', is: 'x' }],
};

describe('what a companion can reach (contracts/companionReach)', () => {
  it('a fox cannot fly: its one range is ground, never air; a dragon has all three', () => {
    const fox = companionReach({ manifest: FOX });
    expect(fox.flies).toBe(false);
    expect(fox.ranges).toEqual(['ground']);
    expect(fox.ranges).not.toContain('air');
    expect(companionReach({ manifest: DRAGON }).ranges).toEqual(['everywhere', 'ground', 'air']);
  });

  it('the energies are the body\'s listed ones, else the manifest\'s words, else all four', () => {
    expect(companionReach({ manifest: FOX }).energies).toEqual(['calm', 'lively']);
    expect(companionReach({ manifest: DRAGON, registry: REGISTRY }).energies).toEqual(['calm', 'lively', 'hyper']);
    expect(companionReach({ manifest: {} }).energies).toEqual(['idle', 'calm', 'lively', 'hyper']);
  });

  it('the distances are the stops the live body lists; with no body, none', () => {
    expect(companionReach({ manifest: DRAGON, registry: REGISTRY }).distances).toEqual(['default', 'far']);
    expect(companionReach({ manifest: DRAGON }).distances).toEqual([]);
  });

  it('the one rule: a range outside the list is clamped to ground; unknown flight keeps all three', () => {
    expect(clampRange('air', false)).toBe('ground');
    expect(clampRange('everywhere', false)).toBe('ground');
    expect(clampRange('air', true)).toBe('air');
    expect(rangesFor(null)).toEqual(['everywhere', 'ground', 'air']);
  });
});

describe('SessionRange', () => {
  let saved: 'air' | 'ground' | 'everywhere' | null, flies: boolean | null, range: SessionRange;
  beforeEach(() => { saved = null; flies = true; range = new SessionRange({ saved: () => saved, flies: () => flies }); });

  it('the brain sets the range in force; a save takes the word back to the saved value', () => {
    expect(range.current()).toBe('everywhere');
    expect(range.ask('air')).toEqual({ ok: true, range: 'air', text: 'range: now air only' });
    expect(range.current()).toBe('air');
    saved = 'ground';
    range.set(null);
    expect(range.current()).toBe('ground');
  });

  it('a fox asked for air refuses it and nothing changes; a saved air is clamped, never in force', () => {
    flies = false;
    saved = 'air';
    expect(range.current()).toBe('ground');
    const answer = range.ask('air');
    expect(answer.ok).toBe(false);
    expect(answer.text).toContain('cannot fly');
    expect(range.current()).toBe('ground');
    expect(range.ask('sky').ok).toBe(false);
  });

  it('tells its listeners once per real change of the range in force, and lays it over the prefs', () => {
    const told: string[] = [];
    range.onChange((r) => told.push(r));
    range.check(); // first read
    range.ask('ground');
    range.ask('ground');
    flies = false; // another companion was read: still ground, no news
    range.check();
    expect(told).toEqual(['everywhere', 'ground']);
    expect(range.over(normalizeCompanionPrefs({})).range).toBe('ground');
  });
});

describe('the range in force reaches every page (the Studio follows it at once)', () => {
  let dir: string, app: FastifyInstance, settings: SettingsStore, events: DaemonEvent[], range: SessionRange, reach: CompanionReach;
  const reachListeners = new Set<() => void>();
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'nakama-session-range-'));
    settings = new SettingsStore({ ...defaultSettings(), dataDir: dir });
    const bus = new EventBus();
    events = [];
    bus.subscribe((e) => events.push(e));
    reach = companionReach({ manifest: DRAGON, registry: REGISTRY });
    range = new SessionRange({ saved: () => normalizeCompanionPrefs(settings.get().companion).range, flies: () => reach.flies });
    app = Fastify();
    await settingsRoutes(app, {
      bus, settings, sessionEnergy: new SessionEnergy(), sessionRange: range,
      reach: { current: () => reach, onChange: (l) => { reachListeners.add(l); return () => { reachListeners.delete(l); }; } },
      dispatcher: { getBotUsernames: () => ({ configured: [], learned: [] }), setBotUsernames: vi.fn() } as never,
      applySbConnection: vi.fn(), sbState: () => 'disconnected',
    });
    range.check();
  });
  afterEach(async () => { await app.close(); reachListeners.clear(); await rm(dir, { recursive: true, force: true }); });

  it('red: a range the brain set is published as companion.live with the reach beside it, and the save is untouched', async () => {
    events.length = 0;
    range.ask('air');
    expect(events).toEqual([{ type: 'companion.live', live: { energy: null, distance: { level: null, connected: false }, range: 'air', reach } }]);
    expect(settings.get().companion?.range ?? null).toBeNull();
    expect((await app.inject('/api/settings')).json().live.range).toBe('air');
  });

  it('a Settings save of the range gives the word back to it: the event and the answer carry the saved range', async () => {
    range.ask('air');
    events.length = 0;
    const res = await app.inject({ method: 'PUT', url: '/api/settings', payload: { companion: { range: 'ground' } } });
    expect(res.json().live.range).toBe('ground');
    expect(events).toContainEqual(expect.objectContaining({ type: 'companion.live', live: expect.objectContaining({ range: 'ground' }) }));
  });

  it('another companion read (a fox): the reach and the clamped range reach the page, and a saved air is not shown', async () => {
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { companion: { range: 'air' } } });
    reach = companionReach({ manifest: FOX });
    events.length = 0;
    range.check();
    for (const l of reachListeners) l();
    const live = (await app.inject('/api/settings')).json().live;
    expect(live.range).toBe('ground');
    expect(live.reach.ranges).toEqual(['ground']);
    expect(events.at(-1)).toEqual({ type: 'companion.live', live: expect.objectContaining({ range: 'ground', reach: expect.objectContaining({ ranges: ['ground'] }) }) });
  });
});

describe('the brain\'s `range` row (skill book)', () => {
  const seats = { settings: ['range'] };
  const row = (fly: boolean) => openRows(SKILL_BOOK, { registry: { ...REGISTRY, body: { fly } as never }, seats }).find((o) => o.row.name === 'range')!;
  it('is open for a body that flies and resolves to the settings seat\'s range call with its word', () => {
    expect(row(true).open).toBe(true);
    const r = resolveSkill(SKILL_BOOK, { registry: { ...REGISTRY, body: { fly: true } as never }, seats }, { row: 'range', arg: 'ground' });
    expect(r).toEqual({ ok: true, row: 'range', act: { kind: 'seat', seat: 'settings', call: 'range', words: 'ground', answers: true } });
  });
  it('is closed for a fox: the brief never offers it the air', () => {
    expect(row(false)).toMatchObject({ open: false, why: 'this body does not fly' });
  });
});
