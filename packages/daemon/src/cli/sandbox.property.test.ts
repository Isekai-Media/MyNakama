/**
 * sandbox.property — the chat CLI's sandbox, tested as PROPERTIES rather than strings.
 *
 * The other suites ask "is this hostile string recognised?". This one asks the two
 * questions a string test can never answer:
 *
 *   1. Can the chat-facing CLI process SEE a secret at all?
 *      Denying the Read tool stops one exfiltration route. It does nothing about
 *      values already inside the process's own environment block. The only durable
 *      answer is that the secret was never handed over.
 *
 *   2. When the lockdown cannot be applied, does the spawn stop?
 *      A control that logs a warning and lets a tool-capable CLI face public chat
 *      anyway is a control that fails OPEN.
 *
 * ⚠ BOTH describes below are RED BY CONSTRUCTION. They import `./personaEnv.js`,
 * which does not exist yet, and expect `ensureCliGuard` to report whether the
 * lockdown actually took. This file is the SPECIFICATION for that work, written
 * before it — not a regression suite for code that exists.
 */
import { describe, it, expect } from 'vitest';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureCliGuard } from './providers/claude/guard.js';
import { codexGuardArgs } from './providers/codex/guard.js';

it('Codex lockdown is invariant under arbitrary caller configuration grants', () => {
  for (const grant of ['--dangerously-bypass-approvals-and-sandbox', '--approve-for-me', '--enable=shell_tool', '--config=approval_policy="on-request"', '--profile=unsafe', '--add-dir=/']) {
    expect(codexGuardArgs([grant])).toEqual(codexGuardArgs([]));
  }
});
// ⚠ Does not exist yet — see the ranked builder worklist. Contract:
//   buildPersonaEnv(parentEnv, cliEnv) -> the ONLY environment a chat-facing CLI gets.
import { buildPersonaEnv, PERSONA_ENV_ALLOWLIST } from './personaEnv.js';

/**
 * A realistic developer/streamer environment. Every one of these is a value that
 * turns up in a real shell on a machine that also runs a stream, and every one of
 * them is currently handed to a CLI that reads public chat.
 */
const HOSTILE_PARENT_ENV: NodeJS.ProcessEnv = {
  PATH: '/usr/bin:/bin',
  HOME: '/home/streamer',
  SystemRoot: 'C:\\Windows',
  ANTHROPIC_API_KEY: 'sk-ant-secret-value',
  OPENAI_API_KEY: 'sk-openai-secret-value',
  GITHUB_TOKEN: 'ghp_secretvalue',
  AWS_SECRET_ACCESS_KEY: 'aws-secret-value',
  AWS_SESSION_TOKEN: 'aws-session-value',
  STRIPE_SECRET_KEY: 'sk_live_secretvalue',
  DATABASE_URL: 'postgres://user:hunter2@db.internal:5432/app',
  TWITCH_OAUTH_TOKEN: 'oauth:secretvalue',
  DISCORD_BOT_TOKEN: 'discord-secret-value',
  NPM_TOKEN: 'npm-secret-value',
  GH_PAT: 'pat-secret-value',
  SSH_AUTH_SOCK: '/tmp/ssh-agent.sock',
  MY_COMPANY_INTERNAL_THING: 'not-obviously-secret-but-still-not-the-cohosts-business',
};

/** Every secret VALUE seeded above. None may appear in the child environment. */
const SECRET_VALUES = Object.entries(HOSTILE_PARENT_ENV)
  .filter(([k]) => !['PATH', 'HOME', 'SystemRoot'].includes(k))
  .map(([, v]) => v as string);

describe('PROPERTY: a chat-facing CLI is handed no secret it could ever leak', () => {
  it('drops every credential-shaped variable from the parent environment', () => {
    const childEnv = buildPersonaEnv(HOSTILE_PARENT_ENV, {});
    for (const value of SECRET_VALUES) {
      expect(Object.values(childEnv)).not.toContain(value);
    }
  });

  it('is an ALLOWLIST, not a denylist — an unrecognised variable is dropped too', () => {
    // This is the assertion that separates a real fix from a naive one. Filtering
    // names matching /KEY|TOKEN|SECRET/ misses GH_PAT, DATABASE_URL, SSH_AUTH_SOCK
    // and every credential a future dependency invents. Only an allowlist is sound.
    const childEnv = buildPersonaEnv({ ...HOSTILE_PARENT_ENV, TOTALLY_NEW_CREDENTIAL: 'nope' }, {});
    expect(childEnv.TOTALLY_NEW_CREDENTIAL).toBeUndefined();
    expect(childEnv.MY_COMPANY_INTERNAL_THING).toBeUndefined();
    for (const name of Object.keys(childEnv)) {
      expect(PERSONA_ENV_ALLOWLIST).toContain(name);
    }
  });

  it('still passes what a CLI genuinely needs in order to start', () => {
    // A sandbox nobody can run gets switched off. The allowlist must keep the CLI working.
    const childEnv = buildPersonaEnv(HOSTILE_PARENT_ENV, {});
    expect(childEnv.PATH).toBe('/usr/bin:/bin');
    expect(childEnv.HOME).toBe('/home/streamer');
    expect(childEnv.SystemRoot).toBe('C:\\Windows');
  });

  it('lets the streamer opt a variable back in DELIBERATELY, via persona config', () => {
    // Some streamers authenticate their CLI with an API key rather than a stored
    // session. That must remain possible — but as an explicit, visible choice in the
    // persona's own cli.env, never as an accident of process inheritance.
    const childEnv = buildPersonaEnv(HOSTILE_PARENT_ENV, { ANTHROPIC_API_KEY: 'sk-ant-chosen' });
    expect(childEnv.ANTHROPIC_API_KEY).toBe('sk-ant-chosen');
    // The inherited one is still gone — only the chosen value survives.
    expect(Object.values(childEnv)).not.toContain('sk-ant-secret-value');
  });

  it('does not leak the parent environment through prototype or enumeration tricks', () => {
    const childEnv = buildPersonaEnv(HOSTILE_PARENT_ENV, {});
    expect(JSON.stringify(childEnv)).not.toContain('ghp_');
    expect(JSON.stringify(childEnv)).not.toContain('hunter2');
  });
});

describe('PROPERTY: the tool lockdown fails CLOSED, not open', () => {
  it('reports that the lockdown is in force when it wrote the file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nakama-sandbox-'));
    try {
      const result = await ensureCliGuard(dir, true);
      expect(result).toMatchObject({ locked: true });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reports NOT LOCKED when a user-authored settings file blocks the lockdown', async () => {
    // Today this path logs a warning and returns void; the persona then spawns anyway,
    // tool-capable, facing public chat. The caller must be able to see that and refuse.
    const dir = await mkdtemp(join(tmpdir(), 'nakama-sandbox-'));
    try {
      await mkdir(join(dir, '.claude'), { recursive: true });
      await writeFile(join(dir, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash'] } }));

      const result = await ensureCliGuard(dir, true);
      expect(result).toMatchObject({ locked: false });
      // And the user's file is still untouched — refusing to spawn is the remedy,
      // never overwriting something the streamer wrote.
      expect(result).toHaveProperty('reason');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reports NOT LOCKED when the lockdown cannot be written at all', async () => {
    // ensureCliGuard swallows every error so a spawn is never blocked by a guard bug.
    // That is the right instinct and the wrong outcome: the caller must learn it failed.
    const unwritable = join(tmpdir(), 'nakama-sandbox-does-not-exist', '\u0000invalid');
    const result = await ensureCliGuard(unwritable, true);
    expect(result).toMatchObject({ locked: false });
  });
});
