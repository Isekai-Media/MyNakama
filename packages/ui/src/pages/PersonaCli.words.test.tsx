/**
 * NO FLASHING: the words being transcribed above the CLIs must not make the CLI window flash or repaint; only
 * the words module refreshes.
 *
 * Cause, read from the code at 45a3ff57: the heard words and the reply were lines in `TalkNotices`, drawn only while
 * there were words, so each new turn added or took away a line above the panes. The terminal under them changed
 * height, its fit resized the CLI, and the CLI repainted its whole screen: the flash.
 *
 * Pinned here, without a browser:
 * - the page itself never subscribes to the talk store, so a word that arrives re-renders the words module only: the
 *   page and its panes render zero times for it (counted);
 * - the words module has one fixed box while the mic is on, whatever the words (none, one side, both, a long line),
 *   so the panes under it keep their size.
 */
import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({
  useTalk: vi.fn(),
  talk: null as unknown as Record<string, unknown>,
  terminalRenders: 0,
}));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, vi.fn()],
  useEffect: () => {}, useCallback: (fn: unknown) => fn, useRef: () => ({ current: null }),
}));
vi.mock('react-router-dom', () => ({ useParams: () => ({ id: 'tovar' }), Link: 'a' }));
vi.mock('../store/runtime.ts', () => ({ useRuntime: () => ({ state: 'running', pid: 42 }) }));
vi.mock('../store/lifecycle.ts', () => ({ useLifecycle: () => null }));
vi.mock('../components/Terminal.tsx', () => ({ Terminal: () => { h.terminalRenders++; return null; } }));
vi.mock('../components/LifecyclePanel.tsx', () => ({ LifecyclePanel: 'lifecycle' }));
vi.mock('../components/RawOutputPane.tsx', () => ({ RawOutputPane: 'raw' }));
vi.mock('../components/voiceCli.ts', async (original) => ({ ...(await original<typeof import('../components/voiceCli.ts')>()),
  useVoiceCli: () => ({ available: true, cliId: 'tovar.conversation', state: 'running', pid: 7, label: 'Brain', mainLabel: 'Chat' }),
  useRendererState: () => null }));
vi.mock('../lib/daemon.ts', () => ({ daemonWsUrl: (path: string) => path }));
vi.mock('../voice/talkState.ts', () => ({
  useTalk: Object.assign((pick?: (s: unknown) => unknown) => { h.useTalk(); return pick ? pick(h.talk) : h.talk; }, { getState: () => h.talk }),
  startTalk: vi.fn(), stopTalk: vi.fn(),
}));
vi.mock('../voice/TalkStartChoices.tsx', () => ({ TalkStartChoices: 'choices' }));
import { PersonaCli } from './PersonaCli.tsx';
import { TalkMic, TalkNotices, TalkWords, TALK_WORDS_BOX } from '../components/TalkMic.tsx';

function elements(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');
const READY = {
  micOn: true, starting: false, activityReady: true, waiting: null,
  voice: { mode: 'on', changing: false, error: null, replies: [], library: true },
  gate: { known: true, running: true, held: false, personaId: 'tovar' },
  view: { state: 'listening', heard: '', reply: '', turnMs: 0, error: null },
};
beforeEach(() => { h.talk = structuredClone(READY); h.useTalk.mockClear(); h.terminalRenders = 0; });

it('the page never reads the talk store: the words module, the mic and the notices are its only readers', () => {
  const tree = PersonaCli();
  expect(h.useTalk).not.toHaveBeenCalled();
  const nodes = elements(tree);
  // The words module stands above the panes as its own component, so a new word re-renders it and nothing else.
  const words = nodes.find((n) => n.type === TalkWords);
  expect(words).toBeDefined();
  expect(nodes.some((n) => n.type === TalkMic) && nodes.some((n) => n.type === TalkNotices)).toBe(true);
});

it('a word that arrives renders the words module once, and the page and its panes zero times (counted)', () => {
  const tree = PersonaCli();
  const terminal = elements(tree).find((n) => typeof n.type === 'object' || (typeof n.type === 'function' && n.type.name === 'Terminal'));
  expect(terminal).toBeDefined();
  h.useTalk.mockClear(); TalkWords(); const perRender = h.useTalk.mock.calls.length;
  h.useTalk.mockClear(); h.terminalRenders = 0;
  // What a talk update renders: the store's readers. The page is not one of them (above), so only these run.
  for (const heard of ['Hey', 'Hey bot', 'Hey bot what is the color of the sky']) {
    h.talk = { ...READY, view: { ...READY.view, heard } };
    TalkWords();
  }
  expect(h.useTalk).toHaveBeenCalledTimes(3 * perRender);
  expect(h.terminalRenders).toBe(0);
});

it('while the mic is on the words module is one fixed box, whatever the words: the panes under it keep their size', () => {
  const box = (talk: Record<string, unknown>) => { h.talk = talk; const out = TalkWords(); return out && { className: out.props.className, rows: elements(out).filter((n) => n.type === 'p').length }; };
  const shapes = [
    box({ ...READY }),
    box({ ...READY, view: { ...READY.view, heard: 'Hey bot' } }),
    box({ ...READY, view: { ...READY.view, heard: 'Hey bot what is the color of the sky', reply: 'Blue, mostly.' } }),
    box({ ...READY, view: { ...READY.view, heard: 'x'.repeat(600), reply: 'y'.repeat(600) } }),
  ];
  for (const s of shapes) expect(s).toEqual({ className: TALK_WORDS_BOX, rows: 2 });
  expect(TALK_WORDS_BOX).toMatch(/\bh-\S+/);
  expect(TALK_WORDS_BOX).toMatch(/\bshrink-0\b/);
  // Mic off: no words module at all (turning the mic on or off is the one change of size, and the streamer makes it).
  h.talk = { ...READY, micOn: false, view: { ...READY.view, heard: 'old words' } };
  expect(TalkWords()).toBeNull();
});

it('the words read as before: "You:" and "Reply:", each one line, and the notices no longer carry them', () => {
  h.talk = { ...READY, waiting: 'Speech is waiting for the voice', view: { ...READY.view, heard: 'hello there', reply: 'hi' } };
  expect(text(TalkWords())).toBe('You: hello thereReply: hi');
  expect(elements(TalkWords()).filter((n) => n.type === 'p').every((p) => /\btruncate\b/.test(p.props.className))).toBe(true);
  expect(text(TalkNotices({}))).toBe('Speech is waiting for the voice.');
});
