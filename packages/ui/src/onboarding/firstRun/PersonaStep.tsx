import { useEffect, useMemo, useState } from 'react';
import { Btn, EmptyState } from '@nakama/kit';
import type { PersonaConfig } from '../../api/types.ts';
import { createPersona, getPersona, PersonaExistsError } from '../../api/personas.ts';
import type { PersonaCreatePayload } from '../../api/types.ts';
import { useSettings } from '../../store/settings.ts';
import { useSpecies } from '../../store/species.ts';
import { useSettingsBrain } from '../../store/settingsBrain.ts';
import { usePersonas } from '../../store/personas.ts';
import { chooseSpecies } from '../../api/species.ts';
import { useVoiceInstallStore } from '../../voice/install/store.ts';
import { NewPersonaWizard } from '../../pages/personas/wizard/NewPersonaWizard.tsx';
import type { ConfirmDeps, WizardDraft } from '../../pages/personas/wizard/draft.ts';
import type { WizardStepId } from '../../pages/personas/wizard/steps.ts';
import { VoiceInstallPanel } from '../../voice/install/VoiceInstallPanel.tsx';
import { StepCount } from '../StepCount.tsx';
import { StepTitle } from './StepShell.tsx';

/** The wizard's steps the first run leaves out, read once when the walk starts: Agent when the brain step already chose
 *  a brain (the brain is asked once; the persona's own brain stays unset, so it runs on that one), and Voice until a
 *  voice is installed (the persona gets the default voice and can change it later). */
export function personaSkips(voiceInstalled: boolean, brainChosen: boolean): WizardStepId[] {
  return [...(brainChosen ? ['agent' as const] : []), ...(voiceInstalled ? [] : ['voice' as const])];
}

/** The walk starts on the companion the user just picked. */
export function withCompanion(companion: { id: string; label: string } | null): (draft: WizardDraft) => WizardDraft {
  return (draft) => (companion ? { ...draft, companion } : draft);
}

/**
 * A first run that was closed and opened again (no starter persona ships): the persona it already made is the one
 * it saved as the default (`personaMade`), as Settings STORES it (never the daemon's resolved fallback, which names
 * any persona at all). Null = nothing was made in an earlier visit, or it is gone.
 */
export function resumedPersona(storedDefault: string | null | undefined, byId: Readonly<Record<string, PersonaConfig>>): PersonaConfig | null {
  return storedDefault ? byId[storedDefault] ?? null : null;
}

/** The first run's create never fails on a name already taken: the persona that holds it is the user's own, made
 *  here before the app closed, and the walk carries on with it. Every other refusal still throws. */
export function adoptExisting(
  create: (payload: PersonaCreatePayload) => Promise<PersonaConfig>,
  read: (id: string) => Promise<PersonaConfig>,
): (payload: PersonaCreatePayload) => Promise<PersonaConfig> {
  return async (payload) => {
    try {
      return await create(payload);
    } catch (err) {
      if (err instanceof PersonaExistsError) return read(err.id);
      throw err;
    }
  };
}

/** What a resumed first run says about the persona it already made. Draft wording. */
export const RESUME_COPY = {
  title: (name: string) => `You already made ${name}`,
  body: 'Nakama closed before the first run finished. Carry on with this persona, or make another one.',
  keep: (name: string) => `Continue with ${name}`,
  another: 'Make another',
} as const;

function ResumeOffer({ persona, onKeep, onAnother }: { persona: PersonaConfig; onKeep: () => void; onAnother: () => void }) {
  const name = persona.displayName || persona.name;
  return (
    <EmptyState icon="users" title={RESUME_COPY.title(name)} body={RESUME_COPY.body} action={
      <span className="flex items-center gap-2">
        <Btn variant="primary" size="sm" onClick={onKeep}>{RESUME_COPY.keep(name)}</Btn>
        <Btn variant="quiet" size="sm" onClick={onAnother}>{RESUME_COPY.another}</Btn>
      </span>
    } />
  );
}

/**
 * The persona: the SAME new-persona walk-through as the Personas page, inside the first run, on the
 * companion just picked. What it makes is the user's first persona, and the default one. "Set up later" skips it.
 */
export function PersonaStep({ onDone, onLater }: { onDone: (created: PersonaConfig) => void; onLater: () => void }) {
  const cooldowns = useSettings((s) => s.snapshot?.settings.defaultCooldowns);
  const species = useSpecies((s) => s.snapshot);
  const voiceInstalled = useVoiceInstallStore((s) => s.snapshot?.installed === true);
  // Whether the first run saved a brain (Settings › Brain), read once here; null = still reading. A read that fails
  // counts as none, so the Agent step stays and a brain can still be picked.
  const [brainChosen, setBrainChosen] = useState<boolean | null>(null);
  const storedDefault = useSettings((s) => s.snapshot?.settings.defaultPersona);
  const made = resumedPersona(storedDefault, usePersonas((s) => s.byId));
  const [another, setAnother] = useState(false);
  useEffect(() => {
    if (!useSettings.getState().snapshot) void useSettings.getState().load();
    void usePersonas.getState().refresh();
    let live = true;
    void useSettingsBrain.getState().read().then(() => {
      const read = useSettingsBrain.getState().state;
      if (live) setBrainChosen(read.status === 'read' && read.choice !== null);
    });
    return () => { live = false; };
  }, []);
  const brainRead = brainChosen !== null;
  const chosen = species?.species.find((s) => s.id === species.chosen) ?? null;
  const prepare = useMemo(() => withCompanion(chosen ? { id: chosen.id, label: chosen.name } : null), [chosen]);
  // Settled once, when the brain read lands and before the walk shows; a later change never restarts the walk.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const skip = useMemo(() => personaSkips(voiceInstalled, brainChosen === true), [brainRead]);
  const deps: ConfirmDeps = {
    create: adoptExisting(createPersona, (id) => getPersona(id)),
    chooseCompanion: async (id) => { await chooseSpecies(id); await useSpecies.getState().load(); },
    currentCompanion: species?.chosen ?? null,
    refresh: () => usePersonas.getState().refresh(),
  };
  return (
    <div className="nakama-onboarding__centre" data-first-run-step="persona">
      <div className="w-full max-w-3xl flex flex-col gap-6">
        <StepTitle title="Who is your companion?" line="Give it a name and a way of being. These are the same questions as the Personas page, so you can change any of it later." />
        {made && !another ? (
          <ResumeOffer persona={made} onKeep={() => onDone(made)} onAnother={() => setAnother(true)} />
        ) : cooldowns && brainRead ? (
          <NewPersonaWizard cooldowns={cooldowns} deps={deps} onDone={onDone} onCancel={onLater}
            skip={skip} prepare={prepare} title="Your first persona" cancelLabel="Set up later" />
        ) : (
          <EmptyState icon="settings" title="Reading the default settings…" />
        )}
      </div>
      <StepCount step="persona" />
      <div className="mt-6 w-full flex justify-center"><VoiceInstallPanel compact /></div>
    </div>
  );
}
