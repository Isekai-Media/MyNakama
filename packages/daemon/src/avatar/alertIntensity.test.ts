/**
 * alertIntensity - a live raid's and a live gift bomb's SIZE reach the avatar's reaction intensity.
 *
 * N2 cure shape 4, one pin per assertion. The real path is a
 * Streamer.bot frame, then `parseAlertEvent`, then the bus, then `AvatarBrain`, then the `intent`
 * command's `intensity`. The two ends disagree on the key:
 *   - `stream/streamerBot/alertParser.ts` (the `amount` block) folds every size into `params.amount`
 *     (`data.viewers` for a raid, `data.total` for a gift bomb);
 *   - `avatar/brain.ts` `alertIntensity` reads `params.viewers` (raid/host) and `params.count`
 *     (giftsub), and never `amount`.
 * So a live raid of 42 reacts at 3 (should be 4), and a live 25-gift bomb at 3 (should be 5).
 *
 * GREEN guards (must stay green through the cure): the Studio test buttons send `viewers` and
 * `count` straight onto the bus (`ui/src/pages/companions/alerts.ts:12-13`), and those still reach
 * 4 and 5.
 *
 * FIXTURES ARE DOC-SHAPED, TO BE REPLACED BY THE STREAMER'S FIRST LIVE CAPTURE (Streamer.bot 1.0.7).
 * Sources, fetched raw 2026-09-24 (`data` from each page's JSON schema):
 *   - https://docs.streamer.bot/api/websocket/events/twitch/raid       (TwitchRaidEvent:
 *     raider, viewers, createdAt, isTest, shared-chat flags)
 *   - https://docs.streamer.bot/api/websocket/events/twitch/gift-bomb  (TwitchChatNotification_
 *     CommunitySubGiftEvent: user, total, cumulativeTotal, subTier, recipients, ...)
 *   - frame envelope `{ timeStamp, event: { source, type }, data }`:
 *     https://raw.githubusercontent.com/Streamerbot/docs/main/streamerbot/3.api/4.websocket/0.guide/3.events.md
 *
 * Every value is a placeholder: no real name, channel or id.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { AvatarBrain } from './brain.js';
import { EventBus } from '../core/eventBus.js';
import { defaultAvatarConfig, type AvatarCommand } from './types.js';
import type { PersonaConfig } from '../personas/types.js';
import { parseAlertEvent } from '../stream/streamerBot/alertParser.js';
import type { SbEventMessage } from '../stream/streamerBot/types.js';

const TS = '2026-01-01T00:00:00.0000000+00:00';

function baseUser(n: number): Record<string, unknown> {
  return { id: `00000000${n}`, login: `placeholder_viewer_${n}`, name: `PlaceholderViewer${n}`, type: 'twitch' };
}

/** Twitch.Raid, doc-shaped: 42 raiders. */
const RAID_42: SbEventMessage = {
  timeStamp: TS,
  event: { source: 'Twitch', type: 'Raid' },
  data: {
    isInSharedChat: false,
    isSharedChatHost: false,
    isFromSharedChatGuest: false,
    createdAt: '2026-01-01T00:00:00Z',
    isTest: false,
    raider: baseUser(1),
    viewers: 42,
  },
};

/** Twitch.GiftBomb, doc-shaped: 25 gifted subs. */
const GIFT_BOMB_25: SbEventMessage = {
  timeStamp: TS,
  event: { source: 'Twitch', type: 'GiftBomb' },
  data: {
    user: { ...baseUser(1), role: 1, badges: [], color: '#000000', subscribed: true, subscriptionTier: '1000', monthsSubscribed: 1 },
    messageId: '00000000-0000-4000-8000-000000000002',
    systemMessage: null,
    isTest: false,
    broadcaster: baseUser(2),
    isInSharedChat: false,
    isSharedChatHost: false,
    isFromSharedChatGuest: false,
    createdAt: '2026-01-01T00:00:00Z',
    id: null,
    total: 25,
    cumulativeTotal: 25,
    subTier: '1000',
    recipients: [baseUser(3), baseUser(4)],
  },
};

function persona(): PersonaConfig {
  return {
    id: 'placeholder-persona',
    avatar: {
      ...defaultAvatarConfig(),
      enabled: true,
      tts: { enabled: true, alerts: true, commands: false, thoughts: false, mentions: false },
    },
  } as unknown as PersonaConfig;
}

let bus: EventBus;
let sent: AvatarCommand[];

beforeEach(() => {
  bus = new EventBus();
  sent = [];
  const hub = { get connected() { return true; }, send: (c: AvatarCommand) => sent.push(c) };
  const manager = { list: () => [{ persona: persona() }] };
  new AvatarBrain({ bus, hub: hub as never, manager: manager as never });
});

function intensityOf(kind: string): number | undefined {
  const intent = sent.find((c) => c.cmd === 'intent' && (c as { kind?: string }).kind === kind) as
    | { intensity?: number }
    | undefined;
  return intent?.intensity;
}

/** The real path: a Streamer.bot frame through the parser, onto the bus the brain listens to. */
function liveFrame(frame: SbEventMessage): void {
  const alert = parseAlertEvent(frame);
  expect(alert, 'the parser must accept the doc-shaped frame').not.toBeNull();
  bus.publish(alert!);
}

describe('live Streamer.bot alert size reaches the reaction intensity (RED)', () => {
  it('a live Twitch Raid of 42 viewers reacts at intensity 4', () => {
    liveFrame(RAID_42);
    expect(intensityOf('raid')).toBe(4);
  });

  it('a live Twitch GiftBomb of 25 reacts at intensity 5', () => {
    liveFrame(GIFT_BOMB_25);
    expect(intensityOf('giftsub')).toBe(5);
  });
});

describe('the Studio test buttons path (GREEN, must stay green)', () => {
  it('a Studio raid with params.viewers 42 reacts at 4', () => {
    bus.publish({ type: 'alert', kind: 'raid', platform: 'twitch', user: 'PlaceholderViewer1', params: { viewers: 42 }, ts: 0, test: true });
    expect(intensityOf('raid')).toBe(4);
  });

  it('a Studio gift sub with params.count 25 reacts at 5', () => {
    bus.publish({ type: 'alert', kind: 'giftsub', platform: 'twitch', user: 'PlaceholderViewer1', params: { count: 25 }, ts: 0, test: true });
    expect(intensityOf('giftsub')).toBe(5);
  });
});
