import type { FastifyInstance } from 'fastify';
import type { AvatarCommand } from '../../avatar/types.js';
import type { SbConnectionState } from '../../stream/streamerBot/client.js';
import type { SettingsStore } from '../../settings/store.js';
import { patchStreamerSetup, remainingSetupSteps, type StreamerSetupPatch } from '../../settings/streamerSetup.js';
import { sbPort, sbProblem } from '../../stream/streamerBot/sbProblem.js';
import { showInBubble } from '../../brain/agents/day.js';
import type { EventBus } from '../../core/eventBus.js';
import type { ObsSetupDeps } from '../../stream/obs/obsSetup.js';
import { readStreamFacts } from '../../settings/facts.js';

/** What the setup reads from the Streamer.bot client. */
export interface SetupSb {
  state: SbConnectionState;
  lastError: string | undefined;
  url: string;
  passwordSet: boolean;
}

interface StreamerSetupRouteDeps {
  settings: SettingsStore;
  sb: () => SetupSb;
  /** The avatar hub (the OBS overlay and the setup's preview are its renderers). */
  hub: { readonly watched: boolean; send: (cmd: AvatarCommand) => void };
  /** Real chat lines (never test chats) prove Streamer.bot delivers chat. */
  bus?: EventBus;
  now?: () => number;
  /** The read-only OBS check and its connection (stream/obs/obsSetup.ts). */
  obs?: ObsSetupDeps;
}

const MAX_PORT = 65_535;

/** The latest real chat line, shown as the proof (memory only, never written). */
interface HeardLine {
  name: string;
  text: string;
  /** When the daemon received it (its own clock, like the panel's `since`). */
  at: number;
}
const HEARD_TEXT_MAX = 80;

/** The test lines: short, friendly, never from a model. */
const OVERLAY_TEST_LINE = 'Hello, stream!';
const CHAT_TEST_LINE = 'I can hear your chat!';
const TEST_SHOW_MS = 4000;
const TEST_VIEWER = 'Nakama test';

/**
 * The streamer setup (streamer profile, after the hatch): its record, chat's live status with a
 * plain reason, and two harmless test reactions. The tests go straight to the overlay (an `intent`
 * and a `think` bubble): they never enter the chat pipeline, so they wake no persona and spend no
 * tokens.
 */
export async function streamerSetupRoutes(app: FastifyInstance, deps: StreamerSetupRouteDeps): Promise<void> {
  let seq = 0;
  let heard: HeardLine | null = null;
  const now = deps.now ?? Date.now;
  deps.bus?.subscribe((e) => {
    if (e.type !== 'chat.message' || e.chat.test) return;
    heard = { name: (e.chat.displayName || e.chat.username).slice(0, HEARD_TEXT_MAX), text: e.chat.message.slice(0, HEARD_TEXT_MAX), at: now() };
  });
  const view = () => {
    const record = deps.settings.get().streamerSetup ?? null;
    return {
      due: record?.due ?? false,
      done: record?.done ?? [],
      overlayWorld: record?.overlayWorld ?? null,
      overlaySize: record?.overlaySize ?? null,
      shadowOff: record?.shadowOff ?? [],
      facecamRect: record?.facecamRect ?? null,
      sourceMarks: record?.sourceMarks ?? {},
      remaining: remainingSetupSteps(record),
    };
  };

  app.get('/api/streamer-setup', async () => view());

  // Set up streamer mode later, from Settings (A2's Q3). Opening the trial starts the Streamer.bot connection
  // for the test alone; the setup's own reads (chat, OBS) keep its lease and record a passing test; finishing sets the
  // streamer up only on a pass; leaving, finishing or a lapsed lease closes the test connection again.
  const trial = deps.settings.setupTrial;
  const setUp = () => readStreamFacts(deps.settings.get()).streamerSetUp;
  const trialView = () => ({ open: trial.isOpen(), setUp: setUp(), passed: trial.passed() });
  app.post('/api/streamer-setup/trial', async () => {
    if (!setUp()) await trial.open();
    return trialView();
  });
  app.delete('/api/streamer-setup/trial', async () => {
    await trial.close();
    return trialView();
  });
  app.post('/api/streamer-setup/trial/finish', async (_req, reply) => {
    const passed = trial.passed();
    if (trial.isOpen() && passed.length > 0) {
      await deps.settings.setStreamFacts({ streamerSetUp: true });
      // The setup was just walked in Settings: it is not owed again, so turning streaming on later (which makes the
      // profile streamer) never fills the window with the same setup a second time.
      await deps.settings.updateStreamerSetup((current) => (current ? { ...current, due: false } : current));
    }
    await trial.close();
    const answer = { ...trialView(), passed };
    if (!answer.setUp) {
      return reply.status(409).send({ ...answer, error: 'test_not_passed', message: 'Nothing connected yet: Streamer.bot was not reached and OBS was not showing your companion. Streamer mode is not set up.' });
    }
    return answer;
  });

  app.put<{ Body: StreamerSetupPatch }>('/api/streamer-setup', async (req, reply) => {
    // The patch is applied to the latest record inside the settings queue, never to a copy read before it (finding 5).
    const body = req.body ?? {};
    try {
      await deps.settings.updateStreamerSetup((current) => patchStreamerSetup(current, body));
    } catch (err) {
      if ((err as { statusCode?: unknown } | null)?.statusCode !== 400) throw err;
      return reply.status(400).send({ error: 'bad_setup', message: err instanceof Error ? err.message : String(err) });
    }
    return view();
  });

  // since = the panel's Connect time: only a line received after it is proof.
  app.get<{ Querystring: { since?: string } }>('/api/streamer-setup/chat', async (req) => {
    const sb = deps.sb();
    trial.touch();
    if (sb.state === 'connected') trial.prove('chat');
    const since = Number(req.query.since ?? 0) || 0;
    return { state: sb.state, problem: sbProblem(sb), port: sbPort(sb.url), heard: heard && heard.at >= since ? heard : null };
  });

  const react = (kind: string, line: string) => {
    deps.hub.send({ v: 1, cmd: 'intent', id: `setup_${kind}_${++seq}`, kind, user: TEST_VIEWER, speak: false });
    showInBubble((cmd) => deps.hub.send(cmd), line, TEST_SHOW_MS);
    return { watching: deps.hub.watched };
  };
  // A celebratory reaction the renderer already knows (a follow's), voice off.
  app.post('/api/streamer-setup/test-overlay', async () => react('follow', OVERLAY_TEST_LINE));
  app.post('/api/streamer-setup/test-chat', async () => react('mention', CHAT_TEST_LINE));

  const obs = deps.obs;
  if (!obs) return;
  const connection = () => ({ port: obs.port(), passwordSet: obs.passwordSet() });

  // Look (only look) into OBS: when a Browser Source shows our overlay, the setup's OBS step ticks itself.
  app.get('/api/streamer-setup/obs', async () => {
    const seen = await obs.check();
    trial.touch();
    if (seen.state === 'found') trial.prove('obs');
    if (seen.state === 'found') {
      await deps.settings.updateStreamerSetup((record) => (record && !record.done.includes('obs') ? patchStreamerSetup(record, { finished: 'obs' }) : null));
    }
    return { ...connection(), ...seen };
  });

  // The connection: the port, and the password (stored in the secure key store, never sent back).
  app.put<{ Body: { port?: unknown; password?: unknown; clearPassword?: unknown } }>('/api/streamer-setup/obs', async (req, reply) => {
    const { port, password, clearPassword } = req.body ?? {};
    if (port !== undefined && (!Number.isInteger(port) || (port as number) < 1 || (port as number) > MAX_PORT)) {
      return reply.status(400).send({ error: 'bad_obs', message: 'port must be a whole number from 1 to 65535' });
    }
    if (password !== undefined && typeof password !== 'string') return reply.status(400).send({ error: 'bad_obs', message: 'password must be text' });
    if (clearPassword !== undefined && typeof clearPassword !== 'boolean') return reply.status(400).send({ error: 'bad_obs', message: 'clearPassword must be true or false' });
    if (port !== undefined) await obs.savePort(port as number);
    if (clearPassword) await obs.savePassword(null);
    else if (password) await obs.savePassword(password as string);
    return connection();
  });
}
