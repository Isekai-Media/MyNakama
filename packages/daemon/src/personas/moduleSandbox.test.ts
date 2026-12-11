/**
 * moduleSandbox - the sandbox AS WIRED into the persona spawn (F1 + F2 at the call site).
 *
 * `cli/sandbox.property.test.ts` specifies the two missing contracts as units:
 * `buildPersonaEnv()` (an env allowlist) and `ensureCliGuard()` reporting `{ locked }`.
 * A unit can go fully green while the spawn still ignores it: a known failure (a guard
 * shipped live while its unit tests passed, because nothing exercised the wiring). So this
 * file asserts on what `PersonaModule.start()` actually hands the PTY:
 *
 *   F1  the child environment carries no credential from the parent  (`module.ts`, the
 *       `env: { ...process.env, ...cli.env }` spread in `start()`)
 *   F2  a lockdown that did not take refuses the spawn and says why   (`module.ts`, the
 *       ignored `await ensureCliGuard(...)` return)
 *   F2  an unwired `safeMode` dep fails SAFE, not open                  (`module.ts`,
 *       `this.deps.safeMode?.() ?? false`)
 *
 * The PTY is faked at the module boundary (`../cli/pty/client.js`), so node-pty is never loaded
 * and nothing is spawned. `resolveSpawn` is faked so an unknown command cannot fail the
 * spawn for an unrelated reason (a spawn that fails on PATH lookup would make the F2 pins
 * pass for the wrong reason). `ensureCliGuard` stays REAL unless a case overrides it.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PtySpawnOptions } from '../cli/pty/client.js';

const spawnCalls: PtySpawnOptions[] = [];

vi.mock('../cli/pty/client.js', () => ({
  spawnPtyProcess: vi.fn((opts: PtySpawnOptions) => {
    spawnCalls.push(opts);
    const exitListeners = new Set<(info: { exitCode: number; signal?: number }) => void>();
    return {
      pid: 4242,
      pty: {} as never,
      resize() {},
      write() {},
      kill() {
        for (const l of exitListeners) l({ exitCode: 0 });
      },
      onData() {
        return () => {};
      },
      onExit(l: (info: { exitCode: number; signal?: number }) => void) {
        exitListeners.add(l);
        return () => exitListeners.delete(l);
      },
    };
  }),
}));

vi.mock('../cli/resolve.js', () => ({
  resolveSpawn: vi.fn(async (command: string, args: string[]) => ({ command, args, requested: command })),
}));

vi.mock('../cli/providers/claude/guard.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../cli/providers/claude/guard.js')>();
  return { ...actual, ensureCliGuard: vi.fn(actual.ensureCliGuard) };
});

const { PersonaModule } = await import('./module.js');
const { ensureCliGuard } = await import('../cli/providers/claude/guard.js');
const { EventBus } = await import('../core/eventBus.js');
const { defaultAvatarConfig } = await import('../avatar/types.js');
import type { PersonaConfig } from './types.js';

/** Credential-shaped values a streamer's shell really carries. None may reach the child. */
const SECRETS: Record<string, string> = {
  ANTHROPIC_API_KEY: 'sk-ant-pin-value-1',
  OPENAI_API_KEY: 'sk-openai-pin-value-2',
  GITHUB_TOKEN: 'ghp_pinvalue3',
  GH_PAT: 'pat-pin-value-4',
  AWS_SECRET_ACCESS_KEY: 'aws-pin-value-5',
  DATABASE_URL: 'postgres://user:pin-value-6@db.internal:5432/app',
  TWITCH_OAUTH_TOKEN: 'oauth:pinvalue7',
  DISCORD_BOT_TOKEN: 'discord-pin-value-8',
};

function persona(cli: Partial<PersonaConfig['cli']> = {}): PersonaConfig {
  return {
    id: 'cohost',
    name: 'Cohost',
    displayName: 'Cohost',
    color: '#8b5cf6',
    enabled: true,
    cli: { command: 'claude', args: [], cwd: null, env: {}, ...cli },
    claudeMdPath: './CLAUDE.md',
    responseFormat: { openMarker: '🎤 Reply:', closeMarker: '🎤 End', skipMarker: '🎤 Skip:' },
    filters: {
      respondToMentions: ['@cohost'],
      respondToKeywords: [],
      respondToQuestions: false,
      ignorePrefixes: ['!'],
      ignoreSenders: [],
    },
    cooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 1000 },
    limits: { replyMaxChars: 400 },
    streamerBot: { replyActionName: 'Cohost Reply', messageArgName: 'message', prependName: true },
    memory: { personaMemoryEnabled: false, viewerMemoryEnabled: false },
    commands: [],
    avatar: defaultAvatarConfig(),
    tts: { enabled: false },
    sprite: { enabled: false },
  };
}

let root: string;
let cwd: string;
let sessionsDir: string;
const started: InstanceType<typeof PersonaModule>[] = [];

function makeModule(cfg: PersonaConfig, safeMode?: () => boolean) {
  const mod = new PersonaModule({ persona: cfg, cwd, bus: new EventBus(), sessionsDir, safeMode });
  started.push(mod);
  return mod;
}

beforeEach(async () => {
  spawnCalls.length = 0;
  vi.mocked(ensureCliGuard).mockClear();
  root = await mkdtemp(join(tmpdir(), 'nakama-module-sandbox-'));
  cwd = join(root, 'persona-cwd');
  sessionsDir = join(root, 'sessions');
  for (const [k, v] of Object.entries(SECRETS)) vi.stubEnv(k, v);
});

afterEach(async () => {
  for (const m of started.splice(0)) m.stop(); // closes the transcript stream before rm
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('F1 - the spawned CLI is handed no secret from the parent environment (RED)', () => {
  it('passes no credential VALUE from process.env into the PTY environment', async () => {
    const mod = makeModule(persona(), () => true);
    await mod.start();

    expect(spawnCalls, 'the spawn itself must still happen - this pin is about WHAT it is handed').toHaveLength(1);
    const childValues = Object.values(spawnCalls[0]!.env);
    const leaked = Object.entries(SECRETS)
      .filter(([, v]) => childValues.includes(v))
      .map(([k]) => k);
    expect(leaked, 'credential-shaped variables reached the chat-facing CLI').toEqual([]);
  });

  it('keeps what a CLI needs to start, and the streamer\'s deliberate cli.env opt-in (GREEN, must stay green)', async () => {
    const mod = makeModule(persona({ env: { COHOST_OPT_IN: 'deliberate' } }), () => true);
    await mod.start();

    expect(spawnCalls).toHaveLength(1);
    const env = spawnCalls[0]!.env;
    const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
    expect(pathKey, 'PATH must survive or the CLI cannot start').toBeTruthy();
    expect(env.COHOST_OPT_IN).toBe('deliberate');
  });
});

describe('F2 - a lockdown that did not take refuses the spawn (RED)', () => {
  it('does not spawn when the guard reports locked: false, and records the reason', async () => {
    // The guard's future contract (sandbox.property): `{ locked: false, reason }` when a
    // user-authored settings file blocks the lockdown. Today the return value is ignored.
    const reason = 'user-authored .claude/settings.json present - lockdown not applied';
    vi.mocked(ensureCliGuard).mockResolvedValueOnce({ locked: false, reason } as never);

    const mod = makeModule(persona(), () => true);
    await mod.start();

    expect(spawnCalls, 'a tool-capable CLI was spawned facing public chat with the lockdown NOT in force').toEqual([]);
    expect(mod.state).not.toBe('running');
    const recorded = mod.recentLifecycle().some((e) => e.message.includes(reason) || JSON.stringify(e.detail ?? {}).includes(reason));
    expect(recorded, 'the refusal must be visible on the persona lifecycle with the guard\'s reason').toBe(true);
  });

  it('spawns normally when the guard reports locked: true (GREEN, must stay green)', async () => {
    vi.mocked(ensureCliGuard).mockResolvedValueOnce({ locked: true } as never);
    const mod = makeModule(persona(), () => true);
    await mod.start();

    expect(spawnCalls).toHaveLength(1);
    expect(mod.state).toBe('running');
  });
});

describe('F2 - an unwired safeMode dependency fails SAFE (RED)', () => {
  it('writes the tool lockdown and hardens the args when no safeMode dep is passed', async () => {
    // `safeMode` absent means nobody told the module; the chat-facing default must be the
    // locked-down one. Today `?? false` turns a missing wire into "no lockdown".
    const mod = makeModule(persona({ args: ['--dangerously-skip-permissions'] }));
    await mod.start();

    expect(vi.mocked(ensureCliGuard).mock.calls[0]?.[1], 'ensureCliGuard was asked to DISABLE the lockdown').toBe(true);

    const settings = JSON.parse(await readFile(join(cwd, '.claude', 'settings.json'), 'utf8')) as {
      permissions?: { deny?: string[] };
    };
    expect(settings.permissions?.deny ?? []).toEqual(expect.arrayContaining(['Bash', 'Read', 'Write', 'WebFetch']));

    expect(spawnCalls).toHaveLength(1);
    expect(spawnCalls[0]!.args).not.toContain('--dangerously-skip-permissions');
    expect(spawnCalls[0]!.args).toContain('--strict-mcp-config');
  });
});
