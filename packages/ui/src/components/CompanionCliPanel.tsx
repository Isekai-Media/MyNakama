import { useEffect, useState } from 'react';
import {
  getCompanionCli,
  redetectCompanionCli,
  saveCompanionCli,
  type CompanionCliChoice,
  type CompanionCliSnapshot,
  type CompanionCliStatus,
} from '../api/cli.ts';
import { Field, Section } from './Field.tsx';
import {
  CLI_DEFAULT_VALUE,
  canSave,
  cliNote,
  detectedClis,
  fromSelect,
  initialDraft,
  launchLine,
  swapNotice,
  switchCli,
  unsavedNotice,
} from '../lib/companionCli.ts';

const SELECT_CLASS =
  'px-3 py-1.5 rounded-md bg-zinc-950 border border-zinc-800 text-sm focus:outline-none focus:border-accent disabled:opacity-40';
const NONE_DETECTED =
  'No supported AI CLI was detected. Install Claude Code, Codex or Grok, sign in to it once, then press Re-detect. Your co-host cannot answer until one is chosen.';

/**
 * Settings → Companion brain: which installed AI CLI, model and effort the co-host thinks with.
 * Only detected CLIs appear (detection is a version call, never a prompt). CLI only: no keys.
 * A saved choice swaps the running companion onto it at once and re-runs its self-check (no
 * restart). Self-contained like VoiceTierPanel.
 */
export function CompanionCliPanel({ onSaved }: { onSaved?: (snapshot: CompanionCliSnapshot) => void } = {}) {
  const [snapshot, setSnapshot] = useState<CompanionCliSnapshot | null>(null);
  const [draft, setDraft] = useState<CompanionCliChoice | null>(null);
  const [busy, setBusy] = useState<'detect' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function adopt(next: CompanionCliSnapshot) {
    setSnapshot(next);
    setDraft(initialDraft(next));
  }

  useEffect(() => {
    const controller = new AbortController();
    getCompanionCli(controller.signal).then(adopt, (err: unknown) => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'detection failed');
    });
    return () => controller.abort();
  }, []);

  async function run(kind: 'detect' | 'save', action: () => Promise<CompanionCliSnapshot>, done: (next: CompanionCliSnapshot) => string) {
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      const next = await action();
      adopt(next);
      setNotice(done(next));
      if (kind === 'save') onSaved?.(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : `${kind} failed`);
    } finally {
      setBusy(null);
    }
  }

  const clis = snapshot ? detectedClis(snapshot) : [];
  const current = clis.find((c) => c.id === draft?.cli);
  const launch = snapshot ? launchLine(snapshot) : null;
  const unsaved = snapshot ? unsavedNotice(snapshot, draft) : null;

  return (
    <Section
      title="Companion brain"
      hint="The AI CLI your co-host thinks with. Only CLIs detected on this machine are listed, and Nakama never asks for an API key. Saving switches the running companion at once and checks that it answers; its memories and voice stay the same. No CLI version is required: an update never pauses your companion."
    >
      <div className="md:col-span-2 flex flex-col gap-2">
        {!snapshot ? (
          <p className="text-sm text-zinc-500">{error ?? 'Detecting installed CLIs…'}</p>
        ) : clis.length === 0 ? (
          <p className="text-sm text-attention">{NONE_DETECTED}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {clis.map((cli) => (
              <CliChoiceButton key={cli.id} cli={cli} selected={cli.id === draft?.cli} onPick={() => setDraft(switchCli(cli.id))} />
            ))}
          </div>
        )}
        {unsaved && <p role="status" className="text-sm text-attention">{unsaved}</p>}
        {snapshot && clis.length > 0 && snapshot.refusal && (
          <p className="text-sm text-attention">{snapshot.refusal.message}</p>
        )}
      </div>

      {current && draft && (
        <>
          <Field label="Model" hint="Cheaper models answer for less; CLI default lets the CLI choose.">
            <select aria-label="Model" className={SELECT_CLASS} value={draft.model ?? CLI_DEFAULT_VALUE}
              onChange={(e) => setDraft({ ...draft, model: fromSelect(e.target.value) })}>
              <option value={CLI_DEFAULT_VALUE}>CLI default</option>
              {current.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </Field>
          <Field label="Effort" hint={current.efforts.length ? 'How hard the model thinks per answer. Lower is faster and cheaper.' : `${current.label} has no effort setting.`}>
            <select aria-label="Effort" className={SELECT_CLASS} value={draft.effort ?? CLI_DEFAULT_VALUE} disabled={!current.efforts.length}
              onChange={(e) => setDraft({ ...draft, effort: fromSelect(e.target.value) })}>
              <option value={CLI_DEFAULT_VALUE}>CLI default</option>
              {current.efforts.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
            </select>
          </Field>
        </>
      )}

      <div className="md:col-span-2 flex flex-wrap items-center gap-2">
        <span className="text-[11px] text-zinc-500 flex-1 min-w-0">
          {launch ? 'Your companion launches: ' : 'Not chosen yet: each persona uses the CLI in its own editor.'}
          {launch && <code className="font-mono text-zinc-300 break-all">{launch}</code>}
        </span>
        <button type="button" disabled={busy !== null}
          onClick={() => void run('detect', redetectCompanionCli, () => 'Detection refreshed.')}
          className="text-xs px-2.5 py-1 rounded-md text-zinc-300 hover:bg-zinc-800/80 disabled:opacity-40">
          {busy === 'detect' ? 'Detecting…' : 'Re-detect'}
        </button>
        <button type="button" disabled={busy !== null || !snapshot || !canSave(snapshot, draft)}
          onClick={() => draft && void run('save', () => saveCompanionCli(draft), swapNotice)}
          className="text-xs px-3 py-1 rounded-md bg-accent hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium">
          {busy === 'save' ? 'Switching…' : 'Save'}
        </button>
      </div>

      {(error && snapshot) || notice ? (
        <p className={`md:col-span-2 text-xs ${error ? 'text-action' : 'text-ok'}`}>{error ?? notice}</p>
      ) : null}
    </Section>
  );
}

function CliChoiceButton({ cli, selected, onPick }: { cli: CompanionCliStatus; selected: boolean; onPick: () => void }) {
  return (
    <button type="button" data-cli={cli.id} disabled={!cli.launchable} onClick={onPick}
      title={cli.launchable ? `Use ${cli.label}` : cli.unavailableReason ?? `${cli.label} is detected, but Nakama cannot run a persona session on it yet`}
      className={[
        'text-left px-3 py-2 rounded-md border flex flex-col gap-0.5 disabled:opacity-50 disabled:cursor-not-allowed',
        selected ? 'bg-accent/20 border-accent text-zinc-100' : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-700',
      ].join(' ')}>
      <span className="text-sm font-medium">{cli.label}</span>
      <span className="text-[11px] text-zinc-500">{cliNote(cli)}</span>
    </button>
  );
}
