import type { FastifyInstance } from 'fastify';
import { isQuestionKey, type StartQuestion } from '@nakama/contracts/cli';
import { logger } from '../../core/logger.js';
import { installKeepalive, type PingableSocket } from '../wsKeepalive.js';

/** What a terminal socket reads from: a persona's main CLI (PersonaModule) or a pool role CLI. */
export interface PtySource {
  readonly snapshot?: string;
  onData(listener: (chunk: string) => void): () => void;
  resize?(cols: number, rows: number): void;
  write?(data: string): void;
  /** A role terminal's held session is asking the user a question at start, by the daemon's own state. */
  startQuestion?(): StartQuestion | undefined;
  /** One of the three question keys into that session: written only while its question is up. */
  pressQuestionKey?(data: string): boolean;
}

interface PtyRouteDeps {
  manager: { get(id: string): PtySource | null | undefined };
  /** A pool role CLI by its id (`<persona>.conversation`): shown read-only, never typed into. */
  roleTerminal?: (id: string) => PtySource | undefined;
}

/** The ws surface the binding uses (the `ws` socket @fastify/websocket hands over). */
export type PtySocket = PingableSocket & { send(data: string): void; close(): void };

/**
 * Which CLI an id names. A manager persona is the human's own terminal (typed input reaches
 * it, for trust and login prompts). A role CLI is a VIEWER: its only input is the daemon's
 * injectPrompt, so a browser can never write raw bytes into the conversation CLI. Its one exception is a question
 * its Brain asks at start: the three keys of `QUESTION_KEYS`, gated in `bindPtySocket` and again in the session.
 */
export function resolvePtySource(id: string, deps: PtyRouteDeps): { source: PtySource; acceptInput: boolean } | null {
  const main = deps.manager.get(id);
  if (main) return { source: main, acceptInput: true };
  const role = deps.roleTerminal?.(id);
  return role ? { source: role, acceptInput: false } : null;
}

/** Tail first, then every chunk raw; inbound only `resize` and (when accepted) `input`. */
export function bindPtySocket(socket: PtySocket, source: PtySource, opts: { label: string; acceptInput: boolean }): void {
  if (source.snapshot) socket.send(source.snapshot);
  const stopKeepalive = installKeepalive(socket, `/api/pty/${opts.label}`);
  const unsubData = source.onData((chunk) => {
    if (socket.readyState !== 1) return;
    try {
      socket.send(chunk);
    } catch (err) {
      logger.debug({ err }, 'pty ws send failed');
    }
  });
  socket.on('message', (raw: unknown) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(typeof raw === 'string' ? raw : String(raw));
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    const msg = parsed as { type?: unknown; cols?: unknown; rows?: unknown; data?: unknown };
    if (msg.type === 'resize') {
      if (Number.isFinite(msg.cols) && Number.isFinite(msg.rows)) source.resize?.(msg.cols as number, msg.rows as number);
    } else if (msg.type === 'input' && opts.acceptInput && typeof msg.data === 'string') {
      source.write?.(msg.data);
    } else if (msg.type === 'input' && !opts.acceptInput && isQuestionKey(msg.data) && source.startQuestion?.()) {
      // The one way into a viewer: while the daemon says its Brain is asking a question
      // at start, exactly one of the three keys, pressed by the user, goes to the session's own gated press. Never
      // its stdin, never anything else; the gate closes the moment the question is gone.
      source.pressQuestionKey?.(msg.data);
    }
    // Other message types (and any other input to a viewer) are ignored.
  });
  const release = () => {
    unsubData();
    stopKeepalive();
  };
  socket.on('close', release);
  socket.on('error', (err: unknown) => {
    logger.debug({ err, id: opts.label }, 'pty ws error');
    release();
  });
}

export async function ptyRoutes(app: FastifyInstance, deps: PtyRouteDeps): Promise<void> {
  app.get<{ Params: { id: string } }>('/api/pty/:id', { websocket: true }, (socket, req) => {
    const id = req.params.id;
    const resolved = resolvePtySource(id, deps);
    if (!resolved) {
      socket.send(JSON.stringify({ type: 'error', error: 'persona_not_running', personaId: id }));
      socket.close();
      return;
    }
    bindPtySocket(socket as unknown as PtySocket, resolved.source, { label: id, acceptInput: resolved.acceptInput });
  });
}
