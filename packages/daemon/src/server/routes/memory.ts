import type { FastifyInstance, FastifyReply } from 'fastify';
import { checkNotePath, type MemoryStore } from '../../memory/store.js';
import type { MemoryIndex } from '../../memory/search.js';
import { buildGraph } from '../../memory/graph.js';
import { MEMORY_CATEGORIES, isMemoryCategory } from '../../memory/categorize.js';

export interface MemoryRouteDeps {
  store: Pick<MemoryStore, 'list' | 'read' | 'setCategory' | 'delete'> & Partial<Pick<MemoryStore, 'refreshShown'>>;
  index: Pick<MemoryIndex, 'search'>;
}

const SEARCH_LIMIT = 30;

/** A 400 for a path outside memory, a 404 for a note that is not there, else rethrow. */
function refuse(reply: FastifyReply, err: unknown) {
  const status = (err as { statusCode?: number }).statusCode;
  if (status === 400) return reply.status(400).send({ error: 'bad_path', message: (err as Error).message });
  if (status === 404 || (err as { code?: string }).code === 'ENOENT') return reply.status(404).send({ error: 'no_such_note' });
  throw err;
}

/**
 * The Memories page: the notes (with their domain), one note, search, the map, and the customer's two
 * writes on their own notes, each confirmed on the page first: fix a note's category, delete a note
 * (a real delete of the file). Nothing creates or edits a note's text from here.
 */
export async function memoryRoutes(app: FastifyInstance, deps: MemoryRouteDeps): Promise<void> {
  // The companion's notebook is listed with the notes, and it writes its own files: read it again first (F11).
  app.get('/api/memory/tree', async () => { await deps.store.refreshShown?.(); return { notes: deps.store.list() }; });

  app.get<{ Querystring: { path?: string } }>('/api/memory/note', async (req, reply) => {
    try {
      return await deps.store.read(checkNotePath(req.query.path ?? ''));
    } catch (err) {
      return refuse(reply, err);
    }
  });

  app.get<{ Querystring: { q?: string } }>('/api/memory/search', async (req) => ({ hits: deps.index.search(req.query.q ?? '', SEARCH_LIMIT) }));

  app.get('/api/memory/graph', async () => { await deps.store.refreshShown?.(); return buildGraph(deps.store.list()); });

  app.put<{ Body: { path?: unknown; category?: unknown } }>('/api/memory/note/category', async (req, reply) => {
    const { path, category } = req.body ?? {};
    if (typeof path !== 'string') return reply.status(400).send({ error: 'bad_path', message: 'path is required' });
    if (!isMemoryCategory(category)) return reply.status(400).send({ error: 'bad_category', message: `category must be one of ${MEMORY_CATEGORIES.join(', ')}` });
    try {
      const note = await deps.store.setCategory(checkNotePath(path), category, new Date());
      return { path: note.path, category: note.category };
    } catch (err) {
      return refuse(reply, err);
    }
  });

  app.delete<{ Querystring: { path?: string } }>('/api/memory/note', async (req, reply) => {
    try {
      const path = checkNotePath(req.query.path ?? '');
      await deps.store.delete(path);
      return { deleted: path };
    } catch (err) {
      return refuse(reply, err);
    }
  });
}
