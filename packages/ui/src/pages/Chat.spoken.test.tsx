import { expect, it, vi } from 'vitest';
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => [initial, vi.fn()], useEffect: () => {}, useRef: () => ({ current: null }),
  useMemo: (fn: () => unknown) => fn(),
}));
vi.mock('../store/chat.ts', () => ({ useChat: (pick: (s: object) => unknown) => pick({ events: [], sb: 'connected', setAll: vi.fn(), setSbState: vi.fn() }) }));
vi.mock('../store/replies.ts', () => ({ useReplies: { getState: () => ({ setAll: vi.fn() }) } }));
vi.mock('../store/connection.ts', () => ({ useConnection: (pick: (s: object) => unknown) => pick({ health: null }) }));
import { ChatPanel } from './streamer/ChatPanel.tsx';
function elements(node: any): any[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
it('Chat keeps its desk doors and events without a duplicate spoken feed or heading', () => {
  const nodes = elements(ChatPanel());
  const spoken = nodes.findIndex(n => n.type === 'spoken');
  const events = nodes.findIndex(n => typeof n.props?.className === 'string' && n.props.className.includes('overflow-auto') && n.props.onScroll);
  expect(spoken).toBe(-1);
  expect(events).toBeGreaterThan(-1);
  expect(nodes.some(n => n.type === 'h1')).toBe(false);
  expect(nodes.some(n => n.type?.name === 'ChatDoors')).toBe(true);
});
