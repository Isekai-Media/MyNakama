import { afterEach, expect, it, vi } from 'vitest';
import { CliPool } from '../../avatar/cliPool.js';
import { ConversationService, SILENT_CLOSERS } from '../../avatar/conversation.js';
import { EventBus } from '../../core/eventBus.js';
import type { PersonaConfig } from '../../personas/types.js';
import type { DecoderBlock } from '../../personas/decoder.js';
import type { InputObservation } from './inject.js';

afterEach(() => vi.useRealTimers());

it.each(['reply', 'skip'] as const)('a decoded %s cannot settle or speak before exact receipt; mismatch is a visible failure', async kind => {
  vi.useFakeTimers();
  const started = Date.now();
  const listeners = new Set<(block: DecoderBlock) => void>();
  const lifecycle = vi.fn();
  let offset = 0;
  const receipt = { checkpoint: async () => 0,
    verify: async () => Date.now() - started < 2000 ? 'pending' as const : 'mismatch' as const };
  const mod = {
    id: 'dragon.conversation', state: 'running', bytesSeen: 0,
    readiness: { state: 'ready' as const },
    async start() {}, stop() {}, recordChatLifecycle: lifecycle,
    observeInput: (): InputObservation => ({ session: 1, offset, inputReady: true, readiness: { state: 'ready' }, receipt }),
    write(data: string) {
      offset++;
      if (data === '\r') for (const fn of listeners) fn({ kind, text: kind === 'reply' ? 'wrong answer' : '', closedAt: Date.now(), fallback: false });
    },
    onDecoderBlock(fn: (block: DecoderBlock) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
  const pool = new CliPool({ bus: new EventBus(), sessionsDir: 'unused', personasDir: 'unused', activePersona: () => ({ id: 'dragon' }) as PersonaConfig, createModule: () => mod });
  pool.registerRole({ role: 'conversation', label: 'conversation', replyWaitMs: 10000 });
  const speak = vi.fn();
  const svc = new ConversationService({ pool, speak, thinking: () => undefined, fillerAcks: () => true });
  try {
    const turn = svc.converse('the whole spoken question');
    await vi.advanceTimersByTimeAsync(2500);
    expect(await turn).toMatchObject({ ok: false, error: expect.stringContaining('persona_input_mismatch') });
    expect(speak).toHaveBeenCalledTimes(1); // the wrong decoded answer is never spoken: only the closing line is
    expect(speak.mock.calls[0]![0]).toBe(SILENT_CLOSERS.failed);
    expect(lifecycle).toHaveBeenCalledWith('reply_skipped', expect.stringContaining('persona_input_mismatch'), expect.objectContaining({ reason: 'inject_failed' }));
  } finally { pool.stopAll(); }
});
