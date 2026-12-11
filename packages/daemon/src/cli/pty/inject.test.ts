import { describe, expect, it, vi } from 'vitest';
import { formatChatPrompt, formatCommandPrompt, injectPrompt } from './inject.js';
import { logger } from '../../core/logger.js';

it.each(['match', 'mismatch'] as const)('logs success only for a matched spoken-turn receipt: %s', async result => {
  const log = vi.spyOn(logger, 'info').mockImplementation(() => {});
  const target = { id: 'dragon.conversation', write: vi.fn(), observeInput: () => ({
    session: 1, offset: 1, inputReady: true, readiness: { state: 'ready' as const },
    receipt: { checkpoint: async () => 0, verify: async () => result },
  }) };
  try {
    const submitted = injectPrompt(target, 'complete spoken prompt', { delayMs: 0 });
    if (result === 'match') {
      await submitted;
      expect(log).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledWith(
        { personaId: 'dragon.conversation', textLen: 22 }, 'pty submit confirmed by exact input receipt');
    } else {
      await expect(submitted).rejects.toThrow('persona_input_mismatch');
      expect(log).not.toHaveBeenCalled();
    }
  } finally { log.mockRestore(); }
});

// No user name on stream: a terminal module learns of a new turn only here, at a CONFIRMED submit.
describe('the confirmed submit is told back to the session it was written to', () => {
  const targetWith = (receipt?: { checkpoint: () => Promise<number>; verify: () => Promise<'match' | 'mismatch'> }) => {
    const confirmSubmit = vi.fn();
    const target = { id: 'dragon.chat', write: vi.fn(), observeInput: () => ({
      session: 1, offset: 1, inputReady: true, readiness: { state: 'ready' as const }, confirmSubmit,
      ...(receipt ? { receipt } : {}),
    }) };
    return { target, confirmSubmit };
  };

  it('an exact input receipt confirms it once', async () => {
    const { target, confirmSubmit } = targetWith({ checkpoint: async () => 0, verify: async () => 'match' });
    await injectPrompt(target, 'a chat line', { delayMs: 0 });
    expect(confirmSubmit).toHaveBeenCalledTimes(1);
  });

  it('a mismatched receipt never confirms it', async () => {
    const { target, confirmSubmit } = targetWith({ checkpoint: async () => 0, verify: async () => 'mismatch' });
    await expect(injectPrompt(target, 'a chat line', { delayMs: 0 })).rejects.toThrow('persona_input_mismatch');
    expect(confirmSubmit).not.toHaveBeenCalled();
  });

  it('with no record, an accepted box after the Enter confirms it once', async () => {
    const { target, confirmSubmit } = targetWith();
    await injectPrompt(target, 'a chat line', { delayMs: 0 });
    expect(confirmSubmit).toHaveBeenCalledTimes(1);
  });

  it('a refused input never confirms it', async () => {
    const { target, confirmSubmit } = targetWith({ checkpoint: async () => 0, verify: async () => 'match' });
    await expect(injectPrompt({ ...target, inputBlock: () => 'persona_input_not_ready: busy' }, 'a chat line', { delayMs: 0 })).rejects.toThrow('busy');
    expect(confirmSubmit).not.toHaveBeenCalled();
  });
});

describe('formatChatPrompt', () => {
  it('tells the model the per-platform character budget', () => {
    const p = formatChatPrompt({
      username: 'fan',
      displayName: 'Fan',
      platform: 'youtube',
      message: 'hi',
      maxChars: 183,
    });
    expect(p).toContain('183 characters or fewer');
    expect(p).toContain('youtube');
    expect(p).toContain('End with the close marker');
  });
});

describe('formatCommandPrompt', () => {
  it('includes the budget and the steering context', () => {
    const p = formatCommandPrompt({
      trigger: '!about',
      username: 'fan',
      displayName: 'Fan',
      platform: 'kick',
      context: 'I love anime and a ranked grind',
      maxChars: 191,
    });
    expect(p).toContain('191 characters or fewer');
    expect(p).toContain('I love anime and a ranked grind');
    expect(p).toContain('kick');
  });
});
