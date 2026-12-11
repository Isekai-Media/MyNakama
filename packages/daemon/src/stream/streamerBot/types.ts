/**
 * Streamer.bot WebSocket protocol shapes (v1.0.x). Reverse-engineered from
 * a live SB 1.0.4 server — the official docs are incomplete and the actual
 * frame shape differs from what's published.
 *
 * Verified Hello frame:
 *   {
 *     "timestamp": "2026-01-01T00:00:00.0000000+00:00",
 *     "session": "<32-hex session id>",
 *     "request": "Hello",
 *     "info": { "instanceId": "...", "name": "Streamer.bot", "version": "1.0.4",
 *               "os": "windows", "mode": "ui", ... }
 *   }
 *
 * When the WS server has authentication enabled, `info.authentication`
 * carries the challenge + salt. Empty in the no-auth case.
 */

export interface SbAuthChallenge {
  challenge: string;
  salt: string;
}

export interface SbHelloMessage {
  request: 'Hello';
  timestamp?: string;
  session?: string;
  info?: {
    instanceId?: string;
    name?: string;
    version?: string;
    os?: string;
    osVersion?: string;
    mode?: string;
    darkMode?: boolean;
    source?: string;
    authentication?: SbAuthChallenge;
  };
  /** Some versions surface the challenge at the top level instead. */
  authentication?: SbAuthChallenge;
}

export interface SbSubscribeRequest {
  request: 'Subscribe';
  id: string;
  events: Record<string, string[]>;
}

export interface SbDoActionRequest {
  request: 'DoAction';
  id: string;
  action: { id?: string; name?: string };
  args?: Record<string, unknown>;
}

export interface SbResponse {
  id: string;
  status?: 'ok' | 'error';
  error?: string;
  events?: Record<string, string[]>;
}

export interface SbEventMessage {
  timeStamp?: string;
  timestamp?: string;
  event: { source?: string; type?: string };
  data: Record<string, unknown>;
}

export type SbInbound = SbHelloMessage | SbResponse | SbEventMessage;
