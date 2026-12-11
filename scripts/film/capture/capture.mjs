// Prove a screen without a daemon (docs/ui/CHANGE_WORKFLOW.md, step 5): serve a built ui, answer the daemon's HTTP and
// WebSocket calls from a scenario file, open the screen in headless Chromium, and write a full-page picture per
// size and theme plus one line of measurements each. Nothing here touches a running Nakama: the server binds to
// 127.0.0.1 on a free port and every daemon answer comes from the scenario.
//
//   pnpm --filter @nakama/ui exec vite build --outDir <dist>
//   node scripts/film/capture/capture.mjs --dist <dist> --scenario scripts/film/capture/scenarios/overview.mjs --out <dir>
//        [--only <scenario name>] [--sizes 1920x1080,390x844] [--themes dark]
//
// A scenario file's default export is a list of
//   { name, route, api: { 'GET /api/health': body | { status, body } }, ws: { '/ws': [event...], ... },
//     expect?: { kit: { 'action-banner': 1, 'power-control': 0 } }, steps?(page) }
// `ws` keys are matched against the socket's path and query, longest key first; each socket is sent its events in
// order when it opens. An API path the scenario does not name answers 404, as an absent daemon route would.
// `expect.kit` counts kit components on the page by their `data-kit` name; a count that differs fails the run.
//
// Exit code: 0 when every capture had no script error, nothing wider than the window, no missing picture, the
// asked theme, and the expected counts; 1 otherwise, with each failure named.
//
// Playwright is the machine's own copy (never a project dependency): PLAYWRIGHT_PATH, else the copy beside the
// Playwright CLI in this Node's install folder, else `playwright` if it resolves. With none, it exits 2 saying how to
// supply one (docs/ui/CHANGE_WORKFLOW.md, step 5).
//
// The browser has a fake microphone (Chromium's fake media device, permission granted), so a scenario can turn a mic
// on from the page; it never reaches a real device.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, word, i, all) => (word.startsWith('--') ? [...pairs, [word.slice(2), all[i + 1]]] : pairs), []),
);
for (const need of ['dist', 'scenario', 'out']) {
  if (!args[need]) {
    console.error(`capture: --${need} is required (see the header of this file)`);
    process.exit(2);
  }
}
const dist = resolve(args.dist);
const out = resolve(args.out);
const sizes = (args.sizes ?? '1920x1080,390x844').split(',').map((s) => s.split('x').map(Number));
const themes = (args.themes ?? 'dark').split(',');
const failures = [];

/** The one sentence a contributor without Playwright reads (the same words as docs/ui/CHANGE_WORKFLOW.md). */
const NO_PLAYWRIGHT = "capture: Playwright was not found, and it is never a project dependency. Install it in a folder of your own outside this repo (npm install playwright, then npx playwright install chromium), then set PLAYWRIGHT_PATH to that folder's node_modules/playwright, or add that node_modules folder to NODE_PATH so `playwright` resolves.";

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const beside = join(dirname(process.execPath), 'node_modules', '@playwright', 'cli', 'node_modules', 'playwright');
  for (const candidate of [process.env.PLAYWRIGHT_PATH, beside, 'playwright'].filter(Boolean)) {
    try {
      return require(candidate);
    } catch {
      /* try the next place */
    }
  }
  console.error(NO_PLAYWRIGHT);
  process.exit(2);
}

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.map': 'application/json', '.woff2': 'font/woff2',
};

/** The built ui with the scenario's daemon answers in front of it. */
function serve(scenario) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) {
      const hit = scenario.api?.[`${req.method} ${url.pathname}`];
      const answer = hit === undefined ? { status: 404, body: { error: 'not in this scenario' } } : hit && hit.status ? hit : { status: 200, body: hit };
      res.writeHead(answer.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer.body));
      return;
    }
    const file = join(dist, decodeURIComponent(url.pathname));
    const real = file.startsWith(dist) && existsSync(file) && statSync(file).isFile() ? file : join(dist, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(real)] ?? 'application/octet-stream' });
    res.end(readFileSync(real));
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}

async function capture(browser, scenario) {
  const server = await serve(scenario);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const wsKeys = Object.keys(scenario.ws ?? {}).sort((a, b) => b.length - a.length);
  try {
    for (const theme of themes) {
      for (const [width, height] of sizes) {
        const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', permissions: ['microphone'] });
        // Every frame runs this, the studio's sandboxed stage preview too, where storage refuses: that frame keeps
        // the default rather than counting the refusal as the page's error.
        await context.addInitScript((id) => { try { localStorage.setItem('nakama-theme', id); } catch { /* sandboxed frame */ } }, theme);
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.routeWebSocket(/.*/, (ws) => {
          const { pathname, search } = new URL(ws.url());
          const key = wsKeys.find((k) => `${pathname}${search}`.startsWith(k));
          for (const event of key ? scenario.ws[key] : []) ws.send(JSON.stringify(event));
        });
        await page.goto(`${origin}${scenario.route ?? '/'}`);
        await page.waitForSelector(scenario.ready ?? '[data-kit="page"]', { timeout: 15000 });
        await scenario.steps?.(page);
        // The page settles: its first reads land, every picture is decoded.
        await page.waitForTimeout(1200);
        await page.evaluate(() => Promise.all([...document.images].map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; })))));
        const facts = await page.evaluate(() => {
          const scroller = document.querySelector('main') ?? document.documentElement;
          const kit = {};
          for (const el of document.querySelectorAll('[data-kit]')) kit[el.dataset.kit] = (kit[el.dataset.kit] ?? 0) + 1;
          return {
            theme: document.documentElement.dataset.theme,
            overflowX: Math.max(document.documentElement.scrollWidth - window.innerWidth, scroller.scrollWidth - scroller.clientWidth),
            brokenImages: [...document.images].filter((img) => !img.naturalWidth).length,
            kit,
          };
        });
        const file = join(out, `${scenario.name}-${width}x${height}-${theme}.png`);
        // The app's own frame scrolls inside <main>, so the picture is taken with the window as tall as the content.
        const tall = await page.evaluate(() => {
          const main = document.querySelector('main');
          const nav = document.querySelector('[data-kit="nav-rail"]');
          const stacked = nav && main && nav.getBoundingClientRect().bottom <= main.getBoundingClientRect().top + 1;
          return Math.ceil((main ? main.scrollHeight : document.documentElement.scrollHeight) + (stacked ? nav.getBoundingClientRect().height : 0));
        });
        await page.setViewportSize({ width, height: Math.max(height, tall) });
        await page.waitForTimeout(150);
        await page.screenshot({ path: file });
        console.log(JSON.stringify({ scenario: scenario.name, size: `${width}x${height}`, pageErrors: errors.length, ...facts, file }));
        if (errors.length) console.log(errors.join('\n'));
        // The pass conditions, the same for every screen: no script error, nothing wider than the window, no
        // missing picture, and the scenario's own counts of kit components (`expect.kit`, 0 for "must not show").
        const where = `${scenario.name} ${width}x${height} ${theme}`;
        if (errors.length) failures.push(`${where}: ${errors.length} page error(s)`);
        if (facts.overflowX > 0) failures.push(`${where}: content is ${facts.overflowX}px wider than the window`);
        if (facts.brokenImages > 0) failures.push(`${where}: ${facts.brokenImages} picture(s) did not load`);
        if (facts.theme !== theme) failures.push(`${where}: the page shows theme "${facts.theme}"`);
        for (const [kit, count] of Object.entries(scenario.expect?.kit ?? {})) {
          if ((facts.kit[kit] ?? 0) !== count) failures.push(`${where}: expected ${count} ${kit}, found ${facts.kit[kit] ?? 0}`);
        }
        await context.close();
      }
    }
  } finally {
    await new Promise((done) => server.close(done));
  }
}

const scenarios = (await import(pathToFileURL(resolve(args.scenario)).href)).default.filter((s) => !args.only || s.name === args.only);
if (scenarios.length === 0) {
  console.error('capture: no scenario matched');
  process.exit(2);
}
mkdirSync(out, { recursive: true });
const { chromium } = loadPlaywright();
const browser = await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
try {
  for (const scenario of scenarios) await capture(browser, scenario);
} finally {
  await browser.close();
}
if (failures.length) {
  console.error(`\ncapture: ${failures.length} failure(s)\n${failures.join('\n')}`);
  process.exit(1);
}
console.log(`capture: pass (${scenarios.length} scenario(s), ${sizes.length} size(s), ${themes.length} theme(s)); pictures in ${out}`);
