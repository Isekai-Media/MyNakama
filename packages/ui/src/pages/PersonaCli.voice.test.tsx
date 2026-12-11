import { beforeEach, expect, it, vi } from 'vitest';
const harness = vi.hoisted(() => ({
  runtime: { state: 'running', pid: 42, detail: undefined as string | undefined },
  view: 'chat' as 'chat' | 'voice',
  voice: null as unknown,
  setView: vi.fn(),
}));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => [initial === 'chat' ? harness.view : initial, initial === 'chat' ? harness.setView : vi.fn()],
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
function elements(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (node.type === Tabs) return elements(Tabs(node.props));
  return [node, ...elements(node.props?.children)];
}
const voiceCli = { available: true, cliId: 'tovar.conversation', state: 'running', pid: 7, label: 'Conversation (mic)', mainLabel: 'Chat & alerts (main)' };
beforeEach(() => {
  harness.runtime = { state: 'running', pid: 42, detail: undefined };
  harness.view = 'chat'; harness.voice = voiceCli; harness.setView.mockClear();
});
// 2026-11-23 (F3): the mic is one icon button in the header, left of Start, Stop and Restart; no strip under it.
it('a running persona offers the microphone in the header, left of the run controls, and turning it on shows the voice CLI', () => {
  const nodes = elements(PersonaCli());
  const header = nodes.find(n => n.type === 'header');
  const inHeader = elements(header);
  const talk = inHeader.find(n => n.type === 'talk');
  expect(talk.props.personaId).toBe('tovar');
  expect(inHeader.indexOf(talk)).toBeLessThan(inHeader.findIndex(n => n.props?.children === 'Start'));
  expect(nodes.filter(n => n.type === 'talk')).toHaveLength(1);
  // What is left under the header says something only when there is something to say (TalkNotices draws nothing else).
  expect(nodes.indexOf(nodes.find(n => n.type === 'talk-notices'))).toBeGreaterThan(nodes.indexOf(header));
  talk.props.onTalking(true);
  expect(harness.setView).toHaveBeenCalledWith('voice');
});
it('the voice view is the conversation CLI, read-only even with Input on', () => {
  harness.view = 'voice';
  harness.runtime.detail = 'blocked: workspace_trust. x'; // the state that forces Input on for the main CLI
  const term = elements(PersonaCli()).find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/tovar.conversation');
  expect(term.props.reconnectKey).toBe('tovar.conversation-7-running');
  expect(term.props.interactive).toBe(false);
});
it('the chat view stays the main CLI, and the switch offers both', () => {
  const nodes = elements(PersonaCli());
  expect(nodes.find(n => n.type === 'terminal').props.wsUrl).toBe('/api/pty/tovar');
  const tabs = nodes.filter(n => n.props?.role === 'tab');
  expect(tabs.map(t => t.props.children)).toEqual(['Brain', 'Chat']); // the brain topology's role names, the Brain first
  tabs[0].props.onClick();
  expect(harness.setView).toHaveBeenCalledWith('voice');
});
it('a stopped persona keeps the microphone in its header and the Start button, with no voice CLI switch', () => {
  harness.runtime = { state: 'stopped', pid: 42, detail: undefined };
  const nodes = elements(PersonaCli());
  expect(nodes.find(n => n.type === 'talk').props.personaId).toBe('tovar');
  expect(nodes.filter(n => n.props?.role === 'tab')).toEqual([]);
});
