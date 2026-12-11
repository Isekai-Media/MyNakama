// The first-run walk (N1): Nakama's first run on scratch data, once as a desktop user and once as a streamer, in a
// headless page, from the logo to the app. One JSON line per walk, then exit 0 when every check passed, 1 otherwise.
//
//   node scripts/film/first-run-walk/walk.mjs --from source
//   node scripts/film/first-run-walk/walk.mjs --from payload build/desktop
//
// Each walk gets its own scratch home and free ports (never 3737, never ~/.nakama), and everything it started is
// stopped and its scratch deleted at the end; only the pictures stay. Playwright is the machine's own (as
// scripts/film/capture/capture.mjs finds it), never a project dependency.
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib/args.mjs';
import { buildUi, daemonCommand, freePort, makeScratch, scratchSettings, startDaemon, uiDistFor } from './lib/stack.mjs';
import { startPanel } from './lib/panel.mjs';
import { walkFirstRun } from './lib/firstRun.mjs';
import { exitCode, summarize } from './lib/summary.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const beside = join(dirname(process.execPath), 'node_modules', '@playwright', 'cli', 'node_modules', 'playwright');
  for (const candidate of [process.env.PLAYWRIGHT_PATH, beside, 'playwright'].filter(Boolean)) {
    try { return require(candidate); } catch { /* the next place */ }
  }
  throw new Error('Playwright was not found (never a project dependency): set PLAYWRIGHT_PATH to a node_modules/playwright of your own.');
}

async function isFolder(path) {
  try { return (await stat(path)).isDirectory(); } catch { return false; }
}

async function oneWalk({ args, browser, who, uiDist }) {
  const scratch = await makeScratch(who);
  const [port, panelPort, deadPort] = [await freePort(), await freePort(), await freePort()];
  let daemon;
  let panel;
  try {
    const command = daemonCommand({ from: args.from, root: ROOT, payload: args.payload && resolve(args.payload), scratch, uiDist });
    daemon = await startDaemon({ command, settings: scratchSettings({ port, panelPort, deadPort }), scratch });
    panel = await startPanel({ dist: uiDist, port: panelPort, daemonPort: port });
    const walked = await walkFirstRun({ browser, who, origin: panel.origin, daemonUrl: daemon.url, shots: args.shots });
    const checks = walked.notes.stoppedAt ? [{ name: 'walk reached the app', ok: false, why: walked.notes.stoppedAt }, ...walked.checks] : walked.checks;
    return { ...summarize({ ...walked, checks }), ports: { daemon: port, panel: panelPort }, notes: walked.notes };
  } catch (e) {
    return { ...summarize({ who, screens: [], checks: [{ name: 'stack started', ok: false, why: String(e?.message ?? e) }], pictures: [], pageErrors: [] }) };
  } finally {
    await panel?.stop().catch(() => undefined);
    await daemon?.stop().catch(() => undefined);
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch((e) => console.error(`scratch not removed: ${scratch} (${e.message})`));
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.from === 'payload' && !(await isFolder(resolve(args.payload)))) throw new Error(`no payload at ${args.payload}`);
  await mkdir(args.shots, { recursive: true });
  const { chromium } = loadPlaywright();

  let uiScratch = null;
  let uiDist = args.uiDist ? resolve(args.uiDist) : null;
  if (!uiDist && args.from === 'source') {
    uiScratch = await mkdtemp(join(tmpdir(), 'nakama-first-run-walk-ui-'));
    buildUi(ROOT, join(uiScratch, 'ui'));
    uiDist = uiDistFor({ from: 'source', scratch: uiScratch });
  }
  if (!uiDist) uiDist = uiDistFor({ from: 'payload', payload: resolve(args.payload) });

  const browser = await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const lines = [];
  try {
    for (const who of args.who) {
      const line = await oneWalk({ args, browser, who, uiDist });
      lines.push(line);
      console.log(JSON.stringify(line));
    }
  } finally {
    await browser.close();
    if (uiScratch) await rm(uiScratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  return exitCode(lines);
}

main().then((code) => { process.exitCode = code; }, (e) => { console.error(e?.message ?? e); process.exitCode = 1; });
