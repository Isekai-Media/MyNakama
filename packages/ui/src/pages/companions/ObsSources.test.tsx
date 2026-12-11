/**
 * The Studio's OBS environment (slice B, 2026-11-16: "an OBS drop down
 * instead of the face cam … so the user can decide if they want to cross it off with an X … we did develop a perch
 * system with the face cam"): a dropdown of the OBS scenes, the chosen scene's sources each with an X and a perch (at
 * most one mark), plain words when OBS cannot be reached, and the floors trimmed to stone.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
vi.mock('../../components/FrameCapControl.tsx', () => ({ FrameCapControl: function FrameCapControl() { return null; } }));
import { OBS_ENVIRONMENT_WORLD } from '@nakama/contracts/settings';
import { ObsSources, type ObsSourcesView } from './ObsSources.tsx';
import { nextMark, obsProblemLine } from './obsEnvironment.ts';
import { stageChoices } from '../../lib/streamerSetup.ts';
import { StudioStrip, type StripProps } from './StudioStrip.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return elements(node.type(node.props));
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');
const rect = { x: 0, y: 0, w: 10, h: 10 };
type On = Extract<ObsSourcesView, { kind: 'on' }>;
const on = (marks: Record<string, 'obstacle' | 'perch'> = {}): On => ({
  kind: 'on',
  scenes: ['Live', 'BRB'],
  live: 'Live',
  scene: 'Live',
  list: { state: 'ready', sources: [{ id: 1, name: 'Face Cam', rect, visible: true }, { id: 2, name: 'Alert Box', rect, visible: false }] },
  marks,
});
const render = (view: ObsSourcesView, onScene = vi.fn(), onMark = vi.fn()) => ({ nodes: elements(ObsSources({ view, onScene, onMark })), onScene, onMark });
const button = (nodes: ReactElement<any>[], label: string) => nodes.find((n) => n.type === 'button' && n.props['aria-label'] === label)!;

describe('the marks', () => {
  it('one mark per source: a click sets it, the same click again clears it, the other mark replaces it', () => {
    expect(nextMark(undefined, 'obstacle')).toBe('obstacle');
    expect(nextMark('obstacle', 'obstacle')).toBeNull();
    expect(nextMark('obstacle', 'perch')).toBe('perch');
  });

  it('the studio offers the OBS environment first and stone; every other floor is gone (the one list, lib stageChoices)', () => {
    const w = (id: string) => ({ id, name: id });
    const ids = stageChoices(['obs_stage', 'obs_stage_cloud', 'obs_stage_stone', 'obs_stage_grass', OBS_ENVIRONMENT_WORLD, 'obs_stage_snow', 'obs_stage_wood'].map(w)).map((s) => s.id);
    expect(ids).toEqual([OBS_ENVIRONMENT_WORLD, 'obs_stage_stone']);
  });
});

describe('the OBS list', () => {
  it('a dropdown of the OBS scenes with the live one named, the chosen scene selected', () => {
    const { nodes, onScene } = render(on());
    const select = nodes.find((n) => n.type === 'select' && n.props['aria-label'] === 'OBS scene')!;
    expect(select.props.value).toBe('Live');
    expect(elements(select.props.children).map(text)).toEqual(['Live (live now)', 'BRB']);
    select.props.onChange({ target: { value: 'BRB' } });
    expect(onScene).toHaveBeenCalledWith('BRB');
  });

  it('each source has an X and a perch, pressed as marked; a click saves the next mark', () => {
    const { nodes, onMark } = render(on({ 'Face Cam': 'perch' }));
    expect(button(nodes, 'Perch: Face Cam').props['aria-pressed']).toBe(true);
    expect(button(nodes, 'Obstacle: Face Cam').props['aria-pressed']).toBe(false);
    expect(button(nodes, 'Obstacle: Alert Box').props['aria-pressed']).toBe(false);
    button(nodes, 'Obstacle: Face Cam').props.onClick();
    button(nodes, 'Perch: Face Cam').props.onClick();
    button(nodes, 'Perch: Alert Box').props.onClick();
    expect(onMark.mock.calls).toEqual([['Face Cam', 'obstacle'], ['Face Cam', null], ['Alert Box', 'perch']]);
    expect(nodes.some((n) => text(n) === 'hidden in OBS')).toBe(true);
  });

  it('OBS unreachable says so in plain words and that the face-cam frame stands in', () => {
    const { nodes } = render({ kind: 'off', problem: 'unreachable' });
    const status = nodes.find((n) => n.props?.role === 'status')!;
    expect(text(status)).toContain(obsProblemLine('unreachable'));
    expect(text(status)).toContain('face-cam frame');
    expect(nodes.some((n) => n.type === 'select')).toBe(false);
    for (const p of ['password-needed', 'password-wrong', 'not-obs', null] as const) expect(obsProblemLine(p).length).toBeGreaterThan(10);
  });

  it('a scene still loading, refused, or with no sources says so', () => {
    expect(text(elements(ObsSources({ view: { ...on(), list: { state: 'loading' } }, onScene: vi.fn(), onMark: vi.fn() })))).toContain('Reading');
    expect(text(elements(ObsSources({ view: { ...on(), list: { state: 'error', problem: 'unknown-scene' } }, onScene: vi.fn(), onMark: vi.fn() })))).toContain('no longer');
    expect(text(elements(ObsSources({ view: { ...on(), list: { state: 'ready', sources: [] } }, onScene: vi.fn(), onMark: vi.fn() })))).toContain('no sources');
  });
});

describe('in the environment strip', () => {
  const props = (over: Partial<StripProps> = {}): StripProps => ({
    stages: [{ id: OBS_ENVIRONMENT_WORLD, name: 'OBS Stage - Face-cam' }, { id: 'obs_stage_stone', name: 'OBS Stage - Stone' }] as unknown as StripProps['stages'],
    world: OBS_ENVIRONMENT_WORLD, onWorld: () => undefined, lighting: 'clock', canLight: true, onLighting: () => undefined,
    size: '1920x1080', screen: null, onSize: () => undefined, shadow: true, onShadow: () => undefined, facecam: null, ...over,
  });

  it('the world choice reads OBS (not Face Cam world) and Stone, and the OBS list sits in the strip', () => {
    const nodes = elements(StudioStrip(props({ obs: { view: on(), onScene: vi.fn(), onMark: vi.fn() } })));
    const world = nodes.find((n) => n.type === 'select' && n.props['aria-label'] === 'World')!;
    expect(elements(world.props.children).map(text)).toEqual(['OBS', 'Stone']);
    expect(nodes.some((n) => n.type === 'select' && n.props['aria-label'] === 'OBS scene')).toBe(true);
    expect(elements(StudioStrip(props())).some((n) => n.props?.['aria-label'] === 'OBS scene')).toBe(false);
  });
});
