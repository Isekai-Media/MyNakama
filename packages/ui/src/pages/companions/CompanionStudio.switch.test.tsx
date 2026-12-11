/** A switch of companion in the studio page (port S8, Part A): the dropdown chooses through the store, the lock and the
 *  overlay follow the staged load (useStudioLock.ts) and the preview loads again. Part B: a manifest v2 companion is
 *  loaded like any other, and a load that fails hands the overlay the picker. The rules are companionSwitch.ts's;
 *  this pins the page's wiring. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const h = vi.hoisted(() => ({
  states: [] as unknown[], cursor: 0,
  choose: vi.fn(), chosen: 'd3' as string | null, species: [] as Array<{ id: string; name: string }>,
  staged: { companion: 'd3' as string | null, load: 2, reloads: 0 },
  lock: { unlocked: true, overlayGone: true, onFaded: vi.fn() },
  lockArgs: [] as unknown[], stagedArgs: [] as unknown[], bridgeArgs: [] as unknown[], controlPresence: null as unknown,
  bridge: { attempt: 0, ready: true, loads: { model: { stage: 'model', state: 'done' } } },
  input: null as any,
  budget: { stages: [], done: false, failed: null, retry: null } as Record<string, unknown>,
  snapshot: undefined as unknown, recordArgs: [] as unknown[],
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: () => undefined,
  useState: (init: unknown) => {
    const index = h.cursor++;
    if (!(index in h.states)) h.states[index] = typeof init === 'function' ? (init as () => unknown)() : init;
    return [h.states[index], (value: unknown) => { h.states[index] = typeof value === 'function' ? (value as (p: unknown) => unknown)(h.states[index]) : value; }];
  },
}));
vi.mock('../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p, isTauri: () => false }));
vi.mock('../../store/profile.ts', () => ({ useProfile: (pick: (s: unknown) => unknown) => pick({ profile: 'streamer', snapshot: h.snapshot }) }));
vi.mock('../../store/species.ts', () => ({ useSpecies: { getState: () => ({ load: () => undefined }) } }));
vi.mock('./useCompanionStudio.ts', () => ({
  useCompanionStudio: () => ({
    app: { done: true, error: null }, companions: { installed: 2, missing: [] }, preview: '/overlay', species: h.species, chosen: h.chosen, speciesError: null,
    choose: h.choose,
    detail: null, persona: undefined, link: null, stage: { width: 1920, height: 1080 }, live: [], dropLive: () => undefined, retryApp: () => undefined,
    connections: { rows: [], count: 0, label: '0 live' },
    stages: [], world: null, setWorld: () => undefined, size: null, screen: null, setSize: () => undefined,
  }),
}));
vi.mock('./usePreviewBridge.ts', async () => {
  const { NOTHING } = await import('../../lib/previewBridge.ts');
  return { usePreviewBridge: (...args: unknown[]) => { h.bridgeArgs = args; return { can: { ...NOTHING, load: true }, hour: () => undefined, state: null, reaction: null, ...h.bridge }; } };
});
vi.mock('./useStudioControl.ts', () => ({
  useStudioControl: (bridge: Record<string, unknown>, _live: unknown, presence: unknown) => { h.controlPresence = presence; return { control: bridge, live: false, relay: () => undefined }; },
}));
vi.mock('./useStudioLock.ts', () => ({
  useStagedCompanion: (...args: unknown[]) => { h.stagedArgs = args; return h.staged; },
  useStudioLock: (...args: unknown[]) => { h.lockArgs = args; return h.lock; },
}));
vi.mock('./useStageBudget.ts', () => ({ useStageBudget: () => h.budget, useRetryTally: () => ({ tally: undefined, retried: () => undefined }) }));
vi.mock('./loadPipeline.ts', () => ({ loadPipeline: (input: unknown) => { h.input = input; return {}; } }));
vi.mock('./useLoadTiming.ts', () => ({ useLoadTiming: () => null }));
vi.mock('./useLoadRecord.ts', () => ({ useLoadRecord: (...args: unknown[]) => { h.recordArgs = args; return null; } }));
vi.mock('./useStudioLayout.ts', () => ({
  useStudioLayout: () => ({ root: { current: null }, expanded: false, setExpanded: () => undefined, stack: false, handle: {}, tabsWidth: 360 }),
}));
import { CompanionStudio } from './CompanionStudio.tsx';
import { CompanionPicker } from './CompanionPicker.tsx';
import { LoadingOverlay } from './LoadingOverlay.tsx';
import { ObsPreview } from './ObsPreview.tsx';
import { StudioTabs } from './StudioTabs.tsx';
import { PREVIEW_OFF_AIR } from './stagePreview.ts';
import { factsSnapshot, profileSnapshot } from '../../shell/moduleSnapshot.fixture.ts';
import type { ProfileSnapshotV2 } from '@nakama/contracts/modules';

/** The daemon's answer with the OBS overlay module running: live (the fixture has every module stopped). */
const onAir = (snap: ProfileSnapshotV2): ProfileSnapshotV2 => ({ ...snap, modules: snap.modules.map((m) => (m.id === 'obs-overlay' ? { ...m, state: 'running' } : m)) });
const OFF_AIR = factsSnapshot({ streamerSetUp: true, streamingNow: false });
const LIVE = onAir(factsSnapshot({ streamerSetUp: true, streamingNow: true }));

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const page = (hidden = false) => { h.cursor = 0; return elements(CompanionStudio({ hidden })); };
const overlay = (nodes: ReactElement<any>[]) => nodes.find((n) => n.type === LoadingOverlay);
const inert = (nodes: ReactElement<any>[]) => nodes.find((n) => 'inert' in (n.props ?? {}))!.props.inert;

beforeEach(() => {
  h.states = []; h.cursor = 0; h.choose.mockReset(); h.chosen = 'd3'; h.species = [];
  h.staged = { companion: 'd3', load: 2, reloads: 0 };
  h.lock = { unlocked: true, overlayGone: true, onFaded: vi.fn() };
  h.bridge = { attempt: 0, ready: true, loads: { model: { stage: 'model', state: 'done' } } };
  h.budget = { stages: [], done: false, failed: null, retry: null };
  h.snapshot = onAir(profileSnapshot('streamer')!); h.recordArgs = [];
});

it('the dropdown shows the companion in use and chooses through the store, by id', () => {
  const picker = page().find((n) => n.type === CompanionPicker)!;
  expect(picker.props.chosen).toBe('d3');
  picker.props.onChoose('fox');
  expect(h.choose).toHaveBeenCalledWith('fox');
});

it('the staged load follows the companion in use and whether the studio is shown; the lock reads that load', () => {
  page(true);
  expect(h.stagedArgs).toEqual(['d3', true]);
  h.budget = { ...h.budget, done: true };
  page();
  expect(h.stagedArgs).toEqual(['d3', false]);
  expect(h.lockArgs).toEqual([true, h.staged, 'd3']);
});

it('a switch under way: the studio is inert and the overlay shows the stages as they are', () => {
  h.lock = { ...h.lock, unlocked: false, overlayGone: false };
  const nodes = page();
  expect(inert(nodes)).toBe(true);
  expect(overlay(nodes)!.props.pipeline).toBe(h.budget);
  expect(h.controlPresence).toMatchObject({ unlocked: false });
});

it('the load done: the studio unlocks, the overlay fades as done and is dropped when its fade ends', () => {
  h.lock = { ...h.lock, unlocked: true, overlayGone: false };
  const fading = page();
  expect(inert(fading)).toBe(false);
  expect(overlay(fading)!.props.pipeline).toMatchObject({ done: true, failed: null, retry: null });
  overlay(fading)!.props.onFaded();
  expect(h.lock.onFaded).toHaveBeenCalledTimes(1);
  h.lock = { ...h.lock, overlayGone: true };
  expect(overlay(page())).toBeUndefined();
  expect(h.controlPresence).toMatchObject({ unlocked: true });
});

it('a switch loads the preview again: its attempt counts the switches and the Retries on a preview stage', () => {
  h.staged = { companion: 'fox', load: 3, reloads: 1 };
  h.lock = { ...h.lock, unlocked: false, overlayGone: false };
  const nodes = page();
  expect(nodes.find((n) => n.type === ObsPreview)!.props.attempt).toBe(1);
  expect(h.bridgeArgs).toEqual(['/overlay', 1]);
  overlay(nodes)!.props.onRetry('preview');
  expect(page().find((n) => n.type === ObsPreview)!.props.attempt).toBe(2);
  expect(h.bridgeArgs).toEqual(['/overlay', 2]);
});

it('the pipeline reads only the reports of the preview load under way', () => {
  page();
  expect(h.input.preview).toEqual({ ready: true, canLoad: true, loads: h.bridge.loads });
  h.staged = { companion: 'fox', load: 3, reloads: 1 };
  page();
  expect(h.input.preview).toEqual({ ready: false, canLoad: false, loads: {} });
});

it('a manifest v2 companion in use is loaded like any other: nothing tells the pipeline to skip its body (Part B)', () => {
  h.chosen = 'fox';
  page();
  expect('bodyWithNewEngine' in h.input).toBe(false);
  expect(h.input.preview).toEqual({ ready: true, canLoad: true, loads: h.bridge.loads });
});

it('a load that fails hands the overlay the picker, so another companion can be chosen while the studio is inert', () => {
  h.species = [{ id: 'd3', name: 'Baby dragon (D3)' }, { id: 'fox', name: 'Fox' }];
  h.chosen = 'fox';
  h.lock = { ...h.lock, unlocked: false, overlayGone: false };
  h.budget = { stages: [], done: false, failed: { id: 'model', label: 'The model', error: 'the companion did not load' }, retry: 'preview' };
  const nodes = page();
  expect(inert(nodes)).toBe(true);
  const escape = overlay(nodes)!.props.escape;
  expect(escape.type).toBe(CompanionPicker);
  expect(escape.props).toMatchObject({ species: h.species, chosen: 'fox' });
  escape.props.onChoose('d3');
  expect(h.choose).toHaveBeenCalledWith('d3');
});

it('no way out is offered while the load is under way, or when no other companion is installed', () => {
  h.species = [{ id: 'd3', name: 'Baby dragon (D3)' }, { id: 'fox', name: 'Fox' }];
  h.lock = { ...h.lock, unlocked: false, overlayGone: false };
  expect(overlay(page())!.props.escape).toBeUndefined();
  h.budget = { stages: [], done: false, failed: { id: 'model', label: 'The model', error: 'x' }, retry: 'preview' };
  h.species = [{ id: 'fox', name: 'Fox' }];
  expect(overlay(page())!.props.escape).toBeUndefined();
});

// The way back: a failed or timed-out load hands the overlay the one-click way back, through a Retry.
it('a failure and a timeout each hand the overlay the way back; one click chooses it', () => {
  h.species = [{ id: 'dragon', name: 'Dragon' }, { id: 'fox', name: 'Fox' }];
  h.chosen = 'fox';
  h.lock = { ...h.lock, unlocked: false, overlayGone: false };
  for (const error of ['the companion did not load', 'did not report in 60 s']) {
    h.choose.mockReset();
    h.budget = { stages: [], done: false, failed: { id: 'model', label: 'The model', error }, retry: 'preview' };
    const wayBack = overlay(page())!.props.wayBack;
    expect(wayBack).toMatchObject({ name: 'Dragon' });
    wayBack.onUse();
    expect(h.choose).toHaveBeenCalledWith('dragon');
  }
});

it('no way back while a first load is under way, or once the studio is open', () => {
  h.species = [{ id: 'dragon', name: 'Dragon' }, { id: 'fox', name: 'Fox' }];
  h.chosen = 'fox';
  h.lock = { ...h.lock, unlocked: false, overlayGone: false };
  expect(overlay(page())!.props.wayBack).toBeUndefined();
  h.lock = { ...h.lock, unlocked: true };
  h.budget = { stages: [], done: false, failed: { id: 'model', label: 'The model', error: 'x' }, retry: 'preview' };
  expect(overlay(page())!.props.wayBack).toBeUndefined();
});

// Round 2 (2026-12-10): the preview and its stages ask whether the OBS module RUNS; the Streamer surfaces whether it belongs.
const { loadPipeline: realPipeline } = await vi.importActual<typeof import('./loadPipeline.ts')>('./loadPipeline.ts');
const ids = () => realPipeline(h.input).stages.map((s) => s.id);
const strings = (nodes: ReactElement<any>[]) => nodes.map((n) => n.props?.children).flat().filter((c) => typeof c === 'string');

it('a set-up streamer off air: no preview stages, no preview, the off-air line; the OBS tab still shows', () => {
  h.snapshot = OFF_AIR;
  const nodes = page();
  expect(ids()).toEqual(['app']);
  expect(nodes.some((n) => n.type === ObsPreview)).toBe(false);
  expect(strings(nodes)).toContain(PREVIEW_OFF_AIR);
  expect(nodes.find((n) => n.type === StudioTabs)!.props.streamer).toBe(true);
});

it('live: the preview and all four stages load as before', () => {
  h.snapshot = LIVE;
  const nodes = page();
  expect(ids()).toEqual(['app', 'model', 'animations', 'stage']);
  expect(nodes.some((n) => n.type === ObsPreview)).toBe(true);
  expect(strings(nodes)).not.toContain(PREVIEW_OFF_AIR);
});

it('off air the studio tells the record nothing, even unlocked: no model was loaded', () => {
  h.snapshot = OFF_AIR;
  h.budget = { stages: [], done: true, failed: null, retry: null };
  page();
  expect(h.recordArgs[0]).toBe('d3');
  expect(h.recordArgs[1]).toBeNull();
  h.snapshot = LIVE;
  page();
  expect(h.recordArgs[1]).toBe('ok');
});

it('going live while open brings the preview in on the same load; going off air takes it out, nothing left to wait on', () => {
  h.snapshot = OFF_AIR;
  page();
  const offAirLoad = h.stagedArgs;
  h.snapshot = LIVE;
  h.budget = { stages: [], done: false, failed: null, retry: null };
  const live = page();
  expect(live.some((n) => n.type === ObsPreview)).toBe(true);
  expect(ids()).toEqual(['app', 'model', 'animations', 'stage']);
  expect(h.stagedArgs).toEqual(offAirLoad);
  // Unlocked but the preview has not loaded the model yet: no word for the record until it has.
  expect(h.recordArgs[1]).toBeNull();
  h.snapshot = OFF_AIR;
  const back = page();
  expect(back.some((n) => n.type === ObsPreview)).toBe(false);
  expect(realPipeline({ ...h.input, app: { done: true, error: null } }).done).toBe(true);
});
