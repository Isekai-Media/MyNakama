/** Settings → Conversation: "Thinking out loud" is off unless it was turned on (no filler words, 2026-11-16). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ snapshot: null as any, save: vi.fn() }));
vi.mock('react', async (importOriginal) => ({ ...(await importOriginal<typeof import('react')>()), useState: (init: unknown) => [init, () => undefined] }));
vi.mock('../../../store/settings.ts', () => ({ useSettings: (pick: (s: any) => unknown) => pick({ snapshot: h.snapshot, save: h.save }) }));
import { ConversationPanel, SAVE_HEARD_LABEL } from './simplePanels.tsx';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const saveHeard = () => elements(ConversationPanel()).find((n) => n.props?.label === SAVE_HEARD_LABEL)!;
const thinking = () => elements(ConversationPanel()).find((n) => n.props?.label === 'Thinking out loud')!;

beforeEach(() => { h.save.mockReset(); });

describe('Thinking out loud', () => {
  it('reads OFF when the value is missing, or before the settings arrive', () => {
    h.snapshot = { settings: { conversation: { silenceMs: 3000 } } };
    expect(thinking().props.on).toBe(false);
    h.snapshot = { settings: {} };
    expect(thinking().props.on).toBe(false);
    h.snapshot = null;
    expect(thinking().props.on).toBe(false);
  });

  it('reads ON only when it was turned on, and the switch saves the choice', () => {
    h.snapshot = { settings: { conversation: { silenceMs: 3000, fillerAcks: true } } };
    expect(thinking().props.on).toBe(true);
    thinking().props.onChange(false);
    expect(h.save).toHaveBeenCalledWith({ conversation: { fillerAcks: false } });
  });
});

describe('Save everything heard: its own switch, unset the profile decides', () => {
  it('reads OFF on a fresh desktop, ON on a stream and on an undecided install, and a stored choice wins', () => {
    h.snapshot = { settings: { profile: 'desktop', conversation: {} } };
    expect(saveHeard().props.on).toBe(false);
    h.snapshot = { settings: { profile: 'streamer', conversation: {} } };
    expect(saveHeard().props.on).toBe(true);
    h.snapshot = { settings: { conversation: {} } };
    expect(saveHeard().props.on).toBe(true);
    h.snapshot = { settings: { profile: 'desktop', conversation: { saveHeard: true } } };
    expect(saveHeard().props.on).toBe(true);
    h.snapshot = { settings: { profile: 'streamer', conversation: { saveHeard: false } } };
    expect(saveHeard().props.on).toBe(false);
  });

  it('the switch saves conversation.saveHeard alone, never memory.save', () => {
    h.snapshot = { settings: { profile: 'desktop', conversation: {} } };
    saveHeard().props.onChange(true);
    expect(h.save).toHaveBeenCalledWith({ conversation: { saveHeard: true } });
  });
});
