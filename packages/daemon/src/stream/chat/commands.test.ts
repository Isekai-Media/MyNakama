import { describe, expect, it } from 'vitest';
import { matchCommand } from './commands.js';
import type { PersonaCommand, PersonaConfig } from '../../personas/types.js';

function cmd(overrides: Partial<PersonaCommand> = {}): PersonaCommand {
  return {
    trigger: '!about',
    enabled: true,
    aiMode: true,
    staticText: '',
    aiContext: 'ctx',
    cooldownSeconds: 0,
    ...overrides,
  };
}

function persona(commands: PersonaCommand[]): PersonaConfig {
  // Only `commands` is read by matchCommand; the rest is structural filler.
  return { commands } as unknown as PersonaConfig;
}

describe('matchCommand', () => {
  it('matches an exact trigger', () => {
    const p = persona([cmd()]);
    expect(matchCommand(p, '!about')?.trigger).toBe('!about');
  });

  it('matches case-insensitively', () => {
    const p = persona([cmd()]);
    expect(matchCommand(p, '!ABOUT')?.trigger).toBe('!about');
  });

  it('matches trigger followed by a space + args', () => {
    const p = persona([cmd()]);
    expect(matchCommand(p, '!about the streamer')?.trigger).toBe('!about');
  });

  it('matches with surrounding whitespace', () => {
    const p = persona([cmd()]);
    expect(matchCommand(p, '   !about   ')?.trigger).toBe('!about');
  });

  it('does NOT match a longer word with the same prefix', () => {
    const p = persona([cmd()]);
    expect(matchCommand(p, '!aboutus')).toBeNull();
  });

  it('does NOT match when the trigger is mid-message', () => {
    const p = persona([cmd()]);
    expect(matchCommand(p, 'tell me !about you')).toBeNull();
  });

  it('skips disabled commands', () => {
    const p = persona([cmd({ enabled: false })]);
    expect(matchCommand(p, '!about')).toBeNull();
  });

  it('returns the first enabled match', () => {
    const p = persona([
      cmd({ trigger: '!about', enabled: false }),
      cmd({ trigger: '!about', aiContext: 'second' }),
    ]);
    expect(matchCommand(p, '!about')?.aiContext).toBe('second');
  });

  it('ignores commands with an empty trigger', () => {
    const p = persona([cmd({ trigger: '   ' })]);
    expect(matchCommand(p, '!about')).toBeNull();
  });

  it('returns null for an empty message', () => {
    const p = persona([cmd()]);
    expect(matchCommand(p, '   ')).toBeNull();
  });

  it('returns null when persona has no commands', () => {
    expect(matchCommand(persona([]), '!about')).toBeNull();
  });
});
