import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ status: null as any, error: '', busy: false, setters: [] as any[] }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => [initial === null ? state.status : typeof initial === 'boolean' ? state.busy : state.error,
    (next: unknown) => { if (initial === null) state.status = next; else if (typeof initial === 'boolean') state.busy = next as boolean; else state.error = next as string; }],
  useEffect: () => {}, useRef: (initial: unknown) => ({ current: initial }),
}));
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => path }));
import { PersonaCanary, requestCanary } from './PersonaCanary.tsx';
import { renderToStaticMarkup } from 'react-dom/server';
function elements(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  return node && typeof node === 'object' ? [node, ...elements(node.props?.children)] : [];
}
const text = (nodes: any[]) => JSON.stringify(nodes.map(n => n.props?.children));
beforeEach(() => { state.status = { held: true, version: null, provenVersion: null, result: 'untested', detail: 'Answering is paused.' }; state.busy = false; state.error = ''; });
afterEach(() => vi.unstubAllGlobals());

it('shows the hold and ONE check action that is never disabled, whether the persona is on or off', () => {
  const nodes = elements(PersonaCanary({ id: 'p' }));
  expect(nodes.some(n => n.props?.children === 'Replies paused until the check passes')).toBe(true);
  const buttons = nodes.filter(n => n.type === 'button');
  expect(buttons).toHaveLength(1);
  expect(buttons[0].props.children).toBe('Check installed CLIs');
  expect(buttons[0].props.disabled).toBeUndefined();
  const html = renderToStaticMarkup(PersonaCanary({ id: 'p' }));
  expect(html).not.toMatch(/\sdisabled(?:=|[\s>])/);
  expect(html).not.toContain('Start the persona');
  expect(html).not.toContain('self-check');
});

it('a version is shown, never compared: a CLI proven on an older version reads as on', () => {
  state.status = { held: false, version: 'codex-cli 0.167.0', provenVersion: 'codex-cli 0.153.2', result: 'untested', detail: 'This CLI answered its check. Replies are on.' };
  const nodes = elements(PersonaCanary({ id: 'p' }));
  expect(nodes.some(n => n.props?.children === 'Replies are on')).toBe(true);
  expect(text(nodes)).toContain('codex-cli 0.167.0');
  expect(text(nodes)).not.toContain('Last proven');
  expect(text(nodes)).not.toContain('0.153.2');
});

it('one click runs the check once, shows progress, stays enabled, and tells its host when it ends', async () => {
  let finish!: (value: unknown) => void;
  state.status = { ...state.status, held: false, result: 'passed', detail: 'Old pass' };
  const fetcher = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  vi.stubGlobal('fetch', fetcher);
  const onChecked = vi.fn();
  const button = elements(PersonaCanary({ id: 'p', onChecked })).find(n => n.type === 'button');
  button.props.onClick(); button.props.onClick();
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher).toHaveBeenCalledWith('/api/personas/p/cli-check', expect.objectContaining({ method: 'POST' }));
  const pending = elements(PersonaCanary({ id: 'p', onChecked }));
  expect(pending.find(n => n.type === 'button').props.disabled).toBeUndefined();
  expect(pending.find(n => n.type === 'button').props['aria-busy']).toBe(true);
  expect(text(pending)).toContain('one short answer');
  expect(pending[0].props.className).not.toContain('border-ok');
  finish({ ok: true, json: async () => ({ ...state.status, version: 'codex-cli 0.167.0', detail: 'Codex CLI answered (codex-cli 0.167.0). Replies are on.' }) });
  await vi.waitFor(() => expect(state.busy).toBe(false));
  expect(onChecked).toHaveBeenCalledOnce();
  const done = elements(PersonaCanary({ id: 'p', onChecked }));
  expect(done[0].props.className).toContain('border-ok');
  expect(text(done)).toContain('Replies are on');
  expect(text(done)).toContain('codex-cli 0.167.0');
});

it('a failed check shows the CLI\'s own error', () => {
  state.status = { ...state.status, result: 'failed', held: true, detail: "Codex CLI said: error: unexpected argument '--ignore-rules' found" };
  const nodes = elements(PersonaCanary({ id: 'p' }));
  expect(nodes.some(n => n.props?.children === 'Check failed')).toBe(true);
  expect(text(nodes)).toContain("unexpected argument '--ignore-rules' found");
});

it('keeps a request failure visible and still tells its host', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ message: 'A CLI check is already running.' }) })));
  const onChecked = vi.fn();
  elements(PersonaCanary({ id: 'p', onChecked })).find(n => n.type === 'button').props.onClick();
  await vi.waitFor(() => expect(state.error).toContain('already running'));
  expect(elements(PersonaCanary({ id: 'p' })).find(n => n.props?.role === 'alert').props.children).toContain('already running');
  expect(onChecked).toHaveBeenCalledOnce();
});

it.each(['running', 'failed', 'passed'])('shows the %s result', result => {
  state.status = { ...state.status, result, held: result !== 'passed', detail: result + ' details' };
  const nodes = elements(PersonaCanary({ id: 'p' }));
  expect(nodes.some(n => n.props?.children === result + ' details')).toBe(true);
  expect(nodes.find(n => n.type === 'button').props.disabled).toBeUndefined();
});

it('posts only when requested and reports server errors', async () => {
  const fetcher = vi.fn(async () => ({ ok: true, json: async () => state.status }));
  vi.stubGlobal('fetch', fetcher);
  await requestCanary('a/b', 'POST');
  expect(fetcher).toHaveBeenCalledWith('/api/personas/a%2Fb/cli-check', { method: 'POST', signal: undefined });
  fetcher.mockResolvedValue({ ok: false, json: async () => ({ message: 'Already running' }) } as never);
  await expect(requestCanary('p', 'POST')).rejects.toThrow('Already running');
  vi.unstubAllGlobals();
});

it('names the brain the companion runs on', () => {
  state.status = { ...state.status, brain: 'Grok CLI' };
  const nodes = elements(PersonaCanary({ id: 'p' }));
  expect(nodes.some(n => n.props?.children === 'Brain: Grok CLI')).toBe(true);
});
