import { expect, it, vi } from 'vitest';
let slot = 0;
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => [++slot === 6 ? { command: 'codex', label: 'Codex', transport: 'exec', args: ['-m', 'test'], held: true, detail: 'Checking two viewers.' } : initial, vi.fn()],
  useEffect: () => {}, useCallback: (fn: unknown) => fn, useRef: () => ({ current: null }),
}));
vi.mock('react-router-dom', () => ({ useParams: () => ({ id: 'host' }), Link: 'a' }));
vi.mock('../store/runtime.ts', () => ({ useRuntime: () => ({ state: 'running' }) }));
vi.mock('../store/lifecycle.ts', () => ({ useLifecycle: () => null }));
vi.mock('../components/Terminal.tsx', () => ({ Terminal: 'terminal' }));
vi.mock('../components/LifecyclePanel.tsx', () => ({ LifecyclePanel: 'lifecycle' }));
vi.mock('../components/RawOutputPane.tsx', () => ({ RawOutputPane: 'raw' }));
vi.mock('../components/TalkMic.tsx', () => ({ TalkMic: 'talk', TalkNotices: 'talk-notices', TalkWords: 'talk-words' }));
vi.mock('../components/voiceCli.ts', () => ({ useVoiceCli: () => null, terminalTarget: () => ({ ptyId: 'host' }) }));
vi.mock('../lib/daemon.ts', () => ({ daemonWsUrl: (path: string) => path }));
import { PersonaCli } from './PersonaCli.tsx';
function nodes(n: any): any[] { return Array.isArray(n) ? n.flatMap(nodes) : n && typeof n === 'object' ? [n, ...nodes(n.props?.children)] : []; }
it('uses the daemon runtime label and the one terminal view, as a viewer, without ineffective PTY controls', () => {
  slot = 0;
  const all = nodes(PersonaCli());
  expect(all.find(n => n.props.children === 'Codex (exec)')).toBeDefined();
  const term = all.find(n => n.type === 'terminal');
  expect(term.props.wsUrl).toBe('/api/pty/host');
  expect(term.props.viewer).toBe(true);
  expect(term.props.interactive).toBe(false);
  expect(all.find(n => n.props?.role === 'log')).toBeUndefined();
  expect(all.find(n => n.props.children === 'Redraw')).toBeUndefined();
  expect(all.find(n => n.type === 'raw')).toBeUndefined();
  expect(JSON.stringify(all.find(n => n.props.role === 'status')?.props.children)).toContain('Replies paused until the check passes.');
});
