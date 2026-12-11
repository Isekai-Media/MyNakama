// The Open CLI page's states for scripts/film/capture/capture.mjs (test round 2026-11-23, F2 to F4): the Brain's tab first with the
// helpers folded behind one button, the mic as one icon in the header, and the lifecycle log open and folded away.
// What the daemon would answer, as plain data.

const T0 = 1763500000000;
const base = {
  'GET /api/onboarding': { needed: false, completedAt: '2026-11-01T00:00:00.000Z' },
  'GET /api/profile': { profile: 'streamer' },
  'GET /api/species': { species: [{ id: 'fox', propId: 'fox', name: 'Fox', family: 'ground-quadruped', birth: null }], chosen: 'fox' },
  'GET /api/cli/companion': { choice: null },
  'GET /api/obs/scene': { revision: 1, state: 'unknown', scene: null, scenes: [], behaviour: 'default', mapping: {}, live: false, recording: false, energies: {}, problem: 'unreachable' },
};
const persona = {
  id: 'tovar', name: 'Tovar', displayName: 'Tovar Quillon', enabled: true, color: '#7c5cff',
  cli: { command: 'claude', args: [] },
  cooldowns: { perPersonaSeconds: 45, perChatterSeconds: 60, globalCapPerHour: 120 },
  filters: { respondToMentions: ['tovar'] },
  avatar: { tts: { enabled: true }, voice: { enabled: true } },
};
const cli = (cliId, role, label, pid) => ({ personaId: 'tovar', cliId, role, label, state: 'running', bytes: 0, pid });
const entry = (n, kind, message, detail) => ({ ts: T0 + n * 1000, kind, message, ...(detail ? { detail } : {}) });
const api = {
  ...base,
  'GET /api/health': { ok: true, version: '0.1.0', sbConnected: true, sbState: 'connected', personas: { total: 1, enabled: 1, running: 1 } },
  'GET /api/personas': [persona],
  'GET /api/personas/tovar': persona,
  'GET /api/personas/tovar/brain': { command: 'claude', label: 'Claude', transport: 'pty', args: [], voiceTerminal: { cols: 120, rows: 24 }, restartRequired: false },
  'GET /api/clis': { clis: [cli('tovar', 'main', 'Chat & alerts (main)', 4242), cli('tovar.conversation', 'conversation', 'Conversation (mic)', 4310), cli('tovar.data', 'data', 'Data Scientist', 4388)] },
  'GET /api/personas/tovar/lifecycle': {
    transcriptPath: null,
    entries: [
      entry(0, 'spawn_requested', 'start asked from the panel'),
      entry(1, 'spawn_started', 'claude started', { pid: 4242 }),
      entry(3, 'first_output', 'first output after 1.9 s'),
      entry(9, 'chat_injected', 'chat line c1 handed to the CLI'),
      entry(11, 'reply_drafted', 'reply to c1 drafted'),
    ],
  },
  'GET /api/brain/load': { v: 1, loaded: true, holding: [], seats: [], voice: 'spoke' },
  'GET /api/avatar/speaking': { speaking: false, queued: 0 },
  'GET /api/voice/control': { mode: 'on', changing: false, error: null, library: true, replies: [] },
  'GET /api/voice/output': { choice: 'here', owner: { id: 'r1', source: 'listen' }, recipients: [{ id: 'r1', source: 'listen' }], fallback: false },
  'GET /api/chat': { events: [] },
  'GET /api/replies': { events: [] },
  'GET /api/chat/hidden': { session: 's1', revision: 1, marks: [], events: [] },
};
const ws = {
  '/ws?only=obs.scene': [{ type: 'hello' }],
  '/ws/voice-control': [{ mode: 'on', changing: false, error: null, library: true, replies: [] }],
  '/ws/voice-output': [{ choice: 'here', owner: { id: 'r1', source: 'listen' }, recipients: [{ id: 'r1', source: 'listen' }], fallback: false }],
  '/api/pty/': [],
  '/ws': [{ type: 'hello', personas: [{ personaId: 'tovar', state: 'running', pid: 4242 }], warmups: [], sbState: 'connected' }],
};
const tabs = (page) => page.locator('[data-kit="tabs"] [role="tab"]').allTextContents();
const must = (ok, what) => { if (!ok) throw new Error(`personaCli scenario: ${what}`); };

export default [
  {
    // As the page first loads: the Brain's tab alone, the helpers behind one button, the mic an icon left of Start,
    // the lifecycle log open on the right.
    name: 'cli-brain-first',
    route: '/personas/tovar/cli',
    ready: '[data-kit="side-panel"]',
    expect: { kit: { tabs: 1, 'tabs-more': 1, 'side-panel': 1 } },
    api, ws,
    async steps(page) {
      await page.waitForSelector('[data-kit="tabs-more"]', { timeout: 15000 });
      must(JSON.stringify(await tabs(page)) === '["Brain"]', `the folded row shows only the Brain, found ${await tabs(page)}`);
      must(await page.locator('[data-kit="tabs-more"]').getAttribute('aria-expanded') === 'false', 'the Helpers group starts folded');
      const order = await page.evaluate(() => {
        const mic = document.querySelector('header [aria-label="Talk"] button').getBoundingClientRect();
        const start = [...document.querySelectorAll('header button')].find((b) => b.textContent.trim() === 'Start').getBoundingClientRect();
        return { micRight: Math.round(mic.right), startLeft: Math.round(start.left), sameRow: Math.abs(mic.top + mic.height / 2 - (start.top + start.height / 2)) < 12 };
      });
      must(order.sameRow && order.micRight <= order.startLeft, `the mic sits left of Start in the header: ${JSON.stringify(order)}`);
      must(await page.locator('[data-kit="side-panel"]').getAttribute('data-open') === 'true', 'the lifecycle log starts open');
      await page.waitForSelector('[data-kit="side-panel"] li', { timeout: 15000 });
    },
  },
  {
    // The Helpers group opened (Chat and Data Scientist after the Brain) and the lifecycle log folded to the right
    // edge: the terminal takes the room.
    name: 'cli-helpers-open-log-folded',
    route: '/personas/tovar/cli',
    ready: '[data-kit="side-panel"]',
    expect: { kit: { tabs: 1, 'tabs-more': 1, 'side-panel': 1 } },
    api, ws,
    async steps(page) {
      await page.waitForSelector('[data-kit="tabs-more"]', { timeout: 15000 });
      const width = () => page.evaluate(() => Math.round(document.querySelector('[data-kit="tabs"]').closest('.flex-1').getBoundingClientRect().width));
      const before = await width();
      await page.locator('[data-kit="tabs-more"]').click();
      await page.waitForFunction(() => document.querySelectorAll('[data-kit="tabs"] [role="tab"]').length === 3);
      must(JSON.stringify(await tabs(page)) === '["Brain","Chat","Data Scientist"]', `the open row is Brain, then the helpers: ${await tabs(page)}`);
      await page.locator('[data-kit="side-panel"] button[aria-label="Hide Lifecycle log"]').click();
      await page.waitForSelector('[data-kit="side-panel"][data-open="false"]');
      const after = await width();
      const strip = await page.evaluate(() => Math.round(document.querySelector('[data-kit="side-panel"]').getBoundingClientRect().width));
      console.log(JSON.stringify({ measure: 'cli-log-fold', terminalWidthBefore: before, terminalWidthAfter: after, gained: after - before, stripWidth: strip }));
      must(after - before >= 300 && strip <= 48, `folding the log gives the terminal its room: ${before} to ${after}, strip ${strip}`);
      // The page remembers both: a reload comes back as it was left.
      await page.reload();
      await page.waitForSelector('[data-kit="side-panel"][data-open="false"]', { timeout: 15000 });
      await page.waitForFunction(() => document.querySelectorAll('[data-kit="tabs"] [role="tab"]').length === 3, null, { timeout: 15000 });
    },
  },
];
