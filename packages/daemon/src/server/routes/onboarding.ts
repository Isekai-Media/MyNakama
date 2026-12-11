import type { FastifyInstance } from 'fastify';
import { ONBOARDING_ARRIVED_PATH, ONBOARDING_LOG_PATH, ONBOARDING_MEET_PATH, type ArrivalBrain, type MeetAnswer } from '@nakama/contracts/onboarding';
import { onboardingState } from '../../settings/onboarding.js';
import type { SettingsStore } from '../../settings/store.js';
import { parseFirstMeeting, writeFirstMeeting } from '../../onboarding/firstMeeting.js';
import { meetLine, parseFirstRunLog } from '../../onboarding/firstRun.js';
import { brainReader } from '../../onboarding/arrival.js';
import { logger } from '../../core/logger.js';

interface OnboardingRouteDeps {
  settings: SettingsStore;
  /** The profile's module set: re-applied once the first run completes, so the first-run hold releases at once.
   *  Omitted = nothing is held by the first run here. */
  profile?: { refresh(): Promise<void> };
  /** The Brain word now (`onboarding/arrival.ts` brainReader). Omitted = the settings alone decide. */
  brain?: () => Promise<ArrivalBrain>;
  /** The active companion's name, the card's wake word (D6). Omitted = no name: the card says type. */
  companionName?: () => Promise<string | null>;
  /** One line in the companion's bubble on the desktop (the end of the first run). Omitted = the meet route says
   *  nothing aloud and still answers with the line it would have shown. */
  say?: (text: string) => void;
}

/**
 * The first run: whether it is needed, its completion (the first memory, then done), the Arrive card and its
 * dismissal, the first run's log, and the companion's first line when the user meets it. `GET /api/onboarding` is an
 * open read and carries the Brain word on every read: the tray reads it there. Every card is built with the stored wake
 * settings and the active companion's name, so its wake phrase (the bare name) and its talk word follow them.
 */
export async function onboardingRoutes(app: FastifyInstance, deps: OnboardingRouteDeps): Promise<void> {
  const brain = deps.brain ?? brainReader({ settings: () => deps.settings.get(), rows: () => [] });
  const name = async (): Promise<string | null> => { try { return (await deps.companionName?.()) ?? null; } catch { return null; } };

  app.get('/api/onboarding', async () => {
    const settings = deps.settings.get();
    // A fresh install seeded before the started marker: mark it now, so the profile choice that
    // follows cannot retire the first run.
    if (onboardingState(settings).needed && !settings.onboarding?.startedAt) await deps.settings.markOnboardingStarted(new Date());
    const current = deps.settings.get();
    return onboardingState(current, { brain: await brain(), wake: current.conversation?.wake, name: await name() });
  });

  app.post<{ Body: unknown }>('/api/onboarding/complete', async (req, reply) => {
    const parsed = parseFirstMeeting(req.body);
    if (!parsed.ok) return reply.status(400).send({ error: 'invalid_answers', message: parsed.reason });
    const at = new Date();
    const settings = deps.settings.get();
    // An owed first run sets `streamerSetUp` from its own streamer answer (yes = set up, through the setup
    // steps it just walked; no = not); finishing then leaves streaming off whatever was answered (completeOnboarding).
    // A re-run from Settings owes nothing and changes no fact.
    if (onboardingState(settings).needed && settings.profile) {
      await deps.settings.setStreamFacts({ streamerSetUp: settings.profile === 'streamer', streamingNow: false });
    }
    await writeFirstMeeting(settings.dataDir, { profile: settings.profile ?? null, answers: parsed.answers, at, micRefused: parsed.micRefused });
    const done = await deps.settings.completeOnboarding(at);
    await deps.profile?.refresh();
    logger.info({ firstRun: 'complete', streamerSetUp: done.streamerSetUp === true }, 'first run: finished');
    return onboardingState(done, { brain: await brain(), micRefused: parsed.micRefused, wake: done.conversation?.wake, name: await name() });
  });

  /** The Arrive card was dismissed ("Got it", or the window closed on it): it is not owed again until a re-run. */
  app.post(ONBOARDING_ARRIVED_PATH, async () => {
    const done = await deps.settings.markArrived(new Date());
    return onboardingState(done, { brain: await brain(), wake: done.conversation?.wake, name: await name() });
  });

  /** One line of the first run's log: the step, what happened, a token for the answer, Nakama's own reason. */
  app.post<{ Body: unknown }>(ONBOARDING_LOG_PATH, async (req, reply) => {
    const parsed = parseFirstRunLog(req.body);
    if (!parsed.ok) return reply.status(400).send({ error: 'invalid_log_line', message: parsed.reason });
    const { step, event, kind, reason } = parsed.line;
    if (event === 'failed') logger.warn({ firstRun: step, event, kind, reason }, 'first run: a step failed');
    else logger.info({ firstRun: step, event, kind }, 'first run: step');
    return { ok: true };
  });

  /** "Meet <name> now?" yes: the companion's first line, by the user's name, in its bubble on the desktop. */
  app.post(ONBOARDING_MEET_PATH, async (): Promise<MeetAnswer> => {
    const word = await brain();
    const said = meetLine(deps.settings.get().userName, word);
    deps.say?.(said);
    logger.info({ firstRun: 'meet', brain: word, named: Boolean(deps.settings.get().userName) }, 'first run: meeting the companion');
    return { brain: word, said };
  });
}
