import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { OVERLAYS } from '@nakama/contracts/overlays';
import { logger } from '../../core/logger.js';

// Both src/server/routes and dist/server/routes resolve to the application root.
const APP_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
/**
 * The pages under `/overlay/` that are NOT overlays for the scene: the chat look's settings and the desk (the
 * streamer's working view, never on the picture). Served the same way; never recognised in OBS.
 */
export const PLAIN_OVERLAY_PAGES = ['/overlay/chat/settings', '/overlay/chat/desk'] as const;
/** Every page served under `/overlay/`: each registered overlay's own page (`OVERLAYS`), then the plain pages. */
export const OVERLAY_PAGES: readonly string[] = [...OVERLAYS.map(o => o.path), ...PLAIN_OVERLAY_PAGES];
const ASSET_ROUTE = '/*';
/** No script, no fetch, no outside file: the page is fixed words and its own inline style. */
export const DESKTOP_MODE_CSP = "default-src 'none'; style-src 'unsafe-inline'";
/**
 * What an OBS source shows while its module is off (desktop C5): one plain page, not a 404, so a streamer who
 * switched to desktop by mistake knows why the companion left and where to switch back. Fixed words, no user data.
 */
export const DESKTOP_MODE_PAGE = [
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Nakama is in desktop mode</title>',
  '<style>html,body{margin:0;height:100%;background:transparent}',
  'body{display:flex;align-items:center;justify-content:center;font:600 28px/1.4 system-ui,sans-serif}',
  'main{max-width:36em;padding:1.2em 1.6em;border-radius:16px;background:rgba(16,18,24,.82);color:#f4f4f6;text-align:center}',
  'p{margin:.4em 0 0;font-weight:400;font-size:.7em;color:#c8cad2}</style></head>',
  '<body><main><h1 style="margin:0;font-size:1em">Nakama is in desktop mode</h1>',
  '<p>This OBS source shows your companion only while Nakama is set up for streaming.</p>',
  '<p>To stream again, open Nakama and choose Streamer in Settings, under How you use Nakama.</p>',
  '</main></body></html>',
].join('');
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.wasm': 'application/wasm',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};
const RESERVED_PREFIXES = new Set(['api', 'ws', 'avatar', 'overlay']);
const UI_DIST_ENV = 'NAKAMA_UI_DIST';
const DEFAULT_UI_DIST = 'packages/ui/dist';
const UI_ENTRY = 'index.html';

/** Where the overlay's UI build comes from: an env override (a scratch or film stack's own build) and a log. */
interface UiDistSource {
  override?: string | undefined;
  log: { warn(obj: object, msg: string): void; info(obj: object, msg: string): void };
}
const envUiDist = (): UiDistSource => ({ override: process.env[UI_DIST_ENV], log: logger });

async function isUiBuild(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory() && (await stat(join(dir, UI_ENTRY))).isFile();
  } catch {
    return false;
  }
}

/** The chosen build when it is a folder holding an index.html; otherwise the default, with one line saying so. */
async function resolveUiDist(appRoot: string, source: UiDistSource): Promise<string> {
  const fallback = join(appRoot, ...DEFAULT_UI_DIST.split('/'));
  const wanted = source.override?.trim();
  if (!wanted) return fallback;
  const candidate = resolve(wanted);
  if (await isUiBuild(candidate)) {
    source.log.info({ dir: candidate }, `overlay serves the UI build from ${UI_DIST_ENV}`);
    return candidate;
  }
  source.log.warn({ candidate, fallback }, `${UI_DIST_ENV} is not a UI build (needs a folder with ${UI_ENTRY}); serving ${DEFAULT_UI_DIST}`);
  return fallback;
}

function contained(root: string, file: string): boolean {
  const rel = relative(root, file);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * `active` gates only the OBS overlay pages (the streamer profile's module): off, they serve DESKTOP_MODE_PAGE.
 * Assets stay served.
 * `ui` picks the build (`NAKAMA_UI_DIST`, resolved once at startup); every file stays inside it.
 */
export async function overlayRoutes(
  app: FastifyInstance, appRoot = APP_ROOT, active: () => boolean = () => true, ui: UiDistSource = envUiDist(),
): Promise<void> {
  const directory = await resolveUiDist(appRoot, ui);
  const unavailable = (reply: FastifyReply) => reply.code(404).send({ error: 'overlay file unavailable' });
  async function sendFile(reply: FastifyReply, name: string, contentType: string) {
    try {
      const root = await realpath(directory);
      const file = await realpath(join(directory, name));
      // Canonical paths also refuse symlinks/junctions that lead outside the build.
      if (!contained(root, file)) return unavailable(reply);
      const info = await stat(file);
      if (!info.isFile()) return unavailable(reply);
      reply.type(contentType);
      reply.header('content-length', info.size);
      reply.header('x-content-type-options', 'nosniff');
      reply.header('cache-control', 'no-cache');
      return reply.send(createReadStream(file));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
      return unavailable(reply);
    }
  }

  for (const route of OVERLAY_PAGES) {
    app.get(route, async (_req, reply) => {
      if (!active()) {
        return reply.code(200).type('text/html; charset=utf-8').header('x-content-type-options', 'nosniff')
          .header('cache-control', 'no-cache').header('content-security-policy', DESKTOP_MODE_CSP).send(DESKTOP_MODE_PAGE);
      }
      return sendFile(reply, UI_ENTRY, 'text/html');
    });
  }
  app.get<{ Params: { '*': string } }>(ASSET_ROUTE, async (req, reply) => {
    // Fastify decodes once. Refuse residual encoding, Windows separators/ADS,
    // hidden files and dot segments before the file system sees the name.
    const name = req.params['*'];
    const parts = name.split('/');
    if (/[\\:%\x00-\x1f\x7f]/.test(name) || parts.some(part => !part || part.startsWith('.'))
      || RESERVED_PREFIXES.has(parts[0] ?? '')) return unavailable(reply);
    const contentType = CONTENT_TYPES[extname(name).toLowerCase()];
    if (!contentType) return unavailable(reply);
    return sendFile(reply, name, contentType);
  });
}
