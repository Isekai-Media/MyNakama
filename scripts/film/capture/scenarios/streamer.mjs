// The Streamer screen's states for scripts/film/capture/capture.mjs (concept 03, the kit's Streamer mock): what the daemon would
// answer, as plain data. `base` is overview.mjs's: the shell asks the same questions on every screen.

const base = {
  'GET /api/onboarding': { needed: false, completedAt: '2026-11-01T00:00:00.000Z' },
  'GET /api/profile': { profile: 'streamer' },
  'GET /api/species': {
    species: [
      { id: 'fox', propId: 'fox', name: 'Fox', family: 'ground-quadruped', birth: null },
    ],
    chosen: 'fox',
  },
  'GET /api/cli/companion': { choice: null },
  'GET /api/obs/scene': { revision: 1, state: 'unknown', scene: null, scenes: [], behaviour: 'default', mapping: {}, live: false, recording: false, energies: {}, problem: 'unreachable' },
};

const T0 = 1763500000000;
const persona = (id, displayName, enabled) => ({
  id, name: displayName.split(' ')[0], displayName, enabled, color: '#7c5cff',
  cli: { command: 'claude', args: [] },
  cooldowns: { perPersonaSeconds: 45, perChatterSeconds: 60, globalCapPerHour: 120 },
  filters: { respondToMentions: ['tovar'] },
  avatar: { tts: { enabled: true }, voice: { enabled: true } },
});
const health = (on, sbState) => ({ ok: true, version: '0.1.0', commit: 'b053505', sbConnected: sbState === 'connected', sbState, personas: { total: 2, enabled: on ? 1 : 0, running: on ? 1 : 0 } });
const line = (n, platform, displayName, message, over = {}) => ({ id: `c${n}`, ts: T0 + n * 60_000, platform, username: displayName.toLowerCase(), userId: `u${n}`, displayName, message, ...over });

/** One line in every route (slice D): posted, spoken only, held, dropped, thinking, seen; c7 is hidden. */
const LINES = [
  line(1, 'twitch', 'PixelHaze', '@tovar what are we playing tonight?'),
  line(2, 'youtube', 'LumaFox', 'tovar say hi to my cat'),
  line(3, 'kick', 'RookTTV', 'tovar can you read this link example dot com', { flags: ['bare-link'] }),
  line(4, 'twitch', 'kettle_corn', 'tovar tovar tovar', { flags: ['repeated'] }),
  line(5, 'twitch', 'Aster', 'first time here, tovar is so smooth', { flags: ['first-time'] }),
  line(6, 'youtube', 'NightOwl', 'good evening chat'),
];
const HIDDEN = line(7, 'twitch', 'spam_bot_42', 'buy followers now', { isBot: true });
const REPLIES = [
  { type: 'reply.sent', personaId: 'tovar', chatId: 'c1', text: 'A cozy farming game tonight!', action: 'Reply', ts: T0 + 70_000 },
  { type: 'reply.skipped', personaId: 'tovar', chatId: 'c2', reason: 'voice_only', ts: T0 + 130_000, unposted: { text: 'Hi, little cat!' } },
  { type: 'reply.skipped', personaId: 'tovar', chatId: 'c3', reason: 'held_for_review', detail: 'waiting for the streamer', ts: T0 + 190_000 },
  { type: 'reply.skipped', personaId: 'tovar', chatId: 'c4', reason: 'cooldown_chatter', ts: T0 + 250_000 },
  { type: 'reply.failed', personaId: 'tovar', chatId: 'c4', reason: 'sb_not_connected', detail: 'socket closed', ts: T0 + 251_000 },
];
const WORKING = { type: 'reply.working', personaId: 'tovar', chatId: 'c5', trigger: 'mention', ts: T0 + 310_000 };
const visibility = (marks, events) => ({ session: 's1', revision: 1, marks, events });
const HIDDEN_MARK = { id: 'm1', scope: 'line', chatEventId: 'c7', platform: 'twitch', at: T0 + 400_000, reportedControl: 'streamer', buffered: true, displayName: 'spam_bot_42', preview: 'buy followers now' };
const alert = (kind, user, n, params, test) => ({ type: 'alert', kind, platform: 'twitch', user, ts: T0 + n * 60_000, ...(params ? { params } : {}), ...(test ? { test } : {}) });

const voiceOutput = { choice: 'here', owner: { id: 'r1', source: 'listen' }, recipients: [{ id: 'r1', source: 'listen' }], fallback: false };
const voiceControl = { mode: 'on', changing: false, error: null, replies: [] };
const read = (on, sbState) => ({
  ...base,
  'GET /api/health': health(on, sbState),
  'GET /api/personas': [persona('tovar', 'Tovar Quillon', on), persona('brisa', 'Brisa Vantell', false)],
  'GET /api/brain/load': on
    ? { v: 1, loaded: true, holding: [], seats: [{ id: 'chat', step: 'ready', text: 'checked in and ready', forMs: 4_000, late: false }], voice: 'spoke' }
    : { v: 1, loaded: true, holding: [], seats: [], voice: 'off' },
  'GET /api/avatar/speaking': { speaking: false, queued: 0 },
  'GET /api/platforms': { answered: sbState === 'connected', readAt: T0, platforms: { twitch: 'connected', youtube: 'connected', kick: sbState === 'connected' ? 'connected' : 'disconnected' } },
  'GET /api/streamer-setup/obs': { state: 'unreachable' },
});
const ws = (on, sbState, live = []) => ({
  '/ws?only=obs.scene': [{ type: 'hello' }],
  '/ws/voice-control': [voiceControl],
  '/ws/voice-output': [voiceOutput],
  '/ws': [{ type: 'hello', personas: on ? [{ personaId: 'tovar', state: 'running', pid: 4242 }] : [], warmups: [], sbState }, ...live],
});
/** The live desk's answers (the streamer-live scenario's). */
const live = () => ({
  ...read(true, 'connected'),
  'GET /api/chat': { events: [...LINES, HIDDEN] },
  'GET /api/replies': { events: REPLIES },
  'GET /api/chat/hidden': visibility([HIDDEN_MARK], LINES),
  'GET /api/alerts': { alerts: [alert('follow', 'NewFriend', 1, null, true), alert('raid', 'NightOwl', 3, { viewers: 42 }), alert('cheer', 'PixelHaze', 4, { amount: 500 })] },
  'GET /api/voice/utterances': { utterances: [{ type: 'spoken.utterance', personaId: 'tovar', replyId: 'r1', source: 'chat', phraseIndex: 0, startedAt: T0 + 75_000, text: 'A cozy farming game tonight!' }] },
});
const FRAME = { page: 1, 'page-header': 1, 'nav-rail': 1, 'notification-bell': 1, card: 4, 'filter-chips': 1 };

export default [
  {
    // Off air: Streamer.bot connected, nothing said yet, no persona on. Every card says it is empty, not failed.
    name: 'streamer-off-air',
    route: '/streamer',
    expect: { kit: { ...FRAME, 'action-banner': 0, 'chat-line': 0, 'event-row': 0, 'empty-state': 1, 'fact-list': 4 } },
    api: {
      ...read(false, 'connected'),
      'GET /api/chat': { events: [] },
      'GET /api/replies': { events: [] },
      'GET /api/chat/hidden': visibility([], []),
      'GET /api/alerts': { alerts: [] },
      'GET /api/voice/utterances': { utterances: [] },
    },
    ws: ws(false, 'connected'),
  },
  {
    // Live: chat lines in every route (posted, spoken, held, dropped, thinking, seen), one line hidden (its chip is in
    // the opened Hidden list), stream events with a test one, spoken lines, and the facts read.
    name: 'streamer-live',
    route: '/streamer',
    expect: { kit: { ...FRAME, 'action-banner': 0, 'chat-line': 6, 'route-tag': 7, 'chat-reply': 2, 'event-row': 3, 'empty-state': 0, 'fact-list': 5 } },
    api: {
      ...read(true, 'connected'),
      'GET /api/chat': { events: [...LINES, HIDDEN] },
      'GET /api/replies': { events: REPLIES },
      'GET /api/chat/hidden': visibility([HIDDEN_MARK], LINES),
      'GET /api/alerts': { alerts: [alert('follow', 'NewFriend', 1, null, true), alert('raid', 'NightOwl', 3, { viewers: 42 }), alert('cheer', 'PixelHaze', 4, { amount: 500 })] },
      'GET /api/voice/utterances': { utterances: [{ type: 'spoken.utterance', personaId: 'tovar', replyId: 'r1', source: 'chat', phraseIndex: 0, startedAt: T0 + 75_000, text: 'A cozy farming game tonight!' }] },
    },
    ws: ws(true, 'connected', [...REPLIES, WORKING]),
    async steps(page) {
      await page.locator('summary', { hasText: 'Hidden this session' }).click();
      await page.waitForSelector('[data-kit="route-tag"][data-route="hidden"]', { timeout: 15000 });
    },
  },
  {
    // At a glance folded (test round 2026-11-23, F5): its header says the few things worth a look as pills, and the
    // cards under it move up.
    name: 'streamer-glance-folded',
    route: '/streamer',
    expect: { kit: { ...FRAME, 'card-collapsed': 1, 'row-group': 0, 'fact-list': 1 } },
    api: live(),
    ws: ws(true, 'connected', [...REPLIES, WORKING]),
    async steps(page) {
      const height = () => page.evaluate(() => Math.round(document.querySelector('[data-section="streamer.glance"]').getBoundingClientRect().height));
      await page.waitForSelector('[data-section="streamer.glance"] [data-kit="row-group"]', { timeout: 15000 });
      const open = await height();
      await page.locator('[data-section="streamer.glance"] summary').first().click();
      await page.waitForSelector('[data-section="streamer.glance"] [data-kit="card-collapsed"] [data-kit="status-pill"][data-tone="ok"]', { timeout: 15000 });
      const pills = await page.locator('[data-section="streamer.glance"] [data-kit="card-collapsed"] [data-kit="status-pill"]').allTextContents();
      console.log(JSON.stringify({ measure: 'glance-fold', openHeight: open, foldedHeight: await height(), pills }));
    },
  },
  {
    // A folded card lets the card under it move up (F6). At two columns Chat and Events share the first column: with
    // Chat folded, Events starts one gutter under it, whatever the height of the AI card beside them.
    name: 'streamer-chat-folded',
    route: '/streamer',
    expect: { kit: { ...FRAME, 'filter-chips': 0, 'chat-line': 0, 'event-row': 3 } },
    api: live(),
    ws: ws(true, 'connected', [...REPLIES, WORKING]),
    async steps(page) {
      // Two columns is where two cards share a column: this state is measured at that width whatever --sizes asks.
      await page.setViewportSize({ width: 1400, height: 1000 });
      await page.waitForSelector('[data-kit="chat-line"]', { timeout: 15000 });
      const fold = page.locator('[data-section="streamer.chat"] summary').first();
      // The build before the base card folded from a button in the card's corner: the same step measures both.
      if (await fold.count()) await fold.click(); else await page.locator('button[aria-label="Collapse Chat"]').click();
      await page.waitForFunction(() => document.querySelectorAll('[data-kit="chat-line"]').length === 0);
      const m = await page.evaluate(() => {
        const r = (id) => document.querySelector(`[data-section="${id}"]`).getBoundingClientRect();
        const chat = r('streamer.chat'), events = r('streamer.events'), ai = r('streamer.ai');
        return {
          columns: Number(document.querySelector('[data-kit="card-columns"]')?.dataset.columns ?? 0),
          chatHeight: Math.round(chat.height), aiHeight: Math.round(ai.height),
          eventsUnderChat: Math.abs(events.left - chat.left) < 2 && events.top > chat.top,
          gapUnderChat: Math.round(events.top - chat.bottom),
        };
      });
      console.log(JSON.stringify({ measure: 'chat-fold', ...m }));
      if (m.columns === 2 && !(m.eventsUnderChat && m.gapUnderChat <= 32)) throw new Error(`a folded card must let the card under it move up: ${JSON.stringify(m)}`);
    },
  },
  {
    // The daemon is away: one banner in its own words; the facts read unknown, no chat is claimed.
    name: 'streamer-daemon-away',
    route: '/streamer',
    expect: { kit: { page: 1, 'action-banner': 1, card: 4, 'chat-line': 0, 'event-row': 0, 'empty-state': 1 } },
    api: { 'GET /api/health': { status: 503, body: { error: 'unavailable' } } },
    ws: {},
  },
];
