/** The event reactions, in the persona editor's Stream tab (before: the Stream events section): per stream event the reaction on or
 *  off and its cooldown, saved to the companion's settings for that event only. Kit rows, switches and fields. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ settings: {} as Record<string, any> }));
vi.mock('react', async (original) => ({ ...(await original<typeof import('react')>()), useState: (v: unknown) => [v, () => undefined], useEffect: () => undefined }));
vi.mock('../../store/settings.ts', () => {
  const useSettings = (pick: (s: any) => unknown) => pick(h.settings);
  useSettings.getState = () => h.settings;
  return { useSettings };
});
import { EventReactions } from './EventReactions.tsx';
import { ListRow, TextField, Toggle } from '@nakama/kit';
import { DEFAULT_COMPANION_EVENTS } from '@nakama/contracts/settings';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const LABELS: Record<string, string> = { mention: 'Mention', follow: 'Follow', sub_or_gift: 'Sub or gift', raid: 'Raid', cheer: 'Cheer', first_chatter: 'First-time chatter' };
const all = () => elements(EventReactions());
const toggle = (event: string) => all().find((n) => n.type === Toggle && n.props.label === `React to ${LABELS[event]}`)!;
const row = (event: string) => all().find((n) => n.type === ListRow && n.props.title === LABELS[event])!;

beforeEach(() => {
  h.settings = { snapshot: { settings: { companion: { events: structuredClone(DEFAULT_COMPANION_EVENTS) } } }, save: vi.fn() };
});

it('one kit row per stream event, every reaction on by default; a switch saves that event only', () => {
  for (const e of Object.keys(LABELS)) {
    expect(row(e)).toBeDefined();
    expect(toggle(e).props.checked).toBe(true);
  }
  toggle('raid').props.onChange(false);
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { events: { raid: { enabled: false } } } });
});

it('an event switched off reads off, and its cooldown stays editable and saves for that event', () => {
  h.settings.snapshot.settings.companion.events.cheer.enabled = false;
  expect(toggle('cheer').props.checked).toBe(false);
  const cooldown = elements(row('cheer').props.action).find((n) => n.type === TextField)!;
  expect(cooldown.props.disabled).toBeFalsy();
  cooldown.props.onCommit('90');
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { events: { cheer: { cooldownSeconds: 90 } } } });
});

it('the First-time chatter alert is listed with the others: its own row, on by default, its switch saves it alone', () => {
  expect(row('first_chatter')).toBeDefined();
  expect(toggle('first_chatter').props.checked).toBe(true);
  toggle('first_chatter').props.onChange(false);
  expect(h.settings.save).toHaveBeenCalledWith({ companion: { events: { first_chatter: { enabled: false } } } });
});
