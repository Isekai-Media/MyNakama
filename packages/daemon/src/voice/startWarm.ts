import { logger } from '../core/logger.js';
import type { VoiceService } from './service.js';

type StartWarmLog = Pick<typeof logger, 'info' | 'warn'>;

/**
 * Warm every installed voice engine at daemon start, so the first spoken line is as fast as the
 * rest: the Pocket speech engine, then the Nemotron hearing engine, each loaded once on the service's own workers.
 * The pattern: load once, keep the worker, reuse it for every line.
 *
 * - Returns at once; `done` settles when the warm-up ends and never rejects. Start never waits on it.
 * - The warm session stays open, so the warmed workers stay resident when a page's session closes. Voice off or a
 *   daemon stop aborts it, exactly as it does the voice control's own warm session.
 * - Voice off warms nothing; muted warms only hearing (the service refuses speech while muted).
 * - No installed engine (or one that can't be read) is one `info` line; nothing is downloaded or installed here.
 * - A warm-up that fails is one `warn`; the service drops that worker, so the first real line takes the cold path.
 */
export function warmInstalledVoices(service: VoiceService, log: StartWarmLog = logger): { done: Promise<void> } {
  /** Read fresh at every step (a getter TypeScript would otherwise narrow across the awaits). */
  const mode = () => service.currentMode;
  const done = (async () => {
    if (mode() === 'off') return;
    const cause = await service.libraryCause();
    if (cause !== null) { log.info({ cause }, 'voice: no installed voice engine; nothing warmed at start'); return; }
    if (mode() === 'off') return;
    const owner = service.open();
    for (const engine of ['pocket', 'nemotron'] as const) {
      if (mode() === 'off' || (engine === 'pocket' && mode() === 'muted')) continue;
      const started = Date.now();
      try {
        await service.warm(owner, engine);
        log.info({ engine, ms: Date.now() - started }, 'voice: engine warmed at start');
      } catch (error) {
        if (mode() === 'off') return; // voice turned off or the daemon is stopping: not a failure
        log.warn({ engine, err: error instanceof Error ? error.message : String(error) }, 'voice: warm-up failed at start; the first line loads it');
      }
    }
  })().catch((error: unknown) => {
    // Only an open() racing a stop lands here; the voice is going down, so nothing is wrong.
    if (mode() !== 'off') log.warn({ err: error instanceof Error ? error.message : String(error) }, 'voice: warm-up failed at start; the first line loads it');
  });
  return { done };
}
