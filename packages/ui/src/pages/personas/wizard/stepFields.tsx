/**
 * The new persona flow's step fields: plain UI, one component per step, each editing only the one draft. They reuse
 * the editor's own pieces (the voice picker and its Test voice, the memory questions and location) so the flow and
 * the tabs never drift apart; the rest is the kit's (TextField, Select, ListRow, Btn).
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Btn, ListRow, Select, TextField, type IconName } from '@nakama/kit';
import { loadAgentSection } from '../../../components/PersonaAgentSection.tsx';
import { installedBrains, type InstalledBrain } from '../../../lib/installedClis.ts';
import { useSpecies } from '../../../store/species.ts';
import { PersonaVoiceField } from '../../PersonaEditor.tsx';
import { MemoryLocation, PersonaMemoryQuestions } from '../MemoryFields.tsx';
import { defaultPersonaConfig, personaReadiness, type PersonaReadiness } from '@nakama/contracts/personas';
import { PersonaReadinessList } from '../../../components/PersonaReadiness.tsx';
import { useStreamerFacts } from '../../../shell/useStreamerFacts.ts';
import { useVoiceInstall } from '../../../voice/install/useVoiceInstall.ts';
import { PERSONALITY_MAX_CHARS, personalityText, withName, withPersonality, type WizardDraft } from './draft.ts';
import type { StepFieldsProps, WizardStepId } from './steps.ts';

/** Where a missing CLI is set up: Settings › Brain. */
export const BRAIN_SETTINGS_PATH = '/settings/more/brain';
/** The Agent step's choice that keeps the Settings brain. */
const SETTINGS_BRAIN = 'settings';

/** What the Personality box shows while it is empty. Draft wording. */
const PERSONALITY_PLACEHOLDER = 'Dry and witty. Teases the streamer gently, never cruel. Keeps its answers short.';

export function GeneralStep({ draft, setDraft }: StepFieldsProps) {
  const over = draft.personality.length > PERSONALITY_MAX_CHARS;
  return (
    <div className="flex flex-col gap-4">
      <TextField
        label="Name"
        value={draft.persona.name}
        onChange={(name) => setDraft(withName(draft, name))}
        placeholder="Sable"
        hint="Chat mentions it by this name, as @name. You can change it later."
      />
      <TextField
        label="Personality"
        multiline
        value={draft.personality}
        onChange={(text) => setDraft(withPersonality(draft, text))}
        placeholder={PERSONALITY_PLACEHOLDER}
        hint="How it talks, to you and to chat. Its safety rules stay the same whatever you write. You can change it later under Instructions."
        error={over ? `Keep it under ${PERSONALITY_MAX_CHARS} characters (now ${draft.personality.length}).` : null}
      />
    </div>
  );
}

type Brains = { status: 'reading' } | { status: 'read'; brains: InstalledBrain[] } | { status: 'failed'; message: string };

/** Pick from the CLIs the startup check found installed; the command itself is never shown here. */
export function AgentStep({ draft, setDraft }: StepFieldsProps) {
  const [brains, setBrains] = useState<Brains>({ status: 'reading' });
  useEffect(() => {
    const controller = new AbortController();
    loadAgentSection(false, controller.signal)
      .then((s) => setBrains({ status: 'read', brains: installedBrains(s.installation, s.catalog) }))
      .catch((err: unknown) => { if (!controller.signal.aborted) setBrains({ status: 'failed', message: err instanceof Error ? err.message : 'Could not check installed CLIs.' }); });
    return () => controller.abort();
  }, []);
  if (brains.status === 'reading') return <p role="status" className="text-body text-ink-muted">Checking the CLIs installed on this computer…</p>;
  if (brains.status === 'failed') return <p role="alert" className="text-body text-action">{brains.message}</p>;
  if (brains.brains.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <p role="status" className="text-body text-attention">No supported AI CLI was found installed on this computer.</p>
        <p className="text-caption text-ink-muted">This persona will use the Settings brain. <Link to={BRAIN_SETTINGS_PATH} className="text-accent hover:underline">Open Settings › Brain</Link> to check again.</p>
      </div>
    );
  }
  const choices = [
    { id: SETTINGS_BRAIN, label: 'The Settings brain' },
    ...brains.brains.map((b) => ({ id: b.id as string, label: b.version ? `${b.label} · ${b.version}` : b.label })),
  ];
  return (
    <Select
      label="Brain"
      value={draft.persona.brain?.provider ?? SETTINGS_BRAIN}
      choices={choices}
      hint="Only the CLIs found installed on this computer are listed. The Settings brain follows Settings › Brain."
      onChange={(id) => {
        const b = brains.brains.find((x) => x.id === id) ?? null;
        setDraft({ ...draft, persona: { ...draft.persona, brain: b?.start }, brainLabel: b?.label ?? null });
      }}
    />
  );
}

export function VoiceStep({ draft, setDraft }: StepFieldsProps) {
  return <PersonaVoiceField draft={draft.persona} setDraft={(persona) => setDraft({ ...draft, persona })} />;
}

/** The installed companions; the one picked starts with this persona at startup. */
export function CompanionStep({ draft, setDraft }: StepFieldsProps) {
  const snapshot = useSpecies((s) => s.snapshot);
  const error = useSpecies((s) => s.error);
  useEffect(() => {
    const controller = new AbortController();
    void useSpecies.getState().load(controller.signal);
    return () => controller.abort();
  }, []);
  if (error) return <p role="alert" className="text-body text-action">{error}</p>;
  if (!snapshot) return <p role="status" className="text-body text-ink-muted">Reading the installed companions…</p>;
  if (snapshot.species.length === 0) return <p role="status" className="text-body text-ink-muted">No companion is installed yet. Your persona works without one.</p>;
  return (
    <Select
      label="Companion"
      value={draft.companion?.id ?? snapshot.chosen ?? null}
      choices={snapshot.species.map((s) => ({ id: s.id, label: s.id === snapshot.chosen ? `${s.name} (current)` : s.name }))}
      hint="It starts with this persona when Nakama starts."
      onChange={(id) => {
        const s = snapshot.species.find((x) => x.id === id);
        if (s) setDraft({ ...draft, companion: { id: s.id, label: s.name } });
      }}
    />
  );
}

export function MemoryStep({ draft, setDraft }: StepFieldsProps) {
  return (
    <div className="flex flex-col gap-4">
      <PersonaMemoryQuestions memory={draft.persona.memory} onChange={(memory) => setDraft({ ...draft, persona: { ...draft.persona, memory } })} />
      <MemoryLocation />
    </div>
  );
}

const SUMMARY_ICON: Record<WizardStepId, IconName> = { general: 'users', agent: 'sparkle', voice: 'volume', companion: 'paw', memory: 'layers', confirm: 'check' };

/** Confirm's brain row when no supported CLI was found: the Agent step's own sentence. */
export const NO_BRAIN_FOUND = 'No supported AI CLI was found installed on this computer. Install one, then check again in Settings › Brain.';

/** The draft's checklist, from the one definition (contracts `personaReadiness`) on what the flow knows before
 *  anything is saved: the personality typed, whether any brain was found, the voice install and the streamer fact.
 *  `brainsFound` null = not read yet (or the read failed): the brain is then not judged here; the persona page judges
 *  it after the save, by the start gate's own words. A Streamer.bot action left blank is the one the daemon names on
 *  create (the contracts default, "<name> Reply"). */
export function draftReadiness(draft: WizardDraft, facts: { brainsFound: boolean | null; voiceInstalled: boolean; streamer: boolean }): PersonaReadiness {
  const { persona } = draft;
  const action = persona.streamerBot.replyActionName.trim() || (persona.name.trim()
    ? defaultPersonaConfig('', persona.name.trim(), { cooldowns: persona.cooldowns }).streamerBot.replyActionName : '');
  return personaReadiness({ ...persona, streamerBot: { ...persona.streamerBot, replyActionName: action } }, {
    personality: personalityText(draft) !== '',
    brainRefusal: facts.brainsFound === false ? NO_BRAIN_FOUND : null,
    voiceInstalled: facts.voiceInstalled,
    streamer: facts.streamer,
  });
}

function DraftReadiness({ draft }: { draft: WizardDraft }) {
  const [brainsFound, setBrainsFound] = useState<boolean | null>(null);
  const voice = useVoiceInstall();
  const { setUp } = useStreamerFacts();
  useEffect(() => {
    const controller = new AbortController();
    loadAgentSection(false, controller.signal)
      .then((s) => { if (!controller.signal.aborted) setBrainsFound(installedBrains(s.installation, s.catalog).length > 0); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return <PersonaReadinessList readiness={draftReadiness(draft, { brainsFound, voiceInstalled: voice.snapshot?.installed === true, streamer: setUp })} />;
}

/** Every step's answer at a glance, each with its Edit link back, then what the persona needs to work. Nothing here
 *  saves; the shell's Confirm does. */
export function ConfirmStep({ draft, summaries, goTo }: StepFieldsProps) {
  return (
    <div className="flex flex-col gap-4">
      <ul aria-label="Your new persona" className="flex flex-col gap-2">
        {summaries.map((s) => (
          <li key={s.id} className="list-none">
            <ListRow icon={SUMMARY_ICON[s.id]} title={s.title} detail={s.line} action={<Btn variant="quiet" size="sm" aria-label={`Edit ${s.title}`} onClick={() => goTo(s.id)}>Edit</Btn>} />
          </li>
        ))}
      </ul>
      <DraftReadiness draft={draft} />
    </div>
  );
}
