import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, rm, readFile, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { once } from 'node:events';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const sourcePayload = resolve(process.argv[2] ?? join(root, 'build/desktop'));
const scratch = await mkdtemp(join(tmpdir(), 'nakama-bundle-'));
const payload = join(scratch, 'payload');
const reservation = createServer();
reservation.listen(0, '127.0.0.1');
await once(reservation, 'listening');
const port = reservation.address().port;
await new Promise(resolve => reservation.close(resolve));
const url = `http://127.0.0.1:${port}`;
await writeFile(join(scratch, 'settings.json'), JSON.stringify({ host: '127.0.0.1', port, streamerBot: { url: 'ws://127.0.0.1:1/', sendAsBot: false } }));
let child;
let logs = '';
try {
  // Detach from the checkout so a missing package cannot resolve through the
  // developer's node_modules and accidentally make an incomplete bundle pass.
  await cp(sourcePayload, payload, { recursive: true });
  const manifest = JSON.parse(await readFile(join(payload, 'bundle-manifest.json'), 'utf8'));
  assert.equal(manifest.nativeAddons.length, 3);
  // Exercise every shipped addon with the shipped runtime, without a system Node.
  execFileSync(join(payload, 'node.exe'), ['-e', `for(const p of ${JSON.stringify(manifest.nativeAddons)}) require('./'+p)`], { cwd: payload, windowsHide: true });
  const ptyProbe = `const p=require('./node_modules/node-pty').spawn(process.execPath,['-e','process.stdout.write("bundled-pty-ok")'],{cwd:process.cwd(),env:process.env});let text='';p.onData(d=>text+=d);p.onExit(()=>process.exit(text.includes('bundled-pty-ok')?0:1));`;
  execFileSync(join(payload, 'node.exe'), ['-e', ptyProbe], { cwd: payload, windowsHide: true, timeout: 10000 });
  const env = { ...process.env, NODE_ENV: 'production', NAKAMA_DATA_DIR: scratch, NAKAMA_LIBRARY: join(payload, 'library') };
  delete env.NODE_PATH;
  delete env.NODE_OPTIONS;
  child = spawn(join(payload, 'node.exe'), [join(payload, 'desktop-daemon.mjs')], { cwd: scratch, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdout.on('data', data => { logs += data; });
  child.stderr.on('data', data => { logs += data; });
  const deadline = Date.now() + 20_000;
  let health;
  while (Date.now() < deadline && child.exitCode === null) {
    try { health = await (await fetch(`${url}/api/health`)).json(); if (health.ok) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(health?.ok, true, logs);
  assert.equal(health.personas.running, 0);
  for (const route of ['/overlay/avatar', '/overlay/chat', '/overlay/chat/settings']) {
    const response = await fetch(url + route);
    assert.equal(response.status, 200, route);
    assert.match(await response.text(), /<html/);
  }
  assert.equal((await fetch(`${url}/api/health`, { headers: { Origin: 'https://hostile.invalid' } })).status, 403);
  const exited = once(child, 'exit');
  child.stdin.end('shutdown\n');
  await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error('shutdown timeout')), 5000).unref())]);
  assert.equal(child.exitCode, 0);
  child = spawn(join(payload, 'node.exe'), [join(payload, 'desktop-daemon.mjs')], { cwd: scratch, env, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
  const earlyExit = once(child, 'exit');
  child.stdin.end();
  await Promise.race([earlyExit, new Promise((_, reject) => setTimeout(() => reject(new Error('parent EOF timeout')), 6000).unref())]);
  assert.equal(child.exitCode, 0);
  console.log('Bundle smoke: 12 checks passed (3 native loads, PTY subprocess, health, zero CLIs, 3 overlays, hostile origin, clean shutdown, startup parent EOF)');
} finally {
  if (child && child.exitCode === null) { child.kill(); await once(child, 'exit'); }
  await rm(scratch, { recursive: true, force: true });
}
