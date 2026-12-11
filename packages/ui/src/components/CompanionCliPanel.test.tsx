import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ state: [] as any[], slot: 0, effects: [] as Array<() => unknown>, get: vi.fn(), detect: vi.fn(), save: vi.fn() }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useState: (initial: any) => { const i = h.slot++; if (!(i in h.state)) h.state[i] = initial; return [h.state[i], (v: any) => { h.state[i] = typeof v === 'function' ? v(h.state[i]) : v; }]; },
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('../api/cli.ts', () => ({ getCompanionCli: h.get, redetectCompanionCli: h.detect, saveCompanionCli: h.save }));
import { CompanionCliPanel } from './CompanionCliPanel.tsx';

const claude = { id: 'claude', label: 'Claude Code', command: 'claude', installed: true, version: '2.1.300 (Claude Code)', loggedIn: true, launchable: true,
  models: [{ id: 'opus', label: 'Opus' }, { id: 'sonnet', label: 'Sonnet' }], efforts: [{ id: 'low', label: 'low' }, { id: 'high', label: 'high' }] };
const snapshot = (over = {}) => ({ choice: null, launch: null, detectedAt: 1, clis: [claude,
  { ...claude, id: 'gemini', label: 'Gemini CLI', installed: false, version: null, launchable: false, models: [], efforts: [] }], ...over });

function elements(node: any): ReactElement<any>[] {
  if (typeof node === 'function') return [];
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  // Expand function components so their markup is searchable, as a render would.
  if (typeof node.type === 'function' && !String(node.type).includes('[native')) return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: ReactElement<any>): string => [n.props?.children].flat().filter((c) => typeof c === 'string').join('');
function panel() { h.slot = 0; return elements(CompanionCliPanel()); }

beforeEach(async () => {
  h.state = []; h.effects = [];
  h.get.mockReset().mockResolvedValue(snapshot());
  h.save.mockReset().mockResolvedValue(snapshot({ choice: { cli: 'claude', model: 'sonnet', effort: 'low' }, launch: { command: 'claude', args: ['--model', 'sonnet', '--effort', 'low'] } }));
  panel(); h.effects[0]!();
  await vi.waitFor(() => expect(h.get).toHaveBeenCalled());
  await vi.waitFor(() => expect(panel().some((n) => n.props?.['data-cli'] === 'claude')).toBe(true));
});

it('offers only the detected CLIs, with no key field anywhere', () => {
  const nodes = panel();
  expect(nodes.filter((n) => n.props?.['data-cli']).map((n) => n.props['data-cli'])).toEqual(['claude']);
  expect(nodes.some((n) => n.props?.type === 'password' || /api.?key/i.test(String(n.props?.placeholder ?? '')))).toBe(false);
});

it('saves Sonnet with an effort as the next session’s choice', async () => {
  panel().find((n) => n.props?.['aria-label'] === 'Model')!.props.onChange({ target: { value: 'sonnet' } });
  panel().find((n) => n.props?.['aria-label'] === 'Effort')!.props.onChange({ target: { value: 'low' } });
  panel().find((n) => n.type === 'button' && text(n) === 'Save')!.props.onClick();
  await vi.waitFor(() => expect(h.save).toHaveBeenCalledWith({ cli: 'claude', model: 'sonnet', effort: 'low' }));
  await vi.waitFor(() => expect(panel().some((n) => text(n).includes('claude --model sonnet --effort low'))).toBe(true));
});

it('says why nothing can run when no supported CLI is detected', async () => {
  h.state = []; h.effects = [];
  h.get.mockResolvedValue(snapshot({ clis: [] }));
  panel(); h.effects[0]!();
  await vi.waitFor(() => expect(panel().some((n) => text(n).includes('No supported AI CLI was detected'))).toBe(true));
});

it('slice 3: names the refusal in plain words when the saved choice cannot start', async () => {
  h.state = []; h.effects = [];
  h.get.mockResolvedValue(snapshot({ refusal: { code: 'not_installed', message: 'Your companion brain is set to Codex CLI, but Codex CLI is no longer installed.' } }));
  panel(); h.effects[0]!();
  await vi.waitFor(() => expect(panel().some((n) => text(n).includes('Codex CLI is no longer installed'))).toBe(true));
});

it('slice 3: tells its host when a choice was saved (the first-run step closes on it)', async () => {
  const onSaved = vi.fn();
  h.slot = 0;
  const nodes = elements(CompanionCliPanel({ onSaved }));
  nodes.find((n) => n.props?.['aria-label'] === 'Model')!.props.onChange({ target: { value: 'sonnet' } });
  h.slot = 0;
  elements(CompanionCliPanel({ onSaved })).find((n) => n.type === 'button' && text(n) === 'Save')!.props.onClick();
  await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ choice: { cli: 'claude', model: 'sonnet', effort: 'low' } })));
});
