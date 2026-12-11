import type { FastifyInstance } from 'fastify';
import type { ObsScenes } from '../../stream/obs/sceneSubscription.js';
import type { SettingsStore } from '../../settings/store.js';
import { isSceneName } from '../../settings/obsScenes.js';

/**
 * The OBS status surface, any scene's sources, and the two saves of Nakama's own scene settings. Nothing here changes
 * OBS: the observer sends only read requests, and a save changes a settings file.
 */
export async function obsScenesRoutes(app: FastifyInstance, deps: { scenes: ObsScenes; settings: SettingsStore }): Promise<void> {
  app.get('/api/obs/scene', async () => deps.scenes.snapshot());
  // Any scene's sources, for the Studio's dropdown (one GetVideoSettings and one GetSceneItemList at most). A refusal is
  // its problem kind: a name that is not one 400, a scene OBS does not list 404, OBS not answering 503; never a 500.
  app.get<{ Querystring: { scene?: unknown } }>('/api/obs/scene-sources', async (request, reply) => {
    const scene = request.query.scene;
    if (!isSceneName(scene)) return reply.code(400).send({ problem: 'unknown-scene' });
    const answer = await deps.scenes.sourcesOf(scene).catch(() => ({ problem: 'unreachable' as const }));
    if (!('problem' in answer)) return answer;
    return reply.code(answer.problem === 'unknown-scene' ? 404 : 503).send(answer);
  });
  app.put('/api/obs/scenes', async request => {
    await deps.settings.saveObsScenes(request.body);
    deps.scenes.refreshMapping();
    return deps.scenes.snapshot();
  });
  app.put('/api/obs/scene-energies', async request => {
    await deps.settings.saveObsSceneEnergies(request.body);
    deps.scenes.refreshMapping();
    return deps.scenes.snapshot();
  });
  app.addHook('onReady', async () => deps.scenes.start());
  app.addHook('onClose', async () => deps.scenes.stop());
}
