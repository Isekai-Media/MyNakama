import type { FastifyInstance } from 'fastify';
import type { EntitlementStore } from '../../entitlement/store.js';
import type { Tier } from '../../entitlement/entitlement.js';

interface EntitlementRouteDeps {
  entitlement: EntitlementStore;
}

const TIERS: readonly Tier[] = ['free', 'pro', 'ultra'];
const isTier = (v: unknown): v is Tier => typeof v === 'string' && (TIERS as readonly string[]).includes(v);

/**
 * The entitlement REST surface (s-entitlement-gate). Lets the UI read the current
 * tier/trial state, start the one-time Pro trial, and — for building/testing every
 * tier without a purchase — set a dev override. All mutations persist via the store.
 */
export async function entitlementRoutes(app: FastifyInstance, deps: EntitlementRouteDeps): Promise<void> {
  // Current tier + trial snapshot for Settings / Mission Control.
  app.get('/api/entitlement', async () => deps.entitlement.snapshot());

  // Activate the one-time 3-day Pro trial (free tier only; fails if already used).
  app.post('/api/entitlement/trial', async (_req, reply) => {
    const result = await deps.entitlement.mutate((e) => e.activateTrial());
    if (!result.ok) {
      return reply.status(409).send({ error: 'trial_unavailable', message: result.reason, snapshot: deps.entitlement.snapshot() });
    }
    return { ok: true, snapshot: deps.entitlement.snapshot() };
  });

  // Dev-only: force an effective tier (or null to clear) to simulate lite/pro/ultra.
  app.post<{ Body: { tier?: Tier | null } }>('/api/entitlement/dev-override', async (req, reply) => {
    const tier = req.body?.tier ?? null;
    if (tier !== null && !isTier(tier)) {
      return reply.status(400).send({ error: 'invalid', message: 'tier must be free|pro|ultra or null' });
    }
    await deps.entitlement.mutate((e) => e.setDevOverride(tier));
    return deps.entitlement.snapshot();
  });

  // Set the OWNED tier (purchase / restore flow).
  app.post<{ Body: { tier?: Tier } }>('/api/entitlement/tier', async (req, reply) => {
    const tier = req.body?.tier;
    if (!isTier(tier)) {
      return reply.status(400).send({ error: 'invalid', message: 'tier must be free|pro|ultra' });
    }
    await deps.entitlement.mutate((e) => e.setTier(tier));
    return deps.entitlement.snapshot();
  });
}
