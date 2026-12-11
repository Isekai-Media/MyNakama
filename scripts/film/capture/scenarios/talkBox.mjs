// The talk box's states for scripts/film/capture/capture.mjs: open with the switches read from
// the daemon, a reply as plain text, no brain with its one-click fix, and the attached-daemon box that cannot send.
// The box lives in its own Tauri window, so each scenario stands in for the shell: a fake `__TAURI_INTERNALS__`
// answers the five talk commands (and refuses `panel_token`, as the window's capability does), then the page reloads.

const persona = { id: 'ember', name: 'Ember', displayName: 'Ember', enabled: true, cli: { command: 'claude', args: [] },
  avatar: { enabled: true, voice: { enabled: true, voiceId: 'alba' } } };
const settings = (over = {}) => ({
  settings: { profile: 'desktop', conversation: { wake: { on: true, words: ['ember'] } }, companion: { quietHours: { enabled: false } }, ...over },
  botUsernames: { configured: [], learned: [] }, sbState: 'disconnected',
});
const api = (over = {}) => ({
  'GET /api/settings': settings(),
  'GET /api/personas': [persona],
  'GET /api/voice/mic': { on: false, seq: 0 },
  'GET /api/onboarding': { needed: false, completedAt: '2026-12-01T00:00:00.000Z', arrival: null, brain: 'ready' },
  ...over,
});

/** The shell, faked in the page: `can` is talk_can_send's answer, `reply` what talk_send returns. */
function shell(page, { can = true, reply = { kind: 'reply', text: 'Hi! I was just watching the clouds.' } } = {}) {
  return async () => {
    await page.addInitScript(({ can, reply }) => {
      let next = 1;
      // The shell tells every page its start on load (src-tauri/src/splash.rs); the box's window included.
      window.__nakamaShellStart = { state: 'ready', reason: null, elapsedMs: 0 };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'nakama-talk' }, currentWebview: { windowLabel: 'nakama-talk', label: 'nakama-talk' } },
        transformCallback: () => next++,
        invoke: async (cmd, args) => {
          if (cmd === 'daemon_url') return window.location.origin;
          if (cmd === 'panel_token') throw new Error('panel_token not allowed for this window');
          if (cmd === 'talk_can_send') return can;
          if (cmd === 'talk_send') return reply;
          if (cmd === 'talk_toggle') return { kind: 'done', on: args.on };
          if (cmd === 'plugin:event|listen') return next++;
          return null;
        },
      };
    }, { can, reply });
    page.on('pageerror', (e) => console.error('talkBox page error:', String(e)));
    page.on('console', (m) => { if (m.type() === 'error') console.error('talkBox console:', m.text()); });
    await page.reload();
    await page.waitForSelector('[data-talk-box]');
  };
}

const box = (name, apiOver, steps) => ({ name, route: '/presenter/talk', ready: '[data-talk-box]', api: api(apiOver), ws: {}, steps });

export default [
  box('talk-open', {}, (page) => shell(page)()),
  box('talk-reply', {}, async (page) => {
    await shell(page, { reply: { kind: 'reply', text: 'Sure. <img src=x onerror=alert(1)> and [this link](https://example.com) stay words.' } })();
    await page.fill('[data-talk-box] input', 'Say something with a link');
    await page.press('[data-talk-box] input', 'Enter');
    await page.waitForSelector('[data-talk-reply]');
  }),
  box('talk-toggles-on', {
    'GET /api/settings': settings({ conversation: { wake: { on: false } }, companion: { quietHours: { enabled: true } } }),
    'GET /api/voice/mic': { on: true, seq: 3 },
  }, (page) => shell(page)()),
  box('talk-busy', {}, async (page) => {
    await shell(page, { reply: { kind: 'busy' } })();
    await page.fill('[data-talk-box] input', 'Are you there?');
    await page.press('[data-talk-box] input', 'Enter');
    await page.waitForSelector('[data-talk-line]');
  }),
  box('talk-no-brain', { 'GET /api/onboarding': { needed: false, completedAt: '2026-12-01T00:00:00.000Z', arrival: null, brain: 'none' } },
    async (page) => { await shell(page)(); await page.waitForSelector('[data-talk-no-brain]'); }),
  box('talk-no-token', {}, async (page) => { await shell(page, { can: false })(); await page.waitForSelector('[data-talk-cannot-send]'); }),
];
