/** Every renderer hears the companion prefs resolved for the profile: on a prefs change and on a profile change. */
import { expect, it } from 'vitest';
import { EventBus } from '../core/eventBus.js';
import { DEFAULT_COMPANION_PREFS, type CompanionPreferences } from './companionPrefs.js';
import { feedCompanionPrefs } from './companionPrefsFeed.js';
import { DEFAULT_COMPANION_EVENTS, DEFAULT_COMPANION_IDLE } from './companionBehaviour.js';
import type { NakamaProfile } from './profile.js';

function setup() {
  const bus = new EventBus();
  const sent: unknown[] = [];
  const state: { prefs: CompanionPreferences; profile: NakamaProfile | null } = { prefs: { ...DEFAULT_COMPANION_PREFS }, profile: 'streamer' };
  const stop = feedCompanionPrefs(bus, (cmd) => sent.push(cmd), () => state);
  return { bus, sent, state, stop };
}

it('a prefs change sends the resolved command', () => {
  const { bus, sent, state } = setup();
  state.prefs = { ...state.prefs, energy: 'hyper' };
  bus.publish({ type: 'companion.prefs', prefs: state.prefs });
  expect(sent).toEqual([{ v: 1, cmd: 'companionPrefs', size: 1, energy: 'hyper', range: 'everywhere', frameCap: 60, idleRate: 0, events: DEFAULT_COMPANION_EVENTS, idle: DEFAULT_COMPANION_IDLE, bubbleFollow: true, showFps: false }]);
});

it('a profile change sends it too: an unset energy follows the new profile', () => {
  const { bus, sent, state } = setup();
  state.profile = 'desktop';
  bus.publish({ type: 'profile.changed', profile: 'desktop' } as never);
  expect(sent).toEqual([{ v: 1, cmd: 'companionPrefs', size: 1, energy: 'calm', range: 'everywhere', frameCap: 60, idleRate: 15, events: DEFAULT_COMPANION_EVENTS, idle: DEFAULT_COMPANION_IDLE, bubbleFollow: true, showFps: false }]);
});

it('a frame cap change reaches every renderer through the same feed', () => {
  const { bus, sent, state } = setup();
  state.prefs = { ...state.prefs, frameCap: 120 };
  bus.publish({ type: 'companion.prefs', prefs: state.prefs });
  expect(sent).toEqual([{ v: 1, cmd: 'companionPrefs', size: 1, energy: 'lively', range: 'everywhere', frameCap: 120, idleRate: 0, events: DEFAULT_COMPANION_EVENTS, idle: DEFAULT_COMPANION_IDLE, bubbleFollow: true, showFps: false }]);
});

it('the FPS counter setting reaches every renderer through the same feed', () => {
  const { bus, sent, state } = setup();
  state.prefs = { ...state.prefs, showFps: true };
  bus.publish({ type: 'companion.prefs', prefs: state.prefs });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ cmd: 'companionPrefs', showFps: true });
});

it('other events send nothing, and stopping the feed stops it', () => {
  const { bus, sent, stop } = setup();
  bus.publish({ type: 'sb.connection', state: 'connected' } as never);
  stop();
  bus.publish({ type: 'profile.changed', profile: 'desktop' } as never);
  expect(sent).toEqual([]);
});
