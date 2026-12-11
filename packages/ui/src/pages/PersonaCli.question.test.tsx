/**
 * The question buttons (ruling, 2026-12-01): while a Brain's CLI asks the user a question at start, the
 * CLI page opens on the Brain's tab, says the question in its own words, and offers exactly three buttons (Up, Down,
 * Enter). Each press goes through the Brain's own terminal by the key's name; the daemon takes it only while the
 * question is up. Nothing is pressed for the user, and no other key is offered.
 */
import { beforeEach, expect, it, vi } from 'vitest';
const CLAUDE = { command: 'claude', label: 'Claude', transport: 'pty', args: [], voiceTerminal: { cols: 120, rows: 24 } };
const harness = vi.hoisted(() => ({
  slot: 0, view: 'chat' as 'chat' | 'voice', picked: false, brain: null as unknown, voice: null as unknown,
  runtime: { state: 'running', pid: 42, detail: undefined as string | undefined },
  setView: vi.fn(), setPicked: vi.fn(), helpers: true, setHelpers: vi.fn(),
  term: { pressQuestionKey: vi.fn(), sendInput: vi.fn() },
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
  useEffect: () => {}, useCallback: (fn: unknown) => fn, useRef: () => ({ current: harness.term }),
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
import { BRAIN_QUESTION_HINT, BRAIN_QUESTION_SHOW, PersonaCli } from './PersonaCli.tsx';
import { Tabs } from '@nakama/kit';

function elements(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (node.type === Tabs) return elements(Tabs(node.props));
  return [node, ...elements(node.props?.children)];
}
const page = () => { harness.slot = 0; return elements(PersonaCli()); };
const WORDS = 'Claude is asking whether to trust a folder: C:\\Users\\x\\.nakama\\knowledge\\memories\\notebook.';
const brainRow = { available: true, cliId: 'tovar.conversation', state: 'spawning', pid: 7, label: 'Brain', mainLabel: 'Chat & alerts (main)' };
const buttons = (nodes: any[]) => nodes.filter(n => n.type === 'button' && ['Up', 'Down', 'Enter'].includes(n.props?.children));
const text = (nodes: any[]) => nodes.flatMap(n => (typeof n.props?.children === 'string' ? [n.props.children] : Array.isArray(n.props?.children) ? n.props.children.filter((c: unknown) => typeof c === 'string') : []));
beforeEach(() => {
  Object.assign(harness, { view: 'chat', picked: false, brain: CLAUDE, voice: { ...brainRow, question: { kind: 'folder', words: WORDS } }, runtime: { state: 'running', pid: 42, detail: undefined } });
  harness.term.pressQuestionKey.mockClear(); harness.term.sendInput.mockClear();
});

it('RED: the page opens on the Brain\'s tab, its own terminal, with the question in its own words and the three buttons', () => {
  const nodes = page();
  expect(nodes.filter(n => n.props?.role === 'tab').map(t => [t.props.children, t.props['aria-selected']])).toEqual([['Brain', true], ['Chat', false]]);
  const term = nodes.find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/tovar.conversation');
  expect(term.props.viewer).toBe(true);
  expect(term.props.interactive).toBe(false); // no typed key, ever
  const status = nodes.find(n => n.props?.['data-brain-question'] === 'folder');
  expect(status?.props.role).toBe('status');
  expect(text(nodes)).toContain(WORDS);
  expect(text(nodes)).toContain(BRAIN_QUESTION_HINT);
  expect(buttons(nodes).map(b => b.props.children)).toEqual(['Up', 'Down', 'Enter']);
});

it('RED: each button presses its key by name through the Brain\'s terminal; nothing is pressed until the user does', () => {
  const nodes = page();
  expect(harness.term.pressQuestionKey).not.toHaveBeenCalled();
  for (const b of buttons(nodes)) b.props.onClick();
  expect(harness.term.pressQuestionKey.mock.calls).toEqual([['up'], ['down'], ['enter']]);
  expect(harness.term.sendInput).not.toHaveBeenCalled();
});

it('RED: with the Chat tab chosen, the question still shows, with no key buttons, only the way to the Brain\'s CLI', () => {
  harness.view = 'chat'; harness.picked = true;
  const nodes = page();
  expect(text(nodes)).toContain(WORDS);
  expect(buttons(nodes)).toEqual([]);
  const show = nodes.find(n => n.type === 'button' && n.props.children === BRAIN_QUESTION_SHOW);
  show.props.onClick();
  expect(harness.setView).toHaveBeenCalledWith('voice');
  expect(harness.term.pressQuestionKey).not.toHaveBeenCalled();
});

it('with no question there are no buttons and no question line', () => {
  harness.voice = { ...brainRow, state: 'running' };
  const nodes = page();
  expect(buttons(nodes)).toEqual([]);
  expect(nodes.find(n => n.props?.['data-brain-question'])).toBeUndefined();
});
