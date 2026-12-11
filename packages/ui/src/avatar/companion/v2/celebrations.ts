/**
 * Which celebration a stream event plays on a v2 body (finding 4 of the first companion test, 2026-11-14: "each event
 * gets its own exaggerated celebration, then back"). The wire sends the alert's granular kind (sub, resub, giftsub,
 * member, host, superchat, kicks, donation…); the manifest names its reactions by event (`alerts.reactions`: follow,
 * sub, raid, cheer, mention, and any a companion adds). An alias is a protocol name, never a second clip map; a kind
 * the manifest lacks plays CELEBRATION_DEFAULT's reaction, so an event is never silent. A mention is a reaction, not an
 * alert (S5): it never falls back to the default. A poke (a click on the companion) is
 * a reaction too: its own, else the mention's, never the default. An event's entry is a name, or a list of names: its
 * variations.
 */
import type { ManifestAlerts } from '@nakama/contracts/companion';

/** The one named default: the event whose reaction a kind the manifest lacks plays. */
export const CELEBRATION_DEFAULT = 'follow';
/** The kind that is only a reaction (S5's rule): its own clip or nothing. */
const MENTION = 'mention';
/** A click on the companion: a reaction of its own when the manifest names one, else the mention's. */
const POKE = 'poke';
/** Reaction-only kinds whose companion lacks their own: the reaction they borrow (never the default). */
const BORROWS: Readonly<Record<string, string>> = { [POKE]: MENTION };
/** The kinds that are only a reaction: they cut in at once, with no alert face and no voice to wait for. */
const REACTION_ONLY: ReadonlySet<string> = new Set([MENTION, POKE]);
/** Wire kinds that are another kind's cut-in, not a reaction of their own. The wake's body cue:
 *  a woken ask beginning plays the mention's reaction, never an alert's, the default or a sleep. */
const CUE_OF: Readonly<Record<string, string>> = { wake: MENTION };

/** The kind a wire intent cuts in as: `wake` is a mention; every other kind is itself. */
export function cueKind(kind: string): string {
  return Object.prototype.hasOwnProperty.call(CUE_OF, kind) ? CUE_OF[kind]! : kind;
}

/** A reaction, not an alert: it cuts in at once (no alert face, no voice), and it never plays the default. */
export function cutsIn(wire: string): boolean {
  return REACTION_ONLY.has(cueKind(wire));
}

/** Wire kinds to the manifest event they celebrate as. */
const ALIASES: Readonly<Record<string, string>> = {
  resub: 'sub', giftsub: 'sub', member: 'sub', sub_or_gift: 'sub',
  host: 'raid',
  superchat: 'cheer', bits: 'cheer',
  kicks: 'follow',
};

const has = (map: ManifestAlerts['reactions'], k: string) => Object.prototype.hasOwnProperty.call(map, k) && reactionNames(map[k]).length > 0;

/** The manifest event `kind` celebrates as, null when this companion has no reaction for it (nor the default). */
export function celebrationKind(reactions: ManifestAlerts['reactions'], wire: string): string | null {
  const kind = cueKind(wire);
  if (has(reactions, kind)) return kind;
  const alias = Object.prototype.hasOwnProperty.call(ALIASES, kind) ? ALIASES[kind]! : null;
  if (alias && has(reactions, alias)) return alias;
  const borrowed = Object.prototype.hasOwnProperty.call(BORROWS, kind) ? BORROWS[kind]! : null;
  if (borrowed && has(reactions, borrowed)) return borrowed;
  if (REACTION_ONLY.has(kind)) return null;
  return has(reactions, CELEBRATION_DEFAULT) ? CELEBRATION_DEFAULT : null;
}

/** An event's variations: a name is one, a list is its own, nothing is none. */
export function reactionNames(v: string | readonly string[] | undefined): string[] {
  return v === undefined ? [] : typeof v === 'string' ? [v] : [...v];
}
