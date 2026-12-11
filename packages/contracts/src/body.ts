/**
 * The body contract: what a companion's body tells the daemon about itself, and what the daemon may ask it to do.
 *
 * The renderer sends three things up the `/avatar` socket, each as the `ctx` of a `log` telemetry told apart by its
 * `kind`: the move registry (what the body can do and where it can go), a move answer (what came of a request), and
 * the body state (where it is and what it is doing). The daemon sends one thing down: a `move` command naming one
 * action, one place or one energy from the latest registry.
 *
 * Nothing here names a species. A new creature is a new registry, not a new contract.
 */
import type { PictureSpot } from './places.js';

/** The only shape a move name may have: nothing else is ever looked up or sent. */
export const MOVE_NAME = /^[a-z][a-z0-9_]{0,39}$/;

/** The three things a move can name. */
export const MOVE_FIELDS = ['action', 'place', 'energy'] as const;
export type MoveField = (typeof MOVE_FIELDS)[number];

/**
 * `stay`: the hold a move leaves is kept until another command (an action or a place only). `at`: the spot of the
 * free place (`./places.ts` `SPOT_PLACE`), carried only by a place request of that name.
 */
export interface MoveRequest { field: MoveField; name: string; stay?: true; at?: PictureSpot }

/**
 * Who asked for a move: the conversation brain, a mapped scene of the streaming tool, an outside tool, or a connected
 * agent through the plugin door (`./plugin.ts`; no code path stamps `agent` until the door is built). The daemon
 * code path that sends the request stamps it. It is never read out of a request, a payload or any outside text.
 */
export const MOVE_SOURCES = ['brain', 'scene', 'tool', 'agent'] as const;
export type MoveSource = (typeof MOVE_SOURCES)[number];

/**
 * What the daemon's own check made of a request, before the renderer sees it: `sent`, or why it was dropped.
 * `carries a source` is a request that named its own source, which only the daemon may do.
 */
export type MoveCheck = 'sent' | 'not a name' | 'carries a source' | 'not connected' | 'unknown action' | 'unknown place' | 'unknown energy' | 'unknown word';

/** What the renderer made of a move it was sent. */
export const MOVE_ANSWERS = ['accepted', 'queued', 'refused'] as const;
export type MoveAnswerOutcome = (typeof MOVE_ANSWERS)[number];

/** How a place holds the body once it is there. */
export const PLACE_HOLDS = ['lands', 'hovers'] as const;
/** What a thing on the stage is. */
/** `obstacle`: a thing the body goes around and is never drawn over (an OBS source the streamer crossed off). */
export const SCENE_KINDS = ['floor', 'perch', 'object', 'wall', 'obstacle'] as const;
/** How long a body state says the body is holding where it is. */
export const STATE_HOLDS = ['a while', 'until told'] as const;
/** What a body can do at all, as the brief words it: only an ability the registry declares true is ever worded. */
export const ABILITY_WORDS = { walk: 'walks', fly: 'flies', hover: 'hovers', land: 'lands' } as const;
export type BodyAbilities = Record<keyof typeof ABILITY_WORDS, boolean>;

/** `is`: the renderer's own words for the thing, when it sends them. */
export interface SceneThing { name: string; kind: (typeof SCENE_KINDS)[number]; lands: boolean; is?: string }

export interface MoveRegistry {
  actions: Array<{ name: string; does: string }>;
  places: Array<{ name: string; is: string; holds?: (typeof PLACE_HOLDS)[number] }>;
  /** The four below are each absent from a renderer that does not send them. */
  energies?: Array<{ name: string; is: string }>;
  words?: Array<{ name: string; is: string }>;
  body?: BodyAbilities;
  scene?: SceneThing[];
}

/** The `kind` of a `log` telemetry's `ctx` that carries the move registry. */
export const MOVE_REGISTRY_KIND = 'moveRegistry';
/** The `kind` that carries a move answer. */
export const MOVE_ANSWER_KIND = 'moveAnswer';
/** The `kind` that carries the body state. */
export const BODY_STATE_KIND = 'bodyState';
/** A page that still sends the old kind name is read as a body state. */
export const LEGACY_BODY_STATE_KIND = 'dragonState';

/** What the companion is called in its own brief until its species package names itself. */
export const COMPANION_KIND_DEFAULT = 'companion';

/** The least of the picture's width a scene may show for the walls to follow it: a narrower sliver leaves no floor. */
const SHOWN_MIN = 0.1;
/**
 * The part of the companion's picture that the OBS scene shows, across: two fractions of its width (0 is its left
 * border, 1 its right). Null: all of it. The daemon reads it from OBS and sends it on the move door as
 * `{ v: 1, cmd: 'move', shown }`; the stage moves its walls in to it.
 */
export type ShownPart = readonly [number, number] | null;
/** A shown part off the wire. Undefined: not one (out of order, out of range, a sliver, not numbers). */
export function readShownPart(v: unknown): ShownPart | undefined {
  if (v === null) return null;
  if (!Array.isArray(v) || v.length !== 2) return undefined;
  const [l, r] = v as unknown[];
  if (typeof l !== 'number' || typeof r !== 'number' || !Number.isFinite(l) || !Number.isFinite(r)) return undefined;
  if (l < 0 || r > 1 || r - l < SHOWN_MIN) return undefined;
  return l <= 0 && r >= 1 ? null : [l, r];
}
