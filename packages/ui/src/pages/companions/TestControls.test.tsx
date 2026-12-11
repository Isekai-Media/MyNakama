/** The stream event buttons in the Movements tab are the test controls: each fires its alert, and a pressed one shows
 *  the variant the preview's engine reports it played (a dash until it does). Their section title is TestPanel's. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { TestControls } from './TestControls.tsx';
import { STUDIO_COPY } from '../../lib/companionStudio.ts';
import { TEST_ALERTS } from './alerts.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function') return elements(node.type(node.props));
  return [node, ...elements(node.props?.children)];
}
const text = (node: any): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(text).join('') : node?.props ? text(node.props.children) : '');
const button = (nodes: ReactElement<any>[], kind: string) => nodes.find((n) => n.type === 'button' && n.props['data-alert'] === kind)!;
type ControlsProps = Parameters<typeof TestControls>[0];
const props = (over: Partial<ControlsProps> = {}): ControlsProps => ({ pressedAt: {}, reaction: null, onPress: () => undefined, speak: false, onSpeak: () => undefined, onManeuver: () => undefined, ...over });
const played = (nodes: ReactElement<any>[], kind: string) => nodes.find((n) => n.props?.['data-played'] === kind);

it('says the alerts reach the stream, with one button per test alert', () => {
  const nodes = elements(TestControls(props({ pressedAt: {}, reaction: null, onPress: () => undefined })));
  expect(nodes.some((n) => text(n) === STUDIO_COPY.alertsReachStream)).toBe(true);
  expect(nodes.some((n) => text(n) === STUDIO_COPY.testControls)).toBe(false);
  expect(TEST_ALERTS.every((a) => button(nodes, a.kind))).toBe(true);
});

it('a press is handed up by its kind', () => {
  const onPress = vi.fn();
  button(elements(TestControls(props({ pressedAt: {}, reaction: null, onPress }))), 'raid').props.onClick();
  expect(onPress).toHaveBeenCalledWith(TEST_ALERTS.find((a) => a.kind === 'raid'));
});

it('nothing shows under an unpressed button; pressed, a dash, then the variant once reported', () => {
  expect(played(elements(TestControls(props({ pressedAt: {}, reaction: null, onPress: () => undefined }))), 'follow')).toBeUndefined();
  const waiting = elements(TestControls(props({ pressedAt: { follow: 2 }, reaction: { event: 'follow', variant: 'event_follow_peek', seq: 2 }, onPress: () => undefined })));
  expect(text(played(waiting, 'follow'))).toBe('—');
  const reported = elements(TestControls(props({ pressedAt: { follow: 2 }, reaction: { event: 'follow', variant: 'event_follow_curious_welcome', seq: 3 }, onPress: () => undefined })));
  expect(text(played(reported, 'follow'))).toBe('Curious welcome');
});

it('a pressed Host (no companion reaction) shows nothing under it', () => {
  expect(played(elements(TestControls(props({ pressedAt: { host: 1 }, reaction: null, onPress: () => undefined }))), 'host')).toBeUndefined();
});


it('a Mention button joins the test alerts, and its played variant shows like the others', () => {
  const nodes = elements(TestControls(props()));
  expect(text(button(nodes, 'mention'))).toBe('Mention');
  const reported = elements(TestControls(props({ pressedAt: { mention: 0 }, reaction: { event: 'mention', variant: 'event_mention_peek', seq: 1 } })));
  expect(text(played(reported, 'mention'))).toBe('Peek');
});

it('M1: Roll and Flip sit beside the alerts and hand up their clip', () => {
  const onManeuver = vi.fn();
  const nodes = elements(TestControls(props({ onManeuver })));
  const roll = nodes.find((n) => n.type === 'button' && n.props['data-maneuver'] === 'fly_roll')!;
  const flip = nodes.find((n) => n.type === 'button' && n.props['data-maneuver'] === 'fly_flip')!;
  expect([text(roll), text(flip)]).toEqual(['Roll', 'Flip']);
  roll.props.onClick();
  flip.props.onClick();
  expect(onManeuver.mock.calls.map((c) => c[0].clip)).toEqual(['fly_roll', 'fly_flip']);
});

it('S1: the "Speak test lines" switch shows its state and hands up a change', () => {
  const onSpeak = vi.fn();
  const sw = (on: boolean) => elements(TestControls(props({ speak: on, onSpeak }))).find((n) => n.props?.role === 'switch')!;
  expect(sw(false).props['aria-checked']).toBe(false);
  expect(sw(false).props['aria-label']).toBe(STUDIO_COPY.speakTestLines);
  expect(sw(true).props['aria-checked']).toBe(true);
  sw(false).props.onClick();
  expect(onSpeak).toHaveBeenCalledWith(true);
});
