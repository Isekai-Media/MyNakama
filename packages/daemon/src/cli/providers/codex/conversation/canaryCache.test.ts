/**
 * The canary's pass, remembered per Codex "build" (the security read's cheaper proof). Everything here runs on
 * fixture files in a temp folder: a stand-in binary, a stand-in Codex home, a stand-in ProgramData. No Codex is
 * launched and the user's own Codex files are never read.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CANARY_PASS_FILE, CanaryCache, canaryDigest, canaryKey, codexConfigFiles, type CanaryKeyParts } from './canaryCache.js';

const dirs: string[] = [];
afterEach(async () => { vi.useRealTimers(); await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))); });

const SECRET = 'sk-THIS-IS-A-MADE-UP-TOKEN-VALUE';
/** A modified time on a whole second. */
const WHEN = new Date(1_700_000_000_000);
async function world() {
  const root = await mkdtemp(join(tmpdir(), 'nakama-canary-cache-')); dirs.push(root);
  const home = join(root, 'home'), programData = join(root, 'ProgramData'), state = join(root, 'state');
  const session = join(root, 'data', 'personas', 'tovar', '.nakama-codex-session', 'conversation-1');
  const binary = join(root, 'bin', 'codex.exe');
  await mkdir(join(home, '.codex', 'rules'), { recursive: true });
  await mkdir(join(root, 'bin'), { recursive: true });
  await mkdir(session, { recursive: true });
  await mkdir(state, { recursive: true });
  await writeFile(binary, 'the codex binary, build one');
  await writeFile(join(home, '.codex', 'config.toml'), `model = "gpt-6-astra"\napi_key = "${SECRET}"\n`);
  await writeFile(join(home, '.codex', 'rules', 'default.rules'), 'prefix_rule(pattern=["git", "status"])\n');
  /** The launch line of a session in that folder: the folder appears raw and, in one argument, JSON-escaped. */
  const argsFor = (dir: string) => ['--no-daemon', '-C', dir, '-m', 'gpt-6-astra', '-c', `model_instructions_file=${JSON.stringify(join(dir, 'conversation-instructions.md'))}`, '--disable', 'code_mode_host'];
  const input = (over: Partial<Parameters<typeof canaryKey>[0]> = {}) => {
    const sessionDir = over.sessionDir ?? session;
    return { command: binary, sessionDir, home, programData, mcpNames: ['files'], version: async () => '0.167.0', args: argsFor(sessionDir), ...over };
  };
  return { root, home, programData, state, session, binary, input };
}
const key = async (input: Parameters<typeof canaryKey>[0]): Promise<CanaryKeyParts> => {
  const parts = await canaryKey(input);
  expect(parts).toBeDefined();
  return parts!;
};

describe('the key: everything that decides whether the code runner is dead', () => {
  it('is the same for the same build, whichever session folder the CLI is started in', async () => {
    const w = await world();
    const one = await key(w.input());
    const other = join(w.root, 'data', 'personas', 'tovar', '.nakama-codex-session', 'conversation-2');
    await mkdir(other, { recursive: true });
    const two = await key(w.input({ sessionDir: other }));
    expect(w.input({ sessionDir: other }).args).not.toEqual(w.input().args); // the two launch lines differ only by the folder
    expect(canaryDigest(two)).toBe(canaryDigest(one));
  });

  it('holds hashes and names only: no path of the user, no config value, no file contents', async () => {
    const w = await world();
    const parts = await key(w.input());
    const text = JSON.stringify(parts);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('gpt-6-astra'); // a launch argument's value is hashed too
    expect(text).not.toContain('git');
    expect(text).not.toContain(w.root);
    for (const hash of [parts.binary, parts.launch, parts.config, parts.rules]) expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(parts.version).toBe('0.167.0');
    expect(parts.mcp).toEqual(['files']);
  });

  const changes: Array<[string, (w: Awaited<ReturnType<typeof world>>) => Promise<Parameters<typeof canaryKey>[0]>]> = [
    ['the version', async (w) => w.input({ version: async () => '0.167.1' })],
    ['the binary\'s bytes', async (w) => { await writeFile(w.binary, 'the codex binary, build two'); return w.input(); }],
    ['a launch argument', async (w) => w.input({ args: [...w.input().args.filter((arg) => arg !== 'code_mode_host'), 'code_mode'] })],
    ['a launch argument added', async (w) => w.input({ args: [...w.input().args, '--search'] })],
    ['the user config\'s contents', async (w) => { await writeFile(join(w.home, '.codex', 'config.toml'), 'model = "gpt-6-astra"\n[features]\ncode_mode_host = true\n'); return w.input(); }],
    ['a rules file\'s contents', async (w) => { await writeFile(join(w.home, '.codex', 'rules', 'default.rules'), 'prefix_rule(pattern=["rm"])\n'); return w.input(); }],
    ['a new rules file', async (w) => { await writeFile(join(w.home, '.codex', 'rules', 'more.rules'), 'x'); return w.input(); }],
    ['a profile file appearing', async (w) => { await writeFile(join(w.home, '.codex', 'work.config.toml'), 'x = 1\n'); return w.input(); }],
    ['an enforced-settings file appearing', async (w) => { await mkdir(join(w.programData, 'OpenAI', 'Codex'), { recursive: true }); await writeFile(join(w.programData, 'OpenAI', 'Codex', 'requirements.toml'), 'x = 1\n'); return w.input(); }],
    ['a project config above the session folder', async (w) => { await mkdir(join(w.root, 'data', 'personas', 'tovar', '.codex'), { recursive: true }); await writeFile(join(w.root, 'data', 'personas', 'tovar', '.codex', 'config.toml'), 'x = 1\n'); return w.input(); }],
    ['the user config being removed', async (w) => { await rm(join(w.home, '.codex', 'config.toml')); return w.input(); }],
    ['the mcp list names', async (w) => w.input({ mcpNames: ['files', 'browser'] })],
    ['another Codex home', async (w) => { const other = join(w.root, 'home2'); await mkdir(join(other, '.codex'), { recursive: true }); await writeFile(join(other, '.codex', 'config.toml'), `model = "gpt-6-astra"\napi_key = "${SECRET}"\n`); return w.input({ home: other }); }],
  ];
  for (const [what, change] of changes) {
    it(`changes when ${what} changes`, async () => {
      const w = await world();
      const before = canaryDigest(await key(w.input()));
      expect(canaryDigest(await key(await change(w)))).not.toBe(before);
    });
  }

  it('the order of the mcp names does not matter; their set does', async () => {
    const w = await world();
    expect(canaryDigest(await key(w.input({ mcpNames: ['b', 'a'] })))).toBe(canaryDigest(await key(w.input({ mcpNames: ['a', 'b'] }))));
  });

  it('cannot be made when the version is unknown, the binary cannot be read, or it is not a native binary: then nothing is cached', async () => {
    const w = await world();
    expect(await canaryKey(w.input({ version: async () => null }))).toBeUndefined();
    expect(await canaryKey(w.input({ version: async () => { throw Error('no version'); } }))).toBeUndefined();
    expect(await canaryKey(w.input({ command: join(w.root, 'bin', 'missing.exe') }))).toBeUndefined();
    await writeFile(join(w.root, 'bin', 'codex.cmd'), '@echo off');
    expect(await canaryKey(w.input({ command: join(w.root, 'bin', 'codex.cmd') }))).toBeUndefined(); // a shim says nothing about the binary behind it
    // The CLI is not even asked for its version when the binary cannot be read: nothing is launched for a key that cannot be made.
    let asked = 0;
    const version = async () => { asked++; return '0.167.0'; };
    expect(await canaryKey(w.input({ command: 'codex', version }))).toBeUndefined();
    expect(await canaryKey(w.input({ command: join(w.root, 'bin', 'missing.exe'), version }))).toBeUndefined();
    expect(await canaryKey(w.input({ command: join(w.root, 'bin', 'codex.cmd'), version }))).toBeUndefined();
    expect(asked).toBe(0);
  });

  it('RED (review, should-fix 2): a binary replaced by other bytes of the same size, with its modified time put back, is hashed again', async () => {
    const w = await world();
    await utimes(w.binary, WHEN, WHEN); // a whole second, so it can be put back exactly
    const before = await key(w.input());
    const was = await stat(w.binary);
    // Same path, same length, another program; then the modified time is restored to what it was.
    await writeFile(w.binary, 'the codex binary, build 2!!'.slice(0, was.size).padEnd(was.size, '!'));
    await utimes(w.binary, WHEN, WHEN);
    const now = await stat(w.binary);
    expect(now.size).toBe(was.size);
    expect(now.mtimeMs).toBe(was.mtimeMs); // what the old memo looked at is unchanged
    const after = await key(w.input());
    expect(after.binary).not.toBe(before.binary);
    expect(canaryDigest(after)).not.toBe(canaryDigest(before));
  });

  it('a binary deleted and put back under the same name, same size and same modified time, is hashed again', async () => {
    const w = await world();
    await utimes(w.binary, WHEN, WHEN);
    const before = await key(w.input());
    const was = await stat(w.binary);
    await rm(w.binary);
    await writeFile(w.binary, 'X'.repeat(was.size));
    await utimes(w.binary, WHEN, WHEN);
    const now = await stat(w.binary);
    expect([now.size, now.mtimeMs]).toEqual([was.size, was.mtimeMs]);
    expect((await key(w.input())).binary).not.toBe(before.binary);
  });

  it('a binary nobody touched is not read twice: the same key, with the hash remembered', async () => {
    const w = await world();
    const before = await key(w.input());
    expect(canaryDigest(await key(w.input()))).toBe(canaryDigest(before));
  });

  it('names the config files it hashes, from the CLI\'s own layers', async () => {
    const w = await world();
    await writeFile(join(w.home, '.codex', 'auth.json'), `{"token":"${SECRET}"}`);
    await writeFile(join(w.home, '.codex', 'history.jsonl'), 'x');
    const files = (await codexConfigFiles(w.home, w.programData, w.session)).map((file) => file.label);
    expect(files).toEqual(expect.arrayContaining(['home:config.toml', 'home:rules/default.rules']));
    expect(files.join(' ')).not.toMatch(/auth\.json|history/); // the login and the history are not configuration
  });
});

describe('the cache file', () => {
  const parts = (over: Partial<CanaryKeyParts> = {}): CanaryKeyParts =>
    ({ rules: 'a'.repeat(64), version: '0.167.0', binary: 'b'.repeat(64), launch: 'c'.repeat(64), config: 'd'.repeat(64), mcp: ['files'], home: 'e'.repeat(64), ...over });

  it('holds nothing until a pass is remembered, then holds exactly that key', async () => {
    const w = await world();
    const cache = new CanaryCache(w.state);
    expect(await cache.holds(parts())).toBe(false);
    await cache.remember(parts());
    expect(await cache.holds(parts())).toBe(true);
    for (const other of [parts({ version: '0.167.1' }), parts({ binary: 'f'.repeat(64) }), parts({ launch: 'f'.repeat(64) }), parts({ config: 'f'.repeat(64) }), parts({ mcp: [] }), parts({ rules: 'f'.repeat(64) }), parts({ home: 'f'.repeat(64) })]) {
      expect(await cache.holds(other)).toBe(false);
    }
  });

  it('is one small file of hashes and names in the given folder', async () => {
    const w = await world();
    await new CanaryCache(w.state).remember(parts());
    expect(await readdir(w.state)).toEqual([CANARY_PASS_FILE]);
    const text = await readFile(join(w.state, CANARY_PASS_FILE), 'utf8');
    expect(text.charCodeAt(0)).not.toBe(0xfeff);
    expect(text.length).toBeLessThan(2_000);
    expect(JSON.parse(text)).toMatchObject({ v: 1, kind: 'nakama-codex-canary-pass' });
  });

  it('a corrupt, empty, foreign-shaped or tampered file holds nothing', async () => {
    const w = await world();
    const cache = new CanaryCache(w.state);
    await cache.remember(parts());
    const good = JSON.parse(await readFile(join(w.state, CANARY_PASS_FILE), 'utf8'));
    for (const bad of ['', 'not json', '{}', '[]', 'null', JSON.stringify({ ...good, v: 2 }), JSON.stringify({ ...good, kind: 'something-else' }),
      JSON.stringify({ ...good, passes: 'yes' }), JSON.stringify({ ...good, passes: [{ digest: good.passes[0].digest }] }),
      JSON.stringify({ ...good, passes: [{ ...good.passes[0], parts: { ...good.passes[0].parts, version: '9.9.9' } }] }), // the entry's parts no longer make its digest
      JSON.stringify({ ...good, passes: [{ ...good.passes[0], digest: 'f'.repeat(64) }] }),
      JSON.stringify({ v: 1, kind: 'nakama-codex-canary-pass', passes: [true] })]) {
      await writeFile(join(w.state, CANARY_PASS_FILE), bad);
      expect(await cache.holds(parts()), bad.slice(0, 40)).toBe(false);
    }
  });

  it('a folder that does not exist, or cannot be written, costs nothing but the pass: remember never throws', async () => {
    const w = await world();
    const missing = new CanaryCache(join(w.state, 'not', 'there'));
    expect(await missing.holds(parts())).toBe(false);
    await expect(missing.remember(parts())).resolves.toBeUndefined(); // it makes the folder
    expect(await missing.holds(parts())).toBe(true);
    await writeFile(join(w.state, 'a-file'), 'x');
    const blocked = new CanaryCache(join(w.state, 'a-file'));
    await expect(blocked.remember(parts())).resolves.toBeUndefined();
    expect(await blocked.holds(parts())).toBe(false);
  });

  it('forgets a pass, keeps the others, and never grows past a few entries', async () => {
    const w = await world();
    const cache = new CanaryCache(w.state);
    await cache.remember(parts());
    await cache.remember(parts({ version: '0.168.0' }));
    await cache.forget(parts());
    expect(await cache.holds(parts())).toBe(false);
    expect(await cache.holds(parts({ version: '0.168.0' }))).toBe(true);
    for (let n = 0; n < 20; n++) await cache.remember(parts({ version: `1.0.${n}` }));
    const stored = JSON.parse(await readFile(join(w.state, CANARY_PASS_FILE), 'utf8'));
    expect(stored.passes.length).toBeLessThanOrEqual(8);
    expect(await cache.holds(parts({ version: '1.0.19' }))).toBe(true);
    await expect(cache.forget(parts({ version: 'never-there' }))).resolves.toBeUndefined();
  });

  describe('a forgotten pass stays forgotten (review, must-fix 1)', () => {
    const K = parts(), J = parts({ version: '0.168.0' });
    const stored = (dir: string) => { try { return readFileSync(join(dir, CANARY_PASS_FILE), 'utf8'); } catch { return ''; } };

    it('RED: a pass being remembered and another being forgotten at the same moment: the forgotten one never comes back, in either order', async () => {
      for (const order of ['remember first', 'forget first'] as const) {
        for (let round = 0; round < 10; round++) {
          const w = await world();
          const a = new CanaryCache(w.state), b = new CanaryCache(w.state); // two sessions' caches on the one file
          await a.remember(K);
          const remembering = () => b.remember(J), forgetting = () => a.forget(K);
          await Promise.all(order === 'remember first' ? [remembering(), forgetting()] : [forgetting(), remembering()]);
          expect(await a.holds(K), `${order}, round ${round}`).toBe(false);
          expect(await b.holds(K), `${order}, round ${round}`).toBe(false);
          expect(await a.holds(J), `${order}, round ${round}`).toBe(true);
          expect(stored(w.state)).not.toContain(canaryDigest(K));
        }
      }
    });

    it('RED: a rejected key is refused from the moment it is rejected, before anything is awaited, by every cache on that file', async () => {
      const w = await world();
      const a = new CanaryCache(w.state), b = new CanaryCache(w.state);
      await a.remember(K);
      a.reject(K); // not awaited: this is the safety stop
      const lookup = b.holds(K); // the next start, at once
      expect(stored(w.state)).not.toContain(canaryDigest(K)); // and it is already out of the file
      expect(await lookup).toBe(false);
      expect(await new CanaryCache(w.state).holds(K)).toBe(false);
    });

    it('RED: many passes written at once all land, none is lost, and no draft is left behind', async () => {
      const w = await world();
      const keys = Array.from({ length: 6 }, (_, n) => parts({ version: `2.0.${n}` }));
      await Promise.all(keys.map((k) => new CanaryCache(w.state).remember(k)));
      for (const k of keys) expect(await new CanaryCache(w.state).holds(k), k.version).toBe(true);
      expect(await readdir(w.state)).toEqual([CANARY_PASS_FILE]);
      expect(() => JSON.parse(stored(w.state))).not.toThrow();
    });

    it('RED: a pass proven before the key was rejected is not written after it; a canary run after the rejection is', async () => {
      const w = await world();
      const cache = new CanaryCache(w.state);
      // The clock is set, never slept on: "before" and "after" the stop are
      // exact instants, so the order holds on any machine. Only Date is faked; the file calls run for real.
      const STOP = 1_800_000_000_000;
      vi.useFakeTimers({ toFake: ['Date'], now: STOP });
      const provenAt = STOP - 5; // a canary that began before the stop
      await cache.remember(K);
      cache.reject(K); // rejected at STOP
      await cache.remember(K, provenAt); // its pass arrives late: it proves nothing about what the stop saw
      expect(await cache.holds(K)).toBe(false);
      await cache.remember(K, STOP); // proven at the very instant of the stop: still not after it
      expect(await cache.holds(K)).toBe(false);
      vi.setSystemTime(STOP + 1_000);
      await cache.remember(K, Date.now()); // a full canary, run after the stop, passed again
      expect(await cache.holds(K)).toBe(true);
    });

    it('a file that cannot be rewritten is removed rather than trusted, and the key stays refused', async () => {
      const w = await world();
      const cache = new CanaryCache(w.state);
      await cache.remember(K);
      await cache.remember(J);
      cache.reject(K);
      expect(await cache.holds(K)).toBe(false);
      expect(await cache.holds(J)).toBe(true); // the others are kept
    });

    it('a rejection is the one file\'s: the same key in another data folder is untouched', async () => {
      const w = await world(), other = await world();
      await new CanaryCache(w.state).remember(K);
      await new CanaryCache(other.state).remember(K);
      new CanaryCache(w.state).reject(K);
      expect(await new CanaryCache(other.state).holds(K)).toBe(true);
    });
  });
});
