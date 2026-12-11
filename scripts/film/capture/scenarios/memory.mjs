// Memory's states for scripts/film/capture/capture.mjs: what the daemon would answer, as plain data (the record routes,
// daemon/src/server/routes/record.ts). `base` is overview.mjs's: the shell asks the same questions on every screen.

const settings = {
  settings: { dataDir: 'C:\\Users\\sample\\.nakama', companion: { size: 1, monitor: null, quietHours: { enabled: false, start: '22:00', end: '08:00' }, sleepWhenFullscreen: true, species: 'fox' } },
  botUsernames: { configured: [], learned: [] },
  sbState: 'connected',
};

/** What every screen's frame reads: no first run, the streamer profile, the chosen companion. */
const base = {
  'GET /api/onboarding': { needed: false, completedAt: '2026-11-01T00:00:00.000Z' },
  'GET /api/profile': { profile: 'streamer' },
  'GET /api/species': {
    species: [{ id: 'fox', propId: 'fox', name: 'Fox', family: 'ground-quadruped', birth: null }],
    chosen: 'fox',
  },
  'GET /api/settings': settings,
  // The Nakama folder the memory file sits in (daemon/src/server/routes/knowledge.ts); the Memory card says the file from it.
  'GET /api/knowledge': { root: 'C:\\Users\\sample\\Documents\\Nakama', configured: null, isDefault: true, valid: true, flags: [], fallback: false, notes: 0, bytes: 0, defaultRoot: 'C:\\Users\\sample\\Documents\\Nakama' },
  'GET /api/obs/scene': { revision: 1, state: 'connected', scene: 'Gameplay', scenes: ['Gameplay'], behaviour: 'default', mapping: {}, live: true, recording: false, energies: {} },
};
const health = { ok: true, version: '0.1.0', sbConnected: true, sbState: 'connected', personas: { total: 1, enabled: 1, running: 1 } };

const START = Date.UTC(2026, 10, 18, 19, 0);
const MIN = 60_000;
const status = (rows) => ({
  on: true, path: 'C:\\Users\\sample\\Documents\\Nakama\\nakama-memory.db', bytes: 48_300, rows, lastSavedAt: rows ? START + 40 * MIN : null,
  waiting: 0, failed: 0, dropped: 0, state: 'ok', saving: true, location: 'folder',
});
const session = (id, startedAt, endedAt, over = {}) => ({ id, startedAt, endedAt, source: 'live', platforms: ['twitch'], title: null, game: null, ...over });

let n = 0;
const line = (min, kind, who, text, over = {}) => ({
  id: ++n, session: 3, sessionStartedAt: START, ts: START + min * MIN, kind, who, platform: kind === 'mic' || kind === 'reply' ? null : 'twitch',
  viewer: kind === 'chat' || kind === 'mention' ? 1 : null, test: false, hidden: false, text, ...over,
});
const LINES = [
  line(0, 'mic', 'Streamer', 'Okay chat, we are live. Nakama, say hi.'),
  line(1, 'reply', 'tovar', 'Hi chat! I have been practising my landing all afternoon.'),
  line(3, 'chat', 'MoonlitFen', 'that dragon just did a barrel roll??'),
  line(4, 'mention', 'kettle_corn', '@tovar what are we playing tonight?'),
  line(5, 'reply', 'tovar', 'Tunic, and I am going to judge every sword swing.'),
  line(9, 'event', 'Aster', 'follow'),
  line(12, 'chat', 'pine_and_salt', 'can it see the raid coming? <b>bold</b> stays text'),
  line(15, 'chat', '', '', { hidden: true }),
  line(18, 'event', 'SampleRaider', 'raid', { test: true }),
];

const records = (over) => ({
  ...base,
  'GET /api/health': health,
  'GET /api/record/status': status(LINES.length),
  'GET /api/record/since': { rows: [], more: false },
  'GET /api/record/viewers': { rows: [], more: false },
  'GET /api/memory/tree': { notes: [] },
  ...over,
});

// ── Test round 2026-11-23: the Viewers list (F9), the Notes lists (F10, F11) and the Notebook (F12) ──
const viewer = (i) => ({ id: 200 - i, platform: i % 3 ? 'twitch' : 'youtube', username: `viewer${200 - i}`, displayName: `Viewer ${200 - i}`, firstSeen: START - 9 * 24 * 60 * MIN, lastSeen: START - i * MIN, lineCount: 3 + (i % 7), sessionCount: 1 + (i % 3) });
const FIFTY = Array.from({ length: 50 }, (_, i) => viewer(i));
const note = (path, title, category, firstLine) => ({ path, title, category, tags: [], updated: '2026-11-22T18:00:00Z', created: '2026-11-20T18:00:00Z', links: [], firstLine });
const NOTES = [
  note('people/kit.md', 'Kit', 'people', 'A friend from the old server.'),
  note('notebook/people/sam.md', 'Sam', 'people', 'Mods on Fridays.'),
  note('games/tunic.md', 'Tunic', 'games', 'Playing it blind.'),
  note('notebook/games/hollow-knight.md', 'Hollow Knight', 'games', 'Stuck in the City of Tears.'),
  note('topics/keyboards.md', 'Keyboards', 'topics', 'Likes linear switches.'),
  note('health/sleep.md', 'Sleep', 'health', 'Six hours on stream days.'),
  note('notebook/days/2026-11-22.md', '2026-11-22', 'log', 'Talked about the landing page.'),
];
const NOTEBOOK = {
  files: [
    { path: 'about-user', ext: 'md', bytes: 412, updated: START },
    { path: 'about-companion', ext: 'md', bytes: 230, updated: START },
    { path: 'people/sam', ext: 'md', bytes: 180, updated: START + MIN },
    { path: 'games/hollow-knight', ext: 'md', bytes: 150, updated: START + 2 * MIN },
  ],
  folders: ['people', 'games'], active: null, askBeforeKeeping: true, reminders: [],
};
const tab = async (page, name) => { await page.locator('[role="radio"], [role="tab"], button').filter({ hasText: new RegExp(`^${name}$`) }).first().click(); };
const hello = { '/ws': [{ type: 'hello', personas: [], warmups: [], sbState: 'connected' }] };
const SESSIONS = { 'GET /api/record/sessions': { rows: [], more: false } };

export default [
  {
    // The Viewers list: fifty a page with more to load, in a list that folds inside its card (F9); no card at the
    // bottom says where the file is (the header's chip does, F8).
    name: 'memory-viewers',
    route: '/memory',
    expect: { kit: { page: 1, card: 2, 'location-chip': 1, 'list-row': 50, collapsible: 1, 'action-banner': 0 } },
    api: records({ ...SESSIONS, 'GET /api/record/viewers': { rows: FIFTY, more: true } }),
    ws: hello,
    async steps(page) {
      await tab(page, 'Viewers');
      await page.waitForFunction(() => document.querySelectorAll('[data-kit="list-row"]').length === 50, null, { timeout: 15000 });
      await page.getByText('50 shown, more to load').waitFor({ timeout: 15000 });
      await page.getByRole('button', { name: /More/ }).first().waitFor({ timeout: 15000 });
    },
  },
  {
    // The same list folded: the card keeps its search and its count, and the page is short again.
    name: 'memory-viewers-folded',
    route: '/memory',
    expect: { kit: { page: 1, card: 2, collapsible: 1 } },
    api: records({ ...SESSIONS, 'GET /api/record/viewers': { rows: FIFTY, more: true } }),
    ws: hello,
    async steps(page) {
      await tab(page, 'Viewers');
      await page.waitForFunction(() => document.querySelectorAll('[data-kit="list-row"]').length === 50, null, { timeout: 15000 });
      const height = () => page.evaluate(() => Math.round(document.querySelector('[data-section="memory.viewers"]').getBoundingClientRect().height));
      const open = await height();
      await page.locator('[data-section="memory.viewers"] [data-kit="collapsible"] summary').click();
      await page.waitForFunction(() => !document.querySelector('[data-section="memory.viewers"] [data-kit="collapsible"]').open);
      console.log(JSON.stringify({ measure: 'viewers-fold', openHeight: open, foldedHeight: await height() }));
    },
  },
  {
    // Notes: every list is its own folding section in the card, and what the companion wrote in its notebook sits in
    // the list its kind names (F10, F11).
    name: 'memory-notes',
    route: '/memory',
    expect: { kit: { page: 1, 'location-chip': 1, collapsible: 6, 'action-banner': 0 } },
    api: records({ ...SESSIONS, 'GET /api/memory/tree': { notes: NOTES } }),
    ws: hello,
    async steps(page) {
      await tab(page, 'Notes');
      await page.waitForFunction(() => document.querySelectorAll('[data-kit="collapsible"]').length === 6, null, { timeout: 15000 });
      await page.getByText('Hollow Knight').first().waitFor({ timeout: 15000 });
    },
  },
  {
    // The same lists with People and Games folded: the lists under them move up, and the card remembers.
    name: 'memory-notes-folded',
    route: '/memory',
    expect: { kit: { page: 1, collapsible: 6 } },
    api: records({ ...SESSIONS, 'GET /api/memory/tree': { notes: NOTES } }),
    ws: hello,
    async steps(page) {
      await tab(page, 'Notes');
      await page.waitForFunction(() => document.querySelectorAll('[data-kit="collapsible"]').length === 6, null, { timeout: 15000 });
      for (const id of ['memory.notes.people', 'memory.notes.games']) await page.locator(`[data-section="${id}"] > summary, [data-kit="collapsible"][data-section="${id}"] summary`).first().click();
      await page.waitForFunction(() => [...document.querySelectorAll('[data-kit="collapsible"]')].filter((d) => !d.open).length === 2);
      const open = await page.evaluate(() => [...document.querySelectorAll('[data-kit="collapsible"]')].map((d) => `${d.querySelector('summary').textContent.trim()}:${d.open ? 'open' : 'folded'}`));
      console.log(JSON.stringify({ measure: 'notes-fold', lists: open }));
    },
  },
  {
    // The Notebook reads (F12: its routes are mounted): the files, no red line.
    name: 'memory-notebook',
    route: '/memory',
    expect: { kit: { page: 1, card: 2, 'location-chip': 1, 'action-banner': 0 } },
    api: records({ ...SESSIONS, 'GET /api/notebook': NOTEBOOK }),
    ws: hello,
    async steps(page) {
      await tab(page, 'Notebook');
      await page.getByText('about-user').first().waitFor({ timeout: 15000 });
      const alerts = await page.locator('[role="alert"]').allTextContents();
      if (alerts.length) throw new Error(`the notebook page shows an error: ${alerts.join(' | ')}`);
    },
  },
  {
    // Concept 04's state: two streams saved, the newest open as one timeline of who said what and what happened.
    name: 'memory-timeline',
    route: '/memory',
    expect: { kit: { page: 1, card: 2, 'location-chip': 1, 'list-row': 3, timeline: 1, 'timeline-entry': LINES.length, 'timeline-day': 1, 'filter-chips': 1, 'empty-state': 0, 'action-banner': 0 } },
    api: records({
      'GET /api/record/sessions': {
        rows: [
          session(3, START, START + 58 * MIN, { title: 'Cozy game and chat', game: 'Tunic' }),
          session(2, START - 6 * 24 * 60 * MIN, START - 6 * 24 * 60 * MIN + 95 * MIN, { source: 'persona-on', platforms: [] }),
        ],
        more: false,
      },
      'GET /api/record/sessions/3/lines': { rows: LINES, more: false },
    }),
    ws: { '/ws': [{ type: 'hello', personas: [], warmups: [], sbState: 'connected' }] },
  },
  {
    // First run: the store is on, nothing is saved yet. The library says what will fill it; no timeline is drawn.
    name: 'memory-empty',
    route: '/memory',
    expect: { kit: { page: 1, card: 2, 'location-chip': 1, 'list-row': 1, timeline: 0, 'timeline-entry': 0, 'empty-state': 2, 'action-banner': 0 } },
    api: records({
      'GET /api/record/status': status(0),
      'GET /api/record/sessions': { rows: [], more: false },
    }),
    ws: { '/ws': [{ type: 'hello', personas: [], warmups: [], sbState: 'connected' }] },
  },
  {
    // The daemon is away: one banner, and every block waits rather than saying nothing was saved.
    name: 'memory-daemon-away',
    route: '/memory',
    expect: { kit: { page: 1, card: 2, 'location-chip': 1, 'action-banner': 1, timeline: 0, 'timeline-entry': 0, 'empty-state': 2 } },
    api: {
      'GET /api/health': { status: 503, body: { error: 'unavailable' } },
      'GET /api/record/status': { status: 503, body: { error: 'unavailable' } },
      'GET /api/record/sessions': { status: 503, body: { error: 'unavailable' } },
    },
    ws: {},
  },
];
