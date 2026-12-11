import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ snapshot: null as any, runtime: {} as Record<string, { state: string }> }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useEffect: () => {}, useRef: (value: unknown) => ({ current: value }),
  useState: (value: unknown) => [value === null ? state.snapshot : value, (next: unknown) => { if (value === null) state.snapshot = next; }],
}));
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
vi.mock('../store/runtime.ts', () => ({ useRuntime: (select: any) => select({ byId: state.runtime }) }));
import { PersonaAgentSection, loadAgentSection } from './PersonaAgentSection.tsx';
import { PersonaCanary } from '../pages/PersonaCanary.tsx';
import { renderToStaticMarkup } from 'react-dom/server';

const models = [{ model: 'test', displayName: 'Test', defaultReasoningEffort: 'high', supportedReasoningEfforts: [{ reasoningEffort: 'high' }, { reasoningEffort: 'ultra' }] }];
const FRESH = 'C:\\fnm\\node\\claude.CMD', STALE = 'C:\\Programs\\Claude\\claude.EXE';
const NEWEST = 'C:\\Programs\\OpenAI\\Codex\\bin\\codex.exe', OLDER = 'C:\\fnm\\node\\codex.CMD';
const cli = (id: string, over: object = {}) => ({ id, label: id, command: id, installed: true, launchable: true, version: `${id} 1.0.0`,
  resolvedPath: `/bin/${id}`, installs: [{ path: `/bin/${id}`, version: `${id} 1.0.0`, selected: true }], ...over });
function elements(node: any): any[] { return Array.isArray(node) ? node.flatMap(elements) : node && typeof node === 'object' ? [node, ...elements(node.props?.children)] : []; }
const text = (nodes: any[]) => JSON.stringify(nodes.map(n => n.props?.children));
const select = (nodes: any[], label: string) => nodes.find(n => n.props?.['aria-label'] === label);
const ownCli = { command: 'claude', args: [] as string[] };

beforeEach(() => { state.runtime = {}; state.snapshot = { installation: { detectedAt: 1, pathSource: 'shell', choice: null, clis: [
  cli('codex', { label: 'Codex CLI', version: 'codex-cli 0.175.0', resolvedPath: NEWEST,
    installs: [{ path: NEWEST, version: 'codex-cli 0.175.0', selected: true }] }),
  cli('claude', { label: 'Claude Code', version: '2.1.322 (Claude Code)', resolvedPath: FRESH,
    installs: [{ path: FRESH, version: '2.1.322 (Claude Code)', selected: true }, { path: STALE, version: '2.0.1 (Claude Code)', selected: false }] }),
  { id: 'grok', label: 'Grok CLI', command: 'grok', installed: false, launchable: false, version: null, resolvedPath: null, installs: [] },
] },
  catalog: { defaultConfig: { provider: 'codex', model: 'test', effort: 'high' }, providers: [
    { id: 'codex', label: 'Codex CLI', available: true, models }, { id: 'claude', label: 'Claude Code', available: true, models },
    { id: 'grok', label: 'Grok CLI', available: false, unavailableReason: 'Grok CLI was not found.', models: [] },
  ] } }; });
afterEach(() => vi.unstubAllGlobals());

// ── one check control ─────────────────────────────────────────────────────────
it.each(['running', 'stopped', 'unknown'])('the composed Agent tab has exactly ONE button, never disabled, when the persona is %s', runtime => {
  if (runtime !== 'unknown') state.runtime.host = { state: runtime };
  const html = renderToStaticMarkup(PersonaAgentSection({ value: undefined, onChange: vi.fn(), personaId: 'host', cli: ownCli }));
  const buttons = [...html.matchAll(/<button\b[^>]*>/g)];
  expect(buttons).toHaveLength(1);
  expect(/\sdisabled(?:=|[\s>])/.test(buttons[0]![0])).toBe(false);
  expect(html).toContain('Check installed CLIs');
  for (const gone of ['Refresh installed CLIs', 'Run self-check', 'Re-run self-check', 'Start the persona']) expect(html).not.toContain(gone);
});

it('the one control is the check itself, and its end refreshes the installed list in place', async () => {
  const nodes = elements(PersonaAgentSection({ value: undefined, onChange: vi.fn(), personaId: 'host', cli: ownCli }));
  expect(nodes.filter(n => n.type === 'button')).toHaveLength(0);
  const canary = nodes.filter(n => n.type === PersonaCanary);
  expect(canary).toHaveLength(1);
  expect(canary[0].props.id).toBe('host');
  expect('running' in canary[0].props).toBe(false);
  const old = state.snapshot;
  const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () => url.endsWith('/companion') ? { ...old.installation, detectedAt: 9 } : old.catalog }));
  vi.stubGlobal('fetch', fetcher);
  canary[0].props.onChecked();
  await vi.waitFor(() => expect(state.snapshot.installation.detectedAt).toBe(9));
  // The check already re-detected: the list is read, not detected a second time.
  expect(fetcher).toHaveBeenCalledWith('/api/cli/companion', { method: 'GET', signal: expect.anything() });
});

it('an unsaved persona still has one control: it detects the installed CLIs', async () => {
  const nodes = elements(PersonaAgentSection({ value: undefined, onChange: vi.fn(), cli: ownCli }));
  const buttons = nodes.filter(n => n.type === 'button');
  expect(buttons).toHaveLength(1);
  expect(buttons[0].props.children).toBe('Check installed CLIs');
  expect(buttons[0].props.disabled).toBeUndefined();
  expect(nodes.filter(n => n.type === PersonaCanary)).toHaveLength(0);
  const old = state.snapshot;
  const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () => url.endsWith('/companion') ? { ...old.installation, detectedAt: 7 } : old.catalog }));
  vi.stubGlobal('fetch', fetcher);
  buttons[0].props.onClick();
  await vi.waitFor(() => expect(state.snapshot.installation.detectedAt).toBe(7));
  expect(fetcher).toHaveBeenCalledWith('/api/cli/companion', { method: 'POST', signal: expect.anything() });
});

// ── every install, with its path and version; the user can choose another ────────
it('lists every install with its path and version, the PATH-first one marked and selected', () => {
  const nodes = elements(PersonaAgentSection({ value: undefined, onChange: vi.fn(), personaId: 'host', cli: ownCli }));
  const radios = nodes.filter(n => n.type === 'input' && n.props.type === 'radio' && n.props.name === 'install-claude');
  expect(radios.map(r => r.props.checked)).toEqual([true, false]);
  const all = text(nodes);
  expect(all).toContain(FRESH.replaceAll('\\', '\\\\')); expect(all).toContain('2.1.322 (Claude Code)');
  expect(all).toContain(STALE.replaceAll('\\', '\\\\')); expect(all).toContain('2.0.1 (Claude Code)');
  expect(all).toContain('first on your PATH');
  // A CLI the startup check did not find is not listed at all (2026-11-24).
  expect(all).not.toContain('Not found');
  // No version is ever a reason: nothing says update, too old or not launchable.
  expect(all).not.toMatch(/Not launchable|Update |or newer/);
});

it('choosing another install saves it and reloads the list', async () => {
  const old = state.snapshot;
  const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes('/companion') ? { ...old.installation, detectedAt: 5 } : old.catalog }));
  vi.stubGlobal('fetch', fetcher);
  const nodes = elements(PersonaAgentSection({ value: undefined, onChange: vi.fn(), personaId: 'host', cli: ownCli }));
  nodes.filter(n => n.type === 'input' && n.props.name === 'install-claude')[1].props.onChange();
  await vi.waitFor(() => expect(state.snapshot.installation.detectedAt).toBe(5));
  expect(fetcher).toHaveBeenCalledWith('/api/cli/companion/install', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ cli: 'claude', path: STALE }) }));
});

it('marks a chosen install whose folder left PATH: still selected, and said to be off PATH', () => {
  const claude = state.snapshot.installation.clis[1];
  claude.installs = [{ path: FRESH, version: '2.1.322 (Claude Code)', selected: false }, { path: STALE, version: '2.0.1 (Claude Code)', selected: true, onPath: false }];
  const nodes = elements(PersonaAgentSection({ value: undefined, onChange: vi.fn(), personaId: 'host', cli: ownCli }));
  expect(nodes.filter(n => n.type === 'input' && n.props.name === 'install-claude').map(r => r.props.checked)).toEqual([false, true]);
  expect(text(nodes)).toContain('no longer on your PATH, kept because you chose it');
});

it('Codex is ONE line, the newest copy with the version it reported: no radio, no pick, even if a list arrives', () => {
  state.snapshot.installation.clis[0].installs.push({ path: OLDER, version: 'codex-cli 0.172.0', selected: false });
  const nodes = elements(PersonaAgentSection({ value: undefined, onChange: vi.fn(), personaId: 'host', cli: ownCli }));
  expect(nodes.filter(n => n.type === 'input' && n.props.name === 'install-codex')).toHaveLength(0);
  const all = text(nodes);
  expect(all).toContain(NEWEST.replaceAll('\\', '\\\\')); expect(all).toContain('codex-cli 0.175.0');
  expect(all).toContain('the newest on this computer, used automatically');
  expect(all).not.toContain('codex-cli 0.172.0');
});

it('says so when the shell could not be asked for its PATH', () => {
  state.snapshot.installation.pathSource = 'daemon';
  expect(text(elements(PersonaAgentSection({ value: undefined, onChange: vi.fn(), cli: ownCli })))).toContain("app's own PATH");
});

// ── the Settings brain shows through ───────────────────────────────────────────
it('with a brain saved in Settings, "Use Settings brain" shows that provider, model and effort', () => {
  state.snapshot.installation.choice = { cli: 'claude', model: 'fable', effort: 'high' };
  const onChange = vi.fn();
  const nodes = elements(PersonaAgentSection({ value: undefined, onChange, personaId: 'host', cli: ownCli }));
  expect(select(nodes, 'Conversation provider').props.value).toBe('');
  for (const [label, value] of [['Conversation model', 'fable'], ['Conversation effort', 'high']]) {
    expect(select(nodes, label!).props.value).toBe(value);
    expect(select(nodes, label!).props.disabled).toBe(true);
    select(nodes, label!).props.onChange?.({ target: { value: 'test' } });
  }
  expect(text(nodes)).toContain('Settings provider: Claude Code');
  expect(onChange).not.toHaveBeenCalled();
});

it('with NOTHING saved in Settings it shows the brain the persona really runs, never "No Settings brain"', () => {
  // The live case: Settings → Brain highlights Claude, nothing was ever saved, the persona's own CLI is claude.
  const html = renderToStaticMarkup(PersonaAgentSection({ value: undefined, onChange: vi.fn(), personaId: 'host', cli: ownCli }));
  for (const gone of ['No Settings brain is selected', 'No Settings model selected', 'No Settings effort selected']) expect(html).not.toContain(gone);
  expect(html).toContain('Claude Code');
  expect(html).toContain('CLI default model');
  expect(html).toContain('CLI default effort');
  const nodes = elements(PersonaAgentSection({ value: undefined, onChange: vi.fn(), cli: { command: 'claude', args: ['--model', 'opus', '--effort', 'max'] } }));
  expect(select(nodes, 'Conversation model').props.value).toBe('opus');
  expect(select(nodes, 'Conversation effort').props.value).toBe('max');
});

it('names inherited CLI defaults instead of asking the user to choose an override', () => {
  state.snapshot.installation.choice = { cli: 'codex', model: null, effort: null };
  const all = text(elements(PersonaAgentSection({ value: undefined, onChange: vi.fn(), cli: ownCli })));
  expect(all).toContain('CLI default model');
  expect(all).toContain('CLI default effort');
  expect(all).not.toContain('The saved selection is not in the available model list.');
});

// ── the user chooses provider, model and effort from what was detected ────────────
it('offers only the detected CLIs as providers', () => {
  const nodes = elements(PersonaAgentSection({ value: undefined, onChange: vi.fn(), cli: ownCli }));
  const options = select(nodes, 'Conversation provider').props.children.flat(2).filter(Boolean).map((o: any) => o.props.value);
  expect(options).toEqual(['', 'codex', 'claude']);
});

it('the user picks a detected provider, then its model and effort', () => {
  const onChange = vi.fn();
  const inherit = elements(PersonaAgentSection({ value: undefined, onChange, cli: ownCli }));
  select(inherit, 'Conversation provider').props.onChange({ target: { value: 'codex' } });
  expect(onChange).toHaveBeenLastCalledWith({ provider: 'codex', model: 'test', effort: 'high' });
  select(inherit, 'Conversation provider').props.onChange({ target: { value: 'grok' } });
  expect(onChange).toHaveBeenCalledOnce();
  const own = elements(PersonaAgentSection({ value: { provider: 'codex', model: 'test', effort: 'high' }, onChange, cli: ownCli }));
  for (const label of ['Conversation provider', 'Conversation model', 'Conversation effort']) expect(select(own, label).props.disabled).toBe(false);
  select(own, 'Conversation effort').props.onChange({ target: { value: 'ultra' } });
  expect(onChange).toHaveBeenLastCalledWith({ provider: 'codex', model: 'test', effort: 'ultra' });
  select(own, 'Conversation effort').props.onChange({ target: { value: 'not-offered' } });
  expect(onChange).toHaveBeenCalledTimes(2);
});

it('keeps a saved selection that is no longer offered, unchanged and visible', () => {
  const onChange = vi.fn();
  const nodes = elements(PersonaAgentSection({ value: { provider: 'grok', model: 'retired', effort: 'max' }, onChange, cli: ownCli }));
  expect(select(nodes, 'Conversation provider').props.value).toBe('grok');
  expect(select(nodes, 'Conversation model').props.value).toBe('retired');
  expect(text(nodes)).toContain('The saved selection is not in the available model list.');
  expect(onChange).not.toHaveBeenCalled();
});

it('a detected CLI whose models could not be read is not offered (only installed, usable CLIs are)', () => {
  state.snapshot.catalog.providers[0].available = false;
  state.snapshot.catalog.providers[0].unavailableReason = 'No conversation models are available.';
  const option = elements(PersonaAgentSection({ value: undefined, onChange: vi.fn(), cli: ownCli })).find(n => n.type === 'option' && n.props.value === 'codex');
  expect(option).toBeUndefined();
});

it('reads the installed list and the catalog; a refresh re-detects', async () => {
  const next = { ...state.snapshot.installation, detectedAt: 2 };
  const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () => url.endsWith('/companion') ? next : state.snapshot.catalog }));
  vi.stubGlobal('fetch', fetcher);
  expect((await loadAgentSection(true)).installation).toEqual(next);
  expect(fetcher.mock.calls.map(c => c[0])).toEqual(['/api/cli/companion', '/api/cli/conversation']);
  expect(fetcher).toHaveBeenCalledWith('/api/cli/companion', { method: 'POST', signal: undefined });
});
