/**
 * The new persona flow's ONE draft (ruling 1): held in memory from the first step to Confirm, written
 * nowhere before. Confirm saves it through the same create path the Personas page always used (`POST /api/personas`),
 * then makes the preferred companion the one booted at startup.
 */
import { savePersonality } from '../../../api/claudemd.ts';
import { blankPersona, newPersonaPayload } from '../../../api/personas.ts';
import type { PersonaConfig, PersonaCooldowns, PersonaCreatePayload } from '../../../api/types.ts';
import type { BrainPersonaConfig } from '../../../lib/personaAgent.ts';
import { defaultMentions } from '../../../lib/personaStreamDefaults.ts';

export interface WizardDraft {
  /** The blank the persona started from: the create payload is what changed from it. */
  readonly blank: BrainPersonaConfig;
  persona: BrainPersonaConfig;
  /** The brain picked from the installed CLIs, by its label; null = the Settings brain. */
  brainLabel: string | null;
  /** The preferred companion, booted with the persona at startup; null = keep the current one. */
  companion: { id: string; label: string } | null;
  /** What the user wrote about how the persona talks; '' = nothing. Not a persona field: at Confirm it goes into the
   *  persona's notes, the brief its brain reads once at start-up. */
  personality: string;
}

/** The longest personality the box takes: it rides every start-up brief of the persona, so it stays a paragraph. */
export const PERSONALITY_MAX_CHARS = 2000;

export function startDraft(cooldowns: PersonaCooldowns): WizardDraft {
  const blank = blankPersona(cooldowns) as BrainPersonaConfig;
  return { blank, persona: blank, brainLabel: null, companion: null, personality: '' };
}

/** The persona's name as the wizard took it (the display name follows it). */
export function withName(draft: WizardDraft, name: string): WizardDraft {
  return { ...draft, persona: { ...draft.persona, name, displayName: name } };
}

/** The personality as the user typed it (kept as typed; trimmed when it is saved). */
export function withPersonality(draft: WizardDraft, personality: string): WizardDraft {
  return { ...draft, personality };
}

/** The personality as it is saved: trimmed, '' = none. */
export function personalityText(draft: WizardDraft): string {
  return draft.personality.trim();
}

/**
 * What Confirm sends: the changed fields only (`newPersonaPayload`), and the mentions built from the name (`@<name>`,
 * ruling 7) when the user set none. The reply markers are never sent (`personaHidden.ts`).
 */
export function createPayload(draft: WizardDraft): PersonaCreatePayload {
  const persona = draft.persona.filters.respondToMentions.length > 0 ? draft.persona
    : { ...draft.persona, filters: { ...draft.persona.filters, respondToMentions: defaultMentions(draft.persona.name) } };
  return newPersonaPayload(draft.blank, persona);
}

export interface ConfirmDeps {
  create: (payload: PersonaCreatePayload) => Promise<PersonaConfig>;
  /** The companion booted at startup (the daemon's `settings.companion.species`). */
  chooseCompanion: (id: string) => Promise<void>;
  /** The current companion, so an unchanged choice is not written again. */
  currentCompanion: string | null;
  refresh: () => Promise<void>;
  /** Writes the personality into the new persona's notes (default: the notes route, `api/claudemd.ts`). */
  savePersonality?: (personaId: string, personality: string) => Promise<void>;
}

/** The persona was made, but its personality did not reach its notes. Carries the persona, so the host can go on. */
export class PersonalityNotSavedError extends Error {
  constructor(readonly created: PersonaConfig, cause: unknown) {
    super(`Your persona was created, but its personality was not saved (${cause instanceof Error ? cause.message : String(cause)}). You can add it on the persona's page, under Instructions.`);
    this.name = 'PersonalityNotSavedError';
  }
}

/** Confirm: the one save of the flow. The persona first (a refusal stops here and nothing else is written), then its
 *  personality into its notes, then the companion, then the list is read again so the new card appears. A personality
 *  that could not be written does not undo the persona: the rest still runs, then `PersonalityNotSavedError` says so. */
export async function confirmDraft(draft: WizardDraft, deps: ConfirmDeps): Promise<PersonaConfig> {
  const created = await deps.create(createPayload(draft));
  const personality = personalityText(draft);
  let notSaved: unknown = null;
  if (personality) {
    try {
      await (deps.savePersonality ?? savePersonality)(created.id, personality);
    } catch (err) {
      notSaved = err ?? new Error('unknown');
    }
  }
  if (draft.companion && draft.companion.id !== deps.currentCompanion) await deps.chooseCompanion(draft.companion.id);
  await deps.refresh();
  if (notSaved) throw new PersonalityNotSavedError(created, notSaved);
  return created;
}
