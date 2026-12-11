/**
 * The security layer's settings client (on the daemon's `server/routes/security.ts`): the config per channel with
 * today's defaults, the addresses each channel accepts and the hard caps. A save sends the WHOLE config; the daemon
 * re-reads it through its fail-closed reader, so what comes back is what is stored. The log is what the
 * layer set aside, sanitized text only, and the held lines the streamer releases or discards; nothing releases itself.
 * A daemon from before the composition commit has no security routes at all: its 404 is that honest state
 * (`inactive_no_route`), never an error; any other failure stays an error.
 */
import { daemonHttpUrl } from '../lib/daemon.ts';
import type { Address, ChannelPolicy, DropReason, HoldReason, LayerChannel, SecurityLayerConfig } from '@nakama/contracts/security';
import type { HeldLine, LayerLogEntry } from '@nakama/contracts/security';

export type { Address, ChannelPolicy, DropReason, HeldLine, HoldReason, LayerChannel, LayerLogEntry, SecurityLayerConfig };

/** `GET` and `PUT /api/security/config`. */
export interface SecurityView {
  config: SecurityLayerConfig;
  defaults: SecurityLayerConfig;
  options: Record<LayerChannel, readonly Address[]>;
  caps: Record<LayerChannel, number>;
  channels: readonly LayerChannel[];
  /** Whether the layer is switched on in this build (its log is composed); the daemon says, the panel never guesses. */
  active: boolean;
}

/** `GET /api/security/log`: oldest first; `held` are the lines waiting for the streamer. */
export interface SecurityLogView {
  active: boolean;
  entries: LayerLogEntry[];
  held: HeldLine[];
}

/** A refusal from the daemon, with its HTTP status (a 404 means the route is not in this daemon). */
class SecurityHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'SecurityHttpError';
  }
}

const isMissingRoute = (err: unknown) => err instanceof SecurityHttpError && err.status === 404;

async function readView<T = SecurityView>(res: Response, what: string): Promise<T> {
  if (res.ok) return (await res.json()) as T;
  let message = `${what} ${res.status}`;
  try { message = ((await res.json()) as { message?: string }).message ?? message; } catch { /* the status is the message */ }
  throw new SecurityHttpError(message, res.status);
}

/** What the Safety panel can show: the daemon's config, or no security route in this daemon (nothing to save to). */
type SecurityConfigLoad = { kind: 'ready'; view: SecurityView } | { kind: 'inactive_no_route' };

export async function loadSecurityConfig(signal?: AbortSignal): Promise<SecurityConfigLoad> {
  try {
    return { kind: 'ready', view: await getSecurityConfig(signal) };
  } catch (err) {
    if (isMissingRoute(err)) return { kind: 'inactive_no_route' };
    throw err;
  }
}

async function getSecurityConfig(signal?: AbortSignal): Promise<SecurityView> {
  return readView(await fetch(daemonHttpUrl('/api/security/config'), { signal }), 'security settings');
}

export async function putSecurityConfig(config: SecurityLayerConfig): Promise<SecurityView> {
  return readView(await fetch(daemonHttpUrl('/api/security/config'), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(config),
  }), 'security settings');
}

/** A daemon without the log route has nothing to show: an empty, inactive log, not an error. */
export async function getSecurityLog(signal?: AbortSignal): Promise<SecurityLogView> {
  try {
    return await readView<SecurityLogView>(await fetch(daemonHttpUrl('/api/security/log'), { signal }), 'what the companion ignored');
  } catch (err) {
    if (isMissingRoute(err)) return { active: false, entries: [], held: [] };
    throw err;
  }
}

/** The streamer's answer to one held line: release sends it on (once), discard drops it. */
export async function answerHeld(id: string, act: 'release' | 'discard'): Promise<void> {
  await readView<unknown>(await fetch(daemonHttpUrl(`/api/security/held/${encodeURIComponent(id)}/${act}`), { method: 'POST' }), 'that line');
}
