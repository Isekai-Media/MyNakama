/** The persona editor's tab map: every shown field of a persona belongs to exactly one tab, the hidden ones to none,
 *  the Agent keys come from `personaAgent.ts`, and nothing is left without a place. The walk reads a real persona as
 *  the daemon makes one. */
import { expect, it } from 'vitest';
import { defaultPersonaConfig } from '@nakama/contracts/personas';
import { AGENT_FIELD_KEYS, AGENT_SECTION } from './personaAgent.ts';
import { HIDDEN_FIELDS } from './personaHidden.ts';
import { FIELD_TAB, PERSONA_TABS, isPersonaTabId, tabOf } from './personaSections.ts';

const COOLDOWNS = { perPersonaSeconds: 30, perChatterSeconds: 60, globalCapPerHour: 120 };
const schemaKeys = (): string[] => [...Object.keys(defaultPersonaConfig('sable', 'Sable', { cooldowns: COOLDOWNS })), ...AGENT_FIELD_KEYS];
const hidden = new Set<string>(HIDDEN_FIELDS);

it('every field of a persona (and the Agent contract keys) has a tab or is hidden; an unmapped field fails here', () => {
  const unmapped = schemaKeys().filter((k) => !(k in FIELD_TAB) && !hidden.has(k));
  expect(unmapped).toEqual([]);
});

it('the hidden fields have no tab: the reply markers, the accent colour, On and the 2D sprite', () => {
  expect([...HIDDEN_FIELDS].sort()).toEqual(['color', 'enabled', 'responseFormat', 'sprite']);
  for (const k of HIDDEN_FIELDS) {
    expect(k in FIELD_TAB).toBe(false);
    expect(tabOf(k)).toBeNull();
  }
});

it('the map names no field the schema does not have (a renamed field fails here too)', () => {
  const known = new Set(schemaKeys());
  expect(Object.keys(FIELD_TAB).filter((k) => !known.has(k))).toEqual([]);
});

it('each field sits in exactly one tab that exists, and every tab holds at least one field', () => {
  const ids = PERSONA_TABS.map((t) => t.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const tab of Object.values(FIELD_TAB)) expect(ids).toContain(tab);
  for (const id of ids) expect(Object.values(FIELD_TAB)).toContain(id);
});

it('the tabs are General, Agent, Voice, Memory and Stream: there is no Advanced tab', () => {
  expect(PERSONA_TABS.map((t) => t.id)).toEqual(['general', 'agent', 'voice', 'memory', 'stream']);
  const groups = PERSONA_TABS.flatMap((t) => t.groups.map((g) => g.id as string));
  expect(groups).not.toContain('responseFormat');
  expect(groups).not.toContain('future');
});

it('the Agent tab is the contract’s: its id and title, its keys, second after General and before Voice', () => {
  const agent = PERSONA_TABS.find((t) => t.id === AGENT_SECTION.id)!;
  expect(agent.title).toBe(AGENT_SECTION.title);
  for (const k of AGENT_FIELD_KEYS) expect(tabOf(k)).toBe(AGENT_SECTION.id);
  const ids = PERSONA_TABS.map((t) => t.id);
  expect(ids.indexOf(AGENT_SECTION.id)).toBe(ids.indexOf(AGENT_SECTION.after) + 1);
  expect(ids.indexOf(AGENT_SECTION.before)).toBe(ids.indexOf(AGENT_SECTION.id) + 1);
  expect(ids[0]).toBe('general');
});

it('a long tab folds its groups (Collapsibles); every tab names its groups once', () => {
  for (const tab of PERSONA_TABS) {
    expect(tab.groups.length).toBeGreaterThan(0);
    const g = tab.groups.map((x) => x.id);
    expect(new Set(g).size).toBe(g.length);
    expect(tab.fold).toBe(tab.groups.length > 2);
  }
  const all = PERSONA_TABS.flatMap((t) => t.groups.map((x) => x.id));
  expect(new Set(all).size).toBe(all.length);
});

it('a tab id is read back only when it is one of the tabs', () => {
  expect(isPersonaTabId('stream')).toBe(true);
  expect(isPersonaTabId('advanced')).toBe(false);
  expect(isPersonaTabId(null)).toBe(false);
});
