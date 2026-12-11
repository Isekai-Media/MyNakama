import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getPersona, getPersonaBrain, type PersonaBrainRuntime } from '../api/personas.ts';
import {
  restartPersona,
  startPersona,
  stopPersona,
} from '../api/persona-runtime.ts';
import type { PersonaConfig } from '../api/types.ts';
import { Terminal, type TerminalRef, type TerminalStats } from '../components/Terminal.tsx';
import { LifecyclePanel } from '../components/LifecyclePanel.tsx';
import { RawOutputPane } from '../components/RawOutputPane.tsx';
import { daemonWsUrl } from '../lib/daemon.ts';
import { useRuntime } from '../store/runtime.ts';
import { useLifecycle } from '../store/lifecycle.ts';
import { Btn, StatusDot, Tabs, loadSectionOpened, saveSectionOpen } from '@nakama/kit';
import { TalkMic, TalkNotices, TalkWords } from '../components/TalkMic.tsx';
import { terminalTarget, useVoiceCli, type CliView } from '../components/voiceCli.ts';
import type { PersonaRuntimeState } from '../api/events.ts';
import { cliRoleLabel, seatLabel } from '../lib/cliRoles.ts';
import { RecentChat } from './streamer/RecentChat.tsx';
import type { QuestionKey } from '@nakama/contracts/cli';

/** How many of the latest chat lines the chat CLI's tab shows beside its terminal, each with its route (slice D). */
const CHAT_ROUTE_LINES = 50;
/** The tab row's folded group (2026-11-23: "a little section called helpers that we can collapse and open"):
 *  every CLI but the Brain. Whether it is open is remembered per viewer under this id; it starts closed. */
const HELPERS_LABEL = 'Helpers';
const HELPERS_SECTION = 'cli.helpers';
/** The chat lines' column: a flex column the page's height bounds (min-h-0), with a border of its own. */
const CHAT_ASIDE_CLASS = 'hidden md:flex w-80 shrink-0 min-h-0 flex-col border-l border-line bg-surface';
/** The lines scroll inside this region only: the column never grows past the page. */
const CHAT_LINES_SCROLL_CLASS = 'flex-1 min-h-0 overflow-y-auto overscroll-contain p-3';

/** The three buttons a Brain's start-up question is answered with (ruling, 2026-12-01): the user presses
 *  them; the page sends a key by its name and the daemon takes it only while the question is up. */
const BRAIN_QUESTION_BUTTONS: ReadonlyArray<readonly [label: string, key: QuestionKey]> = [['Up', 'up'], ['Down', 'down'], ['Enter', 'enter']];
export const BRAIN_QUESTION_HINT = 'Your answer, in the Brain\'s CLI below: move with Up and Down, then Enter. Claude may take your first press only as a wake-up (its screen then says how to answer); press again. Nakama never answers it for you.';
export const BRAIN_QUESTION_SHOW = 'Show the Brain\'s CLI to answer it';

const RUNTIME_LABEL: Record<PersonaRuntimeState, string> = {
  stopped: 'Stopped',
  spawning: 'Spawning…',
  running: 'Running',
  error: 'Error',
};

const RUNTIME_DOT: Record<PersonaRuntimeState, 'connected' | 'disconnected' | 'connecting'> = {
  stopped: 'disconnected',
  spawning: 'connecting',
  running: 'connected',
  error: 'disconnected',
};

export function PersonaCli() {
  const { id = '' } = useParams<{ id: string }>();
  const [persona, setPersona] = useState<PersonaConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [interactive, setInteractive] = useState(false);
  const [stats, setStats] = useState<TerminalStats>({ cols: 0, rows: 0, bytes: 0 });
  /** Which CLI the terminal shows: the main one (chat, alerts), the voice CLI the mic talks into, or another
   *  role CLI of this persona by its id. */
  const [view, setView] = useState<CliView>('chat');
  const runtime = useRuntime((s) => s.byId[id]);
  const transcriptPath = useLifecycle((s) => s.transcriptByPersona[id] ?? null);
  const termRef = useRef<TerminalRef | null>(null);
  /** The Brain's own terminal (a held session's view): the three question keys go through it, by name. */
  const sessionRef = useRef<TerminalRef | null>(null);
  const rawListenerRef = useRef<((chunk: string) => void) | null>(null);
  const [brain, setBrain] = useState<PersonaBrainRuntime | null>(null);
  /** The streamer chose a CLI on the switch; until then the page shows the one Open CLI is for. */
  const [picked, setPicked] = useState(false);
  const choose = (next: CliView) => { setView(next); setPicked(true); };
  const [helpersOpen, setHelpersOpen] = useState(loadSectionOpened(HELPERS_SECTION));
  const toggleHelpers = (open: boolean) => { saveSectionOpen(HELPERS_SECTION, open); setHelpersOpen(open); };
  useEffect(() => {
    const controller = new AbortController();
    setBrain(null);
    const refresh = () => { void getPersonaBrain(id, controller.signal).then(b => {
      if (!controller.signal.aborted) setBrain(b);
    }).catch(() => {}); };
    refresh();
    const timer = setInterval(refresh, 1500);
    return () => { controller.abort(); clearInterval(timer); };
  }, [id, runtime?.state]);
  const exec = brain?.transport === 'exec';

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    (async () => {
      try {
        const p = await getPersona(id, controller.signal);
        if (!cancelled) setPersona(p);
      } catch {
        /* fall through */
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [id]);

  const state: PersonaRuntimeState = runtime?.state ?? 'stopped';
  const needsTrust = state === 'running' && runtime?.detail?.startsWith('blocked: workspace_trust.') === true;
  const inputEnabled = !exec && state === 'running' && (needsTrust || interactive);
  const voice = useVoiceCli(id, state === 'running');
  /** The voice CLI runs in one real terminal of its own (a Codex or Claude persona's conversation session). */
  const voiceTerminal = brain?.voiceTerminal;
  // Open CLI on such a persona shows that real CLI first; the switch still reaches the chat CLI, and a choice holds.
  // Not while a chat CLI that is a terminal of its own waits on the trust question (a Claude persona's first
  // start): only that terminal can answer it, and the conversation cannot start until it is answered.
  const trustFirst = needsTrust && !exec;
  /** The Brain's CLI asks the user a question at start: the page opens on its tab, and
   *  the user answers with the three buttons. Nakama never presses one. */
  const asking = voice?.available ? voice.question : undefined;
  const wanted: CliView = picked ? view : asking || (voiceTerminal && voice?.available && !trustFirst) ? 'voice' : view;
  /** Another role CLI of this persona (the Data Scientist's), when its tab is shown. */
  const roleCli = voice?.others?.find((c) => c.cliId === wanted);
  // A view whose CLI this persona does not have (any more) is the chat CLI.
  const shown: CliView = roleCli || (wanted === 'voice' && voice?.available) ? wanted : 'chat';
  /** One tab per CLI the persona has (a row of the daemon's list), each under the contract's name for its role
   *  (`AGENT_ROLE_LABEL`, the brain topology). The Brain comes first and stands alone; every other CLI (Chat, Data
   *  Scientist, any later one) is a helper, in the group that folds after it. A persona with no Brain CLI shows its
   *  CLIs as a plain row. */
  const brainTabs: { id: CliView; label: string; title: string }[] = voice?.available ? [{ id: 'voice', label: cliRoleLabel('brain'), title: voiceTerminal
    ? `The real ${brain?.label ?? ''} CLI your microphone talks into (view only: nothing on this page reaches it, only your speech does)`
    : 'The CLI your microphone talks into (read-only: only your speech enters it)' }] : [];
  const helperTabs: { id: CliView; label: string; title: string }[] = [
    ...(voice?.mainLabel ? [{ id: 'chat', label: cliRoleLabel('chat'), title: 'The CLI that answers chat and alerts' }] : []),
    ...(voice?.others ?? []).map((c) => ({ id: c.cliId, label: seatLabel(c.role),
      title: `The ${seatLabel(c.role)} CLI (view only: nothing on this page reaches it)` })),
  ];
  const tabs = [...brainTabs, ...helperTabs];
  /** A role the pool has registered but never started has no terminal to show yet. */
  const notStarted = roleCli?.state === 'idle' ? roleCli : undefined;
  const resolved = terminalTarget(id, runtime?.pid, shown, voice);
  /** The real terminal of the voice CLI (a held session) is on screen: fitted to the panel, and its grid told to
   *  the daemon, which applies it between turns only (HeldConversationSession.requestSize). It never types. */
  const sessionView = resolved.viewer && shown === 'voice' && voiceTerminal !== undefined;
  /** A seat that answers turn by turn takes no keys and has no size to set: its own terminal is a viewer too. A new
   *  model or effort (new args) starts a new transcript, so its window reconnects with it. A held session's view
   *  outlives the args and keeps its own key. */
  const target = exec && !sessionView
    ? { ...resolved, viewer: true, reconnectKey: `${resolved.reconnectKey}:${JSON.stringify(brain?.args)}` }
    : resolved;
  const wsUrl = daemonWsUrl(`/api/pty/${encodeURIComponent(target.ptyId)}`);
  /** The pid of the CLI on screen: every tab states its own CLI's pid (none before it has started), never another's. */
  const shownPid = shown === 'chat' ? runtime?.pid : shown === 'voice' ? (voice?.available ? voice.pid : undefined) : roleCli?.pid;
  const hasEverRun = Boolean(runtime?.pid) || state === 'spawning' || state === 'running';

  async function handle(op: 'start' | 'stop' | 'restart') {
    setBusy(true);
    try {
      if (op === 'start') await startPersona(id);
      else if (op === 'stop') await stopPersona(id);
      else await restartPersona(id);
    } catch (err) {
      alert(err instanceof Error ? err.message : `${op} failed`);
    } finally {
      setBusy(false);
    }
  }

  function handleRedraw() {
    // Send a resize jiggle. Ink-based TUIs (Claude Code is one) ignore Ctrl+L
    // but redraw reliably on SIGWINCH.
    termRef.current?.requestRedraw();
  }

  const handleRawChunk = useCallback((chunk: string) => {
    rawListenerRef.current?.(chunk);
  }, []);

  const registerRawListener = useCallback(
    (cb: ((chunk: string) => void) | null) => {
      rawListenerRef.current = cb;
    },
    [],
  );

  return (
    <div className="h-full flex flex-col">
      <header className="px-6 py-3 border-b border-line bg-surface flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-3 min-w-0">
          <Link to="/personas" className="text-ink-muted hover:text-ink text-sm">
            ← Personas
          </Link>
          <span
            className="w-6 h-6 rounded-full shrink-0"
            style={{ backgroundColor: persona?.color ?? 'var(--c-muted)' }}
          />
          <h1 className="text-base font-medium truncate">
            {persona?.displayName ?? persona?.name ?? id}
          </h1>
          <span className="text-xs text-ink-muted font-mono truncate">
            {brain ? `${brain.label} (${brain.transport})` : 'Checking brain…'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-2 text-xs text-ink-muted">
            <StatusDot state={RUNTIME_DOT[state]} />
            {RUNTIME_LABEL[state]}
            {runtime?.pid && !target.viewer ? <span className="font-mono text-ink-muted">pid {runtime.pid}</span> : null}
          </span>
          {!target.viewer && <><Btn
            variant={inputEnabled ? 'primary' : 'secondary'}
            aria-pressed={inputEnabled}
            onClick={() => setInteractive((v) => !v)}
            disabled={needsTrust}
            title={
              inputEnabled
                ? 'Disable to stop forwarding keypresses to the CLI'
                : 'Enable to type into the CLI (auth/trust prompts, etc.)'
            }
          >
            Input: {inputEnabled ? 'on' : 'off'}
          </Btn>
          <Btn variant="secondary" onClick={handleRedraw} disabled={state !== 'running'} title="Send Ctrl+L to make the CLI repaint its current screen">
            Redraw
          </Btn></>}
          <TalkMic personaId={id} onTalking={() => choose('voice')} />
          <div className="flex items-center gap-1.5">
            <Btn variant="primary" disabled={busy || state === 'running' || state === 'spawning'} onClick={() => void handle('start')}>Start</Btn>
            <Btn variant="secondary" disabled={busy || state === 'stopped'} onClick={() => void handle('stop')}>Stop</Btn>
            <Btn variant="secondary" disabled={busy} onClick={() => void handle('restart')}>Restart</Btn>
          </div>
        </div>
      </header>

      <TalkNotices personaId={id} />
      {/* The words module: the only thing a heard word or a reply re-renders; a fixed box, so the panes keep their size. */}
      <TalkWords />

      {state === 'running' && runtime?.detail && (
        <div role="status" className="whitespace-pre-wrap break-words select-text px-6 py-3 border-b border-line bg-attention/10 text-sm text-attention">
          {runtime.detail}
          {needsTrust && !target.viewer && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span>Input is on. Click the terminal and use arrow keys, then Enter, or use these buttons:</span>
              {([['Up', '\x1b[A'], ['Down', '\x1b[B'], ['Enter', '\r']] as const).map(([label, key]) => (
                <button key={label} type="button" onClick={() => termRef.current?.sendInput(key)}
                  className="px-2.5 py-1 rounded-md border border-attention hover:bg-attention/20">
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {asking && (
        <div role="status" data-brain-question={asking.kind} className="whitespace-pre-wrap break-words select-text px-6 py-3 border-b border-line bg-attention/10 text-sm text-attention">
          {asking.words}
          {shown === 'voice' && sessionView ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span>{BRAIN_QUESTION_HINT}</span>
              {BRAIN_QUESTION_BUTTONS.map(([label, key]) => (
                <button key={label} type="button" onClick={() => sessionRef.current?.pressQuestionKey(key)}
                  className="px-2.5 py-1 rounded-md border border-attention hover:bg-attention/20">
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <div className="mt-2">
              <button type="button" onClick={() => choose('voice')} className="underline">{BRAIN_QUESTION_SHOW}</button>
            </div>
          )}
        </div>
      )}

      {brain?.held && <p role="status" className="px-6 py-2 text-sm text-attention">
        Replies paused until the check passes. {brain.detail}{' '}
        <Link to={`/personas/${encodeURIComponent(id)}`} className="underline">Check installed CLIs or choose another model in Agent.</Link>
      </p>}
      {state === 'error' && runtime?.detail && (
        <div className="px-6 py-3 border-b border-line bg-action/10 text-sm text-action">
          <strong className="font-semibold">CLI exited with an error.</strong>{' '}
          <span className="font-mono text-xs">{runtime.detail}</span>
          {transcriptPath && (
            <div className="mt-1 text-[11px] text-ink-muted font-mono break-all">
              See full transcript: {transcriptPath}
            </div>
          )}
        </div>
      )}

      <div className="flex-1 min-h-0 flex">
        <div className="flex-1 min-w-0 flex flex-col bg-canvas">
          {tabs.length > 1 && state === 'running' && (
            <div className="shrink-0 px-2 bg-surface border-b border-line">
              {brainTabs.length > 0
                ? <Tabs label="Which CLI" items={brainTabs} active={shown} onPick={choose}
                    more={{ label: HELPERS_LABEL, items: helperTabs, open: helpersOpen, onToggle: toggleHelpers }} />
                : <Tabs label="Which CLI" items={helperTabs} active={shown} onPick={choose} />}
            </div>
          )}
          <div className="flex-1 min-h-0">
            {notStarted ? (
              <p role="status" className="p-4 text-sm text-ink-muted">{seatLabel(notStarted.role)} has not started yet. It starts with your companion, or the first time it is needed.</p>
            ) : sessionView && hasEverRun ? (
              <Terminal
                key={target.reconnectKey}
                ref={sessionRef}
                wsUrl={wsUrl}
                reconnectKey={target.reconnectKey}
                interactive={false}
                viewer
                tellsSize
              />
            ) : hasEverRun ? (
              <Terminal
                ref={termRef}
                wsUrl={wsUrl}
                reconnectKey={target.reconnectKey}
                interactive={!target.viewer && inputEnabled}
                viewer={target.viewer}
                onStats={setStats}
                onRawChunk={handleRawChunk}
              />
            ) : (
              exec ? <p className="p-4 text-ink-muted">Start this persona to receive input and answer turns.</p> : <EmptyState command={brain?.command} />
            )}
          </div>

          <footer className="px-4 py-1.5 border-t border-line bg-surface text-[11px] text-ink-muted font-mono flex items-center justify-between gap-4 shrink-0">
            <span>
              pid <span className="text-ink">{shownPid ?? '—'}</span>
              {/* The size, the bytes and the transcript are the main CLI's: a viewer tab does not state them. */}
              {!target.viewer && <>
                {'  '}·{'  '}
                dims <span className="text-ink">{stats.cols}×{stats.rows}</span>
                {'  '}·{'  '}
                bytes <span className="text-ink">{stats.bytes.toLocaleString()}</span>
              </>}
            </span>
            {transcriptPath && !target.viewer && (
              <span className="truncate text-ink-muted" title={transcriptPath}>
                {transcriptPath}
              </span>
            )}
          </footer>

          {!target.viewer && <RawOutputPane registerListener={registerRawListener} />}
        </div>
        {/* The terminal takes the room the window gives: the side panels step aside on a narrow window (chat lines
            below md, the lifecycle log below xl) rather than squeeze the CLI to a sliver. */}
        {/* A defined bottom (2026-11-22: "the bottom doesn't necessarily have a bottom"): the heading and the
            footer hold still, the lines scroll inside their own region, and the column ends where the terminal's
            footer ends. */}
        {shown === 'chat' && hasEverRun && (
          <aside aria-label="Chat lines and their routes" className={CHAT_ASIDE_CLASS}>
            <h2 className="px-3 py-2 border-b border-line text-caption text-ink-muted shrink-0">Chat lines and where each went</h2>
            <div data-testid="chat-lines-scroll" className={CHAT_LINES_SCROLL_CLASS}>
              <RecentChat limit={CHAT_ROUTE_LINES} seed />
            </div>
            <footer className="px-3 py-1.5 border-t border-line bg-surface text-[11px] text-ink-muted shrink-0">
              Newest first · the latest {CHAT_ROUTE_LINES}
            </footer>
          </aside>
        )}
        <div className="hidden xl:flex min-h-0"><LifecyclePanel personaId={id} /></div>
      </div>
    </div>
  );
}


function EmptyState({ command }: { command: string | undefined }) {
  return (
    <div className="h-full grid place-items-center p-8 text-center">
      <div className="max-w-md">
        <h3 className="text-ink font-medium">CLI not running.</h3>
        <p className="text-ink-muted text-sm mt-2">
          Click <span className="text-ink">Start</span> to spawn{' '}
          <span className="font-mono text-ink">{command ?? '—'}</span>. First-run trust
          or login prompts? Toggle <span className="text-ink">Input: on</span> in the
          header to type into the CLI directly, then{' '}
          <span className="text-ink">Redraw</span> to repaint if the screen looks
          stuck. Full PTY transcript is saved under{' '}
          <span className="font-mono">~/.nakama/sessions/</span>.
        </p>
      </div>
    </div>
  );
}
