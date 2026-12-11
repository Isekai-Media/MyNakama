/**
 * The new persona flow as a step registry (ruling 1): an ordered list, one entry per step. A step is data
 * plus its fields component; the shell (`NewPersonaWizard.tsx`) renders whichever is current and never names a step.
 * A new step is one entry here.
 *
 * `guide` is the hook the dragon guide and spoken lines plug into later (a line the companion says, a cue it acts on
 * as the step opens). It renders nothing today (`StepGuide.tsx`), and a step without one works the same.
 */
import type { ComponentType } from 'react';
import { PERSONALITY_MAX_CHARS, personalityText, type WizardDraft } from './draft.ts';
import { AgentStep, CompanionStep, ConfirmStep, GeneralStep, MemoryStep, VoiceStep } from './stepFields.tsx';
import { nameOrDefault, personaName } from '../../../lib/personaStreamDefaults.ts';

/** One step's line on Confirm, with the step it edits. */
interface StepSummary {
  id: WizardStepId;
  title: string;
  line: string;
}

/** What a step's fields get: the one draft, its setter, a way back to an earlier step (Confirm's edit links), and
 *  every step's summary line (handed in by the shell, so no step reads this registry). */
export interface StepFieldsProps {
  draft: WizardDraft;
  setDraft: (next: WizardDraft) => void;
  goTo: (id: WizardStepId) => void;
  summaries: readonly StepSummary[];
}

/** The later guide: what the companion says and does on this step. Optional; nothing reads it yet but `StepGuide`. */
export interface StepGuideHook {
  line?: string;
  companionCue?: string;
}

export interface WizardStep {
  id: string;
  title: string;
  /** One plain sentence under the title. */
  sentence: string;
  Fields: ComponentType<StepFieldsProps>;
  /** Next is offered only while this holds. */
  isValid: (draft: WizardDraft) => boolean;
  /** The step's line on Confirm. Confirm itself has none. */
  summary?: (draft: WizardDraft) => string;
  /** True on the ONE step that saves (Confirm). Every other step only edits the draft in memory. */
  commits?: true;
  guide?: StepGuideHook;
}

const always = (): boolean => true;

/** How much of the personality Confirm shows after the name. */
const PERSONALITY_PREVIEW_CHARS = 60;

/** General's line on Confirm: the name, then the start of the personality when there is one. */
function withPersonalityLine(name: string, personality: string): string {
  if (!personality) return name;
  const preview = personality.replace(/\s+/g, ' ');
  return `${name} · ${preview.length > PERSONALITY_PREVIEW_CHARS ? `${preview.slice(0, PERSONALITY_PREVIEW_CHARS)}…` : preview}`;
}

/** The steps, in order: General → Agent → Voice → Preferred companion → Memory → Confirm. */
export const WIZARD_STEPS = [
  {
    id: 'general', title: 'General', sentence: 'What is your persona called, and how does it talk?', Fields: GeneralStep,
    isValid: (d: WizardDraft) => personaName(d.persona.name) !== null && d.personality.length <= PERSONALITY_MAX_CHARS,
    summary: (d: WizardDraft) => withPersonalityLine(nameOrDefault(d.persona.name), personalityText(d)),
  },
  {
    id: 'agent', title: 'Agent', sentence: 'Which AI thinks for it? Only the CLIs found installed on this computer are listed.', Fields: AgentStep,
    isValid: always,
    summary: (d: WizardDraft) => d.brainLabel ?? 'The Settings brain',
  },
  {
    id: 'voice', title: 'Voice', sentence: 'Pick its voice, and test it.', Fields: VoiceStep,
    isValid: always,
    summary: (d: WizardDraft) => d.persona.avatar?.voice?.voiceId || 'The default voice',
  },
  {
    id: 'companion', title: 'Preferred companion', sentence: 'The companion that starts with this persona.', Fields: CompanionStep,
    isValid: always,
    summary: (d: WizardDraft) => d.companion?.label ?? 'The current companion',
  },
  {
    id: 'memory', title: 'Memory', sentence: 'What should it remember?', Fields: MemoryStep,
    isValid: always,
    summary: (d: WizardDraft) => [
      d.persona.memory.personaMemoryEnabled ? 'Keeps its own notes' : 'Keeps no notes of its own',
      d.persona.memory.viewerMemoryEnabled ? 'recognises returning viewers' : 'does not recognise viewers',
    ].join(', '),
  },
  {
    id: 'confirm', title: 'Confirm', sentence: 'Everything at a glance. Nothing is saved until you confirm.', Fields: ConfirmStep,
    isValid: always,
    commits: true,
  },
] as const satisfies readonly WizardStep[];

export type WizardStepId = (typeof WIZARD_STEPS)[number]['id'];

/** Every step that has a summary, as Confirm lists it. */
export function stepSummaries(draft: WizardDraft): StepSummary[] {
  return WIZARD_STEPS.flatMap((s: WizardStep) => (s.summary ? [{ id: s.id as WizardStepId, title: s.title, line: s.summary(draft) }] : []));
}
