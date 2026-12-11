import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
vi.mock('../../../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => `http://127.0.0.1:3747${path}`, isTauri: () => false }));
import {
  ATTACHED_SENTENCE, BackgroundDaemonView, CONFIRM_SENTENCE, STOPPED_SENTENCE, STOP_LABEL, type BackgroundDaemonViewProps,
} from './BackgroundDaemon.tsx';
import { readDaemonOwner } from '../../../lib/daemonOwner.ts';
import { stopDaemon } from '../../../api/daemon.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string').join('');
const view = (over: Partial<BackgroundDaemonViewProps>) =>
  elements(BackgroundDaemonView({ owner: 'attached', phase: 'idle', onAsk: vi.fn(), onStop: vi.fn(), onKeep: vi.fn(), ...over }));
const buttons = (nodes: ReactElement<any>[]) => nodes.filter((n) => n.type === 'button');

it.each(['owned', 'none', 'unknown'] as const)('offers nothing for a daemon that is %s', (owner) => {
  expect(BackgroundDaemonView({ owner, phase: 'idle', onAsk: vi.fn(), onStop: vi.fn(), onKeep: vi.fn() })).toBeNull();
});

it('an attached daemon is said plainly, with "Stop the background daemon"', () => {
  const onAsk = vi.fn();
  const nodes = view({ onAsk });
  expect(nodes.some((n) => text(n) === ATTACHED_SENTENCE)).toBe(true);
  expect(ATTACHED_SENTENCE).toMatch(/did not start/);
  expect(ATTACHED_SENTENCE).toMatch(/keeps serving your OBS overlay/);
  const [ask] = buttons(nodes);
  expect(text(ask!)).toBe(STOP_LABEL);
  expect(STOP_LABEL).toBe('Stop the background daemon');
  ask!.props.onClick();
  expect(onAsk).toHaveBeenCalled();
});

it('stopping is confirmed first, and keeping it changes nothing', () => {
  const onStop = vi.fn();
  const onKeep = vi.fn();
  const nodes = view({ phase: 'confirm', onStop, onKeep });
  expect(nodes.some((n) => text(n) === CONFIRM_SENTENCE)).toBe(true);
  const [stop, keep] = buttons(nodes);
  stop!.props.onClick();
  keep!.props.onClick();
  expect(onStop).toHaveBeenCalledTimes(1);
  expect(onKeep).toHaveBeenCalledTimes(1);
});

it('while it stops the buttons are inert; stopped says the overlay goes dark; a failure offers it again', () => {
  expect(buttons(view({ phase: 'stopping' })).every((b) => b.props.disabled)).toBe(true);
  const stopped = view({ phase: 'stopped' });
  expect(stopped.some((n) => text(n) === STOPPED_SENTENCE)).toBe(true);
  expect(buttons(stopped)).toHaveLength(0);
  const failed = view({ phase: 'failed' });
  expect(buttons(failed).map(text)).toEqual([STOP_LABEL]);
});

it('the shell says who owns the daemon; anything else is unknown', async () => {
  expect(await readDaemonOwner(async () => 'attached', true)).toBe('attached');
  expect(await readDaemonOwner(async () => 'owned', true)).toBe('owned');
  expect(await readDaemonOwner(async () => 'none', true)).toBe('none');
  expect(await readDaemonOwner(async () => 'mine', true)).toBe('unknown');
  expect(await readDaemonOwner(async () => { throw new Error('old shell'); }, true)).toBe('unknown');
  const ask = vi.fn();
  expect(await readDaemonOwner(ask, false)).toBe('unknown');
  expect(ask).not.toHaveBeenCalled();
});

it('stop posts the daemon\'s shutdown route and fails loudly on a refusal', async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, status: 202 }).mockResolvedValueOnce({ ok: false, status: 403 });
  vi.stubGlobal('fetch', fetchMock);
  await stopDaemon();
  expect(fetchMock).toHaveBeenCalledWith('http://127.0.0.1:3747/api/shutdown', { method: 'POST' });
  await expect(stopDaemon()).rejects.toThrow('shutdown 403');
  vi.unstubAllGlobals();
});
