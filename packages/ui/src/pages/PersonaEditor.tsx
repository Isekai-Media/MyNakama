import { createContext, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { generateThoughts, getPersona, getPersonaBrain, updatePersona, type UpdatePersonaResult } from '../api/personas.ts';
import { restartPersona } from '../api/persona-runtime.ts';
import { runPersonaTest, type TestPersonaResult } from '../api/testPersona.ts';
import type { PersonaCommand } from '../api/types.ts';
import { THOUGHT_BATCH_DEFAULT } from '@nakama/contracts/personas';
import { mergeSavedDraft, type BrainPersonaConfig as PersonaConfig } from '../lib/personaAgent.ts';
import { SHOW_VOICE_EFFECTS, editorSavePayload } from '../lib/personaHidden.ts';
import { keywordExamples, nameOrDefault, replyActionExample } from '../lib/personaStreamDefaults.ts';
import { usePersonas } from '../store/personas.ts';
import { useProfile } from '../store/profile.ts';
import type { KnownProfile } from '../lib/profile.ts';
import type { PocketVoice } from '../avatar/speech/voiceSession.ts';
import { useRuntime } from '../store/runtime.ts';
import { Checkbox, Field, NumberInput, TextArea, TextInput } from '../components/Field.tsx';
import { LinesArea } from '../components/LinesArea.tsx';
import { MemoryLocation, PersonaMemoryQuestions } from './personas/MemoryFields.tsx';
import { WAKE_WORDS_TITLE, WakeWordsBox } from './personas/WakeWordsBox.tsx';
import { Card, Collapsible, saveSectionOpen, Tabs } from '@nakama/kit';
import { PersonaReadinessCard } from '../components/PersonaReadiness.tsx';
import { PersonaAgentSection } from '../components/PersonaAgentSection.tsx';
import { loadPersonaTab, savePersonaTab } from '../components/personaTabMemory.ts';
import { PERSONA_TABS, PERSONA_TAB_PARAM, linkedPersonaTab, type PersonaGroupId, type PersonaTabId } from '../lib/personaSections.ts';
import { MOOD_GENRES } from '../avatar/face/moodGenres.ts';
import { CliPicker } from '../components/CliPicker.tsx';
import { VoicePicker, storedVoiceId, usePocketCatalog, type PocketCatalogState } from '../components/VoicePicker.tsx';
import { TestVoiceButton, testVoiceParams, useTestVoice, type TestVoice } from '../components/TestVoice.tsx';
import { VOICE_FX_PRESETS } from '../avatar/speech/voiceFx.ts';
import { ClaudeMdEditor } from '../components/ClaudeMdEditor.tsx';
import { refreshTalkWake } from '../voice/talkState.ts';
import { wakeWordOf } from '../voice/wakeGate.ts';
import { EventReactions } from './companions/EventReactions.tsx';
import { STUDIO_COPY } from '../lib/companionStudio.ts';
import { personaShownName } from '../hooks/usePersonaNameMap.ts';

/** A group's Collapsible id, under which its open state is remembered. */
const groupSectionId = (title: string): string => `persona.${slug(title)}`;
/** The persona editor's tabs, in the kit's in-place Tabs (each tab's title is its label). The Stream tab is a streamer's
 *  only: a desktop user never sees it. */
export function personaTabItems(streamer: boolean): { id: PersonaTabId; label: string }[] {
  return PERSONA_TABS.filter((t) => streamer || t.id !== 'stream').map((t) => ({ id: t.id, label: t.title }));
}

/** The tab shown: one a desktop user cannot see (Stream, from a link or remembered) shows General instead. */
export function shownPersonaTab(tab: PersonaTabId, streamer: boolean): PersonaTabId {
  return !streamer && tab === 'stream' ? PERSONA_TABS[0].id : tab;
}

/** The Voice section a link points at: the Voice tab's voice group (the wake words sit above it). */
export function voiceSectionId(): string {
  return groupSectionId(PERSONA_TABS.find((t) => t.id === 'voice')!.groups.find((g) => g.id === 'presence')!.title);
}

/** Streamer words are said only to a streamer (A2's Q2): a known desktop profile, or a fresh install that
 *  has not chosen, is not one; a profile not read yet shows the page as it always was (an existing install is a streamer). */
export function isStreamerProfile(profile: KnownProfile): boolean {
  return profile !== 'desktop' && profile !== null;
}

/** The tab the editor opens on: the one a link asked for (opening the Voice section it points at), else the remembered one. */
export function openingPersonaTab(personaId: string, linked: PersonaTabId | null): PersonaTabId {
  if (!linked) return loadPersonaTab(personaId);
  if (linked === 'voice') saveSectionOpen(voiceSectionId(), true);
  return linked;
}

export function PersonaEditor() {
  const { id = '' } = useParams<{ id: string }>();
  const [query] = useSearchParams();
  const linked = linkedPersonaTab(query.get(PERSONA_TAB_PARAM));
  const navigate = useNavigate();
  const remove = usePersonas((s) => s.remove);
  const refreshPersonas = usePersonas((s) => s.refresh);
  const runtime = useRuntime((s) => s.byId[id]);
  const streamer = isStreamerProfile(useProfile((s) => s.profile));

  const [original, setOriginal] = useState<PersonaConfig | null>(null);
  const [draft, setDraft] = useState<PersonaConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<Pick<UpdatePersonaResult, 'warning' | 'held' | 'detail'> | null>(null);
  const [saving, setSaving] = useState(false);
  const [restartNeeded, setRestartNeeded] = useState<'config' | 'claudemd' | null>(null);
  const [restartBusy, setRestartBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [testResults, setTestResults] = useState<TestPersonaResult[] | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  /** Bumped by every save (the config or the notes), so the checklist reads the persona again. */
  const [readinessKey, setReadinessKey] = useState(0);
  const isRunning = runtime?.state === 'running' || runtime?.state === 'spawning';
  // The active tab: a link's (`?tab=`), else the one remembered per persona (per viewer); General when neither.
  const [tab, setTab] = useState<PersonaTabId>(() => openingPersonaTab(id, linked));
  useEffect(() => {
    setTab(openingPersonaTab(id, linked));
  }, [id, linked]);
  const selectTab = (next: PersonaTabId): void => {
    setTab(next);
    savePersonaTab(id, next);
  };

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    (async () => {
      try {
        const p = await getPersona(id, controller.signal);
        if (cancelled) return;
        setOriginal(p);
        setDraft(p);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'load failed');
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [id]);

  const dirty = useMemo(
    () => Boolean(original && draft && JSON.stringify(original) !== JSON.stringify(draft)),
    [original, draft],
  );

  useEffect(() => {
    if (!saveNotice?.held) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      void getPersonaBrain(id, controller.signal).then(status => {
        if (!controller.signal.aborted) setSaveNotice(current => current && { ...current, held: status.held, detail: status.detail });
      }).catch(() => {});
    }, 1500);
    return () => { controller.abort(); clearInterval(timer); };
  }, [id, saveNotice?.held]);

  async function handleSave() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    setSaveNotice(null);
    try {
      // The hidden fields (the reply markers, On, the voice effect…) are never sent: a UI save cannot change them.
      const result = await updatePersona(draft.id, editorSavePayload(original ?? draft, draft));
      setSaveNotice({ warning: result.warning, held: result.held, detail: result.detail });
      refreshWakeAfterSave(original, result.persona);
      setOriginal(result.persona);
      setReadinessKey((key) => key + 1);
      setDraft(current => current?.id === draft.id ? mergeSavedDraft(draft, result.persona, current) : current);
      void refreshPersonas();
      if (result.restartRequired) setRestartNeeded('config');
      else if (restartNeeded === 'config') setRestartNeeded(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'save failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleRestart() {
    setRestartBusy(true);
    try {
      await restartPersona(id);
      setRestartNeeded(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'restart failed');
    } finally {
      setRestartBusy(false);
    }
  }

  async function handleTest() {
    setTestBusy(true);
    setTestError(null);
    setTestResults(null);
    try {
      const res = await runPersonaTest(id);
      setTestResults(res.results);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'test failed');
    } finally {
      setTestBusy(false);
    }
  }

  async function handleDelete() {
    if (!draft) return;
    if (!confirm(`Delete persona "${personaShownName(draft)}"? This cannot be undone.`)) return;
    try {
      await remove(draft.id);
      navigate('/personas');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'delete failed');
    }
  }

  if (!draft) {
    return (
      <div className={PAGE}>
        <p className="text-ink-muted text-sm">
          {error ? <span className="text-action">{error}</span> : 'Loading persona...'}
        </p>
      </div>
    );
  }

  return (
    <div className={`${PAGE} flex flex-col gap-5 pb-20`}>
      <header className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link to="/personas" className="text-zinc-500 hover:text-zinc-300 text-sm">
            ← Personas
          </Link>
          <h1 className="text-xl font-semibold tracking-tight truncate">{draft.displayName || draft.name}</h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleTest()}
            disabled={!isRunning || testBusy}
            title={
              isRunning
                ? 'Run 5 canned chat scenarios through this persona and show the drafted replies.'
                : 'Persona must be running to test.'
            }
            className="text-xs px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed text-zinc-100"
          >
            {testBusy ? 'Testing…' : 'Test persona'}
          </button>
          <button
            type="button"
            onClick={handleDelete}
            className="text-xs px-2.5 py-1 rounded-md text-action hover:bg-zinc-800/80"
          >
            Delete persona
          </button>
        </div>
      </header>

      {(saveNotice?.warning || saveNotice?.held) && <p role="status" className="rounded-md border border-attention/40 p-3 text-sm text-attention">
        {saveNotice.warning}{' '}{saveNotice.held && <>Replies paused until the check passes. {saveNotice.detail} Check installed CLIs or choose another model in Agent.</>}
      </p>}
      {restartNeeded && (
        <div className="rounded-xl border border-attention/40 bg-attention/10 px-4 py-3 flex items-center justify-between gap-4">
          <div className="text-sm">
            <strong className="text-attention">Restart required.</strong>{' '}
            <span className="text-zinc-300">
              {restartNeeded === 'claudemd'
                ? 'Changes to the persona instructions take effect when the persona restarts.'
                : 'CLI command or working dir changed — restart to apply.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleRestart()}
            disabled={!isRunning || restartBusy}
            className="text-xs px-3 py-1 rounded-md bg-attention text-zinc-900 hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed font-medium shrink-0"
          >
            {restartBusy ? 'Restarting…' : isRunning ? 'Restart persona' : 'Persona not running'}
          </button>
        </div>
      )}

      {testResults && (
        <TestResultsPanel results={testResults} onClose={() => setTestResults(null)} />
      )}
      {testError && (
        <p className="text-xs text-action font-mono break-all rounded-md border border-action/40 bg-action/10 p-3">
          test failed: {testError}
        </p>
      )}
      <PersonaReadinessCard personaId={draft.id} refreshKey={readinessKey} />
      <Tabs label="Persona settings" items={personaTabItems(streamer)} active={shownPersonaTab(tab, streamer)} onPick={selectTab} />
      <PersonaTabBody
        tab={shownPersonaTab(tab, streamer)}
        draft={draft}
        setDraft={setDraft}
        personaId={draft.id}
        running={isRunning}
        streamer={streamer}
        onClaudeMdSaved={() => {
          setReadinessKey((key) => key + 1);
          if (isRunning) setRestartNeeded('claudemd');
        }}
      />

      {error && (
        <p className="text-xs text-action font-mono break-all rounded-md border border-action/40 bg-action/10 p-3">
          {error}
        </p>
      )}

      <SaveBar
        dirty={dirty}
        saving={saving}
        onSave={() => void handleSave()}
        onReset={() => original && setDraft(original)}
      />
    </div>
  );
}

/** Full width at every size (the owner's second look: "utilize the full width of the window (responsive)"). */
const PAGE = 'w-full px-4 py-6 sm:px-6 lg:px-8 2xl:px-12';

interface SectionProps {
  draft: PersonaConfig;
  setDraft: (next: PersonaConfig) => void;
}

/** What a group's body gets: the draft, and (a saved persona) its id, whether its CLIs run, and the instructions-saved hook. */
interface GroupProps extends SectionProps {
  personaId?: string;
  running?: boolean;
  onClaudeMdSaved?: () => void;
  /** The user chose streamer (`isStreamerProfile`): only then do the texts name the Streamer section. Absent reads as a streamer. */
  streamer?: boolean;
}

/** The Agent tab's two cards, folding from their headers through the kit's Card (their open state is remembered). */
export const AGENT_CARD_ID = 'persona.agent';
export const CLI_COMMAND_CARD_ID = 'persona.cli-command';

/** A long tab folds its groups (B0's `fold`): each group is then a Collapsible in its panel instead of a card. */
export const FoldContext = createContext(false);

const slug = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** One group of fields: a card in a short tab, a Collapsible (open state remembered per viewer) in a long one. */
function Group({ title, hint, grid = true, children }: { title: string; hint?: ReactNode; grid?: boolean; children: ReactNode }) {
  const fold = useContext(FoldContext);
  const body = <div className={grid ? 'grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4' : 'flex flex-col gap-4'}>{children}</div>;
  const note = hint ? <p className="text-xs text-ink-muted">{hint}</p> : null;
  if (fold) {
    return (
      <section className="rounded-xl bg-surface border border-line px-5 py-3">
        <Collapsible id={groupSectionId(title)} title={title}>
          <div className="flex flex-col gap-4 pt-1">
            {note}
            {body}
          </div>
        </Collapsible>
      </section>
    );
  }
  return (
    <section className="rounded-xl bg-surface border border-line p-5 flex flex-col gap-4">
      <header>
        <h2 className="text-sm font-semibold tracking-tight">{title}</h2>
        {note && <div className="mt-1">{note}</div>}
      </header>
      {body}
    </section>
  );
}

/** The instructions file (CLAUDE.md) exists once the persona is saved. */
function InstructionsGroup({ personaId, onClaudeMdSaved }: GroupProps) {
  if (personaId) return <ClaudeMdEditor personaId={personaId} onSaved={() => onClaudeMdSaved?.()} />;
  return (
    <Group title="Persona instructions">
      <p className="text-xs text-ink-muted">The persona's instructions file is written after you save, and edited here then.</p>
    </Group>
  );
}

/**
 * The persona brain and installation checks share the Agent tab with the command fields, each in the kit's folding
 * Card (2026-11-24: the shared collapsible). Brain edits use the editor's existing save transaction.
 */
export function AgentGroup({ draft, setDraft, personaId }: GroupProps) {
  return (
    <>
      <Card id={AGENT_CARD_ID} icon="sparkle" title="Agent" subtitle="The brain this persona talks with.">
        <PersonaAgentSection personaId={personaId} value={draft.brain} cli={draft.cli} onChange={brain => setDraft({ ...draft, brain })} />
      </Card>
      <CliSection draft={draft} setDraft={setDraft} />
    </>
  );
}

/** Every group's body (the compiler fails on a group without one). */
export const GROUP_BODY: Record<PersonaGroupId, ComponentType<GroupProps>> = {
  identity: IdentitySection,
  instructions: InstructionsGroup,
  agent: AgentGroup,
  wake: WakeWordsGroup,
  presence: VoiceSection,
  alertFaces: AlertMoodSection,
  thoughts: ThoughtsSection,
  memory: MemorySection,
  filters: FiltersSection,
  commands: CommandsSection,
  pacing: CooldownSection,
  reactions: ReactionsGroup,
  streamerBot: StreamerBotSection,
};

/** One tab's groups, in B0's order, folded when the tab is long. No hooks: the tab is the caller's state. */
export function PersonaTabBody({ tab, ...props }: GroupProps & { tab: PersonaTabId }) {
  const def = PERSONA_TABS.find((t) => t.id === tab) ?? PERSONA_TABS[0];
  return (
    <div role="tabpanel" aria-label={def.title} className="flex flex-col gap-4">
      <p className="text-xs text-ink-muted">{props.streamer !== false && def.streamerHint ? `${def.hint} ${def.streamerHint}` : def.hint}</p>
      <FoldContext.Provider value={def.fold}>
        {def.groups.map((g) => {
          const Body = GROUP_BODY[g.id];
          return <Body key={g.id} {...props} />;
        })}
      </FoldContext.Provider>
    </div>
  );
}

/** The name and how it is shown. The accent colour and the On switch are not here (`personaHidden.ts`): a persona is
 *  turned on from its card on the Personas page. */
export function IdentitySection({ draft, setDraft }: SectionProps) {
  return (
    <Group title="Identity">
      <Field label="Name" hint="Its name. Chat mentions it by this name (see Stream).">
        <TextInput
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
      </Field>
      <Field label="Display name" hint={displayNameHint(draft.displayName)}>
        <TextInput
          value={draft.displayName}
          onChange={(e) => setDraft({ ...draft, displayName: e.target.value })}
        />
      </Field>
    </Group>
  );
}

export function CliSection({ draft, setDraft }: SectionProps) {
  return (
    <Card
      id={CLI_COMMAND_CARD_ID}
      icon="settings"
      title="CLI command"
      subtitle="The interactive CLI Nakama starts for this persona, and how. A brain chosen above runs instead."
    >
      <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
      <Field label="Command" hint="Pick a preset or type your own. We check live whether it's on PATH.">
        <CliPicker
          command={draft.cli.command}
          args={draft.cli.args}
          onChange={({ command, args }) =>
            setDraft({ ...draft, cli: { ...draft.cli, command, args } })
          }
        />
      </Field>
      <Field label="Working directory" hint="Empty = ~/.nakama/personas/<id>/. The persona instructions are read from here.">
        <TextInput
          value={draft.cli.cwd ?? ''}
          onChange={(e) =>
            setDraft({ ...draft, cli: { ...draft.cli, cwd: e.target.value || null } })
          }
          placeholder={`~/.nakama/personas/${draft.id}/`}
        />
      </Field>
      <Field label="Args" hint="One argument per line.">
        <TextArea
          value={draft.cli.args.join('\n')}
          onChange={(e) =>
            setDraft({
              ...draft,
              cli: { ...draft.cli, args: e.target.value.split('\n').filter((s) => s.length > 0) },
            })
          }
          rows={3}
          placeholder={'--model\nclaude-sonnet-4.5'}
        />
      </Field>
      <Field label="Env" hint="KEY=VALUE per line. Merged on top of the daemon's env.">
        <TextArea
          value={Object.entries(draft.cli.env)
            .map(([k, v]) => `${k}=${v}`)
            .join('\n')}
          onChange={(e) => {
            const env: Record<string, string> = {};
            for (const line of e.target.value.split('\n')) {
              const eq = line.indexOf('=');
              if (eq < 1) continue;
              env[line.slice(0, eq).trim()] = line.slice(eq + 1);
            }
            setDraft({ ...draft, cli: { ...draft.cli, env } });
          }}
          rows={3}
          placeholder="NAME=value"
        />
      </Field>
      <Field label="Persona instructions location" hint="Relative to working directory.">
        <TextInput
          value={draft.claudeMdPath}
          onChange={(e) => setDraft({ ...draft, claudeMdPath: e.target.value })}
        />
      </Field>
      </div>
    </Card>
  );
}

/** The lists the Stream tab gives the user, with hints that say they are theirs to change. */
/** The display name is the wake word (D4): what the user reads under it. */
/** The Display name hint: it names the word that wakes it (`wakeWordOf`: the first word of a multi-word name, or the
 *  whole name when it is one word or led by a filler or title), so the streamer can see what to say. */
function displayNameHint(displayName: string): string {
  const word = wakeWordOf(displayName ?? '');
  return `Shown in chat replies and the UI. ${word ? `It wakes to "${word}". ` : ''}${WAKE_NAME_HINT}`;
}
export const WAKE_NAME_HINT = 'Its name is the wake word: say it anywhere and it answers. If the mic keeps missing it, add what it hears under Voice → Wake words, or pick a name that is easier to hear.';
/** After a save that renamed it, an open mic re-reads its name at once (D1); otherwise nothing is read. */
export function refreshWakeAfterSave(before: { displayName: string } | null | undefined, after: { displayName: string }, refresh: () => unknown = refreshTalkWake): void {
  if (before?.displayName === after.displayName) return;
  try { void Promise.resolve(refresh()).catch(() => undefined); } catch { /* no open mic: nothing to refresh */ }
}
export const STREAM_LISTS_ARE_YOURS ='These lists are yours: add, change or remove any line.';

export function FiltersSection({ draft, setDraft }: SectionProps) {
  const name = nameOrDefault(draft.displayName || draft.name);
  const examples = keywordExamples(draft.displayName || draft.name);
  const setFilters = (patch: Partial<PersonaConfig['filters']>) => setDraft({ ...draft, filters: { ...draft.filters, ...patch } });
  return (
    <Group
      title="Filters"
      hint={`When this persona considers replying. Mentions and keywords match anywhere in a message, in any case. ${STREAM_LISTS_ARE_YOURS}`}
    >
      <Field label="Mention triggers" hint={`One per line. A new persona starts with @${name}.`}>
        <LinesArea
          label="Mention triggers"
          value={draft.filters.respondToMentions}
          onChange={(respondToMentions) => setFilters({ respondToMentions })}
          placeholder={`@${name}`}
        />
      </Field>
      <Field label="Keyword triggers" hint={`Words that also make it reply. It reads all of chat, so its name works with or without the @, e.g. ${examples.join(', ')}.`}>
        <LinesArea
          label="Keyword triggers"
          value={draft.filters.respondToKeywords}
          onChange={(respondToKeywords) => setFilters({ respondToKeywords })}
          placeholder={examples.join('\n')}
        />
      </Field>
      <Field label="Respond to questions">
        <Checkbox
          checked={draft.filters.respondToQuestions}
          onChange={(v) =>
            setDraft({ ...draft, filters: { ...draft.filters, respondToQuestions: v } })
          }
          label="Treat any message ending in ? as a candidate"
        />
      </Field>
      <Field label="Ignore prefixes" hint="Skip messages starting with any of these. Comma-separated.">
        <TextInput
          value={draft.filters.ignorePrefixes.join(', ')}
          onChange={(e) =>
            setDraft({
              ...draft,
              filters: {
                ...draft.filters,
                ignorePrefixes: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
              },
            })
          }
          placeholder="!"
        />
      </Field>
      <Field label="Ignore senders" hint="One bot username per line.">
        <LinesArea label="Ignore senders" value={draft.filters.ignoreSenders} onChange={(ignoreSenders) => setFilters({ ignoreSenders })} />
      </Field>
    </Group>
  );
}

function emptyCommand(): PersonaCommand {
  return {
    trigger: '!',
    enabled: true,
    aiMode: false,
    staticText: '',
    aiContext: '',
    cooldownSeconds: 30,
  };
}

function CommandsSection({ draft, setDraft }: SectionProps) {
  const commands = draft.commands ?? [];

  const update = (i: number, patch: Partial<PersonaCommand>) => {
    const next = commands.map((c, idx) => (idx === i ? { ...c, ...patch } : c));
    setDraft({ ...draft, commands: next });
  };
  const remove = (i: number) => {
    setDraft({ ...draft, commands: commands.filter((_, idx) => idx !== i) });
  };
  const add = () => {
    setDraft({ ...draft, commands: [...commands, emptyCommand()] });
  };

  return (
    <Group
      title="Chat commands"
      grid={false}
      hint={
        <>
          Trigger words like <span className="font-mono">!about</span>. The reply posts only to the
          channel where the command was used. Toggle <strong>AI mode</strong> off to post a fixed
          link/text with no AI; leave it on and the co-host writes a fresh reply each time, based on
          the context you give it. These commands are yours: add, change or remove any of them.
        </>
      }
    >

      {commands.length === 0 && (
        <p className="text-xs text-zinc-600 italic">
          No commands yet. Add one — e.g. <span className="font-mono">!about</span> with a paragraph
          about you, or <span className="font-mono">!discord</span> as a fixed link.
        </p>
      )}

      <div className="flex flex-col gap-4">
        {commands.map((cmd, i) => (
          <div
            key={i}
            className="rounded-lg bg-zinc-950 border border-zinc-800 p-4 flex flex-col gap-3"
          >
            <div className="flex items-center gap-3">
              <div className="flex flex-col gap-1.5 flex-1 min-w-0">
                <span className="text-xs font-medium text-zinc-300">Trigger</span>
                <TextInput
                  value={cmd.trigger}
                  onChange={(e) => update(i, { trigger: e.target.value })}
                  placeholder="!about"
                  className="font-mono"
                />
              </div>
              <div className="flex flex-col gap-1.5 w-32 shrink-0">
                <span className="text-xs font-medium text-zinc-300">Cooldown (s)</span>
                <NumberInput
                  value={cmd.cooldownSeconds}
                  min={0}
                  onChange={(e) => update(i, { cooldownSeconds: Number(e.target.value) })}
                />
              </div>
              <button
                type="button"
                onClick={() => remove(i)}
                className="self-end text-xs px-2.5 py-1.5 rounded-md text-action hover:bg-zinc-800/80 shrink-0"
                title="Remove command"
              >
                Remove
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <Checkbox
                checked={cmd.enabled}
                onChange={(v) => update(i, { enabled: v })}
                label={cmd.enabled ? 'Enabled' : 'Disabled'}
              />
              <Checkbox
                checked={cmd.aiMode}
                onChange={(v) => update(i, { aiMode: v })}
                label={cmd.aiMode ? 'AI mode (co-host writes the reply)' : 'AI mode off (post fixed text)'}
              />
            </div>

            {cmd.aiMode ? (
              <Field
                label="AI context"
                hint="What the co-host bases its reply on. e.g. “I love anime, gaming, and we're on a ranked grind…” — it answers in its own voice each time."
              >
                <TextArea
                  value={cmd.aiContext}
                  onChange={(e) => update(i, { aiContext: e.target.value })}
                  rows={4}
                  placeholder="I love anime, gaming, and we're on a ranked grind right now…"
                />
              </Field>
            ) : (
              <Field
                label="Fixed text"
                hint="Posted verbatim every time the command is used. e.g. a Discord invite link."
              >
                <TextArea
                  value={cmd.staticText}
                  onChange={(e) => update(i, { staticText: e.target.value })}
                  rows={2}
                  placeholder="Join the Discord → https://discord.gg/your-invite"
                />
              </Field>
            )}
          </div>
        ))}
      </div>

      <div>
        <button
          type="button"
          onClick={add}
          className="text-xs px-3 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-100"
        >
          + Add command
        </button>
      </div>
    </Group>
  );
}

/** The companion's event reactions and their cooldowns (moved here from the Studio's Movements tab, so every
 *  reaction and chat cooldown is in this one tab). They are the companion's settings, not this persona's draft: shared by
 *  every persona, saved as they change, and the group's hint says so. */
function ReactionsGroup() {
  return (
    <Group title={STUDIO_COPY.reactionsTitle} hint={STUDIO_COPY.reactionsSentence} grid={false}>
      <EventReactions />
    </Group>
  );
}

function CooldownSection({ draft, setDraft }: SectionProps) {
  return (
    <Group
      title="Cooldowns & limits"
      hint="Throttling for how often this persona can reply. Defaults from Settings → Defaults."
    >
      <Field label="Per persona (seconds)">
        <NumberInput
          value={draft.cooldowns.perPersonaSeconds}
          min={0}
          onChange={(e) =>
            setDraft({
              ...draft,
              cooldowns: { ...draft.cooldowns, perPersonaSeconds: Number(e.target.value) },
            })
          }
        />
      </Field>
      <Field label="Per chatter (seconds)">
        <NumberInput
          value={draft.cooldowns.perChatterSeconds}
          min={0}
          onChange={(e) =>
            setDraft({
              ...draft,
              cooldowns: { ...draft.cooldowns, perChatterSeconds: Number(e.target.value) },
            })
          }
        />
      </Field>
      <Field label="Global cap (per hour)">
        <NumberInput
          value={draft.cooldowns.globalCapPerHour}
          min={0}
          onChange={(e) =>
            setDraft({
              ...draft,
              cooldowns: { ...draft.cooldowns, globalCapPerHour: Number(e.target.value) },
            })
          }
        />
      </Field>
      <Field label="Reply max chars" hint="Replies above this are truncated before sending.">
        <NumberInput
          value={draft.limits.replyMaxChars}
          min={50}
          max={500}
          onChange={(e) =>
            setDraft({
              ...draft,
              limits: { ...draft.limits, replyMaxChars: Number(e.target.value) },
            })
          }
        />
      </Field>
    </Group>
  );
}

/** Mirror of the daemon's resolveActionName — three placeholder casings so the
 *  preview matches exactly what Streamer.bot will be asked to run. */
function resolveActionName(template: string, platform: string): string {
  const lower = platform.toLowerCase();
  const cap = lower.charAt(0).toUpperCase() + lower.slice(1);
  return template
    .replace(/\{platform\}/g, lower)
    .replace(/\{Platform\}/g, cap)
    .replace(/\{PLATFORM\}/g, lower.toUpperCase());
}

const PLATFORM_PREVIEW = [
  { id: 'twitch', label: 'Twitch' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'kick', label: 'Kick' },
];

function StreamerBotSection({ draft, setDraft }: SectionProps) {
  const name = draft.streamerBot.replyActionName;
  const hasToken = /\{platform\}/i.test(name);

  return (
    <Group
      title="Streamer.bot"
      hint="Action that posts the reply to chat as this persona's bot account."
    >
      <Field
        label="Reply action name"
        hint='One platform? Just type the exact SB action name. Multistreaming? Add a "{platform}" token so each platform replies on its own channel — see the preview.'
      >
        <TextInput
          value={draft.streamerBot.replyActionName}
          onChange={(e) =>
            setDraft({
              ...draft,
              streamerBot: { ...draft.streamerBot, replyActionName: e.target.value },
            })
          }
        />
      </Field>

      <div className="md:col-span-2 rounded-lg bg-zinc-950 border border-zinc-800 p-3 text-xs flex flex-col gap-2">
        {hasToken ? (
          <>
            <p className="text-zinc-400">
              Nakama picks the action by the message's source platform. Create these{' '}
              <strong className="text-zinc-200">exact</strong> action names in Streamer.bot (each a
              trivial “Send Message” to that platform, no conditions):
            </p>
            <ul className="flex flex-col gap-1 font-mono">
              {PLATFORM_PREVIEW.map((p) => (
                <li key={p.id} className="flex items-center gap-2">
                  <span className="text-zinc-500 w-16 shrink-0">{p.label}</span>
                  <span className="text-zinc-500">→</span>
                  <span className="text-accent">{resolveActionName(name, p.id)}</span>
                </li>
              ))}
            </ul>
            <p className="text-zinc-600">
              Only create the ones you actually stream on. Casing matters — SB matches names exactly.
              Use <span className="font-mono text-zinc-400">{'{Platform}'}</span> for Title Case,{' '}
              <span className="font-mono text-zinc-400">{'{platform}'}</span> for lowercase.
            </p>
          </>
        ) : (
          <p className="text-zinc-500">
            Single action — every reply runs{' '}
            <span className="font-mono text-accent">{name || '(unset)'}</span>. Streaming on
            more than one platform at once? Add <span className="font-mono text-zinc-300">{'{Platform}'}</span>{' '}
            (e.g. <span className="font-mono text-zinc-300">{replyActionExample(draft.displayName || draft.name)}</span>) to route each
            platform to its own action.
          </p>
        )}
      </div>
      <Field label="Message arg name" hint='The arg the action expects. Default "message".'>
        <TextInput
          value={draft.streamerBot.messageArgName}
          onChange={(e) =>
            setDraft({
              ...draft,
              streamerBot: { ...draft.streamerBot, messageArgName: e.target.value },
            })
          }
        />
      </Field>
      <Field
        label="Prepend persona name"
        hint={`Sends "[${draft.displayName || draft.name}] <reply>" so viewers know which persona is talking. Leave on for the common one-bot-account setup.`}
      >
        <Checkbox
          checked={draft.streamerBot.prependName}
          onChange={(v) =>
            setDraft({ ...draft, streamerBot: { ...draft.streamerBot, prependName: v } })
          }
          label={
            draft.streamerBot.prependName
              ? `Message becomes "[${draft.displayName || draft.name}] …"`
              : 'Send raw reply text (no name prefix)'
          }
        />
      </Field>
    </Group>
  );
}

/** A voice block for a persona that has none yet: Pocket, on, as the Companion Studio's Save writes it. */
const NEW_PERSONA_VOICE = { enabled: true, provider: 'local', tier: 'lite' } as const;

type PersonaVoice = NonNullable<NonNullable<PersonaConfig['avatar']>['voice']>;

/** The draft with these voice fields changed; the rest of the voice and the avatar is kept. */
function withPersonaVoiceFields(draft: PersonaConfig, fields: Partial<PersonaVoice>): PersonaConfig {
  return { ...draft, avatar: { ...draft.avatar, voice: { ...(draft.avatar?.voice ?? NEW_PERSONA_VOICE), ...fields } } };
}

/** The draft with this voice chosen: only `avatar.voice.voiceId` changes; the rest of the voice and the avatar is kept. */
export function withPersonaVoice(draft: PersonaConfig, voiceId: string): PersonaConfig {
  return withPersonaVoiceFields(draft, { voiceId });
}

/**
 * The persona's voice: the shared dropdown (`components/VoicePicker.tsx`) on the catalog it is handed, and beside it
 * Test voice, which speaks the dropdown's current voice (saved or not) with the draft's dials. The stored id is shown
 * as saved, even when the library lacks it; only a choice changes the draft, and the editor's own Save writes it.
 */
export function PersonaVoiceChoice({ draft, setDraft, catalog, test }: SectionProps & { catalog: PocketCatalogState; test: TestVoice }) {
  const stored = storedVoiceId(draft.avatar?.voice);
  const voices = offeredVoices(catalog.voices, stored);
  return (
    <Field label="Voice" hint="The voice this persona speaks with, from the voices Nakama installed (local speech). Test voice plays one sentence in this window only.">
      <VoicePicker value={stored} catalog={voices} disabled={Boolean(catalog.error)} onChange={(voiceId) => setDraft(withPersonaVoice(draft, voiceId))} />
      <TestVoiceButton state={test.state} onTest={() => test.test(testVoiceParams(draft.avatar?.voice))} />
      {catalog.loading && <span className="text-xs text-ink-muted">Reading the voices…</span>}
      {catalog.error && <span role="status" data-voice-not-installed="" title={catalog.error} className="text-xs text-attention">{VOICE_NOT_INSTALLED_LINE}</span>}
    </Field>
  );
}

/** While the voices cannot be read (voice is not installed), one plain sentence; the stored voice is kept and shown. */
export const VOICE_NOT_INSTALLED_LINE = 'Voice is not installed yet, so there are no voices to choose from. This persona keeps its voice until you install voice and pick another.';

/**
 * The voices a persona can pick: the built-in ones Nakama's voice install offers, never a custom or cloned voice
 * (cloning never ships, CLAUDE.md). A custom voice already stored on this persona stays listed so it is shown as
 * saved and never silently changed; it is the one custom row there can be.
 */
export function offeredVoices(voices: readonly PocketVoice[], stored: string): PocketVoice[] {
  return voices.filter((v) => !v.custom || v.id === stored);
}

/** The voice field, reading the Voice Library's catalog when the section is shown, with its own test speaker. */
export function PersonaVoiceField(props: SectionProps) {
  return <PersonaVoiceChoice {...props} catalog={usePocketCatalog()} test={useTestVoice()} />;
}

const VOICE_RATE = { min: 0.5, max: 2, step: 0.05 } as const;
const VOICE_VOLUME = { min: 0, max: 1, step: 0.05 } as const;
const NO_VOICE_FX = 'none';

/**
 * The voice's dials (moved here from the Companion Studio's voice panel, the only place they were): the
 * playback rate and the volume, on the draft's voice, written by the editor's Save. Test voice uses them. The voice
 * effect select is kept in code and shown only while `SHOW_VOICE_EFFECTS` is on (2026-11-24: hidden from the UI).
 */
export function PersonaVoiceDials({ draft, setDraft }: SectionProps) {
  const voice = draft.avatar?.voice;
  const fx = voice?.fx ?? NO_VOICE_FX;
  const dial = (label: string, value: number, range: { min: number; max: number; step: number }, field: 'rate' | 'volume') => (
    <Field label={`${label} (${value.toFixed(2)})`}>
      <input
        type="range"
        aria-label={label}
        value={value}
        {...range}
        onChange={(e) => setDraft(withPersonaVoiceFields(draft, { [field]: Number(e.target.value) }))}
        className="w-full accent-accent cursor-pointer"
      />
    </Field>
  );
  return (
    <>
      {dial('Playback rate', voice?.rate ?? 1, VOICE_RATE, 'rate')}
      {dial('Volume', voice?.volume ?? 1, VOICE_VOLUME, 'volume')}
      <button
        type="button"
        onClick={() => setDraft(withPersonaVoiceFields(draft, { rate: 1, volume: 1 }))}
        className="self-end justify-self-start text-xs text-ink-muted hover:text-ink cursor-pointer"
      >
        Reset dials
      </button>
      {SHOW_VOICE_EFFECTS && <Field label="Voice effect" hint={VOICE_FX_PRESETS.find((p) => p.id === fx)?.mood}>
        <select
          aria-label="Voice effect"
          value={fx}
          onChange={(e) => setDraft(withPersonaVoiceFields(draft, { fx: e.target.value === NO_VOICE_FX ? undefined : e.target.value }))}
          className="px-3 py-1.5 rounded-md bg-zinc-950 border border-zinc-800 text-sm focus:outline-none focus:border-accent"
        >
          {VOICE_FX_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
      </Field>}
    </>
  );
}

/** The persona's voice: choose it and test it here, with its playback rate and volume. What it reads out loud is the
 *  Streamer section's "Read events out loud" card (2026-11-24), named to a streamer only. */
function VoiceSection({ draft, setDraft, streamer = true }: SectionProps & { streamer?: boolean }) {
  return (
    <Group title="Voice" hint={streamer ? `${VOICE_GROUP_HINT} ${VOICE_GROUP_STREAMER_HINT}` : VOICE_GROUP_HINT}>
      <PersonaVoiceField draft={draft} setDraft={setDraft} />
      <PersonaVoiceDials draft={draft} setDraft={setDraft} />
    </Group>
  );
}

export const VOICE_GROUP_HINT = "The one place this persona's voice is set: choose it, test it, and set its rate and volume.";
export const VOICE_GROUP_STREAMER_HINT = 'What it reads out loud is set in Streamer.';

/** The wake words, first in the Voice tab under their own heading, so
 *  they are easy to find in the persona section. The box is unchanged: the same store, the same matching. */
export function WakeWordsGroup({ draft }: SectionProps) {
  return (
    <Group title={WAKE_WORDS_TITLE} grid={false}>
      <WakeWordsBox personaId={draft.id} name={draft.displayName || draft.name} />
    </Group>
  );
}

/** Alert kind → human label for the per-alert face-genre pickers (mirrors the alert set). */
const ALERT_KINDS: Array<[string, string]> = [
  ['follow', 'Follow'],
  ['sub', 'Sub'],
  ['resub', 'Resub'],
  ['giftsub', 'Gift sub'],
  ['raid', 'Raid'],
  ['cheer', 'Cheer / Bits'],
  ['member', 'Member'],
  ['superchat', 'Super Chat'],
  ['host', 'Host'],
];

function AlertMoodSection({ draft, setDraft }: SectionProps) {
  const moods = draft.avatar?.alertMoods ?? {};
  const setMood = (kind: string, genre: string) => {
    const next = { ...moods };
    if (genre) next[kind] = genre;
    else delete next[kind]; // '' = fall back to the per-kind default
    setDraft({ ...draft, avatar: { ...draft.avatar, alertMoods: next } });
  };
  return (
    <Group
      title="Alert expressions"
      hint="Pick a FACE GENRE per alert — the companion rotates through that genre's expressions each time the alert fires (so a sub can read happy one time, ecstatic the next), instead of one rigid face. The expression plays alongside the reaction animation. Leave on Default for a celebratory face."
    >
      {ALERT_KINDS.map(([kind, label]) => (
        <Field key={kind} label={label}>
          <select
            value={moods[kind] ?? ''}
            onChange={(e) => setMood(kind, e.target.value)}
            className="px-3 py-1.5 rounded-md bg-zinc-950 border border-zinc-800 text-sm focus:outline-none focus:border-accent"
          >
            <option value="">Default</option>
            {MOOD_GENRES.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>
        </Field>
      ))}
    </Group>
  );
}

/** The cues with a batch added after them: each new line once, the user's own first. Nothing is saved here. */
export function queueThoughts(seeds: readonly string[], batch: readonly string[]): string[] {
  const seen = new Set(seeds.map((s) => s.toLowerCase()));
  const added = batch.filter((t) => { const k = t.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
  return [...seeds, ...added];
}

/** Why the AI button is off, or null when it can be pressed. */
export function thoughtButtonReason(personaId: string | undefined, running: boolean | undefined): string | null {
  if (!personaId) return 'Save this persona first: its own CLI writes the thoughts.';
  if (!running) return 'Turn this persona On first: its own CLI writes the thoughts.';
  return null;
}

/**
 * The idle thought cues: the user's own, one per line, AND a batch written by the persona's own CLI (2026-11-24:
 * "we could do like fifty"). The batch is queued into the list to keep, edit or clear; the editor's Save writes it.
 */
function ThoughtsSection({ draft, setDraft, personaId, running }: GroupProps) {
  const seeds = draft.avatar?.thoughtSeeds ?? [];
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const setSeeds = (thoughtSeeds: string[]) => setDraft({ ...draft, avatar: { ...draft.avatar, thoughtSeeds } });
  const reason = thoughtButtonReason(personaId, running);
  async function write(): Promise<void> {
    if (!personaId) return;
    setBusy(true);
    setNote(null);
    try {
      const batch = await generateThoughts(personaId, THOUGHT_BATCH_DEFAULT);
      const next = queueThoughts(seeds, batch);
      setSeeds(next);
      setNote({ tone: 'ok', text: `${next.length - seeds.length} thoughts added below. Keep, edit or clear them, then Save.` });
    } catch (err) {
      setNote({ tone: 'error', text: err instanceof Error ? err.message : 'The thoughts could not be written.' });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Group
      title="Idle thoughts & cues"
      grid={false}
      hint="One-liners the companion thinks (in its head bubble) about once a minute while idle; turn them on from the Companion Studio's Voice tab. One thought per line. Leave empty to use the built-in ones. Each persona has its own."
    >
      <Field label={`Thought cues (${seeds.length})`}>
        <LinesArea
          label="Thought cues"
          value={seeds}
          onChange={setSeeds}
          rows={8}
          placeholder={'I wonder what we should play next.\nChat feels cozy today — glad everyone showed up.\nNote to self: thank the regulars later.'}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void write()}
          disabled={busy || reason !== null}
          title={reason ?? `Ask this persona's CLI for ${THOUGHT_BATCH_DEFAULT} thoughts in its own voice`}
          className="text-xs px-3 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed text-zinc-100"
        >
          {busy ? 'Writing thoughts…' : `Write ${THOUGHT_BATCH_DEFAULT} with AI`}
        </button>
        {seeds.length > 0 && (
          <button type="button" onClick={() => setSeeds([])} className="text-xs text-ink-muted hover:text-ink">Clear all</button>
        )}
        {reason && <span className="text-xs text-ink-muted">{reason}</span>}
        {note && <span role={note.tone === 'error' ? 'alert' : 'status'} className={`text-xs ${note.tone === 'error' ? 'text-action' : 'text-ink-muted'}`}>{note.text}</span>}
      </div>
    </Group>
  );
}

/** Memory, asked as the user's preference, and where it saves (read-only; changed in Settings). */
export function MemorySection({ draft, setDraft }: SectionProps) {
  return (
    <Group title="Memory" hint="What this persona remembers is your choice.">
      <PersonaMemoryQuestions memory={draft.memory} onChange={(memory) => setDraft({ ...draft, memory })} />
      <MemoryLocation />
    </Group>
  );
}

function SaveBar({
  dirty,
  saving,
  onSave,
  onReset,
}: {
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  onReset: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      className="fixed bottom-4 right-4 flex items-center gap-2 rounded-xl bg-surface border border-zinc-800 px-3 py-2 shadow-lg"
    >
      <span className="text-xs text-zinc-400 px-2">
        {dirty ? 'Unsaved changes' : 'Saved'}
      </span>
      <button
        type="button"
        onClick={onReset}
        disabled={!dirty || saving}
        className="text-xs px-2.5 py-1 rounded-md text-zinc-300 hover:bg-zinc-800/80 disabled:opacity-40 disabled:cursor-not-allowed"
      >
        Discard
      </button>
      <button
        type="button"
        onClick={onSave}
        disabled={!dirty || saving}
        className="text-xs px-3 py-1 rounded-md bg-accent hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium"
      >
        {saving ? 'Saving and applying brain…' : 'Save'}
      </button>
    </div>
  );
}

function TestResultsPanel({
  results,
  onClose,
}: {
  results: TestPersonaResult[];
  onClose: () => void;
}) {
  return (
    <section className="rounded-xl bg-surface border border-zinc-800 p-5 flex flex-col gap-3">
      <header className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold tracking-tight">Test results</h2>
          <p className="text-xs text-zinc-500 mt-1">
            5 canned chat scenarios run through the live dispatcher. Change the persona instructions and test again to shape its tone.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-xs px-2 py-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80"
        >
          Dismiss
        </button>
      </header>
      <ol className="flex flex-col gap-3">
        {results.map((r, i) => (
          <li
            key={r.chatId}
            className="rounded-md bg-zinc-950 border border-zinc-800 p-3 flex flex-col gap-2"
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs text-zinc-500 font-mono">scenario {i + 1}</span>
              <span className="text-[10px] text-zinc-500 uppercase tracking-wider">{r.scenario.hint}</span>
            </div>
            <p className="text-sm">
              <span className="text-zinc-400">{r.scenario.displayName}:</span>{' '}
              <span className="text-zinc-100">{r.scenario.message}</span>
            </p>
            <div className="pl-3 border-l-2 border-zinc-800">
              {r.outcome.type === 'reply.draft' ? (
                <p className="text-sm">
                  <span className="text-ok text-[10px] uppercase tracking-wider font-semibold">draft </span>
                  <span className="text-zinc-100">{r.outcome.text}</span>
                </p>
              ) : r.outcome.type === 'reply.skipped' ? (
                <p className="text-xs text-zinc-500 italic">
                  <span className="text-attention text-[10px] uppercase tracking-wider font-semibold mr-1">skip </span>
                  {r.outcome.reason}
                  {r.outcome.detail ? ` — ${r.outcome.detail}` : ''}
                </p>
              ) : r.outcome.type === 'filtered' ? (
                <p className="text-xs text-zinc-500 italic">
                  <span className="text-zinc-600 text-[10px] uppercase tracking-wider font-semibold mr-1">filtered </span>
                  filter rule {r.outcome.reason}
                  {r.outcome.detail ? ` (${r.outcome.detail})` : ''}
                </p>
              ) : (
                <p className="text-xs text-zinc-500 italic">
                  <span className="text-action text-[10px] uppercase tracking-wider font-semibold mr-1">timeout </span>
                  no Reply / Skip block within 25s
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
