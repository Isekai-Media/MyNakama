// The Personas screen's states for scripts/film/capture/capture.mjs (concept 02, the kit's Personas mock): what the daemon would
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

/** A persona as `GET /api/personas` lists it (the fields the card reads). */
const persona = (id, displayName, enabled, mentions) => ({
  id, name: displayName.split(' ')[0], displayName, enabled, color: '#7c5cff',
  cli: { command: 'claude', args: [] },
  cooldowns: { perPersonaSeconds: 45, perChatterSeconds: 60, globalCapPerHour: 120 },
  filters: { respondToMentions: mentions },
});
const PERSONAS = (on) => [persona('tovar', 'Tovar Quillon', on, ['tovar', 'dragon']), persona('brisa', 'Brisa Vantell', false, ['brisa'])];

const health = (running) => ({ ok: true, version: '0.1.0', sbConnected: true, sbState: 'connected', personas: { total: 2, enabled: running ? 1 : 0, running: running ? 1 : 0 } });
const seat = (id, step, text) => ({ id, step, text, forMs: 4_000, late: false });
const load = (voice) => ({ v: 1, loaded: true, holding: [], seats: [seat('data', 'ready', 'checked in and ready'), seat('chat', 'ready', 'checked in and ready')], voice });
const clis = (running) => ({
  clis: running
    ? [
      { personaId: 'tovar', cliId: 'tovar', role: 'main', label: 'Chat & alerts (main)', state: 'running', bytes: 0, pid: 4242 },
      { personaId: 'tovar', cliId: 'tovar.conversation', role: 'conversation', label: 'Conversation (mic)', state: 'running', bytes: 0, pid: 4310 },
    ]
    : [],
});
const hello = (running) => ({
  type: 'hello',
  personas: running ? [{ personaId: 'tovar', state: 'running', pid: 4242 }] : [],
  warmups: [],
  sbState: 'connected',
});

/** The tovar persona on, its seats checked in, the voice at `voice`; the mic's own reads answer as a ready desk. */
const on = (voice) => ({
  ...base,
  'GET /api/health': health(true),
  'GET /api/personas': PERSONAS(true),
  'GET /api/clis': clis(true),
  'GET /api/brain/load': load(voice),
  'GET /api/personas/tovar/brain': { held: false },
  'GET /api/avatar/speaking': { speaking: false, queued: 0 },
});
const ws = (running) => ({
  '/ws?only=obs.scene': [{ type: 'hello' }],
  '/ws/voice-control': [{ mode: 'on', changing: false, error: null, library: true, replies: [] }],
  '/ws': [hello(running)],
});
const CARDS = { page: 1, 'page-header': 1, 'nav-rail': 1, 'notification-bell': 1, 'persona-card': 2, 'power-control': 2, 'step-progress': 2, 'empty-state': 1 };

export default [
  {
    // No persona yet: the empty state says how to get one, and the New persona card is there to start one.
    name: 'personas-none',
    route: '/personas',
    expect: { kit: { page: 1, 'persona-card': 0, 'power-control': 0, 'empty-state': 2, 'action-banner': 0 } },
    api: { ...base, 'GET /api/health': health(false), 'GET /api/personas': [], 'GET /api/clis': clis(false), 'GET /api/brain/load': { v: 1, loaded: true, holding: [], seats: [], voice: 'off' } },
    ws: ws(false),
  },
  {
    // Turned on, every seat checked in, the voice has not spoken yet: the spool-up waits on its last step.
    name: 'personas-waiting',
    route: '/personas',
    expect: { kit: { ...CARDS, 'action-banner': 0 } },
    api: on('waiting'),
    ws: ws(true),
  },
  {
    // Fix round: the voice never spoke (the daemon gave up on the greeting: off while the persona is on, or the page
    // waited past VOICE_UNHEARD_MS). Ready on the steps, with the warning line; never "waiting" for good.
    name: 'personas-voice-silent',
    route: '/personas',
    expect: { kit: { ...CARDS, 'action-banner': 0 } },
    api: on('off'),
    ws: ws(true),
    async steps(page) {
      await page.getByText('The voice has not spoken yet.').first().waitFor({ timeout: 15000 });
    },
  },
  {
    // The voice spoke its first line: Ready.
    name: 'personas-ready',
    route: '/personas',
    expect: { kit: { ...CARDS, 'action-banner': 0 } },
    api: on('spoke'),
    ws: ws(true),
  },
  {
    // Ready, and the mic turned on from the persona's card (the fake media device of headless Chromium).
    name: 'personas-mic-on',
    route: '/personas',
    expect: { kit: { ...CARDS, 'action-banner': 0 } },
    api: on('spoke'),
    ws: ws(true),
    async steps(page) {
      const mic = page.locator('[role="switch"][aria-label="Mic for Tovar Quillon"]');
      await mic.waitFor();
      await page.waitForFunction(() => !document.querySelector('[role="switch"][aria-label="Mic for Tovar Quillon"]')?.hasAttribute('disabled'), null, { timeout: 15000 });
      await mic.click();
      await page.waitForSelector('[role="switch"][aria-label="Mic for Tovar Quillon"][aria-checked="true"]', { timeout: 15000 });
    },
  },
  {
    // The daemon is away: one banner in its own words; no persona is shown as off or failed.
    name: 'personas-daemon-away',
    route: '/personas',
    expect: { kit: { page: 1, 'action-banner': 1, 'persona-card': 0, 'empty-state': 1 } },
    api: { 'GET /api/health': { status: 503, body: { error: 'unavailable' } } },
    ws: {},
  },
];
