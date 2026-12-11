import type { CompanionEnergy } from '@nakama/contracts/avatar';
import { companionReach } from '@nakama/contracts/companionReach';
import { ENERGY_CHOICES } from '../../lib/companionMotion.ts';

/**
 * The quick menu's rows: a label and the sentence it sends. Actions are the first set on the card.
 * Fly up and Land are kept only when the package says this companion flies (`companionReach`, the one flight rule).
 * Energy is one row per level the package offers, in the order the Studio shows them. The list is `ENERGY_CHOICES`
 * filtered by that reach, so a fifth level (Any, or the engine's proof energy) is never added here.
 *
 * The Studio sets an energy by saving companion prefs. This window holds no panel token, so it cannot use that
 * door. A row sends a sentence through the same typed path as an action, and the Brain sets the energy itself.
 */

export interface MenuRow {
  id: string;
  label: string;
  sentence: string;
  group: 'actions' | 'energy';
}

interface ActionSpec {
  id: string;
  label: string;
  sentence: string;
  /** Shown only when the package says the companion flies. */
  fliesOnly?: boolean;
}

/** The first set, in the card's order. */
export const QUICK_ACTIONS: readonly ActionSpec[] = [
  { id: 'move-left', label: 'Move left', sentence: 'Move left a little.' },
  { id: 'move-right', label: 'Move right', sentence: 'Move right a little.' },
  { id: 'fly-up', label: 'Fly up', sentence: 'Fly up.', fliesOnly: true },
  { id: 'land', label: 'Land', sentence: 'Land.', fliesOnly: true },
  { id: 'come-here', label: 'Come here', sentence: 'Come here.' },
  { id: 'do-a-trick', label: 'Do a trick', sentence: 'Do a trick.' },
];

/** The sentence an energy row sends. The id is the level's own name, the one the Brain's energy skill takes. */
export function energySentence(id: CompanionEnergy): string {
  return `Set your energy to ${id}.`;
}

/** The rows for one companion package (raw JSON, as the daemon reads it). Null means not loaded yet: no flying. */
export function quickMenuRows(manifest: unknown): MenuRow[] {
  const reach = companionReach({ manifest });
  const flies = reach.flies === true;
  const actions: MenuRow[] = QUICK_ACTIONS
    .filter((action) => flies || !action.fliesOnly)
    .map((action) => ({ id: action.id, label: action.label, sentence: action.sentence, group: 'actions' }));
  const energies: MenuRow[] = ENERGY_CHOICES
    .filter((choice) => reach.energies.includes(choice.id))
    .map((choice) => ({ id: `energy-${choice.id}`, label: choice.label, sentence: energySentence(choice.id), group: 'energy' }));
  return [...actions, ...energies];
}
