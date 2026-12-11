// Settings, the memory's Notes and Notebook tabs, the Open CLI and the Companion Studio, for scripts/film/capture/capture.mjs
// (the kit adoption's phase 4). What the daemon would answer, as plain data; every path is a sample under a sample
// user, so a picture that shows "sample" anywhere a path should be named has broken the displayPath ruling.

const HOME = 'C:\\Users\\sample';
const DATA = `${HOME}\\.nakama`;
const NOTES = `${HOME}\\Documents\\Nakama`;

const settings = {
  settings: {
    dataDir: DATA, host: '127.0.0.1', port: 3737, theme: 'dark',
    streamerBot: { url: 'ws://127.0.0.1:8080/', passwordSet: false, reconnectIntervalMs: 5000, botUsernames: [], sendAsBot: true },
    defaultCooldowns: { perPersonaSeconds: 45, perChatterSeconds: 60, globalCapPerHour: 120 },
    companion: { size: 1, monitor: null, quietHours: { enabled: true, start: '23:00', end: '08:00' }, sleepWhenFullscreen: true, species: 'fox' },
    conversation: { silenceMs: 2500, fillerAcks: true },
    security: { chatCliSafeMode: true },
  },
  botUsernames: { configured: [], learned: [] },
  sbState: 'connected',
};

const health = { ok: true, version: '0.1.0', sbConnected: true, sbState: 'connected', personas: { total: 1, enabled: 1, running: 1 } };

/** What every screen's frame reads: no first run, the streamer profile, the chosen companion. */
const base = {
  'GET /api/health': health,
  'GET /api/onboarding': { needed: false, completedAt: '2026-11-01T00:00:00.000Z' },
  'GET /api/profile': { profile: 'streamer' },
  'GET /api/species': {
    species: [
      { id: 'fox', propId: 'fox', name: 'Fox', family: 'ground-quadruped', birth: null },
    ],
    chosen: 'fox',
  },
  'GET /api/settings': settings,
  'GET /api/cli/companion': { choice: null },
  'GET /api/knowledge': { root: NOTES, configured: null, isDefault: true, valid: true, flags: [], fallback: false, notes: 12, bytes: 48_300, defaultRoot: NOTES },
  'GET /api/obs/scene': { revision: 1, state: 'connected', scene: 'Gameplay', scenes: ['Gameplay', 'BRB'], behaviour: 'default', mapping: { BRB: 'rest' }, live: true, recording: false, energies: {} },
  'GET /api/record/status': {
    on: true, path: `${NOTES}\\nakama-memory.db`, bytes: 48_300, rows: 9, lastSavedAt: Date.UTC(2026, 10, 18, 19, 40),
    waiting: 0, failed: 0, dropped: 0, state: 'ok', saving: true, location: 'folder',
  },
  'GET /api/record/sessions': { rows: [], more: false },
  'GET /api/record/since': { rows: [], more: false },
  'GET /api/record/viewers': { rows: [], more: false },
};
const ws = { '/ws?only=obs.scene': [{ type: 'hello' }], '/ws': [{ type: 'hello', personas: [{ personaId: 'tovar', state: 'running', pid: 4242 }], warmups: [], sbState: 'connected' }] };

const meta = (path, title, category, firstLine) => ({ path, title, category, tags: [], updated: '2026-11-16T08:00:00Z', created: null, links: [], firstLine });
const NOTES_TREE = [
  meta('people/moonlitfen.md', 'MoonlitFen', 'people', 'Asked about the barrel roll twice.'),
  meta('people/kettle-corn.md', 'kettle_corn', 'people', 'Always asks what we play next.'),
  meta('games/tunic.md', 'Tunic', 'games', 'Judged every sword swing.'),
  meta('topics/landing.md', 'Landing practice', 'topics', 'Three good landings in a row.'),
];
const notes = {
  ...base,
  'GET /api/memory/tree': { notes: NOTES_TREE },
  'GET /api/memory/note': { ...NOTES_TREE[0], body: '# MoonlitFen\n\nA regular since the first stream.\n\n- Asked about the barrel roll twice.\n- Likes the purple theme.\n\n> that dragon just did a barrel roll??' },
  'GET /api/memory/graph': {
    nodes: NOTES_TREE.map((n) => ({ path: n.path, title: n.title, category: n.category, firstLine: n.firstLine, updated: null })),
    edges: [{ from: 'people/moonlitfen.md', to: 'games/tunic.md', kind: 'link' }, { from: 'people/kettle-corn.md', to: 'games/tunic.md', kind: 'tag' }],
  },
  'GET /api/notebook': {
    files: [
      { path: 'games/tunic', ext: 'md', bytes: 420, updated: Date.UTC(2026, 10, 17) },
      { path: 'games/zelda', ext: 'md', bytes: 120, updated: Date.UTC(2026, 10, 12) },
      { path: 'todo', ext: 'txt', bytes: 64, updated: Date.UTC(2026, 10, 16) },
    ],
    folders: ['games'],
    active: 'games/tunic',
    askBeforeKeeping: true,
    reminders: [{ path: 'todo', remind: '2026-11-19 18:00', state: 'pending' }],
  },
  'GET /api/notebook/file': {
    path: 'games/tunic', ext: 'md', bytes: 420, updated: Date.UTC(2026, 10, 17),
    text: '# Tunic\n- 2026-11-17 19:04 (voice): the fox found the second key behind the waterfall\n    said: "remember where the key was"\n- 2026-11-17 19:31 (app): boss two beaten on the third try',
  },
};

const persona = { id: 'tovar', name: 'Tovar', displayName: 'Tovar Quillon', enabled: true, color: '#7c5cff', cli: { command: 'claude', args: [] }, cooldowns: { perPersonaSeconds: 45, perChatterSeconds: 60, globalCapPerHour: 120 }, filters: { respondToMentions: ['tovar'] } };
const cli = {
  ...base,
  'GET /api/personas': [persona],
  'GET /api/personas/tovar': persona,
  'GET /api/personas/tovar/brain': { held: false, label: 'Claude', transport: 'pty' },
  'GET /api/clis': { clis: [{ personaId: 'tovar', cliId: 'tovar', role: 'main', label: 'Chat & alerts (main)', state: 'running', bytes: 0, pid: 4242 }] },
  'GET /api/avatar/speaking': { speaking: false, queued: 0 },
};

const tab = (name) => async (page) => {
  await page.getByRole('radio', { name }).click();
  await page.waitForTimeout(300);
};

export default [
  { name: 'settings-general', route: '/settings', expect: { kit: { page: 1, 'tab-bar': 1, 'action-banner': 0 } }, api: base, ws },
  { name: 'settings-appearance', route: '/settings/more/appearance', expect: { kit: { page: 1, 'tab-bar': 1 } }, api: base, ws },
  { name: 'settings-notes-folder', route: '/settings/more/knowledge', expect: { kit: { page: 1, 'text-field': 1 } }, api: base, ws },
  { name: 'settings-more', route: '/settings/more', expect: { kit: { page: 1, 'list-row': 14, 'row-group': 1 } }, api: base, ws },
  { name: 'settings-about', route: '/settings/more/about', expect: { kit: { page: 1, 'fact-list': 1 } }, api: base, ws },
  { name: 'memory-notes', route: '/memory', api: notes, ws, steps: async (page) => { await tab('Notes')(page); await page.getByRole('button', { name: 'MoonlitFen' }).click(); await page.waitForTimeout(300); } },
  { name: 'memory-notes-map', route: '/memory', api: notes, ws, expect: { kit: { 'dot-map': 1 } }, steps: async (page) => { await tab('Notes')(page); await page.getByRole('button', { name: 'Map' }).click(); await page.waitForTimeout(300); } },
  { name: 'memory-notebook', route: '/memory', api: notes, ws, steps: async (page) => { await tab('Notebook')(page); await page.getByRole('button', { name: /^tunic/ }).click(); await page.waitForTimeout(300); } },
  { name: 'open-cli', route: '/personas/tovar/cli', ready: 'header', api: cli, ws },
  { name: 'studio', route: '/companions', ready: '[data-kit="nav-rail"]', api: cli, ws },
];
