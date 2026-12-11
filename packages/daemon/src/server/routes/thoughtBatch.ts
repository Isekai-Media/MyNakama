import type { FastifyInstance } from 'fastify';
import type { ThoughtBatchRefusal, ThoughtBatchRequest } from '@nakama/contracts/personas';
import { PersonaNotFoundError, type PersonaStore } from '../../personas/store.js';
import { buildThoughtPrompt, parseThoughtBatch, thoughtCount } from '../../personas/thoughtBatch.js';

/** What one ask of the data seat answers: the pool's own turn result, the fields this route reads. */
interface ThoughtAskResult {
  ok: boolean;
  reply?: string;
  error?: string;
}

export interface ThoughtBatchRouteDeps {
  store: Pick<PersonaStore, 'read'>;
  /** The persona whose CLIs are running now: the data seat speaks for it alone. */
  activeId: () => string | undefined;
  /** One turn of the persona's existing data seat (`cliPool.submit('data', …)`); no new spawn path. */
  ask: (prompt: string) => Promise<ThoughtAskResult>;
  /** The data seat's hourly budget: false spends nothing and refuses. */
  allow: () => boolean;
}

const REFUSAL_LINE: Record<ThoughtBatchRefusal, string> = {
  not_on: 'Turn this persona On first: its own CLI writes the thoughts.',
  budget: "The data seat's hourly budget is spent. Try again later.",
  no_answer: 'The CLI gave no thoughts back. Try again.',
};

const refuse = (code: ThoughtBatchRefusal, detail?: string) => ({ error: code, message: detail ? `${REFUSAL_LINE[code]} (${detail})` : REFUSAL_LINE[code] });

/** `POST /api/personas/:id/thoughts` — a batch of idle thought cues, handed back as a queue; nothing is saved. */
export async function thoughtBatchRoutes(app: FastifyInstance, deps: ThoughtBatchRouteDeps): Promise<void> {
  app.post<{ Params: { id: string }; Body: ThoughtBatchRequest | undefined }>('/api/personas/:id/thoughts', async (req, reply) => {
    const id = req.params.id;
    let persona;
    try {
      persona = await deps.store.read(id);
    } catch (err) {
      if (err instanceof PersonaNotFoundError) return reply.status(404).send({ error: 'not_found', id });
      throw err;
    }
    if (deps.activeId() !== id) return reply.status(409).send(refuse('not_on'));
    if (!deps.allow()) return reply.status(429).send(refuse('budget'));
    const count = thoughtCount(req.body?.count);
    const result = await deps.ask(buildThoughtPrompt({ name: persona.displayName || persona.name, seeds: persona.avatar?.thoughtSeeds ?? [] }, count));
    const thoughts = result.ok && result.reply ? parseThoughtBatch(result.reply, count) : [];
    if (thoughts.length === 0) return reply.status(502).send(refuse('no_answer', result.ok ? undefined : result.error));
    return { thoughts };
  });
}
