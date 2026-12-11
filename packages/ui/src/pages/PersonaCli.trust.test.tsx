import { beforeEach, expect, it, vi } from 'vitest';
const harness = vi.hoisted(() => ({ runtime: { state: 'running', pid: 42, detail: undefined as string | undefined }, input: vi.fn() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => [initial, vi.fn()], useEffect: () => {},
  useCallback: (fn: unknown) => fn, useRef: () => ({ current: { sendInput: harness.input } }),
}));
vi.mock('react-router-dom', () => ({ useParams: () => ({ id: 'fixture' }), Link: 'a' }));
vi.mock('../store/runtime.ts', () => ({ useRuntime: () => harness.runtime }));
vi.mock('../store/lifecycle.ts', () => ({ useLifecycle: () => null }));
vi.mock('../components/Terminal.tsx', () => ({ Terminal: 'terminal' }));
vi.mock('../components/LifecyclePanel.tsx', () => ({ LifecyclePanel: 'lifecycle' }));
vi.mock('../components/RawOutputPane.tsx', () => ({ RawOutputPane: 'raw' }));
vi.mock('../lib/daemon.ts', () => ({ daemonWsUrl: (path: string) => path }));
import { PersonaCli } from './PersonaCli.tsx';
function elements(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
beforeEach(() => { harness.runtime = { state: 'running', pid: 42, detail: undefined }; harness.input.mockClear(); });
it('enables keyboard input automatically at workspace trust without sending a choice', () => {
  harness.runtime.detail = 'blocked: workspace_trust. Trust folder: C:\\Fixture\\CaseSensitive';
  const nodes = elements(PersonaCli());
  expect(nodes.find(n => n.type === 'terminal').props.interactive).toBe(true);
  expect(nodes.find(n => n.props.role === 'status').props.children).toContain(harness.runtime.detail);
  expect(harness.input).not.toHaveBeenCalled();
});
it.each(['stopped', 'error', 'spawning'])('does not enable input for %s even with stale trust detail', state => {
  harness.runtime = { state, pid: 42, detail: 'blocked: workspace_trust. stale' };
  expect(elements(PersonaCli()).find(n => n.type === 'terminal').props.interactive).toBe(false);
});
it('keeps ordinary ready terminals read-only by default', () => {
  expect(elements(PersonaCli()).find(n => n.type === 'terminal').props.interactive).toBe(false);
});
it('offers separate mouse key controls and sends only the key the human clicks', () => {
  harness.runtime.detail = 'blocked: workspace_trust. exact cwd';
  const nodes = elements(PersonaCli());
  for (const [label, key] of [['Up', '\x1b[A'], ['Down', '\x1b[B'], ['Enter', '\r']]) {
    const button = nodes.find(n => n.type === 'button' && n.props.children === label);
    expect(button).toBeDefined();
    button.props.onClick();
    expect(harness.input).toHaveBeenLastCalledWith(key);
  }
  expect(harness.input).toHaveBeenCalledTimes(3);
});
