/**
 * The per-launch secret the desk shell hands the daemon it spawns: 32 random bytes, as 64 hex characters.
 *
 * It is taken out of the environment on read, so no child inherits it: `voice/worker.ts` spawns with
 * `...process.env`, and only the persona CLI has an allowlist. Call this once at start, before anything
 * spawns. Never written to a file, a response, the bus or a log.
 */
import { logger } from '../../core/logger.js';

export const MODERATION_SECRET_ENV = 'NAKAMA_MODERATION_SECRET';

const SECRET_SHAPE = /^[0-9a-fA-F]{64}$/;

/** The secret's bytes, or undefined (moderation off) when it is absent or the wrong shape. */
export function takeModerationSecret(env: NodeJS.ProcessEnv): Uint8Array | undefined {
  const value = env[MODERATION_SECRET_ENV];
  delete env[MODERATION_SECRET_ENV];
  if (value === undefined) {
    logger.info('moderation off: no secret from the shell');
    return undefined;
  }
  if (!SECRET_SHAPE.test(value)) {
    logger.info('moderation off: secret has the wrong shape');
    return undefined;
  }
  return new Uint8Array(Buffer.from(value, 'hex'));
}
