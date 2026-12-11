import type { FastifyInstance } from 'fastify';
import { detectCli } from '../../cli/detect.js';
import { companionLaunch, companionRefusal, isFirstRun, validateCompanionChoice, type CompanionCliDetector } from '../../cli/companion.js';
import type { BrainSwap, CompanionCliSnapshot, CompanionCliStatus } from '../../cli/companionTypes.js';
import { findCliAdapter } from '../../cli/adapters.js';
import { preferInstall } from '../../cli/path.js';
import type { SettingsStore } from '../../settings/store.js';
import { ConversationCatalog } from '../../cli/conversationCatalog.js';

interface CliRouteDeps {
  conversation?: ConversationCatalog;
  /** The Settings companion-CLI picker; omitted = only the per-command PATH check is served. */
  companion?: {
    detector: CompanionCliDetector;
    settings: SettingsStore;
    /** The live swap onto a saved choice (cli/brainSwitch): relaunch, then the self-check. */
    swap?: (options: { wakeCompanion: boolean }) => Promise<BrainSwap>;
  };
}

export async function cliRoutes(app: FastifyInstance, deps: CliRouteDeps = {}): Promise<void> {
  const conversation = deps.conversation ?? (deps.companion && new ConversationCatalog(deps.companion.detector));
  if (conversation) app.get('/api/cli/conversation', () => conversation.current());
  app.get<{ Querystring: { command?: string } }>('/api/cli/detect', async (req, reply) => {
    const command = (req.query.command ?? '').trim();
    if (!command) {
      return reply.status(400).send({ error: 'missing_command' });
    }
    return await detectCli(command);
  });

  const companion = deps.companion;
  if (!companion) return;
  const snapshot = (clis: CompanionCliStatus[]): CompanionCliSnapshot => {
    const settings = companion.settings.get();
    const choice = settings.companionCli ?? null;
    const launch = choice && companionLaunch({ command: '', args: [], cwd: null, env: {} }, choice);
    return {
      choice, firstRun: isFirstRun(settings), refusal: companionRefusal(choice ?? undefined, '', clis),
      launch: launch ? { command: launch.command, args: launch.args } : null, clis, detectedAt: companion.detector.detectedAt,
      ...(companion.detector.pathSource ? { pathSource: companion.detector.pathSource } : {}),
    };
  };

  app.get('/api/cli/companion', async () => snapshot(await companion.detector.current()));

  /** Re-detect on demand: the user's shell PATH read again, one `--version` call per install, never a prompt. */
  app.post('/api/cli/companion/detect', async () => snapshot(await companion.detector.refresh()));
  app.post('/api/cli/companion', async () => snapshot(await companion.detector.refresh()));

  /** Choose which install of a CLI Nakama runs: one of the detected ones, or null for the first
   *  on the user's PATH. Takes effect at once: the running companion relaunches on it. Codex has no pick: it always
   *  runs its newest copy (cli/providers/codex/installs.ts), and a saved Codex pick is left in settings, unread. */
  app.put<{ Body: unknown }>('/api/cli/companion/install', async (req, reply) => {
    const { cli, path = null } = (req.body && typeof req.body === 'object' ? req.body : {}) as { cli?: unknown; path?: unknown };
    const adapter = findCliAdapter(cli);
    const status = adapter && (await companion.detector.current()).find((s) => s.id === adapter.id);
    if (!adapter || !status) return reply.status(400).send({ error: 'unknown_cli', message: `unknown CLI '${String(cli)}'` });
    if (adapter.id === 'codex') {
      return reply.status(400).send({ error: 'newest_only', message: 'Nakama always runs the newest Codex on this computer, so there is no copy to choose.' });
    }
    if (path !== null && !status.installs.some((i) => i.path === path)) {
      return reply.status(400).send({ error: 'unknown_install', message: `That install of ${adapter.label} was not detected. Check installed CLIs, then choose again.` });
    }
    await companion.settings.chooseCliInstall(adapter.id, path as string | null);
    preferInstall(adapter.command, path as string | null);
    const clis = await companion.detector.refresh();
    const swap = await companion.swap?.({ wakeCompanion: false });
    return { ...snapshot(clis), ...(swap ? { swap } : {}) };
  });

  /** Save the choice only when it is usable now, then swap the running brain onto it (no restart). */
  app.put<{ Body: unknown }>('/api/cli/companion', async (req, reply) => {
    const clis = await companion.detector.current();
    const result = validateCompanionChoice(req.body, clis);
    if (!result.ok) return reply.status(400).send({ error: 'unusable_choice', message: result.reason });
    // The first save of a first run also wakes the companion (seeded disabled), so it hatches thinking.
    const wakeCompanion = isFirstRun(companion.settings.get());
    await companion.settings.chooseCompanionCli(result.choice);
    const swap = await companion.swap?.({ wakeCompanion });
    return { ...snapshot(clis), ...(swap ? { swap } : {}) };
  });
}
