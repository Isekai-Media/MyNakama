/**
 * Why chat isn't connected, as one plain kind the setup can put in words. Read from what the
 * Streamer.bot client already exposes (its state and last error message), so the client itself is
 * unchanged. A refused connection can't tell "not running" from "another port": the setup says both.
 */
import type { SbConnectionState } from './client.js';
import type { SbProblem } from '@nakama/contracts/stream';

interface SbSeen {
  state: SbConnectionState;
  lastError: string | undefined;
  passwordSet: boolean;
}

const REFUSED = /ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ETIMEDOUT/i;
const NEEDS_PASSWORD = /requires a password/i;
const AUTH = /auth/i;
const NOT_SB = /Unexpected server response|Invalid WebSocket frame|non-JSON/i;
const BAD_ADDRESS = /Invalid URL|ENOTFOUND|EAI_AGAIN|not a valid|SyntaxError/i;

export function sbProblem({ state, lastError, passwordSet }: SbSeen): SbProblem | null {
  if (state === 'connected') return null;
  if (!lastError) return 'connecting';
  if (NEEDS_PASSWORD.test(lastError)) return 'password-needed';
  if (REFUSED.test(lastError)) return 'unreachable';
  if (NOT_SB.test(lastError)) return 'not-streamerbot';
  if (BAD_ADDRESS.test(lastError)) return 'bad-address';
  if (passwordSet && AUTH.test(lastError)) return 'password-wrong';
  return 'unknown';
}

/** The port in the Streamer.bot address (the setup names it); null when the address isn't one. */
export function sbPort(url: string): number | null {
  try {
    const u = new URL(url);
    if (u.port) return Number(u.port);
    return u.protocol === 'wss:' ? 443 : 80;
  } catch {
    return null;
  }
}
