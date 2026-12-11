/** The quiet-hours hub view must hand a say's `spoken` tag (persona + source) on to the real hub: the hub keys
 *  its `spoken.utterance` event on it (avatar/hub.ts speakPhrase: no birth.personaId, nothing published). The view
 *  is what the thought director speaks through (index.ts), so a dropped tag means no idle thought ever reaches the
 *  Chat page's Spoken section or carries a personaId. Found live on 30ce2a7: two spoken idle thoughts, 0 events. */
import { describe, expect, it, vi } from 'vitest';
import { quietHubView } from './quietHours.js';

describe('quietHubView spoken tag', () => {
  it('forwards the second argument of send unchanged, so a thought keeps its persona and source', () => {
    const hub = { connected: true, send: vi.fn(), broadcast: vi.fn() };
    const view = quietHubView(hub as never, () => false) as unknown as typeof hub;
    const say = { v: 1, cmd: 'say', text: 'a passing musing' } as never;
    (view.send as (c: unknown, s?: unknown) => void)(say, { personaId: 'sable', source: 'thought' });
    expect(hub.send).toHaveBeenCalledWith(say, { personaId: 'sable', source: 'thought' });
  });
});
