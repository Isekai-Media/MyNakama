import { daemonHttpUrl } from '../lib/daemon.ts';
import type { CliDetectResult, CompanionCliChoice, CompanionCliSnapshot } from '@nakama/contracts/cli';

export type { CliDetectResult } from '@nakama/contracts/cli';

export async function detectCli(command: string, signal?: AbortSignal): Promise<CliDetectResult> {
  const res = await fetch(
    daemonHttpUrl(`/api/cli/detect?command=${encodeURIComponent(command)}`),
    { signal },
  );
  if (!res.ok) throw new Error(`detect ${res.status}`);
  return (await res.json()) as CliDetectResult;
}

// ── Companion CLI (Settings → Companion brain) ─────────────────────────────

export type { CompanionCliChoice, CompanionCliSnapshot, CompanionCliStatus, BrainSwap } from '@nakama/contracts/cli';

async function companionRequest(path: string, init?: RequestInit): Promise<CompanionCliSnapshot> {
  const res = await fetch(daemonHttpUrl(path), init);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      detail = body.message ?? body.error ?? detail;
    } catch {
      /* keep the status text */
    }
    throw new Error(detail);
  }
  return (await res.json()) as CompanionCliSnapshot;
}

/** Detected CLIs and the saved choice (the first call runs detection). */
export function getCompanionCli(signal?: AbortSignal): Promise<CompanionCliSnapshot> {
  return companionRequest('/api/cli/companion', { signal });
}

/** Re-detect: one `--version` call per supported CLI, never a prompt or a token. */
export function redetectCompanionCli(): Promise<CompanionCliSnapshot> {
  return companionRequest('/api/cli/companion/detect', { method: 'POST' });
}

/** Save the choice; the daemon refuses (with the reason) anything not usable right now. */
export function saveCompanionCli(choice: CompanionCliChoice): Promise<CompanionCliSnapshot> {
  return companionRequest('/api/cli/companion', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(choice),
  });
}
