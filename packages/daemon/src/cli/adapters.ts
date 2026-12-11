/**
 * The companion-CLI registry: one data entry per AI CLI Nakama can run a persona on.
 * An entry names the command, how the CLI takes a model and an effort, its model tiers, and
 * where a local login leaves a trace. CLI only: no keys, no network.
 * Adding a CLI is one entry here plus its adapter in cli/providers/ (which makes it launchable).
 * Pure data: the panel imports this file too.
 */

export { adapterForCommand, CLI_ADAPTERS, type CliAdapter, type CliAdapterId, type CliFlag, type CliOption, findCliAdapter } from '@nakama/contracts/cli';

