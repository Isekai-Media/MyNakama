import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { DEFAULT_CHAT_OVERLAY } from '@nakama/contracts/settings';
const state = vi.hoisted(() => ({ draft: {} as any, slot: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useEffect: () => {}, useState: (initial: any) => {
  const slot = state.slot++;
  return [slot === 0 ? state.draft : initial, () => {}];
} }));
vi.mock('../api/settings.ts', () => ({ getSettings: vi.fn(), updateSettings: vi.fn() }));
import { ChatOverlaySettings } from './ChatOverlaySettings.tsx';
import { ChatOverlayControls } from './chatOverlayControls.tsx';
import { updateSettings } from '../api/settings.ts';
import { ChatWindowSection } from './chatWindow/ChatWindowSection.tsx';
function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
function page() { state.slot = 0; return elements(ChatOverlaySettings()); }
beforeEach(() => { state.draft = { ...DEFAULT_CHAT_OVERLAY }; });
describe('the chat overlay settings page', () => {
  it('fills its containing viewport without adding a screen height below the widget header', () => {
    expect(page()[0]!.props.className.split(' ')).toContain('min-h-full');
    expect(page()[0]!.props.className.split(' ')).not.toContain('min-h-screen');
  });
  it('shows the shared look form once, above the desk section, which is told the page has settled', () => {
    const nodes = page();
    const form = nodes.findIndex(n => n.type === ChatOverlayControls);
    const desk = nodes.findIndex(n => n.type === ChatWindowSection);
    expect(nodes.filter(n => n.type === ChatOverlayControls)).toHaveLength(1);
    expect(nodes[form]!.props.form.draft).toEqual(DEFAULT_CHAT_OVERLAY);
    expect(form).toBeGreaterThan(-1);
    expect(form).toBeLessThan(desk);
    expect(nodes[desk]!.props.ready).toBe(true);
  });
  it('links to the chat overlay itself, never the desk', () => {
    expect(page().filter(n => n.props?.to).map(n => n.props.to)).toEqual(['/overlay/chat']);
  });
  it('Enter in a field on the page saves again, through the shared form', () => {
    const form = page().find(n => n.type === ChatOverlayControls)!.props.form;
    const box = elements(ChatOverlayControls({ form })).find(n => n.props?.['data-part'] === 'chat-overlay-controls')!;
    vi.mocked(updateSettings).mockResolvedValue({ settings: { chatOverlay: DEFAULT_CHAT_OVERLAY } } as never);
    box.props.onKeyDown({ key: 'Enter', target: { tagName: 'INPUT', type: 'number' }, preventDefault: () => undefined });
    expect(updateSettings).toHaveBeenCalledWith({ chatOverlay: DEFAULT_CHAT_OVERLAY });
  });
});
