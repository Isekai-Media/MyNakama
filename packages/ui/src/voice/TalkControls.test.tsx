import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ snapshot: {} as any, start: vi.fn(), stop: vi.fn(), startPersona: vi.fn() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: (value: unknown) => [value, vi.fn()] }));
vi.mock('../components/voiceCli.ts', () => ({ useRendererState: () => ({ renderers: [{}] }), nobodyCanHear: () => false }));
vi.mock('../api/persona-runtime.ts', () => ({ startPersona: h.startPersona }));
vi.mock('./talkState.ts', () => ({ useTalk: Object.assign(() => h.snapshot, { getState: () => h.snapshot }), startTalk: h.start, stopTalk: h.stop }));
vi.mock('./micRule.tsx', async original => ({ ...await original<typeof import('./micRule.tsx')>(), useMicInstallBlock: () => null }));
vi.mock('../hooks/usePersonaNameMap.ts', () => ({ usePersonaNameMap: () => new Map() })); // ConversationTalk names its persona through the one name map
import { ConversationTalk } from '../components/ConversationTalk.tsx';
const nodes = (n: any): any[] => Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children)] : [];
const text = (n: any): string => typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : '';
beforeEach(() => {
  vi.clearAllMocks();
  h.snapshot = { micOn: false, starting: false, activityReady: true,
    voice: { mode: 'on', changing: false, error: null, replies: [] },
    gate: { personaId: 'proof', known: true, running: true, held: false },
    view: { state: 'off', heard: '', reply: '', turnMs: 0, error: null } };
});
it('both page controls show the same hot mic and stop the same owner, with no persona auto-start', () => {
  h.snapshot.micOn = true; h.snapshot.view.state = 'listening';
  for (const props of [{}, { personaId: 'proof' }]) {
    const view = ConversationTalk(props), button = nodes(view).find(n => n.type === 'button');
    expect(text(view)).toContain('Mic on'); expect(button.props['aria-pressed']).toBe(true);
    button.props.onClick();
  }
  expect(h.stop).toHaveBeenCalledTimes(2); expect(h.startPersona).not.toHaveBeenCalled();
});
it('a stopped persona offers an explicit Start while Talk is disabled; rendering never starts it', async () => {
  h.snapshot.gate.running = false;
  const view = ConversationTalk({}), buttons = nodes(view).filter(n => n.type === 'button');
  expect(buttons[0].props.disabled).toBe(true); expect(text(buttons[1])).toBe('Start proof');
  expect(h.startPersona).not.toHaveBeenCalled();
  await buttons[1].props.onClick(); expect(h.startPersona).toHaveBeenCalledWith('proof');
  expect(h.start).not.toHaveBeenCalled();
});
it.each(['held', 'unknown', 'other'])('%s cannot turn on Talk and does not expose an implicit Start', reason => {
  if (reason === 'held') h.snapshot.gate.held = true;
  if (reason === 'unknown') h.snapshot.gate.known = false;
  const view = ConversationTalk({ personaId: reason === 'other' ? 'another' : 'proof' });
  const buttons = nodes(view).filter(n => n.type === 'button');
  expect(buttons).toHaveLength(1); expect(buttons[0].props.disabled).toBe(true);
  expect(h.startPersona).not.toHaveBeenCalled();
});
