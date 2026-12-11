/** Energy display syncs (2026-11-20): the Movement tab's moves filter follows the energy the companion is in,
 *  the same value its energy row checks, not only the saved setting. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ settings: {} as Record<string, any>, asked: [] as Array<[string | null, string, string]> }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useState: (init: unknown) => [init, () => undefined] }));
vi.mock('../../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
vi.mock('../../../store/settings.ts', () => ({ useSettings: (pick: (s: any) => unknown) => pick(h.settings) }));
vi.mock('../../../store/profile.ts', () => ({ useProfile: (pick: (s: any) => unknown) => pick({ profile: 'streamer' }) }));
vi.mock('../useEnergyMoves.ts', () => ({
  useEnergyMoves: (rel: string | null, energy: string, range: string) => { h.asked.push([rel, energy, range]); return { moves: undefined, rows: undefined }; },
}));
import { MovementsTab, type MovementsTabProps } from './MovementsTab.tsx';

const props = { detail: null, noCompanions: false, bridge: {} as never, streamer: true, persona: undefined, voice: undefined, testing: { speak: false, onSpeak: () => undefined } } as MovementsTabProps;
const level = () => (MovementsTab(props) as ReactElement<any>).props.level;

beforeEach(() => { h.asked = []; });

it('red from the walk: saved Hyper, the brain said idle: the moves are filtered for Idle', () => {
  h.settings = { snapshot: { settings: { companion: { energy: 'hyper', range: null } }, live: { energy: 'idle' } } };
  expect(level()).toBe('idle');
  expect(h.asked.at(-1)?.[1]).toBe('idle');
});

it('no live energy: the saved setting filters, as before', () => {
  h.settings = { snapshot: { settings: { companion: { energy: 'hyper', range: null } }, live: { energy: null } } };
  expect(level()).toBe('hyper');
  h.settings = { snapshot: { settings: { companion: { energy: null, range: null } } } };
  expect(level()).toBe('lively');
});

it('B3: a live any (the body picks its own level) shows every move; the level asked of the file stays the saved one', () => {
  h.settings = { snapshot: { settings: { companion: { energy: 'calm', range: null } }, live: { energy: 'any' } } };
  expect(level()).toBe('all');
  expect(h.asked.at(-1)?.[1]).toBe('calm');
});
