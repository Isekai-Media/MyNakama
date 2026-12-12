import { useEffect, useState } from 'react';
import { getCompanionCli, redetectCompanionCli } from '../api/cli.ts';
import type { CompanionCliSnapshot, CompanionCliStatus } from '@nakama/contracts/cli';
import { ExternalLink } from '../components/ExternalLink.tsx';
import { Btn } from '@nakama/kit';
import { ChoiceTile, StepShell } from './firstRun/StepShell.tsx';

/** Where each CLI Nakama thinks with is installed from: its maker's own page (design § 4, "No CLI installed"). */
const CLI_INSTALL_LINKS = [
  { label: 'Claude Code', href: 'https://docs.anthropic.com/en/docs/claude-code/overview' },
  { label: 'Codex CLI', href: 'https://github.com/openai/codex' },
  { label: 'Grok CLI', href: 'https://docs.x.ai/build/overview' },
] as const;

/** The CLIs a user can pick: installed, with an adapter. */
export function pickable(snapshot: Pick<CompanionCliSnapshot, 'clis'>): CompanionCliStatus[] {
  return snapshot.clis.filter((c) => c.installed && c.launchable);
}

/** The card picked at the start: the saved choice when it is still here, else the first found (one click less). */
export function firstPick(snapshot: Pick<CompanionCliSnapshot, 'clis' | 'choice'>): CompanionCliStatus['id'] | null {
  const found = pickable(snapshot);
  return found.find((c) => c.id === snapshot.choice?.cli)?.id ?? found[0]?.id ?? null;
}

/** The plain sentence for a CLI found but not signed in (null = signed in, or it cannot be told). */
export function signedOutLine(cli: Pick<CompanionCliStatus, 'label' | 'loggedIn'>): string | null {
  return cli.loggedIn === false ? `${cli.label} is installed but not signed in. Open it once and sign in, and your companion can talk.` : null;
}

/**
 * The brain: the AI CLIs found on this computer, one click and Next. The choice is kept as `companionCli`
 * and the companion thinks with it from then on. A CLI found but signed out says so plainly. None found: the three
 * makers' pages, "Check again" and "Continue without a brain" (never a dead end). None found says so, and
 * tells the user to install the CLI they want. Nakama never installs a CLI and never asks for an API key.
 */
export function BrainStep({ onAnswer }: { onAnswer: (cli: CompanionCliStatus['id'] | null) => Promise<void> }) {
  const [snapshot, setSnapshot] = useState<CompanionCliSnapshot | null>(null);
  const [unread, setUnread] = useState(false);
  const [picked, setPicked] = useState<CompanionCliStatus['id'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getCompanionCli(controller.signal).then(
      (s) => { setSnapshot(s); setPicked(firstPick(s)); },
      () => { if (!controller.signal.aborted) setUnread(true); },
    );
    return () => controller.abort();
  }, []);

  async function checkAgain() {
    setBusy(true);
    try {
      const s = await redetectCompanionCli();
      setSnapshot(s);
      setPicked(firstPick(s));
    } catch {
      /* still what we knew */
    } finally {
      setBusy(false);
    }
  }
  function answer(cli: CompanionCliStatus['id'] | null) {
    setBusy(true);
    setError(null);
    onAnswer(cli).catch((err: unknown) => {
      setError(`That brain could not be saved (${err instanceof Error ? err.message : 'no answer'}). You can continue without one and pick it in Settings › Brain.`);
      setBusy(false);
    });
  }

  const without = <Btn variant="quiet" size="md" disabled={busy} onClick={() => answer(null)}>Continue without a brain</Btn>;
  if (!snapshot) {
    return (
      <StepShell step="brain" title="What will it think with?" line={unread ? 'Nakama could not look for the AI CLIs on this computer. You can pick one later in Settings › Brain.' : 'Looking for the AI CLIs on this computer…'}
        actions={unread ? without : null} />
    );
  }
  const found = pickable(snapshot);
  if (found.length === 0) {
    return (
      <StepShell step="brain" title="It needs a brain to talk."
        line="An agent CLI is required. Nakama is an AI co-host, and it cannot think without one on this computer."
        actions={(
          <>
            {without}
            <Btn variant="primary" size="md" loading={busy} onClick={() => void checkAgain()}>Check again</Btn>
          </>
        )}>
        <p role="status" className="text-card-title text-ink">No CLI detected</p>
        <p className="text-body text-ink-muted">Install the CLI you want to use first, then check again. Nakama will not install it for you, and it never asks for an API key.</p>
        <ul className="text-body flex flex-col items-center gap-1">
          {CLI_INSTALL_LINKS.map((l) => <li key={l.label}><ExternalLink href={l.href}>{l.label}</ExternalLink></li>)}
        </ul>
        <p className="text-body text-ink-muted">Without one it still comes to your desktop; it just can't talk yet.</p>
      </StepShell>
    );
  }
  const chosen = found.find((c) => c.id === picked) ?? null;
  return (
    <StepShell step="brain" title="What will it think with?" error={error}
      line="Your companion uses an AI CLI you already have. Nakama never asks for an API key. You can change this later in Settings › Brain."
      actions={(
        <>
          {without}
          <Btn variant="primary" size="md" loading={busy} disabled={!chosen} onClick={() => answer(chosen!.id)}>Next</Btn>
        </>
      )}>
      <div role="radiogroup" aria-label="Pick the brain" className="grid grid-cols-1 sm:grid-cols-3 gap-4 w-full">
        {found.map((c) => (
          <ChoiceTile key={c.id} picked={picked === c.id} onPick={() => setPicked(c.id)} data-cli={c.id}>
            <span className="text-card-title">{c.label}</span>
            <span className="text-caption">{c.loggedIn === false ? 'Not signed in' : c.version ? `Version ${c.version}` : 'Found'}</span>
          </ChoiceTile>
        ))}
      </div>
      {chosen && signedOutLine(chosen) && <p className="text-body text-attention">{signedOutLine(chosen)}</p>}
    </StepShell>
  );
}
