/**
 * The security layer's routes (B1; docs/stream/README.md), behind the same local-control guard as every
 * route (server/http.ts):
 * - `GET /api/security/config`: the stored config (read through `readSecurityLayerConfig`), today's defaults, the
 *   addresses each channel accepts, the hard caps, and `active`: whether the layer is switched on in this build (its
 *   log is composed), so Settings never guesses;
 * - `PUT /api/security/config`: the WHOLE config. The body is never trusted: `setSecurity` re-reads it through the
 *   reader (unknown keys and channels dropped, a forbidden address or a bad value back to its default, a limit above
 *   the cap clamped). A missing channel takes its default. A body that is not an object is a 400 and writes nothing;
 * - `GET /api/security/log`: what the layer set aside (`entries`, oldest first) and the lines waiting for the streamer
 *   (`held`), sanitized text only (the log never stores the raw line). With no log composed: empty, `active: false`;
 * - `POST /api/security/held/:id/release` | `/discard`: the streamer's answer to one held line. A release runs the
 *   line's path exactly once; an unknown or already-answered id is a 404; nothing is ever released on its own. With no
 *   log composed these are a 409.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { SettingsStore } from '../../settings/store.js';
import type { SecurityLayerLog } from '../../security/layer/log.js';
import { ADDRESS_OPTIONS, DEFAULT_SECURITY_LAYER_CONFIG, HARD_CAPS, LAYER_CHANNELS, type SecurityLayerConfig } from '../../security/layer/contract.js';

interface SecurityRouteDeps {
  settings: Pick<SettingsStore, 'securityLayer' | 'setSecurity'>;
  /** The layer's one log (the composition's `securityLayer.log`); absent = the layer is not switched on yet. */
  log?: SecurityLayerLog;
}

const INACTIVE = "the safety layer isn't switched on yet";
const ANSWERS = { release: 'released', discard: 'discarded' } as const;

export async function securityRoutes(app: FastifyInstance, deps: SecurityRouteDeps): Promise<void> {
  const view = (config: SecurityLayerConfig) => ({
    config, defaults: DEFAULT_SECURITY_LAYER_CONFIG, options: ADDRESS_OPTIONS, caps: HARD_CAPS, channels: LAYER_CHANNELS, active: deps.log !== undefined,
  });

  app.get('/api/security/config', async () => view(deps.settings.securityLayer()));

  app.put<{ Body: unknown }>('/api/security/config', async (req, reply) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return reply.status(400).send({ error: 'invalid', message: 'the security settings must be an object of channels' });
    }
    return view(await deps.settings.setSecurity(body));
  });

  app.get('/api/security/log', async () =>
    deps.log ? { active: true, entries: deps.log.list(), held: deps.log.held() } : { active: false, entries: [], held: [] });

  const answer = (act: keyof typeof ANSWERS) => async (req: { params: { id: string } }, reply: FastifyReply) => {
    if (!deps.log) return reply.status(409).send({ error: 'inactive', message: INACTIVE });
    const id = req.params.id;
    // The log's own Map decides: an unknown, released or discarded id is false, so nothing runs twice.
    if (!deps.log[act](id)) return reply.status(404).send({ error: 'not_found', message: 'that line is not waiting any more' });
    return { ok: true, id, resolved: ANSWERS[act] };
  };
  app.post<{ Params: { id: string } }>('/api/security/held/:id/release', answer('release'));
  app.post<{ Params: { id: string } }>('/api/security/held/:id/discard', answer('discard'));
}
