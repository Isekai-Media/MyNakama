import { useEffect, useRef, useState } from 'react';
import { AGENT_CATALOG_PATH, AGENT_DETECTION_PATH, AGENT_INSTALL_PATH, type ConversationAgentCatalog,
  type CliInstallationSnapshot, type PersonaAgentSectionProps } from '../lib/personaAgent.ts';
import { shownBrain } from '@nakama/contracts/cli';
import { daemonHttpUrl } from '../lib/daemon.ts';
import { PersonaCanary } from '../pages/PersonaCanary.tsx';
import { installedProviders } from '../lib/installedClis.ts';

const NO_ADAPTER_REASON = 'Nakama cannot run a companion on this CLI yet.';
const CHECK_LABEL = 'Check installed CLIs';
/** Codex always runs its newest copy (the daemon's providers/codex/installs.ts): one line, never a pick. */
const NEWEST_ONLY = 'codex';
const SELECT_CLASS = 'block w-full rounded-md border border-line bg-surface p-2 text-ink disabled:opacity-50';

interface AgentSectionSnapshot {
  catalog: ConversationAgentCatalog;
  installation: CliInstallationSnapshot;
}
async function read<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(daemonHttpUrl(path), init);
  if (!res.ok) throw new Error('Could not check installed CLIs. Try again when the daemon is connected.');
  return res.json() as Promise<T>;
}
/** The installed CLIs and the models they offer. `refresh` re-detects (the user's PATH is read
 *  again, a version call per install); it spends no tokens and proves nothing by itself. */
export async function loadAgentSection(refresh = false, signal?: AbortSignal): Promise<AgentSectionSnapshot> {
  const installation = await read<CliInstallationSnapshot>(AGENT_DETECTION_PATH, { method: refresh ? 'POST' : 'GET', signal });
  const catalog = await read<ConversationAgentCatalog>(AGENT_CATALOG_PATH, { method: 'GET', signal });
  return { catalog, installation };
}

/**
 * The persona's Agent tab: which brain it talks with, chosen from the CLIs detected on this
 * computer, and ONE check control. A saved persona's control is the check itself (PersonaCanary:
 * detect, then one short answer from its CLI); an unsaved one detects only. Never two buttons.
 */
export function PersonaAgentSection({ value, personaId, cli, onChange }: PersonaAgentSectionProps) {
  const [snapshot, setSnapshot] = useState<AgentSectionSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  async function load(work: (signal: AbortSignal) => Promise<AgentSectionSnapshot>) {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setError('');
    try {
      const next = await work(controller.signal);
      if (!controller.signal.aborted) setSnapshot(next);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Could not check installed CLIs.');
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }
  const reload = (refresh = false) => load(signal => loadAgentSection(refresh, signal));
  /** Run this install instead of the first one on the PATH; the daemon refuses an undetected path. */
  const chooseInstall = (id: string, path: string) => load(async signal => {
    await read(AGENT_INSTALL_PATH, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cli: id, path }), signal });
    return loadAgentSection(false, signal);
  });
  useEffect(() => { setSnapshot(null); void reload(); return () => request.current?.abort(); }, [personaId]);

  const clis = snapshot?.installation.clis ?? [];
  // What "Use Settings brain" really runs: the choice saved in Settings, else this persona's own CLI.
  const inherited = snapshot ? shownBrain(snapshot.installation.choice, cli) : undefined;
  const selection = value ?? (inherited && { provider: inherited.choice.cli, model: inherited.choice.model, effort: inherited.choice.effort });
  const catalog = snapshot?.catalog.providers ?? [];
  // Only the CLIs the startup check found installed are offered (lib/installedClis.ts). A saved choice that is no
  // longer installed is shown as saved, and cannot be picked again.
  const providers = snapshot ? installedProviders(snapshot.installation, snapshot.catalog) : [];
  const savedMissing = value && !providers.some(p => p.id === value.provider) ? catalog.find(p => p.id === value.provider) : undefined;
  const provider = catalog.find(p => p.id === selection?.provider);
  const model = provider?.models.find(m => m.model === selection?.model);
  const reason = (id: string) => {
    const installed = clis.find(c => c.id === id);
    return !installed?.installed ? 'Not installed. Install this CLI, then check installed CLIs.'
      : !installed.launchable ? installed.unavailableReason || NO_ADAPTER_REASON
      : catalog.find(p => p.id === id)?.unavailableReason;
  };
  const inheritedLine = !snapshot ? 'Loading the Settings brain…'
    : !inherited ? 'This persona runs its own command, which is not a CLI Nakama manages.'
    : inherited.source === 'settings' ? `Settings provider: ${provider?.label ?? inherited.choice.cli}`
    : `Nothing is saved in Settings → Brain yet, so this persona runs its own CLI: ${provider?.label ?? inherited.choice.cli}.`;
  return <div className="space-y-4" aria-label="Conversation agent">
    <p className="text-sm text-ink-muted">The brain this persona talks with, chosen from the CLIs found installed on this computer.</p>
    {snapshot && providers.length === 0 && <p role="status" className="text-sm text-attention">No supported CLI was found installed. Install Claude, Codex, Grok or Gemini, then check installed CLIs.</p>}
    <p role="status" className="text-sm text-ink-muted">{value ? 'This persona uses its own brain. Save applies changes to its active CLIs.' : 'Using the Settings brain. Change it in Settings → Brain, or choose a provider here and Save a brain for this persona only.'}</p>
    {!value && <p className="text-sm text-ink-muted">{inheritedLine}</p>}
    {error && <p role="alert" className="text-action">{error}</p>}
    <label className="block">Provider
      <select aria-label="Conversation provider" value={value?.provider ?? ''} disabled={busy || !snapshot} onChange={e => {
        const next = providers.find(p => p.id === e.target.value);
        const first = next?.models[0];
        if (next?.available && !reason(next.id) && first) onChange({ provider: next.id, model: first.model, effort: first.defaultReasoningEffort });
      }} className={SELECT_CLASS}>
        {!value && <option value="">Use Settings brain</option>}
        {savedMissing && <option value={savedMissing.id} disabled>{savedMissing.label} (saved, not installed)</option>}
        {providers.map(p => <option key={p.id} value={p.id} disabled={!!reason(p.id)} title={reason(p.id)}>{p.label}</option>)}
      </select>
    </label>
    {value && (!provider?.available || !model) && <p role="status">The saved selection is not in the available model list. It has been kept unchanged.</p>}
    <label className="block">Model
      <select aria-label="Conversation model" value={selection?.model ?? ''} disabled={!value || busy || !provider?.available || !!reason(provider.id)} onChange={e => {
        const next = provider?.models.find(m => m.model === e.target.value);
        if (value && provider?.available && !reason(provider.id) && next) onChange({ ...value, model: next.model,
          effort: next.supportedReasoningEfforts.some(x => x.reasoningEffort === value.effort) ? value.effort : next.defaultReasoningEffort });
      }} className={SELECT_CLASS}>
        {!model && <option value={selection?.model ?? ''}>{selection?.model ?? 'CLI default model'}</option>}
        {provider?.models.map(m => <option key={m.model} value={m.model}>{m.displayName}</option>)}
      </select>
    </label>
    <label className="block">Effort
      <select aria-label="Conversation effort" value={selection?.effort ?? ''} disabled={!value || busy || !provider?.available || !!reason(provider.id) || !model} onChange={e => {
        if (value && provider?.available && !reason(provider.id) && model?.supportedReasoningEfforts.some(x => x.reasoningEffort === e.target.value)) onChange({ ...value, effort: e.target.value });
      }} className={SELECT_CLASS}>
        {!model?.supportedReasoningEfforts.some(x => x.reasoningEffort === selection?.effort) && <option value={selection?.effort ?? ''}>{selection?.effort ?? 'CLI default effort'}</option>}
        {model?.supportedReasoningEfforts.map(e => <option key={e.reasoningEffort} value={e.reasoningEffort}>{e.reasoningEffort}</option>)}
      </select>
    </label>
    <div className="space-y-1 text-xs text-ink-muted">
      <p>{`Installed CLIs, in the order your terminal finds them${snapshot?.installation.pathSource === 'daemon' ? ". Your shell could not be asked for its PATH, so this list comes from the app's own PATH." : '.'}`}</p>
      <ul className="space-y-1">{clis.filter(c => c.installed).map(c => <li key={c.id}>
        <span className="text-ink">{c.label}</span>{!c.installed ? ': Not found' : !c.launchable ? `: ${c.unavailableReason || NO_ADAPTER_REASON}` : ''}
        {c.id === NEWEST_ONLY ? c.installs.filter(install => install.selected).map(install => <p key={install.path} className="break-all">
          {`${install.path} · ${install.version ?? 'version unavailable'} · the newest on this computer, used automatically`}
        </p>) : c.installs.map((install, index) => <label key={install.path} className="flex items-start gap-2 break-all">
          <input type="radio" name={`install-${c.id}`} checked={install.selected} onChange={() => void chooseInstall(c.id, install.path)} />
          <span>{`${install.path} · ${install.version ?? 'version unavailable'}${install.onPath === false ? ' · no longer on your PATH, kept because you chose it' : index === 0 ? ' · first on your PATH' : ''}`}</span>
        </label>)}
      </li>)}</ul>
    </div>
    {personaId ? <PersonaCanary id={personaId} onChecked={() => void reload()} />
      : <>
        <button type="button" onClick={() => void reload(true)} aria-busy={busy} className="rounded-md bg-accent px-3 py-1.5 text-ink">{busy ? 'Checking…' : CHECK_LABEL}</button>
        <p role="status" className="text-xs text-ink-muted">Save this persona and the same control also checks that its CLI answers.</p>
      </>}
  </div>;
}
