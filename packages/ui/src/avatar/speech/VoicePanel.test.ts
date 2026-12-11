/** The Studio's voice panel previews the persona's saved voice and changes nothing (the persona owns its
 *  voice). The one dropdown is the persona editor's (components/VoicePicker.test.tsx, pages/PersonaEditor.voice.test.tsx). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

/** Positional state, in the panel's own order; index 1 is the catalog it read. */
const CATALOG_STATE = 1;
const h = vi.hoisted(() => ({ seed: {} as Record<number, unknown>, calls: 0 }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => {
    const index = h.calls++;
    return [index in h.seed ? h.seed[index] : typeof init === 'function' ? (init as () => unknown)() : init, vi.fn()];
  },
  useEffect: () => undefined,
}));
vi.mock('react-router-dom', () => ({ Link: 'a' }));
vi.mock('../../components/ConversationTalk.tsx', () => ({ ConversationTalk: () => null }));
import { VoicePanel, savedVoice } from './VoicePanel.tsx';
import { VoicePicker } from '../../components/VoicePicker.tsx';

const catalog = [{ id: 'azelma', label: 'Azelma', custom: false }, { id: 'voice_owner', label: 'Owner', custom: true }];
function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const text = (n: any): string => typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : '';
const panel = (voiceId?: string) => elements(VoicePanel({
  persona: { id: 'tovar', avatar: { voice: voiceId === undefined ? undefined : { enabled: true, provider: 'local', voiceId } } as never },
  fire: vi.fn(),
}));

beforeEach(() => { h.seed = { [CATALOG_STATE]: catalog }; h.calls = 0; });

describe('the Studio voice panel', () => {
  it('has no voice dropdown, no dial, no effect select and no Save: it cannot change the voice', () => {
    const nodes = panel('voice_owner');
    expect(nodes.some((n) => n.type === VoicePicker)).toBe(false);
    expect(nodes.some((n) => n.type === 'select')).toBe(false);
    expect(nodes.some((n) => n.type === 'input' && n.props.type === 'range')).toBe(false);
    expect(nodes.some((n) => n.type === 'button' && /Save|Reset/.test(text(n)))).toBe(false);
  });
  it('names the persona’s saved voice by its library label, and the default when none is stored', () => {
    expect(text(panel('voice_owner'))).toContain('Owner · Pocket TTS');
    h.calls = 0;
    expect(text(panel(undefined))).toContain('Azelma · Pocket TTS');
  });
  it('says so plainly when the saved voice is gone from the library', () => {
    const line = panel('af_heart').find((n) => n.props?.role === 'status')!;
    expect(text(line)).toContain('“af_heart” is no longer in the Voice Library');
  });
  it('links to the persona editor’s Voice section', () => {
    const link = panel('voice_owner').find((n) => n.type === 'a')!;
    expect(text(link)).toBe('Change the voice in the persona’s settings');
    expect(link.props.to).toBe('/personas/tovar?tab=voice');
  });
  it('the saved voice the previews use keeps the stored dials and effect', () => {
    expect(savedVoice({ enabled: true, provider: 'local', voiceId: 'voice_owner', rate: 1.2, volume: 0.5, fx: 'radio' }))
      .toEqual({ provider: 'local', voiceId: 'voice_owner', rate: 1.2, pitch: 1, volume: 0.5, fx: 'radio' });
  });
});
