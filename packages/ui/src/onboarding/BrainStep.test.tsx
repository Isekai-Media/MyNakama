import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
/** The brain step of the final order: the CLIs found on this computer, one click and Next; the choice handed
 *  on to be kept as `companionCli`; a signed-out CLI said plainly; none found never a dead end. */
const h = vi.hoisted(() => ({ state: [] as any[], slot: 0, effects: [] as Array<() => unknown>, get: vi.fn(), answer: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useState: (initial: any) => { const i = h.slot++; if (!(i in h.state)) h.state[i] = initial; return [h.state[i], (v: any) => { h.state[i] = typeof v === 'function' ? v(h.state[i]) : v; }]; },
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
const redetect = vi.hoisted(() => vi.fn());
vi.mock('../api/cli.ts', () => ({ getCompanionCli: h.get, redetectCompanionCli: redetect }));
vi.mock('../components/ExternalLink.tsx', () => ({ ExternalLink: function ExternalLink() { return null; } }));
vi.mock('../voice/install/VoiceInstallPanel.tsx', () => ({ VoiceInstallPanel: function VoiceInstallPanel() { return null; } }));
import { Btn } from '@nakama/kit';
import { BrainStep, firstPick, pickable, signedOutLine } from './BrainStep.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children), ...elements(node.props?.actions)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string').join('');
function step() { h.slot = 0; return elements(BrainStep({ onAnswer: h.answer })); }
const shell = () => step()[0]!;
const button = (label: string) => step().find((n) => n.type === Btn && text(n).startsWith(label));
const cards = () => step().filter((n) => n.props?.['data-cli']);

const cli = (id: string, over: object = {}) => ({ id, label: id, command: id, installed: true, launchable: true, loggedIn: true, version: '1.0', installs: [], models: [], efforts: [], ...over });
async function load(snapshot: object) {
  h.state = []; h.effects = [];
  h.get.mockReset().mockResolvedValue({ choice: null, launch: null, refusal: null, firstRun: true, detectedAt: 1, clis: [], ...snapshot });
  step(); h.effects[0]!();
  await vi.waitFor(() => expect(h.get).toHaveBeenCalled());
  await Promise.resolve(); await Promise.resolve();
}

beforeEach(() => { h.answer.mockReset().mockResolvedValue(undefined); });

it('lists only the CLIs found and runnable, and picks the saved one, else the first', () => {
  const snap: any = { clis: [cli('claude'), cli('codex', { installed: false }), cli('grok', { launchable: false }), cli('gemini')], choice: { cli: 'gemini' as const, model: null, effort: null } };
  expect(pickable(snap).map((c) => c.id)).toEqual(['claude', 'gemini']);
  expect(firstPick(snap)).toBe('gemini');
  expect(firstPick({ ...snap, choice: null })).toBe('claude');
});

it('one click and Next hands the clicked CLI on to be stored', async () => {
  await load({ clis: [cli('claude'), cli('codex')] });
  expect(cards().map((c) => c.props['data-cli'])).toEqual(['claude', 'codex']);
  cards()[1]!.props.onPick();
  button('Next')!.props.onClick();
  expect(h.answer).toHaveBeenCalledWith('codex');
});

it('a CLI found but signed out says so in a plain sentence', async () => {
  expect(signedOutLine({ label: 'Claude Code', loggedIn: false })).toMatch(/installed but not signed in/);
  expect(signedOutLine({ label: 'Claude Code', loggedIn: null })).toBeNull();
  await load({ clis: [cli('claude', { label: 'Claude Code', loggedIn: false })] });
  expect(step().some((n) => text(n).includes('Claude Code is installed but not signed in'))).toBe(true);
});

it('none found: No CLI detected, install it yourself, Check again, and Continue without a brain', async () => {
  await load({ clis: [cli('claude', { installed: false })] });
  expect(shell().props.title).toBe('It needs a brain to talk.');
  expect(shell().props.line).toMatch(/agent CLI is required/);
  expect(shell().props.line).toMatch(/AI co-host/);
  expect(step().some((n) => text(n) === 'No CLI detected')).toBe(true);
  expect(step().some((n) => text(n).includes('will not install it for you'))).toBe(true);
  expect(button('Check again')).toBeDefined();
  button('Continue without a brain')!.props.onClick();
  expect(h.answer).toHaveBeenCalledWith(null);
});

it('a daemon that cannot be asked still lets the user go on', async () => {
  h.state = []; h.effects = [];
  h.get.mockReset().mockRejectedValue(new Error('down'));
  step(); h.effects[0]!();
  await Promise.resolve(); await Promise.resolve();
  button('Continue without a brain')!.props.onClick();
  expect(h.answer).toHaveBeenCalledWith(null);
});
