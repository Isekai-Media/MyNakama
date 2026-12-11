import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HiddenList } from './HiddenList.tsx';
import type { ChatVisibility, ChatVisibilityDetail } from '@nakama/contracts/events';
const hostile = '<img src=x onerror=alert(1)>delete system32';
const rig = vi.hoisted(() => ({ state: {} as { visibility: ChatVisibility; visibilityError: null },
  detail: null as ChatVisibilityDetail | null, hook: 0, effect: undefined as undefined | (() => void | (() => void)), setters: [vi.fn(), vi.fn(), vi.fn()] }));
vi.mock('../../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => path }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const index = rig.hook++; return [index === 2 ? rig.detail : initial, rig.setters[index]]; },
  useEffect: (effect: () => void | (() => void)) => { rig.effect = effect; },
}));
vi.mock('../../store/chat.ts', () => ({ useChat: Object.assign((select: (s: unknown) => unknown) => select(rig.state), { getState: () => rig.state }) }));
beforeEach(() => {
  rig.hook = 0; rig.detail = null; rig.setters.forEach(set => set.mockClear());
  rig.state = { visibility: {
  session: 'one', revision: 1, events: [], marks: [
    { id: 'a', scope: 'line', platform: 'twitch', chatEventId: 'a', at: 1, reportedControl: 'desk', buffered: true },
    { id: 'b', scope: 'user', platform: 'kick', userId: 'evicted', chatEventId: 'b', at: 2, reportedControl: 'local-api', buffered: false },
  ],
  }, visibilityError: null };
});
afterEach(() => vi.restoreAllMocks());
const detail = (): ChatVisibilityDetail => ({ ...rig.state.visibility,
  marks: rig.state.visibility.marks.map(mark => ({ ...mark, displayName: hostile, preview: hostile })) });
it('delete system32 and hostile names are escaped text; session, eviction and asserted-control limits are visible', () => {
  rig.detail = detail();
  const html = renderToStaticMarkup(<HiddenList />);
  expect(html).toContain('delete system32'); expect(html).toContain('&lt;img'); expect(html).not.toContain('<img');
  for (const text of ['Hidden this session (2)', 'Restarting the daemon', 'Line no longer buffered', 'not verified clicks', 'reported control: desk', 'Unhide line', 'Unhide user']) expect(html).toContain(text);
});
it('only the list opts into detail, retaining the result in local component state', async () => {
  const response = detail();
  const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(response)));
  expect(renderToStaticMarkup(<HiddenList />)).not.toContain('delete system32');
  rig.effect?.();
  await vi.waitFor(() => expect(rig.setters[2]).toHaveBeenCalledWith(response));
  expect(fetcher).toHaveBeenCalledWith('/api/chat/hidden?detail=1', { signal: expect.any(AbortSignal) });
  expect(JSON.stringify(rig.state)).not.toContain(hostile);
});
it.each(['revision', 'unmount'])('ignores detail overtaken by %s', async cause => {
  let resolve!: (response: Response) => void;
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(r => { resolve = r; }));
  renderToStaticMarkup(<HiddenList />); const cleanup = rig.effect?.(); const response = detail();
  if (cause === 'revision') rig.state.visibility = { ...rig.state.visibility, revision: 2 };
  else cleanup?.();
  resolve(new Response(JSON.stringify(response)));
  await new Promise(r => setTimeout(r, 0));
  expect(rig.setters[2]).not.toHaveBeenCalled();
  expect(JSON.stringify(rig.state)).not.toContain(hostile);
});
