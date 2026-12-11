// Overview's states for scripts/film/capture/capture.mjs: what the daemon would answer, as plain data. Copy this file for the
// next screen and keep `base`: the shell asks the same questions on every screen.

const persona = (id, displayName, enabled = false) => ({ id, displayName, enabled });

const obsScene = (over = {}) => ({
  revision: 1, state: 'unknown', scene: null, scenes: [], behaviour: 'default', mapping: {}, live: false, recording: false, energies: {}, ...over,
});

const settings = (companion = {}) => ({
  settings: {
    companion: { size: 1, monitor: null, quietHours: { enabled: false, start: '22:00', end: '08:00' }, sleepWhenFullscreen: true, species: 'fox', ...companion },
  },
  botUsernames: { configured: [], learned: [] },
  sbState: 'disconnected',
});

/** What every screen's frame reads: no first run, the streamer profile, the chosen companion. */
const base = {
  'GET /api/onboarding': { needed: false, completedAt: '2026-11-01T00:00:00.000Z' },
  'GET /api/profile': { profile: 'streamer' },
  'GET /api/species': {
    species: [
      { id: 'fox', propId: 'fox', name: 'Fox', family: 'ground-quadruped', birth: null },
    ],
    chosen: 'fox',
  },
};

// The three CLIs of the brain topology, under the contract's names (AGENT_ROLE_LABEL): the main CLI is Chat.
const cli = (over) => ({ personaId: 'tovar', cliId: 'tovar', role: 'main', label: 'Chat', state: 'running', bytes: 0, ...over });
/** GET /api/brain/load with the three seats at these steps. */
const load = (brain, chat, data, voice, loaded = false) => ({
  v: 1, loaded, holding: loaded ? [] : ['brain', 'chat', 'data'].filter((_, i) => [brain, chat, data][i] !== 'ready'), voice,
  seats: [['brain', brain], ['chat', chat], ['data', data]].map(([id, step]) => ({ id, step, text: step, forMs: 2000, late: false })),
});
const chat = (id, displayName, message) => ({ type: 'chat.message', chat: { id, ts: 1763500000000 + Number(id) * 1000, platform: 'twitch', username: displayName.toLowerCase(), displayName, message } });
const hello = (personas, sbState) => ({ type: 'hello', personas, warmups: [], sbState });

export default [
  {
    // Concept 01's own state: the app is up, Streamer.bot is not connected, nothing is on yet.
    name: 'overview-setup',
    route: '/',
    expect: { kit: { page: 1, 'page-header': 1, 'nav-rail': 1, 'connection-tile': 3, 'action-banner': 1, card: 5, 'power-control': 1, 'companion-presence': 1, 'notification-bell': 1 } },
    api: {
      ...base,
      'GET /api/health': { ok: true, version: '0.1.0', sbConnected: false, sbState: 'disconnected', personas: { total: 2, enabled: 0, running: 0 } },
      'GET /api/personas': [persona('tovar', 'Tovar Quillon'), persona('brisa', 'Brisa Vantell')],
      'GET /api/clis': {
        clis: [
          cli({ cliId: 'tovar.conversation', role: 'conversation', label: 'Brain', state: 'idle' }),
          cli({ cliId: 'tovar.data', role: 'data', label: 'Data Scientist', state: 'idle' }),
        ],
      },
      'GET /api/settings': settings(),
      'GET /api/brain/load': { v: 1, loaded: true, holding: [], seats: [], voice: 'off' },
      'GET /api/memory/tree': { notes: [] },
      'GET /api/obs/scene': obsScene({ problem: 'unreachable' }),
    },
    ws: {
      '/ws?only=obs.scene': [{ type: 'hello' }],
      '/ws': [hello([], 'disconnected')],
    },
  },
  {
    // A stream in progress: every link up, the persona running, OBS live (the companion is awake), chat arriving.
    name: 'overview-live',
    route: '/',
    expect: { kit: { page: 1, 'connection-tile': 3, 'action-banner': 0, card: 5, 'power-control': 1, 'empty-state': 0, 'companion-presence': 1, 'chat-line': 3, 'route-tag': 3 } },
    api: {
      ...base,
      'GET /api/health': { ok: true, version: '0.1.0', sbConnected: true, sbState: 'connected', personas: { total: 2, enabled: 1, running: 1 } },
      'GET /api/personas': [persona('tovar', 'Tovar Quillon', true), persona('brisa', 'Brisa Vantell')],
      'GET /api/clis': {
        clis: [
          cli({ pid: 4242 }),
          cli({ cliId: 'tovar.conversation', role: 'conversation', label: 'Brain', pid: 4310, turns: 12, avgMs: 1840, lastMs: 1520 }),
          cli({ cliId: 'tovar.data', role: 'data', label: 'Data Scientist', state: 'spawning' }),
        ],
      },
      'GET /api/settings': settings({ size: 1.25, quietHours: { enabled: true, start: '22:00', end: '08:00' } }),
      'GET /api/brain/load': load('ready', 'ready', 'ready', 'spoke', true),
      'GET /api/memory/tree': { notes: Array.from({ length: 37 }, (_, i) => ({ path: `notes/${i}.md`, title: `Note ${i}` })) },
      'GET /api/obs/scene': obsScene({ state: 'connected', scene: 'Gameplay', scenes: ['Gameplay', 'Just chatting'], live: true }),
    },
    ws: {
      '/ws?only=obs.scene': [{ type: 'hello' }],
      '/ws': [
        hello([{ personaId: 'tovar', state: 'running', pid: 4242 }], 'connected'),
        chat('1', 'MoonlitFen', 'that dragon just did a barrel roll??'),
        chat('2', 'kettle_corn', 'hi tovar, what are we playing tonight'),
        chat('3', 'Aster', 'first time here, the companion is so smooth'),
        chat('4', 'pine_and_salt', 'can it see the raid coming?'),
        // Slice D: the Streamer card shows each line's route.
        { type: 'reply.sent', personaId: 'tovar', chatId: '2', text: 'A cozy farming game tonight!', action: 'Reply', ts: 1763500003000 },
        { type: 'reply.working', personaId: 'tovar', chatId: '4', trigger: 'mention', ts: 1763500005000 },
      ],
    },
  },
  {
    // The companion just turned on (brain topology S3; state only, 2026-11-21): the brain box shows the Brain under
    // its heading, then Chat and Data Scientist under Helpers, says "Spooling up", and each row not Ready yet shows its
    // 1 Briefed, 2 Check-in, 3 Ready (the Brain starting, Chat briefed; the Data Scientist is Ready, so 2 of 3).
    name: 'overview-spooling',
    route: '/',
    expect: { kit: { page: 1, card: 5, 'power-control': 1, 'step-progress': 2, 'row-group': 2 } },
    api: {
      ...base,
      'GET /api/health': { ok: true, version: '0.1.0', sbConnected: true, sbState: 'connected', personas: { total: 1, enabled: 1, running: 1 } },
      'GET /api/personas': [persona('tovar', 'Tovar Quillon', true)],
      'GET /api/clis': {
        clis: [
          cli({ pid: 4242 }),
          cli({ cliId: 'tovar.conversation', role: 'conversation', label: 'Brain', state: 'spawning' }),
          cli({ cliId: 'tovar.data', role: 'data', label: 'Data Scientist', state: 'running' }),
        ],
      },
      'GET /api/settings': settings(),
      'GET /api/brain/load': load('starting', 'briefed', 'ready', 'waiting'),
      'GET /api/memory/tree': { notes: [] },
      'GET /api/obs/scene': obsScene({ state: 'connected', scene: 'Gameplay', scenes: ['Gameplay'] }),
    },
    ws: {
      '/ws?only=obs.scene': [{ type: 'hello' }],
      '/ws': [hello([{ personaId: 'tovar', state: 'running', pid: 4242 }], 'connected')],
    },
  },
  {
    // The daemon is away: one banner in its own words, and every card says it is waiting rather than failing.
    name: 'overview-daemon-away',
    route: '/',
    expect: { kit: { page: 1, 'connection-tile': 3, 'action-banner': 1, card: 5, 'power-control': 0, 'empty-state': 4 } },
    api: {
      'GET /api/health': { status: 503, body: { error: 'unavailable' } },
    },
    ws: {},
  },
];
