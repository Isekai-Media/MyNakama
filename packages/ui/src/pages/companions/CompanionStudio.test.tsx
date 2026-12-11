/** Under the canvas only the engine readout stays; the stream event buttons and
 *  the movement settings are not part of the page around the tabs (they live in the Movements tab). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const h = vi.hoisted(() => ({ profile: 'streamer' as string, expanded: false, setters: [] as Array<ReturnType<typeof vi.fn>>, states: [] as unknown[], cursor: 0, invoke: vi.fn(), live: false, relay: vi.fn(), setWorld: vi.fn(), obsState: null as unknown }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: () => undefined,
  useState: (init: unknown) => {
    const index = h.cursor++;
    if (!(index in h.states)) h.states[index] = typeof init === 'function' ? (init as () => unknown)() : init;
    const set = vi.fn((value: unknown) => { h.states[index] = typeof value === 'function' ? value(h.states[index]) : value; });
    h.setters.push(set);
    return [h.states[index], set];
  },
}));
vi.mock('../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p, isTauri: () => !('window' in globalThis) }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: h.invoke }));
vi.mock('../../store/profile.ts', async () => {
  const { profileSnapshot } = await import('../../shell/moduleSnapshot.fixture.ts');
  // A streamer here is live: the OBS overlay module runs, so the preview shows (the fixture has every module stopped).
  const live = (snap: any) => ({ ...snap, modules: snap.modules.map((m: any) => (m.id === 'obs-overlay' ? { ...m, state: 'running' } : m)) });
  return { useProfile: (pick: (s: unknown) => unknown) => pick({ profile: h.profile, snapshot: h.profile === 'streamer' ? live(profileSnapshot('streamer')) : profileSnapshot(h.profile as 'desktop') }) };
});
vi.mock('../../store/species.ts', () => ({ useSpecies: { getState: () => ({ load: () => undefined }) } }));
vi.mock('./useCompanionStudio.ts', () => ({
  useCompanionStudio: () => ({
    app: { done: true, error: null }, companions: undefined, preview: '/overlay', species: [], chosen: null, speciesError: null, choose: () => undefined,
    detail: null, persona: undefined, link: null, stage: { width: 1920, height: 1080 }, live: [], dropLive: () => undefined, retryApp: () => undefined,
    connections: h.live ? { rows: [], count: 1, label: '1 live · OBS' } : { rows: [], count: 0, label: '0 live' },
    stages: [], world: null, setWorld: h.setWorld, size: null, screen: null, setSize: () => undefined,
  }),
}));
vi.mock('./usePreviewBridge.ts', async () => {
  const { NOTHING } = await import('../../lib/previewBridge.ts');
  return { usePreviewBridge: () => ({ can: NOTHING, hour: () => undefined, ready: false, loads: {}, state: null, reaction: null }) };
});
vi.mock('./useStudioControl.ts', () => ({
  useStudioControl: (bridge: Record<string, unknown>) => ({
    control: h.live ? { ...bridge, state: h.obsState, can: { ...(bridge.can as object), state: true } } : bridge,
    live: h.live, relay: h.relay,
  }),
}));
vi.mock('./useStageBudget.ts', () => ({ useStageBudget: () => ({ stages: [], done: false, failed: null, retry: null }), useRetryTally: () => ({ tally: undefined, retried: () => undefined }) }));
vi.mock('./loadPipeline.ts', () => ({ loadPipeline: () => ({}) }));
vi.mock('./useLoadTiming.ts', () => ({ useLoadTiming: () => null }));
vi.mock('./useStudioLayout.ts', () => ({
  useStudioLayout: () => ({ root: { current: null }, expanded: h.expanded, setExpanded: () => undefined, stack: false, handle: {}, tabsWidth: 360 }),
}));
import { CompanionStudio } from './CompanionStudio.tsx';
import { EngineReadout } from './EngineReadout.tsx';
import { TestPanel } from './TestPanel.tsx';
import { TestControls } from './TestControls.tsx';
import { MovementSection } from './MovementSection.tsx';
import { StudioTabs } from './StudioTabs.tsx';
import { StudioStrip } from './StudioStrip.tsx';
import { ObsPreview } from './ObsPreview.tsx';
import { LiveInObsBanner } from './LiveInObsBanner.tsx';
import { ShowcaseControl } from './ShowcaseControl.tsx';

/** The page's own tree, without opening its child components (the tabs' insides are StudioTabs.test's). */
function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const page = () => { h.cursor = 0; return elements(CompanionStudio()); };

beforeEach(() => { h.profile = 'streamer'; h.expanded = false; h.setters = []; h.states = []; h.cursor = 0; h.invoke.mockReset(); h.live = false; h.relay.mockReset(); h.setWorld.mockReset(); h.obsState = null; });
afterEach(() => { vi.unstubAllGlobals(); });

it('reports a blocked browser Pop out and clears the alert after a successful retry', async () => {
  const open = vi.fn().mockReturnValueOnce(null).mockReturnValueOnce({});
  vi.stubGlobal('window', { open });
  const popOut = () => page().find((n) => n.props.children === 'Pop out')!;
  const alert = () => page().find((n) => n.props.role === 'alert');
  expect(alert()).toBeUndefined();
  await popOut().props.onClick();
  expect(open).toHaveBeenCalledWith('/companions/preview', 'nakama-stage-preview', 'popup,width=960,height=540');
  expect(alert()?.props.children).toBe("Couldn't open the preview window. Try Pop out again.");
  expect(popOut().props.disabled).not.toBe(true);
  await popOut().props.onClick();
  expect(open).toHaveBeenCalledTimes(2);
  expect(alert()).toBeUndefined();
  expect(popOut().props.disabled).not.toBe(true);
  expect(h.invoke).not.toHaveBeenCalled();
});

it('reports a rejected Pop out without exposing the native error, and clears it after a successful retry', async () => {
  const popOut = () => page().find((n) => n.props.children === 'Pop out')!;
  const alert = () => page().find((n) => n.props.role === 'alert');
  expect(alert()).toBeUndefined();
  h.invoke.mockRejectedValueOnce(new Error('native stack: private/path'));
  await popOut().props.onClick();
  expect(h.invoke).toHaveBeenCalledWith('open_stage_preview', { width: 960, height: 540 });
  expect(alert()?.props.children).toBe("Couldn't open the preview window. Try Pop out again.");
  expect(alert()?.props.className).toContain('text-action');
  expect(text(page())).not.toContain('private/path');
  expect(popOut().props.disabled).not.toBe(true);
  h.invoke.mockResolvedValueOnce(undefined);
  await popOut().props.onClick();
  expect(h.invoke).toHaveBeenCalledTimes(2);
  expect(alert()).toBeUndefined();
  expect(popOut().props.disabled).not.toBe(true);
});

it('under the canvas: the engine readout, and no event buttons', () => {
  const nodes = page();
  expect(nodes.filter((n) => n.type === EngineReadout)).toHaveLength(1);
  expect(nodes.some((n) => n.type === TestPanel || n.type === TestControls)).toBe(false);
});

it('the movement settings are not outside the tabs, and the tabs carry the event buttons their inputs', () => {
  const nodes = page();
  expect(nodes.some((n) => n.type === MovementSection)).toBe(false);
  const tabs = nodes.find((n) => n.type === StudioTabs)!;
  expect(tabs.props.streamer).toBe(true);
  expect(tabs.props.testing.speak).toBe(false);
  expect(typeof tabs.props.testing.onSpeak).toBe('function');
});

it('the readout reads the bridge state and whether this engine build reports it', () => {
  const readout = page().find((n) => n.type === EngineReadout)!;
  expect(readout.props).toEqual({ state: null, canReport: false });
});

it('a desk has no stage and no readout under it', () => {
  h.profile = 'desktop';
  expect(page().some((n) => n.type === EngineReadout)).toBe(false);
});

/** One dragon source: while an OBS source is connected the studio drives the OBS dragon. */
const text = (nodes: ReactElement<any>[]) => nodes.map((n) => n.props?.children).flat().filter((c) => typeof c === 'string').join(' ');

it('the header names the live kinds, from the one connection state (the preview is the studio’s own, not counted)', () => {
  expect(text(page())).toContain('0 live');
  h.live = true;
  expect(text(page())).toContain('1 live · OBS');
});

it('with no OBS source: no banner over the preview, and the world select only saves', () => {
  const nodes = page();
  const obs = nodes.find((n) => n.type === ObsPreview)!;
  const over = obs.props.overlay?.(1);
  expect(elements(over).some((n) => n.type === LiveInObsBanner)).toBe(false);
  nodes.find((n) => n.type === StudioStrip)!.props.onWorld('obs_stage_wood');
  expect(h.setWorld).toHaveBeenCalledWith('obs_stage_wood');
  expect(h.relay).not.toHaveBeenCalled();
});

it('live in OBS: the banner sits over the resting preview, and the world select also drives the OBS dragon', () => {
  h.live = true;
  const nodes = page();
  const obs = nodes.find((n) => n.type === ObsPreview)!;
  expect(elements(obs.props.overlay(1)).some((n) => n.type === LiveInObsBanner)).toBe(true);
  nodes.find((n) => n.type === StudioStrip)!.props.onWorld('obs_stage_wood');
  expect(h.setWorld).toHaveBeenCalledWith('obs_stage_wood');
  expect(h.relay).toHaveBeenCalledWith({ op: 'world', world: 'obs_stage_wood' });
});

it('live in OBS: every consumer gets the studio control (the readout reads the OBS dragon)', () => {
  h.live = true;
  h.obsState = { clip: 'stand_idle' };
  const nodes = page();
  expect(nodes.find((n) => n.type === EngineReadout)!.props).toEqual({ state: { clip: 'stand_idle' }, canReport: true });
  const control = nodes.find((n) => n.type === ObsPreview)!.props.bridge;
  expect(control.state).toEqual({ clip: 'stand_idle' });
  expect(nodes.find((n) => n.type === StudioTabs)!.props.bridge).toBe(control);
  expect(nodes.find((n) => n.type === ShowcaseControl)!.props.bridge).toBe(control);
});
