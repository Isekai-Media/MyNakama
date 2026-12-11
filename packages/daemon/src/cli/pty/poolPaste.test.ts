import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliPool } from '../../avatar/cliPool.js';
import { EventBus } from '../../core/eventBus.js';
import type { PersonaConfig } from '../../personas/types.js';
import type { DecoderBlock } from '../../personas/decoder.js';
import { cliReadiness } from './readiness.js';

afterEach(() => vi.useRealTimers());

describe('shared injection with a reflected pool prompt', () => {
  it.each([false, true])('submits its own echo, never a review-held paste (review: %s)', async review => {
    vi.useFakeTimers();
    let screen = '────────\n❯ \n────────';
    const writes: string[] = [];
    const listeners = new Set<(block: DecoderBlock) => void>();
    const mod = {
      id: 'cohost.conversation', state: 'running', bytesSeen: 0,
      get readiness() { return cliReadiness(screen); },
      async start() {}, stop() {},
      write(data: string) {
        writes.push(data);
        if (data === '\r') {
          listeners.forEach(fn => fn({ kind: 'reply', text: 'hello', closedAt: Date.now(), fallback: false }));
        } else {
          screen = `────────\n❯ ${data}\n────────${review ? '\nreview and press Enter to send' : ''}`;
        }
      },
      onDecoderBlock(fn: (block: DecoderBlock) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    };
    const pool = new CliPool({
      bus: new EventBus(), sessionsDir: 'unused', personasDir: 'unused',
      activePersona: () => ({ id: 'cohost' }) as PersonaConfig,
      createModule: () => mod,
    });
    pool.registerRole({ role: 'conversation', label: 'Conversation', replyWaitMs: 1000, bootDelayMs: 0 });
    const turn = pool.submit('conversation', 'hello\nworld');
    await vi.advanceTimersByTimeAsync(1000);
    const result = await turn;
    expect(writes).toEqual(review ? ['\x1b[200~hello\nworld\x1b[201~'] : ['\x1b[200~hello\nworld\x1b[201~', '\r']);
    expect(result.ok).toBe(!review);
    pool.stopAll();
  });
});
