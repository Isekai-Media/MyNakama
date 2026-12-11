import { beforeEach, expect, it, vi } from 'vitest';
const harness = vi.hoisted(() => ({ renderers: null as null | { renderers: { id: string; source: string; since: number }[] }, running: true }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => [initial, vi.fn()], useEffect: () => {}, useRef: () => ({ current: null }),
}));
vi.mock('./voiceCli.ts', async original => ({ ...await original<typeof import('./voiceCli.ts')>(), useRendererState: () => harness.renderers }));
vi.mock('../avatar/speech/stt.ts', () => ({ createSttProvider: vi.fn() }));
vi.mock('../voice/talkState.ts', () => ({ useTalk: () => ({ micOn: false, starting: false, activityReady: true, voice: { mode: 'on', changing: false, error: null, replies: [], library: true }, gate: { known: true, running: harness.running, held: false, personaId: 'tovar' }, view: { state: 'off', heard: '', reply: '', turnMs: 0, error: null } }), startTalk: vi.fn(), stopTalk: vi.fn() }));
const g2 = vi.hoisted(() => ({ block: null as null | { action: string; reason: string; to: string } }));
vi.mock('../voice/micRule.tsx', async original => ({ ...await original<typeof import('../voice/micRule.tsx')>(), useMicInstallBlock: () => g2.block }));
vi.mock('../hooks/usePersonaNameMap.ts', () => ({ usePersonaNameMap: () => new Map([['tovar', 'DragyBot']]) }));
import { ConversationTalk } from './ConversationTalk.tsx';
import { VOICE_NOT_INSTALLED_REASON } from '@nakama/contracts/voice';
import { InstallVoiceLink, MIC_INSTALL_BLOCK } from '../voice/micRule.tsx';
function elements(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');
const voice = { available: true as const, cliId: 'tovar.conversation', state: 'running', pid: 7, label: 'Conversation (mic)' };
const notice = (nodes: any[]) => nodes.find(n => n.props?.['data-notice'] === 'nobody-hears');
const talkButton = (nodes: any[]) => nodes.find(n => n.type === 'button');
beforeEach(() => { harness.renderers = null; harness.running = true; g2.block = null; });
it('with no studio and no OBS page open, the bar says plainly that nobody can hear the dragon', () => {
  harness.renderers = { renderers: [] };
  const nodes = elements(ConversationTalk({ voice }));
  expect(text(notice(nodes))).toMatch(/Nobody can hear the dragon.*Listen.*OBS scene/);
  expect(talkButton(nodes).props.disabled).toBeFalsy(); // a notice, not a block
});
it('the notice clears as soon as a renderer connects', () => {
  harness.renderers = { renderers: [{ id: 'r1', source: 'overlay', since: 1 }] };
  const nodes = elements(ConversationTalk({ voice }));
  expect(notice(nodes)).toBeUndefined();
  expect(talkButton(nodes).props.disabled).toBeFalsy();
});
it('says nothing before the daemon has answered', () => {
  expect(notice(elements(ConversationTalk({ voice })))).toBeUndefined();
});

it('G2: without the voice engine the Studio’s Talk cannot be pressed, says why, and offers Install voice engine', () => {
  g2.block = MIC_INSTALL_BLOCK;
  const nodes = elements(ConversationTalk({ voice }));
  expect(talkButton(nodes).props.disabled).toBe(true);
  expect(text(nodes)).toContain(VOICE_NOT_INSTALLED_REASON);
  expect(nodes.filter(n => n.type === InstallVoiceLink)).toHaveLength(1);
  g2.block = null;
  const free = elements(ConversationTalk({ voice }));
  expect(talkButton(free).props.disabled).toBeFalsy();
  expect(free.some(n => n.type === InstallVoiceLink)).toBe(false);
});

it('a renamed persona is named by the name it was given, never its id: in the status line and on its Start', () => {
  const on = text(elements(ConversationTalk({ voice })));
  expect(on).toContain('Mic off · DragyBot');
  expect(on).not.toContain('tovar');
  harness.running = false;
  const off = elements(ConversationTalk({ voice }));
  expect(text(off)).toContain('Start DragyBot');
  expect(text(off)).not.toContain('tovar');
});
