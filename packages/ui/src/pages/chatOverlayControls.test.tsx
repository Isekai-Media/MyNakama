import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { Btn, Segmented, Select, TextField, Toggle } from '@nakama/kit';
import { DEFAULT_CHAT_OVERLAY } from '@nakama/contracts/settings';
const state = vi.hoisted(() => ({ draft: {} as any, writes: [] as any[], slot: 0 }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useEffect: () => {}, useState: (initial: any) => {
  const slot = state.slot++;
  return [slot === 0 ? state.draft : initial, (value: any) => { if (slot === 0) state.draft = value; }];
} }));
vi.mock('../api/settings.ts', () => ({ getSettings: vi.fn(), updateSettings: vi.fn(async patch => {
  state.writes.push(patch); return { settings: { chatOverlay: patch.chatOverlay } };
}) }));
import { ChatOverlayControls, SAVE_NOTE, saveOnEnter, useChatOverlayForm } from './chatOverlayControls.tsx';
function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children), ...elements(node.props?.control)];
}
function controls() { state.slot = 0; return elements(ChatOverlayControls({ form: useChatOverlayForm() })); }
const byLabel = (nodes: ReactElement<any>[], type: unknown, label: string) => nodes.find(n => n.type === type && n.props.label === label)!;
beforeEach(() => { state.draft = { ...DEFAULT_CHAT_OVERLAY }; state.writes = []; });

describe('the chat overlay look, one form for the Overlays area and the settings page', () => {
  it('shows the size and look presets as two rows and saves a preset in one press', async () => {
    const nodes = controls();
    expect(nodes.filter(n => n.type === Segmented).map(n => n.props.label)).toEqual(['Size', 'Look']);
    byLabel(nodes, Segmented, 'Size').props.onPick('big');
    await vi.waitFor(() => expect(state.writes).toHaveLength(1));
    expect(state.writes[0].chatOverlay).toMatchObject({ sizePreset: 'big', lookPreset: 'glass', fontSize: 52, lines: 6, nameWeight: 800 });
  });

  it('changes only the edited field, marks its row custom, and saves it with the button', async () => {
    byLabel(controls(), TextField, 'Edge feather (pixels)').props.onChange('42');
    expect(state.draft).toEqual({ ...DEFAULT_CHAT_OVERLAY, feather: 42, lookPreset: 'custom' });
    const nodes = controls();
    expect(nodes.filter(n => n.type === Segmented).map(n => [n.props.label, n.props.value])).toEqual([['Size', 'medium'], ['Look (custom)', null]]);
    expect(state.writes).toHaveLength(0);
    nodes.find(n => n.type === Btn && n.props.children === 'Save settings')!.props.onClick();
    await vi.waitFor(() => expect(state.writes[0].chatOverlay.feather).toBe(42));
  });

  it('keeps the last number while the box holds none', () => {
    const field = byLabel(controls(), TextField, 'Font size (pixels)');
    expect(field.props).toMatchObject({ type: 'number', min: 10, max: 96, value: '38' });
    field.props.onChange('');
    field.props.onChange('abc');
    expect(state.draft).toEqual(DEFAULT_CHAT_OVERLAY);
  });

  it('holds hold and fade still in Keep mode, and the mode and the switches edit the draft', () => {
    let nodes = controls();
    expect(byLabel(nodes, TextField, 'Hold (seconds)').props.disabled).toBe(true);
    byLabel(nodes, Select, 'Mode').props.onChange('fade');
    expect(state.draft.mode).toBe('fade');
    nodes = controls();
    expect(byLabel(nodes, TextField, 'Hold (seconds)').props.disabled).toBe(false);
    byLabel(nodes, Toggle, 'Show platform marks').props.onChange(false);
    expect(state.draft.showPlatform).toBe(false);
    byLabel(controls(), Toggle, 'Fade older lines toward the top').props.onChange(false);
    expect(state.draft.fadeByAge).toBe(false);
  });

  it('Enter in a typed box saves the draft again; Enter on a button, a list or a switch keeps its own meaning', async () => {
    byLabel(controls(), TextField, 'Font size (pixels)').props.onChange('60');
    const box = controls().find(n => n.props?.['data-part'] === 'chat-overlay-controls')!;
    const key = (target: unknown, k = 'Enter', composing = false) => {
      const e = { key: k, target, nativeEvent: { isComposing: composing }, preventDefault: vi.fn() };
      box.props.onKeyDown(e);
      return e.preventDefault.mock.calls.length;
    };
    expect(key({ tagName: 'BUTTON' })).toBe(0);
    expect(key({ tagName: 'SELECT' })).toBe(0);
    expect(key({ tagName: 'INPUT', type: 'checkbox' })).toBe(0);
    expect(key({ tagName: 'INPUT', type: 'number' }, 'Tab')).toBe(0);
    expect(key({ tagName: 'INPUT', type: 'number' }, 'Enter', true)).toBe(0);
    expect(state.writes).toHaveLength(0);
    expect(key({ tagName: 'INPUT', type: 'number' })).toBe(1);
    await vi.waitFor(() => expect(state.writes).toHaveLength(1));
    expect(state.writes[0].chatOverlay.fontSize).toBe(60);
    const save = vi.fn();
    saveOnEnter(save)({ key: 'Enter', target: { tagName: 'INPUT', type: 'text' }, preventDefault: () => undefined });
    expect(save).toHaveBeenCalledOnce();
  });

  it('says plainly that a typed value shows in the preview and OBS after Save, and Save stays a button', () => {
    const nodes = controls();
    expect(nodes.find(n => n.props?.['data-part'] === 'chat-overlay-save-note')!.props.children).toBe(SAVE_NOTE);
    expect(SAVE_NOTE).toMatch(/preview and in OBS once saved/);
    expect(nodes.filter(n => n.type === Btn && n.props.children === 'Save settings')).toHaveLength(1);
  });
});
