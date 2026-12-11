/**
 * The persona editor's tab map: the settings of a persona, organised into tabs. Every shown persona field belongs to
 * exactly one tab, and the hidden ones (`personaHidden.ts`) to none; the Agent tab and its keys come from `personaAgent.ts`, imported, never copied. A long tab folds its groups into Collapsibles.
 * Data only: the editor (pages/PersonaEditor.tsx) renders each group.
 */
import type { PersonaConfig } from '../api/types.ts';
import { AGENT_FIELD_KEYS, AGENT_SECTION } from './personaAgent.ts';
import { HIDDEN_FIELDS, type HiddenField } from './personaHidden.ts';

/** A group inside a tab: one titled block of fields. */
interface PersonaGroup {
  readonly id: string;
  readonly title: string;
}

interface PersonaTab {
  readonly id: string;
  readonly title: string;
  /** One plain sentence under the tab bar. */
  readonly hint: string;
  /** A sentence added to the hint for a streamer only (streamer words are said only to a streamer). */
  readonly streamerHint?: string;
  readonly groups: readonly PersonaGroup[];
  /** A long tab (more than two groups) folds each group into a Collapsible. */
  readonly fold: boolean;
}

/** One tab, its ids kept literal (so a group or a tab the editor leaves out fails to compile). */
function tab<const I extends string, const G extends readonly PersonaGroup[]>(id: I, title: string, hint: string, groups: G, streamerHint?: string) {
  return { id, title, hint, groups, fold: groups.length > 2, ...(streamerHint ? { streamerHint } : {}) };
}

/** The tabs, in order: General first, the Agent second (the contract's place), then Voice, Memory, Stream. There is no
 *  Advanced tab: the reply markers are fixed in code and the 2D sprite is retired (2026-11-24; `personaHidden.ts`). */
export const PERSONA_TABS = [
  tab('general', 'General', 'Who this persona is, and its instructions.', [
    { id: 'identity', title: 'Identity' },
    { id: 'instructions', title: 'Persona instructions' },
  ]),
  tab(AGENT_SECTION.id, AGENT_SECTION.title, 'The CLI that thinks for this persona.', [{ id: 'agent', title: 'Agent' }]),
  // Wake words come first, under their own heading, so they are not lost under the dials.
  tab('voice', 'Voice', 'The names that wake it, how it sounds, how it reacts to alerts and what it thinks while idle.', [
    { id: 'wake', title: 'Wake words' },
    { id: 'presence', title: 'Voice' },
    { id: 'alertFaces', title: 'Alert expressions' },
    { id: 'thoughts', title: 'Idle thoughts & cues' },
  ], 'What it reads out loud is set in Streamer.'),
  tab('memory', 'Memory', 'What it remembers about itself and the people in chat, and where that is saved.', [{ id: 'memory', title: 'Memory' }]),
  // Event reactions sit right after the chat cooldowns: every reaction and chat cooldown in one tab. Its title
  // is the Studio's own word for them (`STUDIO_COPY.reactionsTitle`).
  tab('stream', 'Stream', 'When it answers chat, its commands, its pace, how it reacts to stream events and where its replies go.', [
    { id: 'filters', title: 'Filters' },
    { id: 'commands', title: 'Chat commands' },
    { id: 'pacing', title: 'Cooldowns & limits' },
    { id: 'reactions', title: 'Event reactions' },
    { id: 'streamerBot', title: 'Streamer.bot' },
  ]),
] as const satisfies readonly PersonaTab[];

export type PersonaTabId = (typeof PERSONA_TABS)[number]['id'];
type AgentFieldKey = (typeof AGENT_FIELD_KEYS)[number];
/** A field a tab shows: every PersonaConfig field but the hidden ones, and the Agent contract's keys. */
type PersonaFieldKey = Exclude<keyof PersonaConfig, HiddenField> | AgentFieldKey;

/** Every shown PersonaConfig field's tab (the compiler fails on a field left out). The agent's own keys are in
 *  `AGENT_TAB`; the hidden fields (`HIDDEN_FIELDS`) have no tab. */
const CONFIG_TAB: Record<Exclude<keyof PersonaConfig, AgentFieldKey | HiddenField>, PersonaTabId> = {
  id: 'general',
  name: 'general',
  displayName: 'general',
  cli: AGENT_SECTION.id,
  claudeMdPath: AGENT_SECTION.id,
  avatar: 'voice',
  tts: 'voice',
  memory: 'memory',
  filters: 'stream',
  commands: 'stream',
  cooldowns: 'stream',
  limits: 'stream',
  streamerBot: 'stream',
};

/** The Agent contract's keys, all in the Agent tab. */
const AGENT_TAB = Object.fromEntries(AGENT_FIELD_KEYS.map((k) => [k, AGENT_SECTION.id])) as Record<AgentFieldKey, PersonaTabId>;

export const FIELD_TAB: Readonly<Record<PersonaFieldKey, PersonaTabId>> = { ...CONFIG_TAB, ...AGENT_TAB };

/** A field's tab, or null for a field no tab shows (`HIDDEN_FIELDS`). */
export function tabOf(field: PersonaFieldKey | HiddenField): PersonaTabId | null {
  return (HIDDEN_FIELDS as readonly string[]).includes(field) ? null : FIELD_TAB[field as PersonaFieldKey];
}

export function isPersonaTabId(value: unknown): value is PersonaTabId {
  return typeof value === 'string' && PERSONA_TABS.some((t) => t.id === value);
}

/** The query parameter that opens the editor on one tab (the Companion Studio's link to the Voice section). */
export const PERSONA_TAB_PARAM = 'tab';

/** The editor's address for a persona, opened on one tab. */
export function personaTabPath(personaId: string, tab: PersonaTabId): string {
  return `/personas/${encodeURIComponent(personaId)}?${PERSONA_TAB_PARAM}=${tab}`;
}

/** The tab a link asked for; null when it names none, or none the editor has. */
export function linkedPersonaTab(value: string | null): PersonaTabId | null {
  return isPersonaTabId(value) ? value : null;
}

/** The tab a group sits in, for the editor's group bodies. */
export type PersonaGroupId = (typeof PERSONA_TABS)[number]['groups'][number]['id'];
