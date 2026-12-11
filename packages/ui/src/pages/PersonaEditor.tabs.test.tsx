/** The full-width tabbed persona editor (Nakama talks B, reshaped by the owner's second look): every tab's groups have a
 *  body, a long tab folds them, and the Agent tab shows the codex seat's PersonaAgentSection (its read-only self-check
 *  cut) with the editor's CLI command fields below it. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
vi.mock('../components/ClaudeMdEditor.tsx', () => ({ ClaudeMdEditor: () => null }));
vi.mock('../components/CliPicker.tsx', () => ({ CliPicker: () => null }));
import { AgentGroup, CliSection, GROUP_BODY, FoldContext, PersonaTabBody } from './PersonaEditor.tsx';
import { PERSONA_TABS } from '../lib/personaSections.ts';
import { blankPersona } from '../api/personas.ts';
import { PersonaAgentSection } from '../components/PersonaAgentSection.tsx';

const draft = blankPersona({ perPersonaSeconds: 30, perChatterSeconds: 60, globalCapPerHour: 120 });
const props = { draft, setDraft: vi.fn() };

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}

it('every group of every tab has a body, and no body is left without a group', () => {
  const groups = PERSONA_TABS.flatMap((t) => t.groups.map((g) => g.id)).sort();
  expect(Object.keys(GROUP_BODY).sort()).toEqual(groups);
});

it('a long tab folds its groups; a short one does not; each group renders its body in the tab’s order', () => {
  const stream = PersonaTabBody({ tab: 'stream', ...props }) as ReactElement<any>;
  const fold = elements(stream).find((n) => n.type === FoldContext.Provider)!;
  expect(fold.props.value).toBe(true);
  const bodies = elements(stream).filter((n) => (Object.values(GROUP_BODY) as unknown[]).includes(n.type));
  expect(bodies.map((n) => n.type)).toEqual(PERSONA_TABS.find((t) => t.id === 'stream')!.groups.map((g) => GROUP_BODY[g.id]));
  const memory = PersonaTabBody({ tab: 'memory', ...props }) as ReactElement<any>;
  expect(elements(memory).find((n) => n.type === FoldContext.Provider)!.props.value).toBe(false);
});

it('the Agent tab mounts codex’s PersonaAgentSection (read-only cut), then the CLI command fields below it', () => {
  const agent = PersonaTabBody({ tab: 'agent', ...props, personaId: 'sable' }) as ReactElement<any>;
  expect(elements(agent).some((n) => n.type === AgentGroup)).toBe(true);
  const body = elements(AgentGroup({ ...props, personaId: 'sable' }) as ReactElement<any>);
  expect(body.filter((n) => n.type === PersonaAgentSection || n.type === CliSection).map((n) => n.type)).toEqual([PersonaAgentSection, CliSection]);
  const section = body.find((n) => n.type === PersonaAgentSection)!;
  expect(section.props.personaId).toBe('sable');
  expect(section.props.value).toBeUndefined();
  expect(typeof section.props.onChange).toBe('function');
});

it('a persona not saved yet has no instructions file to edit: the General tab says so instead', () => {
  const general = PersonaTabBody({ tab: 'general', ...props }) as ReactElement<any>;
  const instructions = elements(general).find((n) => n.type === GROUP_BODY.instructions)!;
  expect(instructions.props.personaId).toBeUndefined();
  const node = (GROUP_BODY.instructions as (p: typeof props) => ReactElement<any>)({ ...props });
  expect(JSON.stringify(elements(node).map((n) => n.props?.children))).toContain('after you save');
});
