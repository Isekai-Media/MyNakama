/**
 * Open CLI on a persona whose voice CLI runs in one real terminal of its own (a Codex persona's
 * conversation session). The page shows that terminal, first, at the terminal's own size, as a view that only
 * looks. A brain that says nothing about a voice terminal is shown exactly as before (Claude, Grok).
 */
import { beforeEach, expect, it, vi } from 'vitest';
const CODEX = { command: 'codex', label: 'Codex', transport: 'exec', args: ['-m', 'test'], voiceTerminal: { cols: 120, rows: 24 } };
const GROK = { command: 'grok', label: 'Grok', transport: 'exec', args: [] };
const CLAUDE = { command: 'claude', label: 'Claude', transport: 'pty', args: [] };
const harness = vi.hoisted(() => ({
  slot: 0, view: 'chat' as 'chat' | 'voice', picked: false, brain: null as unknown, voice: null as unknown,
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

// The tab row is the kit's `Tabs` (no hooks): the walker draws it, so its tabs are found as on the page.
function elements(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (node.type === Tabs) return elements(Tabs(node.props));
  return [node, ...elements(node.props?.children)];
}
const page = () => { harness.slot = 0; return elements(PersonaCli()); };
/** The seat's own CLI shown through the one terminal window, as a viewer fitted to the page (slice C). */
const execView = (nodes: any[], wsUrl: string) => { const t = nodes.find(n => n.type === 'terminal'); return t?.props.wsUrl === wsUrl && t.props.viewer === true && t.props.viewOf === undefined && t.props.interactive === false && !nodes.some(n => n.props?.role === 'log'); };
const voiceCli = { available: true, cliId: 'tovar.conversation', state: 'running', pid: 7, label: 'Conversation (mic)', mainLabel: 'Chat & alerts (main)' };
beforeEach(() => {
  Object.assign(harness, { view: 'chat', picked: false, brain: CODEX, voice: voiceCli, runtime: { state: 'running', pid: 42, detail: undefined } });
  harness.setView.mockClear(); harness.setPicked.mockClear();
});

it('RED: Open CLI on a Codex persona shows the real Codex CLI first: the conversation session\'s terminal, at its own size, as a view', () => {
  const nodes = page();
  const term = nodes.find(n => n.type === 'terminal');
  expect(term, 'a real terminal, not the text view').toBeDefined();
  expect(term.props.wsUrl).toBe('/api/pty/tovar.conversation');
  // 2026-11-22 ruling 1: fitted to the panel and its grid told to the daemon (applied between turns), not font-scaled.
  expect(term.props.viewOf).toBeUndefined();
  expect(term.props.viewer).toBe(true);
  expect(term.props.tellsSize).toBe(true);
  expect(term.props.interactive).toBe(false);
  expect(term.props.reconnectKey).toBe('tovar.conversation-7-running');
});

it('RED: the view has no way in on the page either: no Input switch, no Redraw, and input stays off whatever the page state', () => {
  harness.runtime.detail = 'blocked: workspace_trust. x'; // the state that forces Input on for a terminal the page owns
  const nodes = page();
  expect(nodes.find(n => n.type === 'terminal').props.interactive).toBe(false);
  expect(nodes.find(n => typeof n.props?.children === 'string' && n.props.children === 'Redraw')).toBeUndefined();
  expect(nodes.find(n => Array.isArray(n.props?.children) && n.props.children[0] === 'Input: ')).toBeUndefined();
  expect(nodes.filter(n => ['Up', 'Down', 'Enter'].includes(n.props?.children))).toEqual([]);
});

it('RED: the switch still offers the chat CLI, and choosing it is remembered: its own CLI comes back in the one terminal window and stays', () => {
  const tabs = page().filter(n => n.props?.role === 'tab');
  expect(tabs.map(t => t.props.children)).toEqual(['Brain', 'Chat']); // the brain topology's role names, the Brain first
  expect(tabs.map(t => t.props['aria-selected'])).toEqual([true, false]); // the voice CLI is what is shown
  tabs[1].props.onClick();
  expect(harness.setView).toHaveBeenCalledWith('chat');
  expect(harness.setPicked).toHaveBeenCalledWith(true);
  harness.picked = true; // chosen: chat
  const nodes = page();
  expect(execView(nodes, '/api/pty/tovar')).toBe(true);
  expect(nodes.filter(n => n.props?.role === 'tab').map(t => t.props['aria-selected'])).toEqual([false, true]);
});

it('RED: the voice tab says what it is: the real CLI, to look at only', () => {
  const voiceTab = page().filter(n => n.props?.role === 'tab')[0];
  expect(voiceTab.props.title).toMatch(/real Codex CLI/);
  expect(voiceTab.props.title).toMatch(/view only/i);
});

it('until the conversation CLI exists there is nothing to view: the chat CLI\'s own CLI in the one terminal window', () => {
  harness.voice = { available: false };
  const nodes = page();
  expect(execView(nodes, '/api/pty/tovar')).toBe(true);
});

it('Grok: no held session exists, so both CLIs go through the one terminal window as viewers, and the chat CLI comes first', () => {
  harness.brain = GROK;
  let nodes = page();
  expect(execView(nodes, '/api/pty/tovar')).toBe(true);
  harness.view = 'voice'; harness.picked = true;
  nodes = page();
  expect(execView(nodes, '/api/pty/tovar.conversation')).toBe(true);
});

// ── A Claude persona (the Claude conversation mode): its voice CLI is a held session too ────────────────
const CLAUDE_SESSION = { ...CLAUDE, voiceTerminal: { cols: 120, rows: 24 } };

it('Open CLI on a Claude persona shows the real Claude CLI first: the conversation session\'s terminal, at its own size, as a view', () => {
  harness.brain = CLAUDE_SESSION;
  const nodes = page();
  const term = nodes.find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/tovar.conversation');
  // 2026-11-22 ruling 1: fitted to the panel and its grid told to the daemon (applied between turns), not font-scaled.
  expect(term.props.viewOf).toBeUndefined();
  expect(term.props.viewer).toBe(true);
  expect(term.props.tellsSize).toBe(true);
  expect(term.props.interactive).toBe(false);
  expect(nodes.filter(n => n.props?.role === 'tab')[0].props.title).toMatch(/real Claude CLI.*view only/i);
  // RED: nothing beside the view offers a way in. A terminal brain's page has an Input switch and Redraw for its
  // chat CLI; neither belongs beside a view that only looks.
  expect(nodes.find(n => typeof n.props?.children === 'string' && n.props.children === 'Redraw')).toBeUndefined();
  expect(nodes.find(n => Array.isArray(n.props?.children) && n.props.children[0] === 'Input: ')).toBeUndefined();
});

it('on a Claude persona the Input switch and Redraw come back with the Chat CLI tab', () => {
  harness.brain = CLAUDE_SESSION;
  harness.view = 'chat'; harness.picked = true;
  const nodes = page();
  expect(nodes.find(n => typeof n.props?.children === 'string' && n.props.children === 'Redraw')).toBeDefined();
  expect(nodes.find(n => Array.isArray(n.props?.children) && n.props.children[0] === 'Input: ')).toBeDefined();
});

it('on a Claude persona the Chat CLI tab is still the chat CLI\'s own terminal, typed into when Input is on', () => {
  harness.brain = CLAUDE_SESSION;
  harness.view = 'chat'; harness.picked = true;
  harness.runtime.detail = 'blocked: workspace_trust. x'; // Input is forced on for the trust question
  const nodes = page();
  const term = nodes.find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/tovar');
  expect(term.props.viewOf).toBeUndefined();
  expect(term.props.interactive).toBe(true);
});

it('RED: while a Claude persona\'s chat CLI waits on the trust question, Open CLI shows that CLI and its keys, not the view-only voice CLI', () => {
  // Only the chat CLI's terminal can answer the question, and the conversation cannot start until it is answered.
  harness.brain = CLAUDE_SESSION;
  harness.runtime.detail = 'blocked: workspace_trust. Needs a one-time trust';
  const nodes = page();
  const term = nodes.find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/tovar');
  expect(term.props.viewOf).toBeUndefined();
  expect(term.props.interactive).toBe(true);
  expect(nodes.filter(n => ['Up', 'Down', 'Enter'].includes(n.props?.children)).map(n => n.props.children)).toEqual(['Up', 'Down', 'Enter']);
  expect(nodes.filter(n => n.props?.role === 'tab').map(t => t.props['aria-selected'])).toEqual([false, true]);
  // A choice still holds: the user may look at the voice CLI.
  harness.view = 'voice'; harness.picked = true;
  expect(page().find(n => n.type === 'terminal').props.wsUrl).toBe('/api/pty/tovar.conversation');
});

it('a terminal brain that reports no voice terminal is shown as before: the chat CLI\'s own terminal first; the voice CLI a viewer that fits the page', () => {
  // Was "Claude is unchanged". A Claude persona reports a voice terminal now; this is the page's
  // behaviour for a brain that reports none (a command Nakama does not manage, a daemon from before voice terminals).
  harness.brain = CLAUDE;
  let term = page().find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/tovar');
  expect(term.props.viewOf).toBeUndefined();
  harness.view = 'voice'; harness.picked = true;
  term = page().find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/tovar.conversation');
  expect(term.props.interactive).toBe(false);
  expect(term.props.viewOf).toBeUndefined();
});
