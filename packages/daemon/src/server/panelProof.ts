/**
 * The panel proof (design note § 3): only Nakama's own window may call the routes that
 * speak, hear, command and change settings. The window holds a token the shell derives from the launch secret
 * (`derivePanelToken`); a local program that can reach 127.0.0.1 does not. Closed by default: every write needs the
 * token unless it is on OPEN_WRITES, a read is open unless it is private, and PUT /api/settings is open only for the
 * chat-look keys. The pty socket, which a browser cannot put a header on, takes a one-use ticket minted with the token;
 * so does the full event feed on `/ws`, while an `only=` socket naming just the OBS
 * pages' events (`WS_OPEN_TYPES`) stays open.
 * With no secret (a dev daemon, the Dev Suite, inject suites) the proof is off and says so once.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { logger } from '../core/logger.js';
import { wsSocketNeedsProof, type WsQuery } from './ws.js';

export const PANEL_HEADER = 'x-nakama-panel';
export const PANEL_TICKET_ROUTE = '/api/panel/ticket';
const PANEL_TOKEN_PURPOSE = 'nakama-panel-v1';
const PTY_ROUTE = '/api/pty/:id';
const PTY_PATH_PREFIX = '/api/pty/';
/** The daemon's event feed: its full form is the window's, by ticket (`wsSocketNeedsProof`). */
const WS_ROUTE = '/ws';
/** A ticket is minted right before its socket opens: a few seconds is plenty. */
const TICKET_LIFE_MS = 5_000;
const MAX_LIVE_TICKETS = 32;
const MAX_TICKET_PATH_CHARS = 256;

/** The writes a page outside the window makes: the OBS overlay's timing, the chat desk's hide and unhide. */
export const OPEN_WRITES: readonly string[] = ['POST /api/chat/hide', 'POST /api/chat/unhide', 'POST /api/voice/timing'];
/** The writes that are the streamer's own hand and nothing else's: closed whatever any other list says, so no page
 *  outside the window and no later edit to OPEN_WRITES can open them. A viewer's role is set here and nowhere else. */
export const STREAMER_ONLY_WRITES: readonly string[] = ['PUT /api/record/viewers/:id/role'];
/** PUT /api/settings without the token: only these blocks (the chat settings page in a browser). */
export const NARROW_SETTINGS_KEYS: readonly string[] = ['chatOverlay', 'chatWindow'];
/** Every read under these is private; a new one is closed before it is listed (P8 then asks for it on the list). */
const PRIVATE_READ_PREFIXES = ['/api/notebook', '/api/second-brain', '/api/memory', '/api/knowledge', '/api/record', '/api/plugins'];
/** The plugin door: an agent outside the window asks, polls and reads the connect text
 *  here with no panel token. What guards them is the request's own claim and, for the MCP wire (R3), a grant's bearer
 *  token, resolved by the door's store before anything is read; its GET only answers 405. A route under the door's
 *  prefix that is not on this list is closed as `panel` until it is named here. */
export const DOOR_ROUTES: readonly string[] = ['GET /plugin/connect', 'GET /plugin/door', 'POST /plugin/requests', 'GET /plugin/requests/:id', 'POST /plugin/mcp', 'GET /plugin/mcp'];
const DOOR_PREFIX = '/plugin';
/** The private reads, by name: the streamer's notes, memory and records, the security log, the terminal socket, and a
 *  persona's lifecycle (it names the transcript files, whose paths hold the user's home folder). */
export const PRIVATE_READS: readonly string[] = [
  `GET ${PTY_ROUTE}`,
  'GET /api/security/log',
  'GET /api/notebook',
  'GET /api/notebook/file',
  'GET /api/second-brain/status',
  'GET /api/second-brain/general',
  'GET /api/second-brain/learned',
  'GET /api/second-brain/tree',
  'GET /api/second-brain/notes',
  'GET /api/second-brain/note',
  'GET /api/second-brain/pending',
  'GET /api/memory/tree',
  'GET /api/memory/note',
  'GET /api/memory/search',
  'GET /api/memory/graph',
  'GET /api/knowledge',
  'GET /api/record/status',
  'GET /api/record/sessions',
  'GET /api/record/sessions/:id/lines',
  'GET /api/record/viewers',
  'GET /api/record/viewers/:id/lines',
  'GET /api/record/since',
  'GET /api/record/heard-after-wake',
  'GET /api/personas/:id/lifecycle',
  'GET /api/plugins',
];

type PanelRouteClass = 'open' | 'panel' | 'narrow' | 'door';

/** Hex HMAC-SHA256(secret, 'nakama-panel-v1'): the shell's `panel_token::derive_panel_token` gives the same. */
export function derivePanelToken(secret: Uint8Array): string {
  return createHmac('sha256', secret).update(PANEL_TOKEN_PURPOSE, 'utf8').digest('hex');
}

/** The class of a route by its REGISTERED template (`/api/personas/:id`); HEAD is a GET. */
export function panelRouteClass(method: string, url: string): PanelRouteClass {
  const verb = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
  if (verb === 'OPTIONS') return 'open';
  if (url === DOOR_PREFIX || url.startsWith(`${DOOR_PREFIX}/`)) return DOOR_ROUTES.includes(`${verb} ${url}`) ? 'door' : 'panel';
  if (verb === 'GET') {
    const priv = PRIVATE_READS.includes(`GET ${url}`) || PRIVATE_READ_PREFIXES.some((p) => url === p || url.startsWith(`${p}/`));
    return priv ? 'panel' : 'open';
  }
  if (STREAMER_ONLY_WRITES.includes(`${verb} ${url}`)) return 'panel';
  if (verb === 'PUT' && url === '/api/settings') return 'narrow';
  return OPEN_WRITES.includes(`${verb} ${url}`) ? 'open' : 'panel';
}

const proofState = new WeakMap<FastifyInstance, 'on' | 'off'>();

/** What health answers: 'on' when this server holds a launch secret. */
export function panelProofState(app: FastifyInstance): 'on' | 'off' {
  return proofState.get(app) ?? 'off';
}

/**
 * Install the proof at the ROOT, before the routes: root hooks cover every route registered on the root afterwards,
 * the voice routes index.ts adds after the build included. Also serves the ticket route (on or off, so the window's
 * terminal works against either).
 */
export function installPanelProof(app: FastifyInstance, secret: Uint8Array | undefined): void {
  const tickets = new Map<string, { path: string; expires: number }>();
  app.post<{ Body: { path?: unknown } }>(PANEL_TICKET_ROUTE, async (req, reply) => {
    const path = req.body?.path;
    const socketPath = typeof path === 'string' && (path === WS_ROUTE || path.startsWith(PTY_PATH_PREFIX));
    if (!socketPath || path.length > MAX_TICKET_PATH_CHARS || path.includes('?')) {
      return reply.code(400).send({ error: 'bad_path' });
    }
    const now = Date.now();
    for (const [key, held] of tickets) if (held.expires <= now) tickets.delete(key);
    while (tickets.size >= MAX_LIVE_TICKETS) tickets.delete(tickets.keys().next().value as string);
    const ticket = randomBytes(24).toString('base64url');
    tickets.set(ticket, { path, expires: now + TICKET_LIFE_MS });
    return { ticket };
  });

  if (!secret) {
    proofState.set(app, 'off');
    logger.warn({ evt: 'panelProof.off' }, 'Panel proof off: no launch secret, so any local program may call every route.');
    return;
  }
  proofState.set(app, 'on');
  const expected = Buffer.from(derivePanelToken(secret), 'utf8');

  const holdsToken = (req: FastifyRequest): boolean => {
    const sent = req.headers[PANEL_HEADER];
    if (typeof sent !== 'string') return false;
    const got = Buffer.from(sent, 'utf8');
    return got.length === expected.length && timingSafeEqual(got, expected);
  };
  /** One use, its own path, not expired: the ticket is spent whether or not it was good. */
  const spendTicket = (req: FastifyRequest): boolean => {
    const ticket = (req.query as Record<string, unknown> | undefined)?.ticket;
    if (typeof ticket !== 'string') return false;
    const held = tickets.get(ticket);
    if (!held) return false;
    tickets.delete(ticket);
    return held.expires > Date.now() && held.path === req.url.split('?')[0];
  };
  const refuse = (req: FastifyRequest, reply: FastifyReply, route: string) => {
    logger.info({ evt: 'panelProof.refused', method: req.method, route, error: 'panel_only' }, 'panel_only: refused a call without the panel proof');
    return reply.code(403).send({ error: 'panel_only' });
  };

  app.addHook('onRequest', async (req, reply) => {
    const route = req.routeOptions.url;
    if (req.is404 || !route) return;
    // The feed's route is open (the OBS pages' narrow sockets); what the socket asks for decides whether it needs a ticket.
    if (route === WS_ROUTE && req.method === 'GET') {
      if (wsSocketNeedsProof(req.query as WsQuery | undefined) && !spendTicket(req)) return refuse(req, reply, route);
      return;
    }
    const cls = panelRouteClass(req.method, route);
    if (cls !== 'panel') return;
    const ok = route === PTY_ROUTE ? spendTicket(req) : holdsToken(req);
    if (!ok) return refuse(req, reply, route);
  });
  // The settings lane needs the parsed body: refused WHOLE unless every block is a chat-look one.
  app.addHook('preValidation', async (req, reply) => {
    const route = req.routeOptions.url;
    if (req.is404 || !route || panelRouteClass(req.method, route) !== 'narrow' || holdsToken(req)) return;
    const body = req.body;
    const narrow = typeof body === 'object' && body !== null && !Array.isArray(body)
      && Object.keys(body).every((key) => NARROW_SETTINGS_KEYS.includes(key));
    if (!narrow) return refuse(req, reply, route);
  });
}
