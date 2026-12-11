import type { SettingsStore } from '../settings/store.js';
import { logger } from '../core/logger.js';
import { SecurityLayerLog, type SecurityLayerDeps } from '../security/layer/log.js';
import { readSecurityLayerConfigWithFallbacks, type SecurityFallback } from '../security/layer/contract.js';

/** The one log line a fallback writes: key names and the reason only, never the value (a hand edit can be hostile). */
export const SECURITY_FALLBACK_MESSAGE = 'security setting unreadable; failing closed';
type SecurityFallbackWarn = (fields: { channel: SecurityFallback['channel']; key: SecurityFallback['key']; reason: SecurityFallback['reason'] }, message: string) => void;

/**
 * The security layer as the daemon composes it, once (the security layer, "the layer composed"): the layer's ONE
 * decision log and ONE config getter, the stored `security` block read through the contract's fail-closed reader on
 * every check, so a save in Settings → Safety applies to the next line. `index.ts` makes this once and hands the same
 * value to the Streamer.bot client (alerts), the chat dispatcher (chat and commands) and the server (the mic's hold,
 * and the Safety routes that list, release and discard). No door builds its own. Pinned by
 * `securityLayerComposed.test.ts` and `securityLayerWiring.test.ts`.
 *
 * A key that fails closed is logged ONCE per distinct channel, key and reason for the life of the process (the getter
 * runs per line), as `SECURITY_FALLBACK_MESSAGE` with `{ channel, key, reason }`. Pinned by
 * `securityLayerFallbackLog.test.ts`.
 */
export function composeSecurityLayer(
  settings: Pick<SettingsStore, 'get'>,
  warn: SecurityFallbackWarn = (fields, message) => logger.warn(fields, message),
): SecurityLayerDeps {
  const logged = new Set<string>();
  const config = () => {
    const read = readSecurityLayerConfigWithFallbacks(settings.get().security);
    for (const { channel, key, reason } of read.fallbacks) {
      const id = `${channel}.${key}.${reason}`;
      if (logged.has(id)) continue;
      logged.add(id);
      warn({ channel, key, reason }, SECURITY_FALLBACK_MESSAGE);
    }
    return read.config;
  };
  return { config, log: new SecurityLayerLog() };
}
