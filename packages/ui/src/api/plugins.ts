/**
 * The plugin door's window, as the Overview's "Connect an agent" place reads it. The routes are the
 * door's own (`daemon/src/server/routes/plugins.ts`), used as they stand:
 *   `GET  /plugin/connect`                     the connect text the door writes (no token, no code in it)
 *   `GET  /api/plugins`                        the waiting requests, with their codes, and the grants (no token hash)
 *   `POST /api/plugins/requests/:id/accept`    { code }: the user accepts the request whose code they compared
 *   `POST /api/plugins/requests/:id/refuse`    the user refuses it
 *   `DELETE /api/plugins/:id`                  the user disconnects an agent (the door's revoke)
 * A pairing code is made by the door when an agent asks, and lives only on screen here: nothing in this file writes it.
 */
import { daemonHttpUrl } from '../lib/daemon.ts';
import type { PluginGrant } from '@nakama/contracts/plugin';

const CONNECT_TEXT_ROUTE = '/plugin/connect';
const PLUGINS_ROUTE = '/api/plugins';

/** A connected agent as the window sees it: everything but the token's hash. */
export type AgentGrant = Omit<PluginGrant, 'tokenHash'>;
/** An agent that asked and waits for the user, with the four-digit code to compare. */
export interface AgentRequest { id: string; name: string; kind: string; about: string; code: string; askedAt: number; expiresAt: number }
export interface AgentDoorView { requests: AgentRequest[]; grants: AgentGrant[] }

export const CONNECT_TEXT_FAILED = 'The connect text could not be read from Nakama.';
export const AGENTS_FAILED = 'The connected agents could not be read.';
export const DISCONNECT_FAILED = 'The agent could not be disconnected.';
export const ACCEPT_FAILED = 'The request could not be accepted.';
export const REQUEST_GONE = 'That request is no longer waiting. Ask your agent to ask again.';

/** A refusal from the door, with whether the thing it named is gone (a 404 or 410 from the door itself). */
class AgentDoorError extends Error {
  constructor(message: string, readonly code: 'gone' | 'failed') {
    super(message);
    this.name = 'AgentDoorError';
  }
}

/** The door answers its own refusals as `{ error }`; a route that does not exist answers the server's 404 shape. */
async function doorError(res: Response): Promise<string | null> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === 'string' && body.error === body.error.toLowerCase() ? body.error : null;
}

export async function getConnectText(signal?: AbortSignal): Promise<string> {
  const res = await fetch(daemonHttpUrl(CONNECT_TEXT_ROUTE), { signal });
  if (!res.ok) throw new AgentDoorError(CONNECT_TEXT_FAILED, 'failed');
  const text = await res.text();
  if (!text.trim()) throw new AgentDoorError(CONNECT_TEXT_FAILED, 'failed');
  return text;
}

export async function getAgentDoor(signal?: AbortSignal): Promise<AgentDoorView> {
  const res = await fetch(daemonHttpUrl(PLUGINS_ROUTE), { signal });
  if (!res.ok) throw new AgentDoorError(AGENTS_FAILED, 'failed');
  const body = (await res.json()) as Partial<AgentDoorView> | null;
  return { requests: Array.isArray(body?.requests) ? body.requests : [], grants: Array.isArray(body?.grants) ? body.grants : [] };
}

const post = (path: string, body?: unknown) => fetch(daemonHttpUrl(path), {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body ?? {}),
});

/** Accept a waiting request with the code the window showed (the door takes it back, so a stale request is refused). */
export async function acceptRequest(id: string, code: string): Promise<AgentGrant> {
  const res = await post(`${PLUGINS_ROUTE}/requests/${encodeURIComponent(id)}/accept`, { code });
  if (res.ok) return ((await res.json()) as { grant: AgentGrant }).grant;
  const gone = res.status === 404 || res.status === 410;
  throw new AgentDoorError(gone ? REQUEST_GONE : ACCEPT_FAILED, gone ? 'gone' : 'failed');
}

export async function refuseRequest(id: string): Promise<void> {
  const res = await post(`${PLUGINS_ROUTE}/requests/${encodeURIComponent(id)}/refuse`);
  if (res.ok || res.status === 404 || res.status === 410) return;
  throw new AgentDoorError(ACCEPT_FAILED, 'failed');
}

/**
 * Disconnect an agent through the door's revoke. A grant the door no longer holds (its own `not_found`) is already
 * disconnected, so that is success; any other answer, a route this daemon does not have included, is a failure.
 */
export async function disconnectAgent(id: string): Promise<void> {
  const res = await fetch(daemonHttpUrl(`${PLUGINS_ROUTE}/${encodeURIComponent(id)}`), { method: 'DELETE' });
  if (res.ok) return;
  if (res.status === 404 && (await doorError(res)) === 'not_found') return;
  throw new AgentDoorError(DISCONNECT_FAILED, 'failed');
}
