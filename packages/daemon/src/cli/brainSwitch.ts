/**
 * The brain switch: a saved Settings choice takes effect at once, with no restart of the app or
 * the daemon. Every persona relaunches on the new CLI (the memory notes, the persona's
 * instruction file and its voice are the persona's, not the brain's, so nothing else changes),
 * then the companion's self-check starts. The check reports itself through its own status, so a
 * swap never waits for it and a failed check never fails the swap. Swaps run one at a time.
 */
import { logger } from '../core/logger.js';
import type { BrainSwap } from './companionTypes.js';

interface BrainSwitchDeps {
  /** Relaunch every persona that should be running on the current choice; `wake` is enabled first. */
  relaunch: (wake?: string) => Promise<Array<{ id: string; ok: boolean; message?: string }>>;
  /** The companion persona (the avatar's), whose self-check gates its answers. */
  companionId: () => Promise<string | undefined>;
  /** Run the companion's self-check (resolves when it ends). */
  check: (personaId: string) => Promise<unknown>;
}

const switchLog = logger.child({ component: 'brain-switch' });

export class BrainSwitch {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: BrainSwitchDeps) {}

  /** `wakeCompanion`: a first run, whose companion was seeded disabled, gets it started too. */
  swap(options: { wakeCompanion?: boolean } = {}): Promise<BrainSwap> {
    const run = this.chain.then(() => this.run(options.wakeCompanion === true));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async run(wakeCompanion: boolean): Promise<BrainSwap> {
    const companion = await this.deps.companionId();
    const results = await this.deps.relaunch(wakeCompanion ? companion : undefined);
    const checking = companion && results.some((r) => r.id === companion && r.ok) ? companion : null;
    if (checking) {
      // Started now so its status reads "running" before the swap returns; never awaited here.
      void this.deps.check(checking).catch((err: unknown) => switchLog.warn({ err: String(err), personaId: checking }, 'self-check after a brain switch did not run'));
    }
    return {
      relaunched: results.filter((r) => r.ok).map((r) => r.id),
      refused: results.filter((r) => !r.ok).map((r) => ({ id: r.id, message: r.message ?? 'did not start' })),
      checking,
    };
  }
}
