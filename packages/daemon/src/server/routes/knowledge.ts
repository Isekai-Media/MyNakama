/**
 * The knowledge root's routes (the Nakama Knowledge Root contract; review 7d), behind the same local-control guard as
 * every route (server/http.ts):
 * - `GET /api/knowledge`: the session's root, its status (default or chosen, valid, fallback, flags), notes and size;
 * - `POST /api/knowledge/root {path, mode}`: a path change. `mode` is the enum move | copy | fresh; the folder is
 *   validated first (a refusal is a 400 with its reason, and nothing is written); the copy runs with the store's
 *   writes held; the session switches and the store reopens; the old root is NEVER deleted (Move leaves MOVED.md);
 * - `POST /api/knowledge/reveal`: opens the root in the file manager. It takes NO path from the request: the root is
 *   re-validated at call time and opened with an argv array, never through a shell.
 */
import type { FastifyInstance } from 'fastify';
import { spawn } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { logger } from '../../core/logger.js';
import type { SettingsStore } from '../../settings/store.js';
import type { MemoryStore } from '../../memory/store.js';
import { settleInto, type KnowledgeRoot } from '../../memory/knowledge/open.js';
import { CHANGE_MODES, changeRoot, countNotes, type ChangeMode } from '../../memory/knowledge/migrate.js';
import { defaultRoot, markerOwner, validateRoot, writeMarker } from '../../memory/knowledge/root.js';

/** The file manager per platform; the root is its ONE argument. */
export const REVEAL_COMMAND: Partial<Record<NodeJS.Platform, string>> & { linux: string } = { win32: 'explorer.exe', darwin: 'open', linux: 'xdg-open' };

export interface KnowledgeRouteDeps {
  holder: KnowledgeRoot;
  settings: Pick<SettingsStore, 'get' | 'setKnowledge'>;
  memory: Pick<MemoryStore, 'exclusive' | 'reopen'>;
  /** Runs the file manager (tests inject one). Always an argv array, never a shell. */
  opener?: (command: string, args: string[]) => void;
}

function openDetached(command: string, args: string[]): void {
  const child = spawn(command, args, { shell: false, detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', (err) => logger.warn({ err: String(err) }, 'reveal could not start the file manager'));
  child.unref();
}

/** The size of the notes (dot-folders excluded), for the Settings field. */
async function bytesOf(dir: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
    const p = join(dir, entry.name);
    if (entry.isDirectory()) total += await bytesOf(p);
    else if (entry.isFile() && entry.name.endsWith('.md')) total += (await stat(p)).size;
  }
  return total;
}

export async function knowledgeRoutes(app: FastifyInstance, deps: KnowledgeRouteDeps): Promise<void> {
  const { holder, settings, memory } = deps;
  const opener = deps.opener ?? openDetached;

  app.get('/api/knowledge', async () => {
    const status = holder.status();
    // The notes and the companion's notebook, counted where they live (memory/knowledge/layout.ts); the size is the whole folder's.
    const notes = (await countNotes(holder.notes())) + (await countNotes(holder.notebook()));
    return { ...status, notes, bytes: await bytesOf(status.root), defaultRoot: await defaultRoot(holder.ctx) };
  });

  app.post<{ Body: { path?: unknown; mode?: unknown } }>('/api/knowledge/root', async (req, reply) => {
    const mode = req.body?.mode;
    if (typeof mode !== 'string' || !(CHANGE_MODES as readonly string[]).includes(mode)) {
      return reply.status(400).send({ error: 'invalid_mode', message: `mode must be one of ${CHANGE_MODES.join(', ')}` });
    }
    const raw = req.body?.path;
    if (raw !== null && typeof raw !== 'string') return reply.status(400).send({ error: 'invalid_path', message: 'path is a folder path, or null for the default' });
    const configured = raw === null ? null : raw.trim();
    const target = configured ?? (await defaultRoot(holder.ctx));
    const check = await validateRoot(target, holder.ctx);
    if (!check.ok) return reply.status(400).send({ error: 'refused', code: check.code, message: check.reason, ...(check.suggest ? { suggest: check.suggest } : {}) });

    const from = holder.root();
    const result = await memory.exclusive(async () => {
      const { copied } = await changeRoot(from, check.root!, mode as ChangeMode);
      await writeMarker(check.root!, await markerOwner(check.root!, holder.ctx));
      // A folder from before the layout (or a copy of one) is put into `memories/` before any store looks at it.
      await settleInto(check.root!);
      const migratedAt = settings.get().knowledge?.migratedAt;
      await settings.setKnowledge({ root: configured, ...(migratedAt ? { migratedAt } : {}) });
      holder.switchTo(check, configured);
      return copied;
    });
    await memory.reopen();
    logger.info({ mode, from, to: check.root, copied: result }, 'knowledge root changed');
    return { ok: true, mode, root: check.root, copied: result, flags: check.flags };
  });

  app.post('/api/knowledge/reveal', async (_req, reply) => {
    // No path is read from the request: the session's root, re-validated now.
    const check = await validateRoot(holder.root(), holder.ctx);
    if (!check.ok) return reply.status(409).send({ error: 'root_not_valid', code: check.code, message: check.reason });
    opener(REVEAL_COMMAND[process.platform] ?? REVEAL_COMMAND.linux, [check.root!]);
    return { ok: true };
  });
}
