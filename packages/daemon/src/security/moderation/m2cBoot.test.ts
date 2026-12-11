/** Real index wiring on isolated data and an owned fake Streamer.bot. No platform or DoAction.
 *  It boots the BUILT daemon, so it runs only on a current build of the daemon and of `@nakama/contracts`; without
 *  one it skips and its title says why and how to build (`m2cBootBuild.ts`), so a stale build is never read as a
 *  daemon that is not healthy. */
import { expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { WebSocketServer } from 'ws';
import { bootBuildProblem } from './m2cBootBuild.js';
import { derivePanelToken, PANEL_HEADER } from '../../server/panelProof.js';

const DAEMON_DIR = fileURLToPath(new URL('../../..', import.meta.url));
/** The contracts package the daemon's build resolves: its own `node_modules` link, else the sibling package. */
const linked = join(DAEMON_DIR, 'node_modules', '@nakama', 'contracts');
const CONTRACTS_DIR = existsSync(linked) ? realpathSync(linked) : join(DAEMON_DIR, '..', 'contracts');
const BUILD_PROBLEM = bootBuildProblem(DAEMON_DIR, CONTRACTS_DIR);
const TITLE = 'real boot reads GetActions, forwards login provenance, counts probes and knows audit failure before any click';

it.skipIf(BUILD_PROBLEM !== null)(BUILD_PROBLEM ? `${TITLE} (skipped: ${BUILD_PROBLEM})` : TITLE, async () => {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const root = mkdtempSync(join(tmpdir(), 'm2c-boot-'));
  const data = join(root, 'data'); const library = join(root, 'library');
  for (const dir of [data, library]) mkdirSync(dir);
  writeFileSync(join(data, 'logs'), 'occupied');
  const fake = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>(resolve => fake.once('listening', resolve));
  const fakePort = (fake.address() as { port: number }).port;
  const requests: string[] = [];
  fake.on('connection', socket => {
    socket.send(JSON.stringify({ request: 'Hello', info: { name: 'owned-fixture', version: '1.0.7' } }));
    socket.on('message', bytes => {
      const frame = JSON.parse(String(bytes)); requests.push(frame.request);
      if (frame.request === 'Subscribe') {
        socket.send(JSON.stringify({ id: frame.id, status: 'ok' }));
        socket.send(JSON.stringify({ event: { source: 'Twitch', type: 'ChatMessage' }, data: {
          message: { msgId: '00000000-0000-4000-8000-000000000001', message: 'delete system32', user: { login: 'Exact_Login', id: 'fixture' } },
        } }));
      } else if (frame.request === 'GetActions') {
        socket.send(JSON.stringify({ id: frame.id, status: 'ok', actions: [
          { name: 'Nakama Kick Timeout', enabled: true }, { name: 'Nakama Twitch Ban', enabled: false },
          { name: 'private-fixture-action', enabled: true },
        ] }));
      } else socket.send(JSON.stringify({ id: frame.id, status: 'error' }));
    });
  });
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ host: '127.0.0.1', port, profile: 'streamer',
    streamerBot: { url: `ws://127.0.0.1:${fakePort}/`, password: '' } }));
  const secret = randomBytes(32).toString('hex');
  // The window's proof, as the shell derives it from this launch's secret: a write without it is refused `panel_only`
  // before moderation ever reads it (`server/panelProof.ts`).
  const panel = { [PANEL_HEADER]: derivePanelToken(Buffer.from(secret, 'hex')) };
  const child = spawn(process.execPath, ['dist/index.js'], {
    cwd: DAEMON_DIR, windowsHide: true,
    env: { ...process.env, NODE_ENV: 'production', NODE_OPTIONS: '', NODE_PATH: '', NAKAMA_DATA_DIR: data,
      NAKAMA_LIBRARY: library, NAKAMA_LOG_FILE: 'off', NAKAMA_MODERATION_SECRET: secret },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const outputs: string[] = [];
  child.stdout.on('data', bytes => outputs.push(String(bytes)));
  child.stderr.on('data', bytes => outputs.push(String(bytes)));
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
  const base = `http://127.0.0.1:${port}`;
  const request = (path: string, init?: RequestInit) => fetch(base + path, { ...init, signal: AbortSignal.timeout(1500) });
  try {
    const deadline = Date.now() + 15_000;
    let healthy = false;
    while (Date.now() < deadline && child.exitCode === null) {
      try { healthy = (await request('/api/health')).ok && requests.includes('Subscribe'); } catch { /* boot */ }
      if (healthy) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    expect(healthy).toBe(true);
    const before = await (await request('/api/moderation/status')).json();
    expect(before).toEqual({ enabled: true, auditDown: true, unprovenAttempts: 0, known: true,
      available: { twitch: [], kick: ['timeout'], youtube: [] } });
    const chat = await (await request('/api/chat')).json();
    expect(chat.events).toEqual(expect.arrayContaining([expect.objectContaining({ username: 'exact_login', realLogin: true })]));
    await request('/api/moderation/action', { method: 'POST', headers: { 'content-type': 'application/json', ...panel }, body: '{}' });
    const after = await (await request('/api/moderation/status')).json();
    expect(after.unprovenAttempts).toBe(1);
    expect(JSON.stringify(after)).not.toContain('private-fixture-action');
    expect(requests.filter(value => value === 'GetActions')).toHaveLength(1);
    expect(requests).not.toContain('DoAction');
    expect(outputs.some(text => text.includes(secret))).toBe(false);
  } finally {
    try { await request('/api/shutdown', { method: 'POST', headers: { 'content-type': 'application/json', ...panel }, body: '{}' }); } catch { /* failed boot */ }
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 2000))]);
    if (child.exitCode === null) { child.kill(); await exited; }
    for (const socket of fake.clients) socket.terminate();
    await new Promise<void>(resolve => fake.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }
}, 30_000);
