/** The persona tabs cleaned up for a new user (2026-11-24): no accent colour or On switch in General, voice
 *  effects hidden, the Agent tab's two blocks in the kit's folding Card, idle thoughts queued from the AI, Stream hints
 *  built from the persona's own name. */
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
vi.mock('../components/ClaudeMdEditor.tsx', () => ({ ClaudeMdEditor: () => null }));
vi.mock('../components/CliPicker.tsx', () => ({ CliPicker: () => null }));
import { Card } from '@nakama/kit';
import { AGENT_CARD_ID, AgentGroup, CLI_COMMAND_CARD_ID, CliSection, FiltersSection, IdentitySection, PersonaVoiceDials, STREAM_LISTS_ARE_YOURS, WAKE_NAME_HINT, queueThoughts, refreshWakeAfterSave, thoughtButtonReason } from './PersonaEditor.tsx';
import { blankPersona } from '../api/personas.ts';
import { LinesArea } from '../components/LinesArea.tsx';

const blank = blankPersona({ perPersonaSeconds: 30, perChatterSeconds: 60, globalCapPerHour: 120 });
const sable = { ...blank, id: 'sable', name: 'Sable', displayName: 'Sable' };

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  return [node, ...elements(node.props?.children)];
}
const labels = (node: any): string[] => elements(node).map((n) => n.props?.label).filter((l): l is string => typeof l === 'string');

it('General shows the name and display name only: no accent colour, no On switch', () => {
  const tree = IdentitySection({ draft: sable, setDraft: vi.fn() });
  expect(labels(tree)).toEqual(['Name', 'Display name']);
  expect(JSON.stringify(labels(tree))).not.toMatch(/Color|Enabled/);
});

it('voice effects are hidden: rate and volume stay, no voice effect select is rendered', () => {
  const tree = PersonaVoiceDials({ draft: sable, setDraft: vi.fn() });
  const shown = labels(tree);
  expect(shown.some((l) => l.startsWith('Playback rate'))).toBe(true);
  expect(shown.some((l) => l.startsWith('Volume'))).toBe(true);
  expect(shown.some((l) => /effect/i.test(l))).toBe(false);
  expect(elements(tree).some((n) => n.type === 'select')).toBe(false);
});

it('the Agent tab’s two blocks are the kit’s folding Card, each remembered by its own id', () => {
  const agent = AgentGroup({ draft: sable, setDraft: vi.fn(), personaId: 'sable' }) as ReactElement<any>;
  const cards = elements(agent).filter((n) => n.type === Card);
  expect(cards.map((c) => c.props.id)).toEqual([AGENT_CARD_ID]);
  const cli = CliSection({ draft: sable, setDraft: vi.fn() }) as ReactElement<any>;
  expect(cli.type).toBe(Card);
  expect(cli.props.id).toBe(CLI_COMMAND_CARD_ID);
  expect(cli.props.collapsible).not.toBe(false);
  expect(JSON.stringify(elements(cli).map((n) => n.props?.placeholder))).not.toContain('API_KEY');
});

it('Stream hints and placeholders are built from the persona’s name, and say the lists are the user’s', () => {
  const tree = FiltersSection({ draft: sable, setDraft: vi.fn() }) as ReactElement<any>;
  const areas = elements(tree).filter((n) => n.type === LinesArea);
  expect(areas.find((a) => a.props.label === 'Mention triggers')!.props.placeholder).toBe('@Sable');
  expect(areas.find((a) => a.props.label === 'Keyword triggers')!.props.placeholder).toBe('@Sable\nSable\nhey Sable');
  expect(tree.props.hint).toContain(STREAM_LISTS_ARE_YOURS);
  const unnamed = FiltersSection({ draft: blank, setDraft: vi.fn() }) as ReactElement<any>;
  expect(elements(unnamed).find((n) => n.props?.label === 'Mention triggers' && n.type === LinesArea)!.props.placeholder).toBe('@your persona');
});

it('the AI batch is queued after the user’s own cues, each line once', () => {
  expect(queueThoughts(['Cozy day.'], ['cozy day.', 'Snacks?', 'Snacks?'])).toEqual(['Cozy day.', 'Snacks?']);
});

it('the AI button says why it is off: an unsaved persona, or one that is not On', () => {
  expect(thoughtButtonReason(undefined, false)).toMatch(/Save this persona first/);
  expect(thoughtButtonReason('sable', false)).toMatch(/Turn this persona On first/);
  expect(thoughtButtonReason('sable', true)).toBeNull();
});

it('no trace of the seed persona’s id in the persona screens', () => {
  for (const file of ['./PersonaEditor.tsx', './Personas.tsx', '../lib/personaStreamDefaults.ts', '../lib/personaSections.ts']) {
    expect(readFileSync(new URL(file, import.meta.url), 'utf8')).not.toMatch(/tovar/i);
  }
});

it('PIN (D1/D4): the display name is the wake word; a renamed save reaches the open mic', () => {
  const tree = IdentitySection({ draft: sable, setDraft: vi.fn() });
  const display = elements(tree).find((n) => n.props?.label === 'Display name')!;
  expect(display.props.hint).toContain(WAKE_NAME_HINT);
  const refresh = vi.fn();
  refreshWakeAfterSave({ displayName: 'Sable' }, { displayName: 'Sable' }, refresh);
  expect(refresh).not.toHaveBeenCalled();
  refreshWakeAfterSave({ displayName: 'Tovar' }, { displayName: 'Draggy' }, refresh);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('PIN (wake by name, round two): the Display name hint names the word that wakes it', () => {
  const hintOf = (displayName: string) => elements(IdentitySection({ draft: { ...sable, displayName }, setDraft: vi.fn() })).find((n) => n.props?.label === 'Display name')!.props.hint as string;
  expect(hintOf('Sable')).toContain('It wakes to "Sable"');
  expect(hintOf('Sable Moonwing')).toContain('It wakes to "Sable"');
  expect(hintOf('Lil Sable')).toContain('It wakes to "Lil Sable"');
  expect(hintOf('')).not.toContain('It wakes to');
  expect(hintOf('Sable Moonwing')).toContain(WAKE_NAME_HINT);
});
