/**
 * What the persona screens keep out of the user's hands (2026-11-24, ruling 3: hide, never delete).
 * The fields stay in the schema and in code; no tab shows them, and a save from the UI never changes them.
 */
import type { PersonaConfig, PersonaUpdatePayload } from '../api/types.ts';

/**
 * Voice effects (the radio, cave and other filters on the voice) are kept in code and hidden from the UI. "Voice
 * effects", never bare "effects": visual effects such as auras come later and are a different thing.
 */
export const SHOW_VOICE_EFFECTS = false;

/**
 * The protocol Nakama reads every CLI by: the reply, end and skip markers. Fixed in code, never edited from the UI
 * ("Nakama is gonna really rely on … how each CLI talks to each other").
 */
export const PROTOCOL_FIELDS = ['responseFormat'] as const satisfies readonly (keyof PersonaConfig)[];

/**
 * Fields no tab shows: the protocol, the old accent colour (still stored; other screens may read it), the On switch
 * (it lives on the persona's card) and the retired 2D sprite.
 */
export const HIDDEN_FIELDS = [...PROTOCOL_FIELDS, 'color', 'enabled', 'sprite'] as const satisfies readonly (keyof PersonaConfig)[];
export type HiddenField = (typeof HIDDEN_FIELDS)[number];

/** Never sent by the editor's Save: the hidden fields, so a stale copy can neither change them nor turn a persona on. */
const NOT_SAVED_BY_EDITOR: ReadonlySet<string> = new Set<string>(HIDDEN_FIELDS);

type Voice = NonNullable<NonNullable<PersonaConfig['avatar']>['voice']>;

/**
 * What the editor's Save sends: the draft without the hidden fields, and with the voice effect put back to what was
 * saved, since no control of the UI may change it.
 */
export function editorSavePayload(saved: PersonaConfig, draft: PersonaConfig): PersonaUpdatePayload {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(draft)) if (!NOT_SAVED_BY_EDITOR.has(key) && key !== 'id') out[key] = value;
  const voice = draft.avatar?.voice;
  if (voice) {
    const kept: Voice = { ...voice };
    const savedFx = saved.avatar?.voice?.fx;
    if (savedFx === undefined) delete kept.fx;
    else kept.fx = savedFx;
    out.avatar = { ...draft.avatar, voice: kept };
  }
  return out as PersonaUpdatePayload;
}
