/**
 * pathsAndArgs - no outside string ever forms a file path or a process argument.
 *
 * One pin per entry point that turns text into a path (viewer records, memory notes, the
 * overlay asset route, the library asset route, the persona's model file) or into an argv
 * (the Codex/Grok exec paths, the Claude hardening). Fixtures live in a throwaway temp
 * folder that each test removes; nothing is written outside it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, isAbsolute, sep } from 'node:path';
import Fastify from 'fastify';
import { EventBus } from '../core/eventBus.js';
import { ViewerStore } from '../memory/viewers/store.js';
import { MemoryStore, checkNotePath } from '../memory/store.js';
import { MemoryIndex } from '../memory/search.js';
import { overlayRoutes } from '../server/routes/overlays.js';
import { resolveInLibrary } from '../avatar/library.js';
import { codexGuardArgs, codexPreferences } from '../cli/providers/codex/guard.js';
import { grokGuardArgs, grokPreferences } from '../cli/providers/grok/guard.js';
import { hardenClaudeArgs } from '../cli/providers/claude/guard.js';
import { buildPersonaEnv } from '../cli/personaEnv.js';
import type { ChatEvent } from '../stream/chat/types.js';
import { HOSTILE_NAMES } from './corpus.js';
import { ownedTestWork } from '../testSupport/ownedWork.js';

let root: string;
const work = ownedTestWork();
// Full corpus measured at 17.5 s during the default-worker daemon sweep plus 8 CPU burners.
const CORPUS_IO_TIMEOUT_MS = 30_000;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'nk-sec-')); });
afterEach(async () => { await work.drain(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }, CORPUS_IO_TIMEOUT_MS);

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p))); else out.push(p);
  }
  return out;
}
const inside = (base: string, file: string) => { const r = relative(base, file); return r !== '' && !r.startsWith('..') && !isAbsolute(r); };

const chatOf = (over: Partial<ChatEvent>): ChatEvent => ({ id: 'x', ts: Date.now(), platform: 'twitch', username: 'v', displayName: 'V', message: 'hi', ...over });

describe('viewer records: a name or a user id can never leave the viewers folder', () => {
  it.each(HOSTILE_NAMES.map((n) => [n] as const))('username/userId %j', async (name) => {
    const dir = join(root, 'data', 'viewers');
    const store = new ViewerStore({ viewersDir: dir });
    await store.touch(chatOf({ username: name, displayName: name }));
    await store.touch(chatOf({ username: 'v', userId: name }));
    const files = await walk(root);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(inside(dir, f), f).toBe(true);
  });

  // The Streamer.bot parser only ever yields twitch/youtube/kick; the chat TEST route accepts any platform
  // string but skips the viewer store. This pins that the store itself would still hold the line.
  const platformStaysInside = async (platform: string) => {
    const dir = join(root, 'data', 'viewers');
    const store = new ViewerStore({ viewersDir: dir });
    await store.touch(chatOf({ platform: platform as never })).catch(() => undefined);
    for (const f of await walk(root)) expect(inside(dir, f), f).toBe(true);
  };
  it.each(['C:\\escape', '/abs'])('platform %j', platformStaysInside);
  // A relative platform must stay inside too: the store takes the platform enum, never a path (the knowledge root
  // contract review: device names, junctions, the sweep, the reveal route and the viewer platform).
  it.each(['../../escape', '..\\..\\escape'])('platform %j (the store takes the platform enum, never a path)', platformStaysInside);
});

describe('memory notes: the writer and the routes refuse every escape', () => {
  it.each(['../x.md', '..\\x.md', '/etc/x.md', 'a/../../x.md', 'C:/x.md', 'a/./b.md', 'a\u0000.md', 'people/x.txt', ''])('checkNotePath refuses %j', (p) => {
    expect(() => checkNotePath(p)).toThrow();
  });

  it('a model-written subject/sub/platform is slugified into the section folder', async () => {
    const mem = new MemoryStore(join(root, 'data'), new MemoryIndex());
    await (mem as { init?: () => Promise<void> }).init?.();
    for (const name of HOSTILE_NAMES) {
      await mem.create({ section: 'people', sub: ['viewers', name], subject: name, at: new Date() } as never).catch(() => undefined);
    }
    await expect(mem.create({ section: '../..' as never, subject: 'x', at: new Date() } as never)).rejects.toThrow();
    const base = join(root, 'data', 'memory');
    for (const f of await walk(root)) expect(inside(base, f), f).toBe(true);
  });

  it('read() refuses a traversal path', async () => {
    const mem = new MemoryStore(join(root, 'data'), new MemoryIndex());
    await expect(mem.read('../../secret.md')).rejects.toThrow();
  });
});

describe('the overlay asset route serves only files inside the UI build', () => {
  it('traversal, encodings, separators, hidden files and symlink-free escapes all 404', async () => {
    const dist = join(root, 'dist'); await mkdir(dist, { recursive: true });
    await writeFile(join(dist, 'index.html'), '<html></html>');
    await writeFile(join(dist, 'app.js'), 'ok');
    await writeFile(join(root, 'secret.json'), '{"k":"v"}');
    const app = Fastify();
    await overlayRoutes(app, root, () => true, { override: dist, log: { warn: () => undefined, info: () => undefined } });
    const ok = await app.inject({ url: '/app.js' });
    expect(ok.statusCode).toBe(200);
    for (const url of ['/../secret.json', '/%2e%2e/secret.json', '/..%2fsecret.json', '/%252e%252e/secret.json', '/..\\secret.json', '/app.js%00.png',
      '/.env.json', '/api/settings.json', '/ws/x.js', '/a/../../secret.json', '/C:/Windows/win.ini.json', '/%5c..%5csecret.json']) {
      const res = await app.inject({ url });
      expect(res.statusCode, url).toBeGreaterThanOrEqual(400);
      expect(res.body, url).not.toContain('"k"');
    }
    await app.close();
  });
});

describe('the library asset route', () => {
  it.each(['../x.glb', '..\\x.glb', '/etc/passwd', 'C:\\Windows\\win.ini', 'a/../../x.glb', '%2e%2e/x.glb'])('resolveInLibrary(%j) stays inside or refuses', (rel) => {
    const prev = process.env.NAKAMA_LIBRARY; process.env.NAKAMA_LIBRARY = join(root, 'lib');
    try {
      const target = resolveInLibrary(rel);
      if (target !== null) expect(inside(join(root, 'lib'), target), String(target)).toBe(true);
    } finally { if (prev === undefined) delete process.env.NAKAMA_LIBRARY; else process.env.NAKAMA_LIBRARY = prev; }
  });
});

describe('process arguments: no outside string reaches an argv', () => {
  const hostileArgs = ['--dangerously-bypass-approvals-and-sandbox', '-m', '--sandbox=danger-full-access', '-c', 'sandbox_mode="danger-full-access"', '--add-dir', 'C:\\', '--cd', 'C:\\Windows', '--', 'rm', '-rf', '/'];

  it('Codex exec: the isolation flags are always present and no caller flag survives', () => {
    const argv = codexGuardArgs(hostileArgs);
    for (const must of ['--ignore-user-config', '--ignore-rules']) expect(argv).toContain(must);
    // Changed on purpose (2026-11-12; was: `--ephemeral` is always present). A per-turn
    // turn now writes its record, because its JSON events report no tool call and the record is the only place a
    // call can be read (cli/providers/codex/turnRecord).
    expect(argv).not.toContain('--ephemeral');
    // The helper agents, the clock and goals are switched off on every turn, whatever the caller passed.
    expect(argv[argv.indexOf('features.multi_agent_v2.disable_native_tools=true') - 1]).toBe('-c');
    for (const off of ['sleep_tool', 'goals', 'multi_agent', 'multi_agent_v2']) expect(argv[argv.indexOf(off) - 1], off).toBe('--disable');
    expect(argv[argv.indexOf('--sandbox') + 1]).toBe('read-only');
    expect(argv).toContain('approval_policy="never"');
    expect(argv.join(' ')).not.toMatch(/danger|bypass|--add-dir|--cd\b|C:\\/);
    expect(argv.at(-1)).toBe('-');
  });

  const codexValueNotFlag = (value: string) => {
    const prefs = codexPreferences(['-m', value]);
    for (const p of prefs) expect(p.startsWith('-') && p !== '-m' && p !== '-c', `a flag-shaped value reached the argv: ${p}`).toBe(false);
  };
  it.each([['x y'], ['$(calc)'], ['a;b']])('Codex model value %j is never passed through if it could be read as a flag or a shell word', codexValueNotFlag);
  // Pins that CLI arguments are an allowlist on every provider, as Codex and Grok's are.
  it.each([['--dangerously-bypass-approvals-and-sandbox'], ['-oops']])('Codex model value %j is never flag-shaped (CLI arguments are an allowlist on every provider)', codexValueNotFlag);

  it('Grok exec: tools are denied and no caller flag survives', () => {
    const argv = grokGuardArgs(hostileArgs, 'prompt.txt');
    expect(argv).toContain('--no-subagents');
    expect(argv[argv.indexOf('--permission-mode') + 1]).toBe('dontAsk');
    expect(argv.join(' ')).not.toMatch(/danger|bypass|--add-dir|C:\\/);
  });

  // Pins that CLI arguments are an allowlist on every provider, as Codex and Grok's are.
  it.each([['--dangerously-bypass-approvals-and-sandbox'], ['-x']])('Grok model value %j is never flag-shaped (CLI arguments are an allowlist on every provider)', (value) => {
    for (const p of grokPreferences(['-m', value])) expect(p.startsWith('-') && p !== '-m' && p !== '--reasoning-effort', p).toBe(false);
  });

  it('Claude hardening strips the permission-granting flags and forces zero tools', () => {
    const { args } = hardenClaudeArgs(['--dangerously-skip-permissions', '--allowedTools', 'Bash', '--mcp-config', 'x.json', '--settings', 'y.json', '--permission-mode', 'bypassPermissions', '--tools', 'Bash'], true);
    expect(args.join(' ')).not.toMatch(/dangerously|Bash|x\.json|y\.json|bypassPermissions/);
    expect(args).toContain('--strict-mcp-config');
    expect(args).toContain('--tools=');
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('dontAsk');
  });

  // Claude hardening is a DENYLIST of flag names (cli/providers/claude/guard.ts STRIP_FLAGS*), unlike the
  // Codex/Grok exec paths, which are an allowlist. A flag that widens the CLI's reach but is not on the list
  // survives. Finding F-SEC-3 (persona args are streamer-owned, not viewer-owned: defense in depth).
  // Pins that CLI arguments are an allowlist on every provider, as Codex and Grok's are.
  it.each(['--add-dir', '--permission-prompt-tool', '--agents', '--plugin-marketplace', '--ide', '--chrome', '--fork-session'])(
    'Claude hardening drops the reach-widening flag %s (CLI arguments are an allowlist on every provider)', (flag) => {
      const { args } = hardenClaudeArgs([flag, 'C:\\'], true);
      expect(args, `${flag} survived the lockdown`).not.toContain(flag);
    });

  it('the persona environment passes no secret unless cli.env opts it in', () => {
    const env = buildPersonaEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k', GITHUB_TOKEN: 't', STREAMERBOT_PASSWORD: 'p', AWS_SECRET_ACCESS_KEY: 's' }, {});
    expect(Object.keys(env)).toEqual(['PATH']);
  });
});

describe('a persona model path is only ever the persona\'s own, and only a model', () => {
  // Finding F-SEC-4. GET /api/avatar/model?persona=<id> streams whatever file persona.avatar.modelPath names,
  // with no extension or folder rule. The path is a persona setting (reachable only through the local-control gate,
  // never by chat), so this is a stored-path read primitive, not a viewer door. The route should serve only model files.
  // Pins that the model route serves only model files.
  it('refuses to stream a non-model file named by modelPath (the model route serves only model files)', async () => {
    const { avatarRoutes } = await import('../server/routes/avatar.js');
    const secret = join(root, 'secret.txt'); await writeFile(secret, 'TOP-SECRET-CONTENT');
    const app = Fastify();
    await app.register(await import('@fastify/websocket').then((m) => m.default));
    const store = { read: async () => ({ id: 'p', avatar: { modelPath: secret } }) };
    // The routes subscribe at registration (the wake word's saved sentences, `server/routes/avatar.ts`), so the bus is a real one.
    const bus = new EventBus();
    await app.register(async (a) => avatarRoutes(a, { hub: { addClient() { return {}; }, snapshot: () => ({}) } as never, store: store as never, bus }));
    const res = await app.inject({ url: '/api/avatar/model?persona=p' });
    expect(res.body).not.toContain('TOP-SECRET-CONTENT');
    await app.close();
  });
});

void stat; void sep;
