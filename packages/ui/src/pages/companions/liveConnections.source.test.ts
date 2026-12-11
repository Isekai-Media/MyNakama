/** One source of truth (2026-11-14): the studio's hook builds the connection state
 *  from its one renderer poll and the talk store, and no page keeps a rule of its own for what counts as live. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, expect, it, vi } from 'vitest';

type Socket = { id: string; source: string; since: number };
const h = vi.hoisted(() => ({ renderers: [] as Socket[], talk: { micOn: false, gate: { known: true, running: false, held: true } } }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: () => undefined,
  // The hook's only list state is the polled renderer list.
  useState: (init: unknown) => [Array.isArray(init) ? h.renderers : init, () => undefined],
}));
vi.mock('../../api/avatar.ts', () => ({ getAvatarState: () => new Promise(() => undefined) }));
vi.mock('../../api/species.ts', () => ({ getSpeciesDetail: () => new Promise(() => undefined) }));
vi.mock('../../store/species.ts', () => ({
  useSpecies: Object.assign((pick: (s: unknown) => unknown) => pick({ snapshot: null, error: null, choose: () => undefined }), { getState: () => ({ load: () => undefined }) }),
}));
vi.mock('../../store/settings.ts', () => ({
  useSettings: Object.assign((pick: (s: unknown) => unknown) => pick({ error: null }), { getState: () => ({ error: null, load: () => undefined }) }),
}));
vi.mock('./useStageLink.ts', () => ({ useStageLink: () => ({ link: null }) }));
vi.mock('../../voice/talkState.ts', () => ({ useTalk: (pick: (s: unknown) => unknown) => pick(h.talk) }));
import { useCompanionStudio } from './useCompanionStudio.ts';
import { liveConnections } from './liveConnections.ts';

const socket = (id: string, source: string): Socket => ({ id, source, since: 0 });
const SOCKETS = [socket('o', 'overlay'), socket('p', 'preview'), socket('l', 'listen')];
const PERSONA_ON = { known: true, running: true, held: false, personaId: 'tovar' };

beforeEach(() => { h.renderers = SOCKETS; h.talk = { micOn: false, gate: { known: true, running: false, held: true } }; });

it('the studio’s hook hands out one connection state, built from its renderer poll and the talk store', () => {
  const off = useCompanionStudio(true);
  expect(off.live).toBe(SOCKETS);
  expect(off.connections).toEqual(liveConnections(SOCKETS, false));
  expect(off.connections.count).toBe(1);
  h.talk = { micOn: true, gate: PERSONA_ON };
  const on = useCompanionStudio(true);
  expect(on.connections).toEqual(liveConnections(SOCKETS, true));
  expect(on.connections.count).toBe(2);
});

it('the persona going off turns listen off at once, though the voice player socket stays open', () => {
  h.talk = { micOn: true, gate: PERSONA_ON };
  expect(useCompanionStudio(true).connections.rows.find((c) => c.source === 'listen')!.live).toBe(true);
  h.talk = { micOn: true, gate: { ...PERSONA_ON, running: false } };
  const state = useCompanionStudio(true).connections;
  expect(state.rows.find((c) => c.source === 'listen')!.live).toBe(false);
  expect(state.count).toBe(1);
});

const source = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
/** A page's own rule for "live": a count of every socket, or a dot that is green by the socket's kind. */
const OWN_RULE = /\.length\}? live|\{renderers\} live|renderers > 0|\.length > 0 \? 'bg-ok'|=== 'overlay' \? 'bg-ok'/;

it.each(['./CompanionStudio.tsx', './tabs/ObsTab.tsx', './StudioTabs.tsx'])('%s keeps no rule of its own for what is live', (file) => {
  expect(source(file)).not.toMatch(OWN_RULE);
});

it('the Companion Studio reads the one live state', () => {
  expect(source('./useCompanionStudio.ts')).toMatch(/useLiveConnections\(live\)/);
});

it('the old second label is gone: the control hook no longer words a count', () => {
  expect(source('./studioControl.ts')).not.toMatch(/liveLabel/);
  expect(source('./useStudioControl.ts')).not.toMatch(/liveLabel|label:/);
});
