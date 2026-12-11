/**
 * THE PLUGIN DOOR'S ROUTES, R2 (the R2 route list's D1 to D4 and the daemon halves of
 * W1 to W3); R3 adds D5, the MCP wire.
 *
 * The door, under `/plugin`, which the panel proof classes `door` (`DOOR_ROUTES`): it needs no panel token, and what
 * guards it is its own claim (D4) or, from R3, its bearer token. Behind the Host and Origin guard like every route.
 *   D1 `GET  /plugin/connect`        the connect.md text
 *   D2 `GET  /plugin/door`           the same facts, as JSON
 *   D3 `POST /plugin/requests`       ask: { name, kind, about } and nothing else -> 201 { id, claim, code }
 *   D4 `GET  /plugin/requests/:id`   with X-Claim: waiting, refused, expired, or accepted with the token once
 *   D5 `POST /plugin/mcp`            the MCP wire (`plugins/door/mcp.ts`), its bearer resolved to a grant;
 *      `GET  /plugin/mcp`            405: the door answers in plain JSON and opens no stream
 * The window, under `/api/plugins`, which the panel proof keeps for the window (a private read, panel writes):
 *   W1 `GET  /api/plugins`                          the waiting requests (with their codes) and the grants
 *   W2 `POST /api/plugins/requests/:id/accept`      { code }: mints a grant at companion
 *   W3 `POST /api/plugins/requests/:id/refuse`      drops the request
 *   W  `DELETE /api/plugins/:id`                     revoke: the grant, its
 *      uncollected token, its handshake name and its counters go; the agent's next call is the 401 of an unknown token.
 *      Panel-only by the proof's default (every non-GET under `/api/plugins` is `panel`); no door route, no tool.
 *
 * Only D5 acts, and only through the door's decision (`DoorTools`): it moves the body as `agent`; it speaks nothing
 * and reaches no Brain (its say and tell answer `not_said` through the one seam until R4 and R6).
 */
import type { FastifyInstance } from 'fastify';
import { activePersona } from '../../personas/activePersona.js';
import type { PersonaManager } from '../../personas/manager.js';
import type { PersonaStore } from '../../personas/store.js';
import { logger } from '../../core/logger.js';
import { DoorStore } from '../../plugins/door/doorStore.js';
import { CLAIM_HEADER, DOOR_PATHS, connectText, doorFacts, writeConnectFile } from '../../plugins/door/connectText.js';
import { DoorTools, type DoorMouth, type DoorReadings } from '../../plugins/door/doorTools.js';
import { McpWire, bearerOf } from '../../plugins/door/mcp.js';

/** What D3 takes, every field a string; any other field is refused, never ignored. */
const ASK_FIELDS = ['name', 'kind', 'about'] as const;

export interface PluginDoorDeps {
  store: DoorStore;
  /** Where connect.md is written (`<dataDir>/connect.md`); omitted = no file. */
  connectFile?: string;
  /** What the six tools read (the body, the book, the floor, the stream); omitted = none, each read closed. */
  readings?: DoorReadings;
  /** The seam to the mouth and the Brain; omitted = `NOT_SAID_MOUTH`. */
  mouth?: DoorMouth;
}

interface PluginRouteDeps {
  /** The door's store and file; omitted = an in-memory store with no file (a server built in a test). */
  door?: PluginDoorDeps;
  personas: Pick<PersonaStore, 'list'>;
  manager: Pick<PersonaManager, 'list'>;
  port: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export async function pluginRoutes(app: FastifyInstance, deps: PluginRouteDeps): Promise<void> {
  const store = deps.door?.store ?? DoorStore.inMemory();
  const baseUrl = `http://127.0.0.1:${deps.port}`;
  // Every tool call is decided on the grant as the store holds it at that moment (a revoked one is `no_grant`).
  const readings: DoorReadings = { ...deps.door?.readings, grant: (id) => store.grant(id) };
  const wire = new McpWire({ store, tools: new DoorTools(readings, deps.door?.mouth) });

  const companion = async (): Promise<string | null> => {
    const stored = await deps.personas.list().catch(() => []);
    const persona = activePersona([...deps.manager.list(), ...stored.map((p) => ({ state: 'off', persona: p }))]);
    return persona ? persona.displayName || persona.name : null;
  };
  const facts = async () => doorFacts({ companion: await companion(), baseUrl });
  /** The file follows the text: written at start, and again whenever a read finds the text changed. */
  const keepFile = (text: string) => {
    if (!deps.door?.connectFile) return;
    writeConnectFile(deps.door.connectFile, text).catch((err: unknown) => logger.warn({ err: String(err) }, 'plugin door: connect.md not written'));
  };
  // At start, written in the background: a persona store that is not ready yet never holds up or fails the server.
  if (deps.door?.connectFile) {
    facts().then((f) => keepFile(connectText(f)), (err: unknown) => logger.warn({ err: String(err) }, 'plugin door: connect.md not written'));
  }

  // ------------------------------------------------------------------- the door
  app.get(DOOR_PATHS.connect, async (_req, reply) => {
    const text = connectText(await facts());
    keepFile(text);
    return reply.type('text/markdown; charset=utf-8').send(text);
  });

  app.get(DOOR_PATHS.door, async () => facts());

  app.post(DOOR_PATHS.requests, async (req, reply) => {
    const body = req.body;
    const shaped = isRecord(body)
      && Object.keys(body).every((key) => (ASK_FIELDS as readonly string[]).includes(key))
      && ASK_FIELDS.every((key) => body[key] === undefined || typeof body[key] === 'string');
    if (!shaped) return reply.code(400).send({ error: 'bad_request' });
    const asked = store.ask({ name: body.name, kind: body.kind, about: body.about });
    if (!asked.ok) return reply.code(asked.error === 'too_many' ? 429 : 400).send({ error: asked.error });
    return reply.code(201).send({ id: asked.id, claim: asked.claim, code: asked.code });
  });

  app.get<{ Params: { id: string } }>(DOOR_PATHS.request, async (req, reply) => {
    const found = store.collect(req.params.id, req.headers[CLAIM_HEADER]);
    if (!found) return reply.code(404).send({ error: 'not_found' });
    return found;
  });

  app.post(DOOR_PATHS.mcp, async (req, reply) => {
    const out = await wire.handle(bearerOf(req.headers.authorization), req.body);
    if (out.status === 202) return reply.code(202).send();
    return reply.code(out.status).send(out.body);
  });

  app.get(DOOR_PATHS.mcp, async (_req, reply) => reply.code(405).header('allow', 'POST').send({ error: 'method_not_allowed' }));

  // ------------------------------------------------------------------- the window (behind the panel proof)
  app.get('/api/plugins', async () => store.list());

  app.post<{ Params: { id: string } }>('/api/plugins/requests/:id/accept', async (req, reply) => {
    const code = isRecord(req.body) ? req.body.code : undefined;
    const accepted = await store.accept(req.params.id, code);
    if (accepted.ok) return { grant: accepted.grant };
    const status = accepted.error === 'not_found' ? 404 : accepted.error === 'expired' ? 410 : 409;
    return reply.code(status).send({ error: accepted.error });
  });

  app.post<{ Params: { id: string } }>('/api/plugins/requests/:id/refuse', async (req, reply) => {
    const refused = store.refuse(req.params.id);
    if (refused.ok) return { ok: true };
    const status = refused.error === 'not_found' ? 404 : refused.error === 'expired' ? 410 : 409;
    return reply.code(status).send({ error: refused.error });
  });

  app.delete<{ Params: { id: string } }>('/api/plugins/:id', async (req, reply) => {
    const revoked = await store.revoke(req.params.id);
    if (!revoked.ok) return reply.code(404).send({ error: revoked.error });
    wire.forget(req.params.id);
    return { ok: true };
  });
}
