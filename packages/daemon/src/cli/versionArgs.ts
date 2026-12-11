/**
 * How a CLI is asked its version: the argument, the time it gets and the most it may print. A leaf with no imports,
 * so the Codex finder (providers/codex/installs.ts) can share it without importing version.ts, whose resolveSpawn
 * reaches the provider registry and closed an import cycle back to codex/index.
 */
export const CLI_VERSION_ARGUMENT = '--version';
export const CLI_VERSION_TIMEOUT_MS = 5_000;
export const CLI_VERSION_MAX_BYTES = 4_096;
