/**
 * Security's pins on M2b (07613e0). Copy unchanged to
 *   packages/daemon/src/security/moderation/m2bReview.test.ts
 * Run: <junction>/packages/daemon/node_modules/.bin/vitest run --no-cache src/security/moderation/m2bReview.test.ts
 *
 * Expected on 07613e0: ONE red ("audit down is known before the first click"), the rest green and worth keeping.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { WebSocket } from 'ws';
import { EventBus } from '../../core/eventBus.js';
import { defaultSettings } from '../../settings/defaults.js';
import { wsRoutes, type WsDeps } from '../../server/ws.js';
import { createModerationAuditFile, createModerationLogSink } from './logSink.js';
import { createModerationGate, signModeration } from './gate.js';

const root = new URL('../../../../../', import.meta.url); // repo root
const daemonSrc = new URL('../../', import.meta.url);
const text = (path: string) => readFileSync(new URL(path, root), 'utf8');
const scratch = () => {
  const dir = join(tmpdir(), 'nakama-sec-m2b', randomUUID());
  mkdirSync(dir, { recursive: true });
  return dir;
};
afterEach(() => vi.restoreAllMocks());

const secret = new Uint8Array(32).fill(7);
const ban = { action: 'ban', platform: 'twitch', targetName: 'spambot9', targetId: '1001', confirmed: true };
const sinkOver = (dataDir: string) => {
  const logger = { info: vi.fn(), warn: vi.fn() };
  const sink = createModerationLogSink({ logger, bus: { publish: vi.fn() }, audit: createModerationAuditFile({ NAKAMA_DATA_DIR: dataDir }) });
  return { sink, logger };
};

describe('F2: a broken audit folder is known before the first ban, not after it', () => {
  it('audit down is known before the first click (RED on 07613e0: the first ban runs unrecorded while status says false)', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const data = scratch();
    writeFileSync(join(data, 'logs'), 'occupied'); // a file where the logs folder must be: mkdir fails
    const { sink } = sinkOver(data);
    const execute = vi.fn(async () => ({ ok: true }));
    const gate = createModerationGate({ secret, execute, log: sink.write, auditDown: sink.auditDown });
    // Nothing has been clicked yet. The desk reads this to show "audit off: bans are not recorded" BEFORE a ban is offered.
    expect(gate.status()).toEqual({ enabled: true, auditDown: true });
  });

  it('a healthy audit folder stays up before and after a click (green guard against a probe that over-fires)', async () => {
    const { sink } = sinkOver(scratch());
    const gate = createModerationGate({ secret, execute: async () => ({ ok: true }), log: sink.write, auditDown: sink.auditDown });
    expect(gate.status().auditDown).toBe(false);
    await gate.handle({ request: ban, proof: signModeration(secret, ban, { nonce: 'n1', expiresAt: Date.now() + 5000 }) });
    expect(gate.status().auditDown).toBe(false);
  });
});

describe('item 2: the only publisher of moderation targets is the click path, and /ws filters every spelling', () => {
  const walk = (dir: URL): string[] =>
    readdirSync(dir).flatMap(name => {
      const child = new URL(name + (statSync(new URL(name, dir)).isDirectory() ? '/' : ''), dir);
      return name === 'node_modules' ? [] : statSync(child).isDirectory() ? walk(child) : [child.pathname];
    });

  it('only logSink.ts publishes moderation.action (green, keep: a second publisher would reach the OBS page)', () => {
    const files = walk(daemonSrc).filter(f => /\.tsx?$/.test(f) && !/\.test\.ts$/.test(f));
    const publishers = files.filter(f => /publish\(\s*\{\s*type:\s*'moderation\.action'/.test(readFileSync(f.replace(/^\/(\w:)/, '$1'), 'utf8')));
    expect(publishers.map(f => relative(daemonSrc.pathname, f).replaceAll('\\', '/'))).toEqual(['security/moderation/logSink.ts']);
  });

  it('only the exact opt-in "1" receives targets; repeated, empty, truthy-word and padded spellings do not (green, keep)', async () => {
    const bus = new EventBus();
    const app = Fastify();
    await app.register(websocket);
    await wsRoutes(app, { bus, settings: { get: defaultSettings }, manager: { snapshot: () => ({}) }, sbConnected: () => false, sbState: () => 'disconnected' } as unknown as WsDeps, 'test');
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const suffixes = ['/ws?moderation=1&moderation=0', '/ws?moderation=', '/ws?moderation=true', '/ws?moderation=%201', '/ws?Moderation=1', '/ws?moderation[]=1'];
    const sockets: WebSocket[] = [];
    try {
      const seen: string[][] = [];
      for (const suffix of suffixes) {
        const ws = new WebSocket(address.replace('http:', 'ws:') + suffix);
        sockets.push(ws);
        const got: string[] = [];
        seen.push(got);
        await new Promise<void>((resolve, reject) => {
          ws.on('error', reject);
          ws.on('message', d => { got.push(d.toString()); if (JSON.parse(d.toString()).type === 'hello') resolve(); });
        });
      }
      const barrier = Promise.all(sockets.map(ws => new Promise<void>(resolve => ws.on('message', d => { if (JSON.parse(d.toString()).type === 'sb.connection') resolve(); }))));
      bus.publish({ type: 'moderation.action', entry: { at: 1, actor: 'shell-signed', action: 'ban', platform: 'twitch', targetId: 'sec-id-fixture', targetName: 'sec-name-fixture', outcome: 'executed', result: 'queued' } });
      bus.publish({ type: 'sb.connection', state: 'disconnected' });
      await barrier;
      seen.forEach((got, i) => {
        const all = got.join('\n');
        expect([suffixes[i], all.includes('sec-name-fixture') || all.includes('sec-id-fixture') || all.includes('moderation.action')]).toEqual([suffixes[i], false]);
      });
    } finally { sockets.forEach(ws => ws.terminate()); await app.close(); }
  }, 10000);
});

describe('item 4: the secret has one way out of the shell (green, keep: regression guards on the Rust source)', () => {
  const signer = () => text('src-tauri/src/moderation_signer.rs');
  const production = (source: string) => source.split('#[cfg(test)]')[0]!;

  it('the signer file has no print, debug, Debug-format or Clone/Debug derive on the key holder', () => {
    const source = production(signer());
    for (const banned of [/\bprintln!/, /\beprintln!/, /\bdbg!/, /\bformat!\(\s*"[^"]*\{[^}]*\?\}/, /\bwrite!\(/, /\bwriteln!\(/, /derive\([^)]*(Debug|Clone|Serialize)[^)]*\)\]\s*pub struct ModerationSigner/])
      expect([String(banned), banned.test(source)]).toEqual([String(banned), false]);
    expect(source).not.toMatch(/derive\([^)]*\)\]\s*pub struct ModerationSigner/); // no derive at all on the holder
  });

  it('the env name appears only in the signer, and nothing sets it on the parent process', () => {
    const dir = new URL('src-tauri/src/', root);
    for (const name of readdirSync(dir).filter(n => n.endsWith('.rs') && !n.endsWith('_tests.rs'))) {
      const source = readFileSync(new URL(name, dir), 'utf8');
      if (name !== 'moderation_signer.rs')
        expect([name, source.includes('NAKAMA_MODERATION_SECRET')]).toEqual([name, false]);
      const code = source.split('#[cfg(test)]')[0]!.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
      expect([name, /env::set_var|set_var\(/.test(code)]).toEqual([name, false]);
    }
  });

  it('the handoff is called from command() only, and command() is the only Command the daemon is spawned from', () => {
    // The shipped code only: a test module's stand-in daemon (`no_attach_tests`, `#[cfg(all(test, windows))]`) is not a spawn.
    const sidecar = text('src-tauri/src/sidecar.rs').split(/#\[cfg\((?:all\()?test\b/)[0]!;
    expect((sidecar.match(/\.handoff\(/g) ?? []).length).toBe(1);
    expect((sidecar.match(/Command::new\(/g) ?? []).length).toBe(1);
  });

  it('no crash, log or stderr path prints a Command or the key: no {:?} of a command anywhere in the sidecar', () => {
    expect(text('src-tauri/src/sidecar.rs')).not.toMatch(/\{:\??#?\?\}/);
  });
});

describe('item 1: who may ask the shell to sign (green, keep)', () => {
  it('allow-sign-moderation is in exactly two capability files, bound to exactly main and nakama-chat', () => {
    const dir = new URL('src-tauri/capabilities/', root);
    const holders = readdirSync(dir)
      .filter(n => n.endsWith('.json'))
      .map(n => ({ n, cap: JSON.parse(readFileSync(new URL(n, dir), 'utf8')) as { windows: string[]; permissions: unknown[]; webviews?: string[]; remote?: unknown } }))
      .filter(({ cap }) => JSON.stringify(cap.permissions).includes('sign-moderation'));
    expect(holders.map(h => [h.n, h.cap.windows]).sort()).toEqual([['chat-widget.json', ['nakama-chat']], ['default.json', ['main']]]);
    for (const { cap } of holders) expect(cap.remote).toBeUndefined(); // a remote origin never gets the command
    expect(text('src-tauri/src/moderation_signer.rs')).toMatch(/matches!\(label, "main" \| "nakama-chat"\)/);
  });
});
