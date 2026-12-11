/**
 * Open CLI shows one tab per CLI the persona has ("nothing's hidden"), from the daemon's list of CLIs,
 * each under the contract's name for its role (brain topology S3: Chat, Brain, Data Scientist). A row that is none
 * of the three (the retired memory analyst) gets no tab. The Brain comes first; every other CLI is a helper, in a
 * group that folds after it (test round 2026-11-23, F4).
 */
import { beforeEach, expect, it, vi } from 'vitest';
const CODEX = { command: 'codex', label: 'Codex', transport: 'exec', args: ['-m', 'test'], voiceTerminal: { cols: 120, rows: 24 } };
const CLAUDE = { command: 'claude', label: 'Claude', transport: 'pty', args: [] };
const harness = vi.hoisted(() => ({
  slot: 0, view: 'chat' as string, picked: false, brain: null as unknown, voice: null as unknown,
  runtime: { state: 'running', pid: 42, detail: undefined as string | undefined },
  setView: vi.fn(), setPicked: vi.fn(), helpers: true, setHelpers: vi.fn(),
}));
// The page's states, in order: persona, busy, interactive, stats, view, brain, picked, the Helpers group open.
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const slot = ++harness.slot;
    if (slot === 5) return [harness.view, harness.setView];
    if (slot === 6) return [harness.brain, vi.fn()];
    if (slot === 7) return [harness.picked, harness.setPicked];
    if (slot === 8) return [harness.helpers, harness.setHelpers];
    return [initial, vi.fn()];
  },
  useEffect: () => {}, useCallback: (fn: unknown) => fn, useRef: () => ({ current: null }),
}));
vi.mock('react-router-dom', () => ({ useParams: () => ({ id: 'tovar' }), Link: 'a' }));
vi.mock('../store/runtime.ts', () => ({ useRuntime: () => harness.runtime }));
vi.mock('../store/lifecycle.ts', () => ({ useLifecycle: () => null }));
vi.mock('../components/Terminal.tsx', () => ({ Terminal: 'terminal' }));
vi.mock('../components/LifecyclePanel.tsx', () => ({ LifecyclePanel: 'lifecycle' }));
vi.mock('../components/RawOutputPane.tsx', () => ({ RawOutputPane: 'raw' }));
vi.mock('../components/TalkMic.tsx', () => ({ TalkMic: 'talk', TalkNotices: 'talk-notices', TalkWords: 'talk-words' }));
vi.mock('../components/voiceCli.ts', async original => ({ ...await original<typeof import('../components/voiceCli.ts')>(), useVoiceCli: () => harness.voice }));
vi.mock('../lib/daemon.ts', () => ({ daemonWsUrl: (path: string) => path }));
import { PersonaCli } from './PersonaCli.tsx';
import { Tabs } from '@nakama/kit';
import { personaClisFor } from '../components/voiceCli.ts';
import type { CliInfo } from '../api/avatar.ts';

// The tab row is the kit's `Tabs` (no hooks): the walker draws it, so its tabs are found as on the page.
function elements(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (node.type === Tabs) return elements(Tabs(node.props));
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => Array.isArray(node) ? node.map(text).join('') : node && typeof node === 'object' ? text(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '';
const page = () => { harness.slot = 0; return elements(PersonaCli()); };
const footer = (nodes: any[]) => text(nodes.find(n => n.type === 'footer'));
const tabs = () => page().filter(n => n.props?.role === 'tab');

const row = (over: Partial<CliInfo>): CliInfo => ({ personaId: 'tovar', cliId: 'tovar', role: 'main', label: 'Chat & alerts (main)', state: 'running', bytes: 0, ...over });
/** `/api/clis` as the daemon answers it: the main CLI, then every role in the pool's registry. */
const LIST: CliInfo[] = [
  row({ pid: 42 }),
  row({ cliId: 'tovar.conversation', role: 'conversation', label: 'Conversation (mic)', pid: 7 }),
  row({ cliId: 'tovar.data', role: 'data', label: 'Data Scientist', pid: 9 }),
  row({ cliId: 'tovar.analyst', role: 'analyst', label: 'Memory analyst', state: 'idle' }),
];
/** What the page's one poll hands it for this list. */
const polled = (clis: CliInfo[]) => personaClisFor(clis, 'tovar');

beforeEach(() => {
  Object.assign(harness, { view: 'chat', picked: false, helpers: true, brain: CLAUDE, voice: polled(LIST), runtime: { state: 'running', pid: 42, detail: undefined } });
  harness.setView.mockClear(); harness.setPicked.mockClear(); harness.setHelpers.mockClear();
});

it('every CLI role the persona has gets a tab under the contract name, the Brain first: Brain, Chat, Data Scientist; never the analyst', () => {
  expect(tabs().map(t => t.props.children)).toEqual(['Brain', 'Chat', 'Data Scientist']);
});

// 2026-11-23: "when users first load in here they just see the brain and that's all they really have to worry about".
it('with the Helpers group folded, the row shows the Brain and one button that names the group and how many it holds', () => {
  harness.helpers = false; harness.view = 'voice'; harness.picked = true;
  expect(tabs().map(t => t.props.children)).toEqual(['Brain']);
  const more = page().find(n => n.props?.['data-kit'] === 'tabs-more');
  expect(more.props['aria-expanded']).toBe(false);
  expect(text(more)).toBe('Helpers2');
  more.props.onClick();
  expect(harness.setHelpers).toHaveBeenCalledWith(true);
});

it('the open group sits after the Brain, and its button folds it again', () => {
  harness.view = 'voice'; harness.picked = true;
  const row = page().find(n => n.props?.role === 'tablist');
  expect(row.props.children.map((c: any) => c.props.role ?? c.props['data-kit'])).toEqual(['tab', 'tabs-more', 'tab', 'tab']);
  page().find(n => n.props?.['data-kit'] === 'tabs-more').props.onClick();
  expect(harness.setHelpers).toHaveBeenCalledWith(false);
});

it('a folded group never hides the CLI on screen: while a helper is shown, its tab shows', () => {
  harness.helpers = false; // and the chat CLI is what is shown
  expect(tabs().map(t => t.props.children)).toEqual(['Brain', 'Chat', 'Data Scientist']);
  expect(tabs().map(t => t.props['aria-selected'])).toEqual([false, true, false]);
});

it('a role that is none of the three gets no tab; pressing the Data Scientist tab shows its CLI', () => {
  harness.voice = polled([...LIST, row({ cliId: 'tovar.scout', role: 'scout', label: 'Scout', pid: 11 })]);
  const all = tabs();
  expect(all.map(t => t.props.children)).toEqual(['Brain', 'Chat', 'Data Scientist']);
  all[2].props.onClick();
  expect(harness.setView).toHaveBeenCalledWith('tovar.data');
  expect(harness.setPicked).toHaveBeenCalledWith(true);
  harness.view = 'tovar.data'; harness.picked = true;
  const term = page().find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/tovar.data');
  expect(tabs().map(t => t.props['aria-selected'])).toEqual([false, false, true]);
});

it('a role\'s tab is that role\'s own CLI, to look at only, whatever the page\'s Input state', () => {
  harness.view = 'tovar.data'; harness.picked = true;
  harness.runtime.detail = 'blocked: workspace_trust. x'; // the state that forces Input on for the main CLI
  const term = page().find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/tovar.data');
  expect(term.props.reconnectKey).toBe('tovar.data-9-running');
  expect(term.props.interactive).toBe(false);
  // It fits the page, and as a viewer it sends no resize: looking at a role never changes the size of its CLI.
  expect(term.props.viewOf).toBeUndefined();
  expect(term.props.viewer).toBe(true);
});

it('the voice tab of a terminal brain with no fixed size is a viewer too: it sends no resize', () => {
  harness.view = 'voice'; harness.picked = true;
  const term = page().find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/tovar.conversation');
  expect(term.props.viewer).toBe(true);
});

it('the chat tab is the page\'s own terminal: not a viewer, with its pid, size and bytes in the footer', () => {
  const nodes = page();
  expect(nodes.find(n => n.type === 'terminal').props.viewer).toBe(false);
  expect(footer(nodes)).toBe('pid 42  ·  dims 0×0  ·  bytes 0');
  expect(nodes.find(n => n.type === 'raw')).toBeDefined();
  expect(nodes.find(n => n.props?.children === 'Redraw')).toBeDefined();
  expect(text(nodes[0])).toContain('pid 42');
});

it('a role\'s tab states that role\'s own pid and nothing of the main CLI: no size, no bytes, no Redraw, no Input, no raw output', () => {
  harness.view = 'tovar.data'; harness.picked = true;
  const nodes = page();
  expect(footer(nodes)).toBe('pid 9');
  expect(text(nodes[0])).not.toContain('42');
  expect(nodes.find(n => n.type === 'raw')).toBeUndefined();
  expect(nodes.find(n => n.props?.children === 'Redraw')).toBeUndefined();
  expect(nodes.find(n => Array.isArray(n.props?.children) && n.props.children[0] === 'Input: ')).toBeUndefined();
});

it('the voice tab states the voice CLI\'s pid', () => {
  harness.view = 'voice'; harness.picked = true;
  const nodes = page();
  expect(footer(nodes)).toBe('pid 7');
  expect(text(nodes[0])).not.toContain('42');
});

it('a role that has never started states no pid', () => {
  harness.voice = polled(LIST.map(c => c.role === 'data' ? { ...c, state: 'idle', pid: undefined } : c));
  harness.view = 'tovar.data'; harness.picked = true;
  const nodes = page();
  expect(footer(nodes)).toBe('pid —');
  expect(text(nodes[0])).not.toContain('42');
});

// ── Slice C: one CLI window. A seat that answers turn by turn (exec transport) goes through the same terminal ──
it('on a brain that answers turn by turn, a role\'s tab is the same terminal window, as a viewer', () => {
  harness.brain = CODEX;
  harness.view = 'tovar.data'; harness.picked = true;
  const nodes = page();
  const term = nodes.find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/tovar.data');
  expect(term.props.viewer).toBe(true);
  expect(term.props.interactive).toBe(false);
  expect(nodes.find(n => n.props?.role === 'log')).toBeUndefined();
});

it('RED: an exec-transport chat seat renders through the terminal, a viewer that sends nothing, with its own pid', () => {
  harness.brain = { ...CODEX, voiceTerminal: undefined };
  harness.view = 'chat'; harness.picked = true;
  const nodes = page();
  const term = nodes.find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/tovar');
  expect(term.props.viewer).toBe(true);
  expect(term.props.interactive).toBe(false);
  expect(term.props.viewOf).toBeUndefined();
  // A new model (new args) is a new transcript: the window reconnects with it.
  expect(term.props.reconnectKey).toBe('tovar-42:["-m","test"]');
  expect(nodes.find(n => n.props?.role === 'log')).toBeUndefined();
  expect(footer(nodes)).toBe('pid 42');
  expect(nodes.find(n => n.props?.children === 'Redraw')).toBeUndefined();
  expect(nodes.find(n => n.type === 'raw')).toBeUndefined();
});

it('on an exec brain, the Data Scientist tab is its window, a viewer, with its pid; a fourth seat gets no tab', () => {
  harness.brain = { ...CODEX, voiceTerminal: undefined };
  harness.voice = polled([...LIST, row({ cliId: 'tovar.critic', role: 'critic', label: 'Stream critic', pid: 13 })]);
  expect(tabs().map(t => t.props.children)).toEqual(['Brain', 'Chat', 'Data Scientist']);
  harness.view = 'tovar.data'; harness.picked = true;
  const nodes = page();
  const term = nodes.find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/tovar.data');
  expect(term.props.viewer).toBe(true);
  expect(footer(nodes)).toBe('pid 9');
});

it('the tab labels are the contract\'s, whatever the daemon calls its rows (no "Chat & alerts (main)")', () => {
  harness.voice = polled(LIST.map(c => ({ ...c, label: `${c.label}*` })));
  expect(tabs().map(t => t.props.children)).toEqual(['Brain', 'Chat', 'Data Scientist']);
});

it('a role that has never started shows no terminal, only a plain line that says so', () => {
  harness.voice = polled(LIST.map(c => c.role === 'data' ? { ...c, state: 'idle', pid: undefined } : c));
  harness.view = 'tovar.data'; harness.picked = true;
  const nodes = page();
  expect(nodes.find(n => n.type === 'terminal')).toBeUndefined();
  const note = nodes.find(n => n.props?.role === 'status' && /not started/.test(text(n)));
  expect(text(note)).toBe('Data Scientist has not started yet. It starts with your companion, or the first time it is needed.');
});

it('only this persona\'s CLIs get a tab, and a tab whose CLI is gone falls back to the chat CLI', () => {
  harness.voice = polled([...LIST, row({ personaId: 'sable', cliId: 'sable.data', role: 'data', label: 'Data Scientist' })]);
  expect(tabs().map(t => t.props.children)).toEqual(['Brain', 'Chat', 'Data Scientist']);
  harness.view = 'sable.data'; harness.picked = true;
  expect(page().find(n => n.type === 'terminal').props.wsUrl).toBe('/api/pty/tovar');
  expect(tabs().map(t => t.props['aria-selected'])).toEqual([false, true, false]);
});

it('a list with no conversation role still shows the other roles\' tabs, as a plain row with no group', () => {
  harness.voice = polled(LIST.filter(c => c.role !== 'conversation'));
  harness.helpers = false;
  expect(tabs().map(t => t.props.children)).toEqual(['Chat', 'Data Scientist']);
  expect(page().find(n => n.props?.['data-kit'] === 'tabs-more')).toBeUndefined();
});

it('a stopped persona shows no tabs', () => {
  harness.runtime = { state: 'stopped', pid: 42, detail: undefined };
  expect(tabs()).toEqual([]);
});
