import type { FastifyInstance } from 'fastify';
import type { DoActionResult } from '../../stream/streamerBot/client.js';
import type { Platform, PlatformSession, PlatformsView } from '@nakama/contracts/stream';
export type { PlatformsView } from '@nakama/contracts/stream';

/** How long a read may wait on Streamer.bot, well under the action timeout: this is a panel's refresh. */
export const PLATFORMS_READ_TIMEOUT_MS = 2_000;
/** How long an answer, "unknown" included, is served before Streamer.bot is asked again. */
export const PLATFORMS_CACHE_MS = 5_000;

export interface PlatformsRouteDeps {
  sb: { readBroadcaster(timeoutMs: number): Promise<DoActionResult>; readonly subscriptionWarning?: string };
  now?: () => number;
}

/**
 * Only the three known names are looked up in the lists, so nothing else in the answer reaches the
 * page: no account name or id, no unexpected string. In both lists or neither reads `unknown`.
 */
function toSessions(data: Record<string, unknown> | undefined): Record<Platform, PlatformSession> {
  const connected: unknown[] = Array.isArray(data?.connected) ? data.connected : [];
  const disconnected: unknown[] = Array.isArray(data?.disconnected) ? data.disconnected : [];
  const session = (platform: Platform): PlatformSession => {
    const on = connected.includes(platform);
    const off = disconnected.includes(platform);
    if (on === off) return 'unknown';
    return on ? 'connected' : 'disconnected';
  };
  return { twitch: session('twitch'), youtube: session('youtube'), kick: session('kick') };
}

/** Each platform's session, through the correlated read: never `DoAction`, never a send. */
export async function platformsRoutes(app: FastifyInstance, deps: PlatformsRouteDeps): Promise<void> {
  const now = deps.now ?? Date.now;
  let cached: PlatformsView | null = null;
  let inFlight: Promise<PlatformsView> | null = null;

  const ask = async (): Promise<PlatformsView> => {
    const result = await deps.sb.readBroadcaster(PLATFORMS_READ_TIMEOUT_MS).catch((): DoActionResult => ({ ok: false }));
    const view: PlatformsView = {
      platforms: toSessions(result.ok ? result.data : undefined),
      answered: result.ok,
      readAt: now(),
      subscriptionWarning: deps.sb.subscriptionWarning,
    };
    cached = view;
    return view;
  };

  app.get('/api/platforms', async () => {
    if (cached && now() - cached.readAt < PLATFORMS_CACHE_MS) return cached;
    inFlight ??= ask().finally(() => { inFlight = null; });
    return inFlight;
  });
}
