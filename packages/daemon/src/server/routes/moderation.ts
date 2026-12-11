import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ModerationRefusal } from '../../stream/chat/moderationLog.js';
import { platformLink } from '../../security/moderation/actions.js';
import { moderationResult, type GateAnswer, type ModerationGate } from '../../security/moderation/gate.js';
import { asFields } from '../../security/moderation/proof.js';
import { createActionDiscovery, type ReadActions, type ModerationStatus } from '../../security/moderation/discovery.js';

export interface ModerationRouteDeps {
  gate: ModerationGate;
  unprovenAttempts?: () => number;
  readActions?: ReadActions;
}

/** A request and its proof are short. Anything longer is refused before it is parsed. */
const MAX_BODY_BYTES = 4_096;

const REFUSAL_STATUS: Record<ModerationRefusal, number> = {
  moderation_off: 503,
  no_proof: 403,
  bad_signature: 403,
  expired: 403,
  replayed: 403,
  action_not_allowed: 403,
  not_confirmed: 403,
  rate_limited: 429,
  bad_request: 400,
  failed: 502,
};

function answer(reply: FastifyReply, out: GateAnswer, request: unknown): FastifyReply {
  const result = moderationResult(out, request);
  if (out.ok) return reply.send({ ok: true, result });
  // Only past a valid proof: an unsigned caller, or anyone with moderation off, learns nothing.
  const fields = asFields(request);
  const link = out.reason === 'action_not_allowed' ? platformLink(fields.action, fields.platform) : undefined;
  return reply.code(REFUSAL_STATUS[out.reason]).send({ ok: false, reason: out.reason, result, ...(link ? { link } : {}) });
}

/**
 * The gate first, always. The route takes nothing but the request and its proof, so no chat row, name or
 * id from elsewhere can choose a target. A body that can't be read still leaves a line in the log.
 */
export async function moderationRoutes(app: FastifyInstance, deps: ModerationRouteDeps): Promise<void> {
  const discover = createActionDiscovery(deps.readActions ?? (async () => ({ ok: false })));
  app.get('/api/moderation/status', async (): Promise<ModerationStatus> => ({
    ...await discover(), ...deps.gate.status(), unprovenAttempts: deps.unprovenAttempts?.() ?? 0,
  }));
  app.post<{ Body?: { request?: unknown; proof?: unknown } }>(
    '/api/moderation/action',
    {
      bodyLimit: MAX_BODY_BYTES,
      errorHandler: async (_error, _req, reply) => answer(reply, await deps.gate.handle({}), undefined),
    },
    async (req, reply) => {
      const { request, proof } = req.body ?? {};
      return answer(reply, await deps.gate.handle({ request, proof }), request);
    },
  );
}
