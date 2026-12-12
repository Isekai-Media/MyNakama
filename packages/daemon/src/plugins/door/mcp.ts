/**
 * THE DOOR'S MCP WIRE (probe P1): `POST /plugin/mcp`, Streamable HTTP answered as plain
 * JSON (no stream, no session). It speaks both shapes an agent CLI sends:
 * - the stateless `2026-07-28` revision, which Claude Code tries first: `server/discover`, then each request carrying
 *   `_meta` (`io.modelcontextprotocol/protocolVersion`, `/clientInfo`);
 * - the `initialize` handshake, which Codex sends (and Claude Code falls back to): `initialize`, then
 *   `notifications/initialized`, then requests with no client name.
 *
 * The bearer token is resolved to a grant by the store, in constant time, before anything else is read. No grant is
 * one 401, `{ error: "no_connection" }`, whatever the reason: Nakama was reached and this token is not a connection.
 * A missing token, a wrong one and a disconnected one are that same answer, so none reveals the others. The client name an agent declares at its first opening message (`initialize` or
 * `server/discover`) is pinned on its grant; a later call under another name is `suspended` by the door's decision
 * (H27). Every `tools/call` goes through `DoorTools`, which runs `decideDoorCall`.
 */
import { AGENT_SPEECH, DOOR_REFUSAL_TEXT, DOOR_TOOLS, DOOR_TOOL_NAMES, toolInputSchema, type PluginGrant } from '@nakama/contracts/plugin';
import { logger } from '../../core/logger.js';
import { DAEMON_VERSION } from '../../version.js';
import { declaredNameOf, type DoorStore } from './doorStore.js';
import type { DoorTools } from './doorTools.js';

/** The stateless revision the door speaks. */
export const STATELESS_VERSION = '2026-07-28';
/** The handshake revisions the door answers, newest first; an unknown one is answered with the newest. */
export const HANDSHAKE_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
/** How long a client may keep `server/discover`'s answer. */
const DISCOVER_TTL_MS = 60 * 60_000;
const SERVER_NAME = 'nakama';
const META = 'io.modelcontextprotocol/';
const INSTRUCTIONS = `Nakama's companion, under the grant the streamer accepted for you. Tools: ${DOOR_TOOL_NAMES.join(', ')}. `
  + 'Call companion_skills first for the moves you may ask for; every call is decided by the door, and a refusal says why. '
  + AGENT_SPEECH;

type WireReply = { status: 200 | 400 | 401; body: unknown } | { status: 202 };

/** Nakama was reached and the token is not a connection. One body for a missing, wrong or disconnected token. */
export const NO_CONNECTION = Object.freeze({ error: 'no_connection' });
const UNAUTHORIZED: WireReply = Object.freeze({ status: 401, body: NO_CONNECTION });

/** The token of an `Authorization: Bearer <token>` header; anything else is none. */
export function bearerOf(header: string | string[] | undefined): string | null {
  if (typeof header !== 'string') return null;
  const m = /^Bearer ([^\s]+)$/i.exec(header);
  return m ? m[1]! : null;
}

type Id = string | number | null;
interface Request { id?: Id; method: string; params?: Record<string, unknown> }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const result = (id: Id, body: Record<string, unknown>): WireReply => ({ status: 200, body: { jsonrpc: '2.0', id, result: { resultType: 'complete', ...body } } });
const failure = (id: Id, code: number, message: string, status: 200 | 400 = 200, data?: unknown): WireReply =>
  ({ status, body: { jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } } });

function parse(body: unknown): Request | null {
  if (!isObject(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string') return null;
  if ('id' in body && !(typeof body.id === 'string' || typeof body.id === 'number' || body.id === null)) return null;
  if ('params' in body && body.params !== undefined && !isObject(body.params)) return null;
  return body as unknown as Request;
}

interface McpWireDeps { store: DoorStore; tools: DoorTools }

export class McpWire {
  /** Each grant's name at its latest `initialize`: the handshake shape names a client only there. */
  private readonly handshakeNames = new Map<string, string | null>();

  constructor(private readonly deps: McpWireDeps) {}

  /** A disconnected grant: its handshake name and the tools' counters go. */
  forget(grantId: string): void {
    this.handshakeNames.delete(grantId);
    this.deps.tools.forget(grantId);
  }

  /** One POST. `token` is the bearer's token (null: none); `body` the parsed JSON. */
  async handle(token: string | null, body: unknown): Promise<WireReply> {
    const grant = token ? this.deps.store.grantForToken(token) : null;
    if (!grant) return UNAUTHORIZED;
    const req = parse(body);
    if (!req) return failure(isObject(body) && (typeof body.id === 'string' || typeof body.id === 'number') ? body.id : null, -32600, 'Invalid Request', 400);
    if (!('id' in req)) return { status: 202 };
    const id = req.id ?? null;
    const params = req.params ?? {};
    const meta = isObject(params._meta) ? params._meta : null;
    const version = meta?.[`${META}protocolVersion`];
    if (version !== undefined && version !== STATELESS_VERSION) {
      return failure(id, -32022, 'Unsupported protocol version', 400, { supported: [STATELESS_VERSION], requested: version });
    }
    const metaName = meta ? declaredNameOf(isObject(meta[`${META}clientInfo`]) ? (meta[`${META}clientInfo`] as Record<string, unknown>).name : undefined) : null;
    switch (req.method) {
      case 'server/discover':
        await this.deps.store.declare(grant.id, metaName);
        return result(id, {
          supportedVersions: [STATELESS_VERSION], capabilities: { tools: { listChanged: false } }, instructions: INSTRUCTIONS,
          ttlMs: DISCOVER_TTL_MS, cacheScope: 'private', _meta: { [`${META}serverInfo`]: { name: SERVER_NAME, version: DAEMON_VERSION } },
        });
      case 'initialize': {
        const asked = params.protocolVersion;
        const clientInfo = isObject(params.clientInfo) ? params.clientInfo : {};
        const name = declaredNameOf(clientInfo.name);
        this.handshakeNames.set(grant.id, name);
        await this.deps.store.declare(grant.id, name);
        return result(id, {
          protocolVersion: (HANDSHAKE_VERSIONS as readonly unknown[]).includes(asked) ? asked : HANDSHAKE_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: SERVER_NAME, version: DAEMON_VERSION },
          instructions: INSTRUCTIONS,
        });
      }
      case 'ping': return result(id, {});
      case 'tools/list': return result(id, { tools: DOOR_TOOLS.map((t) => ({ name: t.name, description: t.does, inputSchema: toolInputSchema(t) })) });
      case 'tools/call': return result(id, await this.call(grant, params, meta ? metaName : (this.handshakeNames.get(grant.id) ?? null)));
      default: return failure(id, -32601, 'Method not found');
    }
  }

  private async call(grant: PluginGrant, params: Record<string, unknown>, declaredName: string | null): Promise<Record<string, unknown>> {
    const tool = typeof params.name === 'string' ? params.name : '';
    const out = await this.deps.tools.call(grant, { tool, args: params.arguments ?? {}, declaredName });
    logger.info({
      evt: 'plugin.call', grantId: grant.id,
      tool: (DOOR_TOOL_NAMES as readonly string[]).includes(tool) ? tool : 'unknown',
      outcome: out.ok ? 'allowed' : out.why,
    }, 'plugin door: a tool call was decided');
    if (!out.ok) return { content: [{ type: 'text', text: DOOR_REFUSAL_TEXT[out.why] }], isError: true };
    const text = JSON.stringify(out.answer);
    return Array.isArray(out.answer)
      ? { content: [{ type: 'text', text }] }
      : { content: [{ type: 'text', text }], structuredContent: out.answer };
  }
}
