import { MODULE_IDS } from '@nakama/contracts/modules';
import type { HoldRule, ModuleRegistry, ModuleRuntime } from './moduleRegistry.js';
import type { NakamaProfile } from './profile.js';
import { firstRunExempt } from './facts.js';
import type { NakamaSettings } from './types.js';

/** Module ids: the contract's own (`@nakama/contracts/modules`); consumers gate on these through `ModuleRegistry.isActive`. */
export { MODULE_IDS };

const STREAMER: readonly NakamaProfile[] = ['streamer'];
const DESKTOP: readonly NakamaProfile[] = ['desktop'];
const EVERY_PROFILE: readonly NakamaProfile[] = ['streamer', 'desktop'];

/** The live services a module drives; structural, so this file knows no concrete class. */
interface ProfileModuleDeps {
  /** The Streamer.bot WebSocket client (connects on start, disconnects on stop). */
  streamerBot: ModuleRuntime;
  /** The persona sessions the companion thinks with. */
  companionBrain: ModuleRuntime;
  /** The desktop window (the Tauri shell opens it while this runs; the page follows the event). */
  desktopPresenter: ModuleRuntime;
  /** Behaviour scripts written ahead of time (rules now; a model on a schedule later). */
  choreographer?: ModuleRuntime;
}

/**
 * The module catalog, in start order. Gates (no runtime) are read where their work happens:
 * chat and alerts at the Streamer.bot callbacks, the OBS overlay at its page routes.
 */
export function registerProfileModules(registry: ModuleRegistry, deps: ProfileModuleDeps): void {
  registry.register({ id: MODULE_IDS.streamerBot, label: 'Streamer.bot client', profiles: STREAMER, runtime: deps.streamerBot });
  registry.register({ id: MODULE_IDS.chatWatcher, label: 'Chat watcher', profiles: STREAMER });
  registry.register({ id: MODULE_IDS.alerts, label: 'Alerts', profiles: STREAMER });
  registry.register({ id: MODULE_IDS.obsOverlay, label: 'OBS overlay source', profiles: STREAMER });
  registry.register({ id: MODULE_IDS.desktopPresenter, label: 'Desktop presenter', profiles: DESKTOP, runtime: deps.desktopPresenter });
  registry.register({ id: MODULE_IDS.companionBrain, label: 'Companion brain', profiles: EVERY_PROFILE, runtime: deps.companionBrain });
  registry.register({ id: MODULE_IDS.choreographer, label: 'Choreographer', profiles: STREAMER, ...(deps.choreographer ? { runtime: deps.choreographer } : {}) });
}

/**
 * The holds on the module set, from the settings as they are now. The desktop presenter is held
 * 'first-run' until the first run has completed, so the companion never appears on the desktop before
 * it hatches; that includes a folder that never started a first run with the desktop profile saved
 * (onboarding.ts asks that folder for one). `ProfileService` passes this to every apply and re-applies
 * when the first run completes.
 */
export function moduleHolds(settings: Pick<NakamaSettings, 'onboarding'> & Partial<Pick<NakamaSettings, 'streamerSetUp' | 'profile'>>): HoldRule {
  // A streamer set up before any first run began (an existing install) is never held: drawn on the desktop, or off
  // air, it shows at once and is never sent through a first run (`firstRunExempt`).
  const firstRunDone = Boolean(settings.onboarding?.completedAt) || firstRunExempt(settings);
  return (id) => (id === MODULE_IDS.desktopPresenter && !firstRunDone ? 'first-run' : null);
}

interface SbConnectionConfig {
  url: string;
  password: string;
  reconnectIntervalMs: number;
}

/** The slice of the Streamer.bot client this module drives. */
interface StreamerBotClientLike {
  start(): void;
  stop(): void;
  applyConnectionConfig(cfg: SbConnectionConfig): void;
}

/**
 * Streamer.bot as a module. Connection settings saved while it is off are held, not applied
 * (applying reconnects, and a desktop profile never opens a socket); the latest one is applied
 * at the next start. `start()` after a reconnecting apply is a no-op in the client.
 */
export function streamerBotRuntime(client: StreamerBotClientLike): {
  runtime: ModuleRuntime;
  applyConnection: (cfg: SbConnectionConfig) => void;
} {
  let on = false;
  let held: SbConnectionConfig | null = null;
  return {
    runtime: {
      start: () => {
        on = true;
        if (held) client.applyConnectionConfig(held);
        held = null;
        client.start();
      },
      stop: () => {
        on = false;
        client.stop();
      },
    },
    applyConnection: (cfg) => {
      if (on) client.applyConnectionConfig(cfg);
      else held = { ...cfg };
    },
  };
}
