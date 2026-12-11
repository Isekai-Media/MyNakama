/** Settings → Privacy (brain topology S3, ruling 3): the chat guard is a fact, not a toggle. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ snapshot: { settings: { dataDir: 'C:/data', security: { chatCliSafeMode: false } } } as any, save: vi.fn() }));
vi.mock('../../../store/settings.ts', () => ({ useSettings: (pick: (s: any) => unknown) => pick({ snapshot: h.snapshot, save: h.save }) }));
import { CHAT_GUARD_LINE, PrivacyPanel } from './simplePanels.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}

it('has no switch for the chat guard, even when a stored setting says false, and states the guard instead', () => {
  const nodes = elements(PrivacyPanel());
  expect(nodes.some((n) => n.props?.label === 'Protect this computer from chat' || typeof n.props?.onChange === 'function')).toBe(false);
  expect(nodes.some((n) => n.props?.children === CHAT_GUARD_LINE)).toBe(true);
  expect(h.save).not.toHaveBeenCalled();
});
