import { describe, expect, it } from 'vitest';
import { nobodyCanHear, personaClisFor, terminalTarget, voiceCliFor } from './voiceCli.ts';
import type { CliInfo } from '../api/avatar.ts';

const row = (over: Partial<CliInfo>): CliInfo => ({ personaId: 'tovar', cliId: 'tovar.conversation', role: 'conversation', label: 'Conversation (mic)', state: 'idle', bytes: 0, ...over });

describe('the voice CLI on the persona CLI page', () => {
  it('is this persona’s conversation role CLI, or names the companion the voice talks to', () => {
    const clis = [row({ role: 'main', cliId: 'tovar' }), row({ state: 'running', pid: 9 }), row({ role: 'data', cliId: 'tovar.data' })];
    expect(voiceCliFor(clis, 'tovar')).toEqual({ available: true, cliId: 'tovar.conversation', state: 'running', pid: 9, label: 'Conversation (mic)' });
    expect(voiceCliFor(clis, 'sable')).toEqual({ available: false, companionId: 'tovar' });
    expect(voiceCliFor([row({ role: 'main' })], 'tovar')).toEqual({ available: false });
  });

  it('the voice view is a viewer on the conversation CLI and reconnects as it spawns; the chat view is the main CLI', () => {
    const voice = { available: true as const, cliId: 'tovar.conversation', state: 'spawning', label: 'Conversation (mic)' };
    expect(terminalTarget('tovar', 42, 'voice', voice)).toEqual({ ptyId: 'tovar.conversation', reconnectKey: 'tovar.conversation-none-spawning', viewer: true });
    expect(terminalTarget('tovar', 42, 'voice', { ...voice, state: 'running', pid: 7 }).reconnectKey).toBe('tovar.conversation-7-running');
    expect(terminalTarget('tovar', 42, 'chat', voice)).toEqual({ ptyId: 'tovar', reconnectKey: 'tovar-42', viewer: false });
    expect(terminalTarget('sable', 42, 'voice', { available: false, companionId: 'tovar' }).ptyId).toBe('sable'); // never another persona's CLI
  });
});

describe('every other CLI the persona has', () => {
  const clis = [
    row({ role: 'main', cliId: 'tovar', label: 'Chat & alerts (main)', state: 'running' }), row({ state: 'running', pid: 9 }),
    row({ role: 'data', cliId: 'tovar.data', label: 'Data Scientist', state: 'running', pid: 11 }),
    row({ role: 'analyst', cliId: 'tovar.analyst', label: 'Memory analyst' }),
    row({ personaId: 'sable', role: 'data', cliId: 'sable.data', label: 'Data Scientist' }),
  ];
  it('one poll gives the voice CLI and this persona’s other pool rows, in the daemon’s order; a row that is no CLI role (the retired analyst) gets none (brain topology S3)', () => {
    const got = personaClisFor(clis, 'tovar');
    expect(got).toMatchObject({ available: true, cliId: 'tovar.conversation' });
    // The daemon's own labels for the main row and the voice row are the page's tab names (slice C).
    expect(got).toMatchObject({ label: 'Conversation (mic)' });
    expect(got.mainLabel).toBe('Chat & alerts (main)');
    expect(personaClisFor(clis.filter(c => c.role !== 'main'), 'tovar').mainLabel).toBeUndefined();
    expect(got.others).toEqual([
      { cliId: 'tovar.data', role: 'data', label: 'Data Scientist', state: 'running', pid: 11 },
    ]);
    expect(personaClisFor(clis, 'nobody').others).toEqual([]);
  });
  it('a role’s view is a viewer on that role’s CLI; an id this persona does not have is the main CLI', () => {
    const got = personaClisFor(clis, 'tovar');
    expect(terminalTarget('tovar', 42, 'tovar.data', got)).toEqual({ ptyId: 'tovar.data', reconnectKey: 'tovar.data-11-running', viewer: true });
    expect(terminalTarget('tovar', 42, 'tovar.analyst', got)).toEqual({ ptyId: 'tovar', reconnectKey: 'tovar-42', viewer: false });
    expect(terminalTarget('tovar', 42, 'sable.data', got)).toEqual({ ptyId: 'tovar', reconnectKey: 'tovar-42', viewer: false });
  });
});

describe('nobody can hear the dragon', () => {
  const renderer = { id: 'r1', source: 'overlay', since: 1 };
  it('is true only when the daemon answered with no renderer at all', () => {
    expect(nobodyCanHear({ renderers: [] })).toBe(true);
    expect(nobodyCanHear({ renderers: [renderer] })).toBe(false);
    expect(nobodyCanHear(null)).toBe(false); // no answer yet (or the daemon unreachable): no claim
  });
});
