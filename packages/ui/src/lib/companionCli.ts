/** Pure rules behind the Settings "Companion brain" picker (kept out of the component). */
import type { BrainSwap, CompanionCliChoice, CompanionCliSnapshot, CompanionCliStatus } from '../api/cli.ts';
import type { CanaryStatus } from '@nakama/contracts/cli';

/** The `<select>` value standing for "no flag: the CLI's own default". */
export const CLI_DEFAULT_VALUE = '';

/** Only what detection found is ever offered; an undetected CLI never appears. */
export function detectedClis(snapshot: CompanionCliSnapshot): CompanionCliStatus[] {
  return snapshot.clis.filter((c) => c.installed);
}

/** The saved choice, else the first CLI a session can run on, else nothing to pick. */
export function initialDraft(snapshot: CompanionCliSnapshot): CompanionCliChoice | null {
  if (snapshot.choice) return { ...snapshot.choice };
  const first = snapshot.clis.find((c) => c.launchable);
  return first ? { cli: first.id, model: null, effort: null } : null;
}

/** Switching CLI resets model and effort: another CLI's ids mean nothing here. */
export function switchCli(id: CompanionCliChoice['cli']): CompanionCliChoice {
  return { cli: id, model: null, effort: null };
}

export function fromSelect(value: string): string | null {
  return value === CLI_DEFAULT_VALUE ? null : value;
}

export function canSave(snapshot: CompanionCliSnapshot, draft: CompanionCliChoice | null): boolean {
  if (!draft || !snapshot.clis.some((c) => c.id === draft.cli && c.launchable)) return false;
  return JSON.stringify(draft) !== JSON.stringify(snapshot.choice);
}

/** One short line describing a detected CLI: version, login trace, and whether a session can run on it. */
export function cliNote(cli: CompanionCliStatus): string {
  const parts = [cli.version ?? 'version unknown'];
  if (cli.loggedIn) parts.push('signed in');
  if (!cli.launchable) parts.push(cli.unavailableReason ?? 'detected; persona sessions on it are not supported yet');
  return parts.join(' · ');
}

/** The Settings picker pre-selects a CLI before anything is saved. Say so in plain words, so a
 *  highlighted CLI is never mistaken for a saved choice (null once a choice is saved). */
export function unsavedNotice(snapshot: CompanionCliSnapshot, draft: CompanionCliChoice | null): string | null {
  if (snapshot.choice || !draft) return null;
  const label = snapshot.clis.find((c) => c.id === draft.cli)?.label ?? draft.cli;
  return `Nothing is saved yet: press Save to make ${label} the brain for every persona. Until then each persona runs the CLI in its own editor.`;
}

export function launchLine(snapshot: CompanionCliSnapshot): string | null {
  return snapshot.launch ? [snapshot.launch.command, ...snapshot.launch.args].join(' ') : null;
}

const NO_SWAP: BrainSwap = { relaunched: [], refused: [], checking: null };

/** What a saved choice did, in plain words: the running companion switched with no restart. */
export function swapNotice(snapshot: CompanionCliSnapshot): string {
  const swap = snapshot.swap ?? NO_SWAP;
  const label = snapshot.clis.find((c) => c.id === snapshot.choice?.cli)?.label ?? 'the new brain';
  if (swap.refused.length) return `Saved, but ${swap.refused.map((r) => `${r.id} could not start: ${r.message}`).join(' ')}`;
  if (swap.relaunched.length) {
    return swap.checking ? `Switched to ${label}. Checking that it answers now; no restart needed.` : `Switched to ${label}; no restart needed.`;
  }
  return 'Saved. Your companion uses it the next time it starts.';
}

/** The first run's hatch: never blocked by the brain, only worded by it. */
export function brainVerdict(swap: BrainSwap, check: Pick<CanaryStatus, 'result' | 'held'> | null): { hatch: string; line: string } {
  const anyway = "Your companion will hatch, but it can't answer yet. The line above says what to do; you can check again any time in Settings › Brain.";
  if (swap.refused.length && !swap.checking) return { hatch: 'Hatch anyway', line: anyway };
  if (check?.result === 'failed') return { hatch: 'Hatch anyway', line: anyway };
  if (check?.result === 'passed' && !check.held) return { hatch: 'Hatch', line: 'Its brain answered. Ready to hatch.' };
  if (!swap.checking) return { hatch: 'Hatch', line: 'Saved. Your companion starts thinking with it when it starts.' };
  return { hatch: 'Hatch', line: 'Checking that its brain answers. You can hatch now; Overview shows the result.' };
}
