import type { FastifyInstance } from 'fastify';
import type { ConversationService } from '../../avatar/conversation.js';
import type { CompanionBody } from '../../avatar/body.js';
import type { BrainBus } from '../../brain/bus.js';
import { BRAIN_BRIEF_ROUTE, BRAIN_LOAD_ROUTE, type BrainBrief, type BrainLoad, type VoiceSpool } from '@nakama/contracts/brain';

/**
 * The brain's two local surfaces:
 *
 * - `GET /api/brain/skill-book`: the skill book as it stands for the body in use, chapter by chapter, each row open
 *   or closed with its reason. The Studio's "what your companion can do" list reads this; it is generated from the
 *   same file as the brain's brief (`@nakama/contracts/skillBook`).
 * - `POST /api/brain/stand-in` `{ reply, waitMs? }`: the stand-in brain. `reply` is handled exactly as the reply of
 *   the brain in the seat to a sentence the streamer spoke (`ConversationService.standIn`, which calls the same
 *   function the spoken turn does), so a test or `scripts/dev/brain-stand-in.mjs` can send skill lines and read back
 *   where the body ended up. No model is called and nothing is spoken.
 *
 * - `GET /api/brain/load`: THE PERSONA LOAD STATE (the spool-up). `{ loaded, holding, seats }`: `seats` is one line
 *   per CLI that must check in (`id`, `step`: starting | briefed | ready | silent, `text`, `forMs`, `late`),
 *   `holding` the ids not checked in yet, `loaded` true when none is, `voice` the voice's part (off | waiting | spoke,
 *   brain/voiceFirstLine). The persona page reads it; the shape is `BrainLoad` in `@nakama/contracts/brain`.
 *
 * All three sit behind the daemon's local control guard like every route (loopback hosts, the panel's origins): a trusted
 * local control, in the class of the Studio's buttons. Nothing here is reachable from chat.
 */
export async function brainRoutes(app: FastifyInstance, deps: { conversation: Pick<ConversationService, 'standIn'>; body: Pick<CompanionBody, 'capabilities' | 'connected'>; bus?: Pick<BrainBus, 'loaded' | 'holding' | 'health'>; voice?: () => VoiceSpool; brief?: () => BrainBrief }): Promise<void> {
  app.get(BRAIN_LOAD_ROUTE, async (): Promise<BrainLoad> => ({
    v: 1, loaded: deps.bus?.loaded() ?? true, holding: deps.bus?.holding() ?? [], seats: deps.bus?.health() ?? [], voice: deps.voice?.() ?? 'off',
  }));
  // THE BRIEF ONCE: whether the Brain's session holds its brief, what made it stale, the last re-brief (avatar/briefFlag.ts).
  app.get(BRAIN_BRIEF_ROUTE, async (): Promise<BrainBrief> => deps.brief?.() ?? { v: 1, mode: 'off', current: false, stale: [], last: null });
  app.get('/api/brain/skill-book', async () => ({ connected: deps.body.connected, ...deps.body.capabilities() }));
  app.post<{ Body: { reply?: unknown; waitMs?: unknown } }>('/api/brain/stand-in', async (request, reply) => {
    const text = request.body?.reply;
    if (typeof text !== 'string' || !text.trim()) return reply.code(400).send({ ok: false, error: 'reply must be a line of text' });
    const waitMs = typeof request.body?.waitMs === 'number' ? request.body.waitMs : undefined;
    return deps.conversation.standIn(text, waitMs);
  });
}
