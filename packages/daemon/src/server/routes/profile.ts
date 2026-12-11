import type { FastifyInstance } from 'fastify';
import { isNakamaProfile } from '../../settings/profile.js';
import type { ProfileService } from '../../settings/profileService.js';

interface ProfileRouteDeps {
  profile: ProfileService;
}

/** The profile (Settings, the first run and the tray): read it with each choice's availability and each module's
 *  state, switch it live. A profile this build does not offer is refused with 409. */
export async function profileRoutes(app: FastifyInstance, deps: ProfileRouteDeps): Promise<void> {
  app.get('/api/profile', async () => deps.profile.snapshot());

  app.put<{ Body: unknown }>('/api/profile', async (req, reply) => {
    const body = req.body;
    const profile = body && typeof body === 'object' ? (body as { profile?: unknown }).profile : undefined;
    if (!isNakamaProfile(profile)) {
      return reply.status(400).send({ error: 'invalid_profile', message: 'profile must be "streamer" or "desktop"' });
    }
    if (profile !== deps.profile.current() && !deps.profile.offered(profile)) {
      return reply.status(409).send({ error: 'profile_not_offered', message: `the ${profile} profile is not offered yet` });
    }
    return deps.profile.switchTo(profile);
  });
}
