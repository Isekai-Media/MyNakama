/**
 * Which transport a persona's CLI runs on is decided from its brain AND its role, in one place (roleTransport.ts).
 * Before this, the brain alone decided it for every role at once. Only the conversation role may run on a turn
 * brain's one running session; chat and data (the helpers) stay on the per-turn route; a brain with no session to
 * offer stays per-turn for every role; a terminal brain is unchanged.
 */
import { describe, expect, it } from 'vitest';
import { claudeProvider } from './claude/index.js';
import { codexProvider } from './codex/index.js';
import { grokProvider } from './grok/index.js';
import { BRAIN_ROLES, brainRole, roleTransport } from './roleTransport.js';
import { prepareLaunch, withLockdownInstructions } from './registry.js';
import type { TurnProvider } from './types.js';

/** A turn brain that also offers one running conversation session (what Codex becomes with conversation mode). */
const withSession: TurnProvider = { ...codexProvider, conversation: { isolation: 'one locked-down session' } as unknown as NonNullable<TurnProvider['conversation']> };

describe('the transport per role', () => {
  it('names the three roles a brain serves (the memory analyst is gone)', () => {
    expect([...BRAIN_ROLES].sort()).toEqual(['chat', 'conversation', 'data']);
  });

  it('a turn brain that offers a session runs ONLY the conversation role on it', () => {
    const route = roleTransport(withSession, 'conversation');
    expect(route.kind).toBe('session');
    expect(route.provider).toBe(withSession);
    for (const role of ['chat', 'data'] as const) {
      expect(roleTransport(withSession, role), role).toEqual({ kind: 'turn', provider: withSession });
    }
  });

  it('Codex offers a session: the conversation role runs on it, and chat and data stay per turn', () => {
    // Changed on purpose when Codex got a held session (was: "Codex today offers no session yet", every role per turn).
    expect(codexProvider.conversation).toBeDefined();
    for (const role of BRAIN_ROLES) {
      expect(roleTransport(codexProvider, role), role).toEqual({ kind: role === 'conversation' ? 'session' : 'turn', provider: codexProvider });
    }
  });

  it('Grok offers a session: the conversation role runs on it, and chat and data stay per turn', () => {
    // Changed on purpose when Grok got a resumed thread (was: "Grok stays per-turn for every role").
    expect(grokProvider.conversation).toBeDefined();
    for (const role of BRAIN_ROLES) {
      expect(roleTransport(grokProvider, role), role).toEqual({ kind: role === 'conversation' ? 'session' : 'turn', provider: grokProvider });
    }
  });

  it('Claude offers a session: the conversation role runs on it, and chat and data stay in a terminal', () => {
    // Changed on purpose when Claude got conversation mode (was: "Claude is unchanged: a terminal for every role").
    expect(claudeProvider.conversation).toBeDefined();
    for (const role of BRAIN_ROLES) {
      expect(roleTransport(claudeProvider, role), role).toEqual({ kind: role === 'conversation' ? 'session' : 'pty', provider: claudeProvider });
    }
  });

  it('a terminal brain with no session to offer is a terminal for every role', () => {
    const plain = { ...claudeProvider, conversation: undefined };
    for (const role of BRAIN_ROLES) expect(roleTransport(plain, role), role).toEqual({ kind: 'pty', provider: plain });
  });

  it('a command Nakama does not manage is a terminal, as before', () => {
    for (const role of BRAIN_ROLES) expect(roleTransport(undefined, role), role).toEqual({ kind: 'pty', provider: undefined });
  });

  it('a role name is read once: absent or unknown is the chat role, never the conversation', () => {
    expect(brainRole(undefined)).toBe('chat');
    expect(brainRole('main')).toBe('chat');
    expect(brainRole('Conversation')).toBe('chat');
    expect(brainRole('conversation')).toBe('conversation');
    expect(brainRole('data')).toBe('data');
    expect(brainRole('analyst')).toBe('chat'); // the retired analyst is an unknown name now: the locked chat route
  });
});

describe('the registry asks the same place', () => {
  it('a per-turn role of a turn brain needs no folder lock, whatever the role', async () => {
    for (const role of BRAIN_ROLES) expect(await prepareLaunch('codex', 'unused', true, role), role).toEqual({ locked: true });
    for (const role of BRAIN_ROLES) expect(await prepareLaunch('grok', 'unused', true, role), role).toEqual({ locked: true });
  });

  it('only a terminal role is handed its notes by flag; a session writes its own notes file', () => {
    // Changed on purpose when Claude got conversation mode (was: Claude gets the flag for every role).
    for (const role of BRAIN_ROLES) {
      expect(withLockdownInstructions('codex', ['-m', 'x'], 'notes.md', true, role), role).toEqual(['-m', 'x']);
      const claude = withLockdownInstructions('claude', [], 'notes.md', true, role).join(' ');
      if (role === 'conversation') expect(claude, role).not.toContain('notes.md');
      else expect(claude, role).toContain('notes.md');
    }
  });

  it('a Claude session carries its own lock, so its folder is not prepared by the registry; its terminal roles still are', async () => {
    expect(await prepareLaunch('claude', 'unused', true, 'conversation')).toEqual({ locked: true });
  });
});
