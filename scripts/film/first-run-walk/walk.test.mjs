// node --test scripts/film/first-run-walk/walk.test.mjs
// The first-run walk's pure parts: its arguments, the daemon command and environment it builds for each source, the
// scratch settings, the screens each walk expects in order, and the summary's pass and fail. No daemon, no browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parseArgs, USAGE } from './lib/args.mjs';
import { daemonCommand, scratchSettings, uiDistFor, USER_DAEMON_PORT } from './lib/stack.mjs';
import { brainToPick, expectedPersonaSteps, expectedScreens, summarize, exitCode, screensInOrder } from './lib/summary.mjs';

const ROOT = join('C:', 'repo');
const SCRATCH = join('C:', 'tmp', 'walk-1');
const PAYLOAD = join('C:', 'build', 'desktop');

test('args: --from source walks both, desktop then streamer, pictures in the N1 folder', () => {
  const a = parseArgs(['--from', 'source'], { tmp: 'C:/T' });
  assert.equal(a.from, 'source');
  assert.equal(a.payload, null);
  assert.deepEqual(a.who, ['desktop', 'streamer']);
  assert.equal(a.shots, join('C:/T', 'nakama-overnight-shots', 'N1'));
});

test('args: --from payload needs its folder', () => {
  assert.throws(() => parseArgs(['--from', 'payload']), /payload <dir>/);
  const a = parseArgs(['--from', 'payload', 'D:/pay', '--shots', 'D:/shots'], { tmp: 'C:/T' });
  assert.equal(a.from, 'payload');
  assert.equal(a.payload, 'D:/pay');
  assert.equal(a.shots, 'D:/shots');
});

test('args: an unknown source, an unknown flag and a missing --from are refused with the usage', () => {
  assert.throws(() => parseArgs(['--from', 'cloud']), /source.*payload/);
  assert.throws(() => parseArgs(['--from', 'source', '--port', '3737']), /unknown argument --port/);
  assert.throws(() => parseArgs([]), /--from/);
  assert.match(USAGE, /--from source/);
  assert.match(USAGE, /--from payload <dir>/);
});

test('args: --who walks one profile only; a wrong one is refused', () => {
  assert.deepEqual(parseArgs(['--from', 'source', '--who', 'streamer']).who, ['streamer']);
  assert.throws(() => parseArgs(['--from', 'source', '--who', 'gamer']), /desktop or streamer/);
});

test('payload command: the shipped node.exe runs desktop-daemon.mjs from the payload, cwd the scratch home', () => {
  const c = daemonCommand({ from: 'payload', root: ROOT, payload: PAYLOAD, scratch: SCRATCH, base: { PATH: 'p', NODE_PATH: 'x', NODE_OPTIONS: '--inspect', VOICEGEN_HOME: 'v', NAKAMA_UI_DIST: 'stale' } });
  assert.equal(c.file, join(PAYLOAD, 'node.exe'));
  assert.deepEqual(c.args, [join(PAYLOAD, 'desktop-daemon.mjs')]);
  assert.equal(c.cwd, join(SCRATCH, 'data'));
  assert.equal(c.env.NODE_ENV, 'production');
  assert.equal(c.env.NAKAMA_DATA_DIR, join(SCRATCH, 'data'));
  assert.equal(c.env.NAKAMA_LIBRARY, join(PAYLOAD, 'library'));
  assert.equal(c.env.PATH, 'p');
  // Never resolved through the developer's modules, never a debugger, never the machine's voice library.
  assert.equal('NODE_PATH' in c.env, false);
  assert.equal('NODE_OPTIONS' in c.env, false);
  assert.equal('VOICEGEN_HOME' in c.env, false);
  assert.equal('NAKAMA_UI_DIST' in c.env, false); // the payload serves its own packages/ui/dist
  assert.equal(c.env.VOICE_LIBRARY_ROOT, join(SCRATCH, 'no-voice-library'));
});

test('source command: the daemon from source under tsx, through the film stack child, from packages/daemon', () => {
  const c = daemonCommand({ from: 'source', root: ROOT, scratch: SCRATCH, base: {}, node: 'node.exe', uiDist: join(SCRATCH, 'ui') });
  assert.equal(c.file, 'node.exe');
  assert.deepEqual(c.args, ['--conditions', 'nakama-source', '--import', 'tsx', join(ROOT, 'scripts', 'film', 'lib', 'daemonChild.mjs')]);
  assert.equal(c.cwd, join(ROOT, 'packages', 'daemon'));
  assert.match(c.env.FILM_DAEMON_ENTRY, /^file:.*packages\/daemon\/src\/index\.ts$/);
  assert.equal(c.env.NAKAMA_LIBRARY, join(ROOT, 'library'));
  assert.equal(c.env.NAKAMA_DATA_DIR, join(SCRATCH, 'data'));
  // The overlay pages (the stage preview in the streamer setup) come from the walk's own ui build, not a repo dist.
  assert.equal(c.env.NAKAMA_UI_DIST, join(SCRATCH, 'ui'));
});

test('ui: payload serves its own packages/ui/dist; source serves the scratch build', () => {
  assert.equal(uiDistFor({ from: 'payload', payload: PAYLOAD, scratch: SCRATCH }), join(PAYLOAD, 'packages', 'ui', 'dist'));
  assert.equal(uiDistFor({ from: 'source', scratch: SCRATCH }), join(SCRATCH, 'ui'));
});

test('scratch settings: its own ports, the panel named, dead OBS and Streamer.bot ports, never 3737', () => {
  const s = scratchSettings({ port: 50001, panelPort: 50002, deadPort: 50003 });
  assert.equal(s.port, 50001);
  assert.equal(s.panelPort, 50002);
  assert.equal(s.obs.port, 50003);
  assert.equal(s.streamerBot.url, 'ws://127.0.0.1:50003/');
  // A fresh install, as the daemon seeds one: no profile yet and a first run started (else a legacy streamer).
  assert.equal(s.profile, null);
  assert.match(s.onboarding.startedAt, /^\d{4}-\d\d-\d\dT/);
  assert.throws(() => scratchSettings({ port: USER_DAEMON_PORT, panelPort: 1, deadPort: 2 }), /3737/);
  assert.throws(() => scratchSettings({ port: 1, panelPort: USER_DAEMON_PORT, deadPort: 2 }), /3737/);
});

test('screens: the final order, the streamer setup only for a streamer', () => {
  assert.deepEqual(expectedScreens('desktop'), ['intro', 'name', 'streamer', 'brain', 'voice', 'companion', 'persona', 'meet', 'app']);
  assert.deepEqual(expectedScreens('streamer'), ['intro', 'name', 'streamer', 'setup-stage', 'setup-obs', 'setup-chat', 'brain', 'voice', 'companion', 'persona', 'meet', 'app']);
  assert.equal(screensInOrder('desktop', expectedScreens('desktop')), null);
  assert.match(screensInOrder('desktop', ['intro', 'name', 'brain']), /expected streamer after name, saw brain/);
  assert.match(screensInOrder('streamer', expectedScreens('desktop')), /expected setup-stage/);
});

test('summary: every check passed is exit 0; one failed is exit 1, named', () => {
  const green = summarize({ who: 'desktop', screens: expectedScreens('desktop'), checks: [{ name: 'name stored', ok: true }], pictures: ['a.png'], pageErrors: [] });
  assert.equal(green.ok, true);
  assert.deepEqual(green.passed, ['screens in order', 'name stored', 'no page error']);
  assert.deepEqual(green.failed, []);
  assert.equal(exitCode([green]), 0);

  const red = summarize({ who: 'streamer', screens: ['intro'], checks: [{ name: 'companion chosen', ok: false, why: 'none installed' }], pictures: [], pageErrors: ['TypeError: x'] });
  assert.equal(red.ok, false);
  assert.deepEqual(red.failed.map((f) => f.split(':')[0]), ['screens in order', 'companion chosen', 'no page error']);
  assert.match(red.failed[1], /none installed/);
  assert.deepEqual(red.pageErrors, ['TypeError: x']);
  assert.equal(exitCode([green, red]), 1);
  assert.equal(exitCode([]), 1); // a run that walked nothing proved nothing
});

test('summary: the line a caller reads is one JSON object with the named fields', () => {
  const line = summarize({ who: 'desktop', screens: [], checks: [], pictures: ['x.png'], pageErrors: [] });
  assert.deepEqual(Object.keys(line), ['who', 'ok', 'screens', 'passed', 'failed', 'pictures', 'pageErrors']);
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(line)));
});

test('persona steps: a brain chosen in the first run leaves Agent out (the brain is asked once); none chosen keeps it', () => {
  // The scratch voice library is empty, as on a new PC, so Voice is left out of both.
  assert.deepEqual(expectedPersonaSteps({ brainChosen: true }), ['General', 'Preferred companion', 'Memory', 'Confirm']);
  assert.deepEqual(expectedPersonaSteps({ brainChosen: false }), ['General', 'Agent', 'Preferred companion', 'Memory', 'Confirm']);
});

test('brain pick: the desktop walk takes the first brain found, the streamer walk continues without one', () => {
  assert.equal(brainToPick('desktop', ['claude', 'codex']), 'claude');
  assert.equal(brainToPick('desktop', []), null);
  assert.equal(brainToPick('streamer', ['claude']), null);
});
