/**
 * The brain providers, one per CLI Nakama can run a companion on. Everything above this file
 * asks the registry, never a command name: a new CLI is a data entry in adapters.ts plus its
 * adapter folder here, and nothing else changes.
 */
import { adapterForCommand, type CliAdapterId } from '../adapters.js';
import { claudeProvider } from './claude/index.js';
import { codexProvider } from './codex/index.js';
import { grokProvider } from './grok/index.js';
import { roleTransport, type BrainRole } from './roleTransport.js';
import type { BrainProvider, CliLock, HardenResult } from './types.js';

export type { PtyProvider, TurnProvider, TurnSession } from './types.js';
export { BRAIN_ROLES, brainRole, roleTransport, type RoleTransport } from './roleTransport.js';

export const BRAIN_PROVIDERS: readonly BrainProvider[] = [claudeProvider, codexProvider, grokProvider];

export function findProvider(id: CliAdapterId | string | undefined): BrainProvider | undefined {
  return BRAIN_PROVIDERS.find((p) => p.adapter.id === id);
}

/** The provider a persona command names (`grok`, `C:\…\codex.exe`, `claude.cmd`); none for a command Nakama does not manage. */
export function providerFor(command: string): BrainProvider | undefined {
  return findProvider(adapterForCommand(command)?.id);
}

/** A managed CLI's locked-down args; a command Nakama does not manage is returned untouched. */
export function hardenCliArgs(command: string, args: readonly string[], safeModeOn: boolean): HardenResult {
  const provider = providerFor(command);
  if (provider) return provider.harden(args, safeModeOn);
  // A discovered stub is not an unmanaged command: it has no verified argument/tool guard.
  if (adapterForCommand(command)) throw new Error('This companion CLI is not yet supported; no launch arguments were accepted.');
  return { args: [...args], notes: [] };
}

/** Lock a terminal session's working folder before its CLI starts. A command Nakama does not
 *  manage gets the settings-file lock too (the format Claude-compatible CLIs read); a per-turn role
 *  needs none, since its own guard is in every invocation, and neither does a session role, whose
 *  guard is in its one launch line. Never throws. */
export function prepareLaunch(command: string, cwd: string, safeModeOn: boolean, role: BrainRole = 'chat'): Promise<CliLock> {
  const provider = providerFor(command);
  if (!provider && adapterForCommand(command)) return Promise.resolve({ locked: false, reason: 'This companion CLI is not yet supported.' });
  const route = roleTransport(provider, role);
  if (route.kind !== 'pty') return Promise.resolve({ locked: true });
  return (route.provider ?? claudeProvider).prepare(cwd, safeModeOn);
}

/** A terminal role's args with the persona's instruction file handed over by flag; any other
 *  transport reads the same file itself, so its args are unchanged. */
export function withLockdownInstructions(command: string, args: readonly string[], instructionFile: string | null, safeModeOn: boolean, role: BrainRole = 'chat'): string[] {
  const route = roleTransport(providerFor(command), role);
  return route.kind === 'pty' && route.provider ? route.provider.withInstructions(args, instructionFile, safeModeOn) : [...args];
}
