/**
 * kickEventNames - Streamer.bot's real Kick resub and gift events reach the alert kinds.
 *
 * N1 pin 2b, each on its assertion: `alertParser.ts:10-32`
 * maps the Kick names `giftedsubscriptions` and `host`, which Streamer.bot does not emit.
 * The real `Resubscription`, `GiftSubscription` and `MassGiftSubscription` find no entry,
 * so `parseAlertEvent` returns null and the alert is dropped silently.
 * Pin 2a (the Subscribe request's Kick names) lives in client.test.ts.
 *
 * FIXTURES ARE DOC-SHAPED, TO BE REPLACED BY THE OWNER'S FIRST LIVE CAPTURE (Streamer.bot 1.0.7).
 * Sources, fetched raw on 2026-09-23 (event names from the page titles, `data` from each page's
 * JSON schema: KickUserResubEvent, KickGiftSubscriptionEvent, KickMassGiftSubscriptionEvent):
 *   - https://docs.streamer.bot/api/websocket/events/kick/resubscription
 *   - https://docs.streamer.bot/api/websocket/events/kick/gift-subscription
 *   - https://docs.streamer.bot/api/websocket/events/kick/mass-gift-subscription
 *   - frame envelope `{ timeStamp, event: { source, type }, data }`:
 *     https://raw.githubusercontent.com/Streamerbot/docs/main/streamerbot/3.api/4.websocket/0.guide/3.events.md
 *
 * Every value is a placeholder: no real name, channel or id.
 */
import { describe, expect, it } from 'vitest';
import { parseAlertEvent } from './alertParser.js';
import type { SbEventMessage } from './types.js';

const TS = '2026-01-01T00:00:00.0000000+00:00';

function kickBaseUser(n: number): Record<string, unknown> {
  return {
    id: `0000000${n}`,
    login: `placeholder_viewer_${n}`,
    name: `PlaceholderViewer${n}`,
    type: 'kick',
    profilePicture: null,
    role: 1,
    isSubscribed: true,
  };
}

function kickFrame(type: string, data: Record<string, unknown>): SbEventMessage {
  return { timeStamp: TS, event: { source: 'Kick', type }, data };
}

const RESUBSCRIPTION = kickFrame('Resubscription', {
  user: kickBaseUser(1),
  duration: 3,
  subscribedAt: TS,
  expiresAt: TS,
  isTest: false,
});

const GIFT_SUBSCRIPTION = kickFrame('GiftSubscription', {
  isAnonymous: false,
  user: kickBaseUser(1),
  recipient: kickBaseUser(2),
  subscribedAt: TS,
  expiresAt: TS,
  isTest: false,
});

const MASS_GIFT_SUBSCRIPTION = kickFrame('MassGiftSubscription', {
  isAnonymous: false,
  user: kickBaseUser(1),
  recipients: [kickBaseUser(2), kickBaseUser(3), kickBaseUser(4)],
  subscribedAt: TS,
  expiresAt: TS,
  isTest: false,
});

describe('Kick resub and gift events map to alert kinds (RED)', () => {
  it('maps Kick Resubscription to resub', () => {
    expect(parseAlertEvent(RESUBSCRIPTION)).toMatchObject({ kind: 'resub', platform: 'kick' });
  });

  it('maps Kick GiftSubscription to giftsub', () => {
    expect(parseAlertEvent(GIFT_SUBSCRIPTION)).toMatchObject({ kind: 'giftsub', platform: 'kick' });
  });

  it('maps Kick MassGiftSubscription to giftsub', () => {
    expect(parseAlertEvent(MASS_GIFT_SUBSCRIPTION)).toMatchObject({ kind: 'giftsub', platform: 'kick' });
  });
});
