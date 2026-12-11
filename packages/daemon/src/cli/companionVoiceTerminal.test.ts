/**
 * What the persona's CLI page is told about the brain's voice CLI. A brain whose conversation role runs
 * in one real terminal of its own says so, with that terminal's size, so the page shows the terminal at its size
 * and never asks it to change. A brain with no such terminal says nothing, and the page shows what it showed before.
 */
import { expect, it } from 'vitest';
import { describeBrain } from './companion.js';
import { CONVERSATION_TERMINAL } from './providers/conversation/terminal.js';

const cli = (command: string) => ({ command, args: [], cwd: null, env: {} });

it('RED: a Codex persona says its voice CLI is a real terminal, at the session terminal\'s own size', () => {
  expect(CONVERSATION_TERMINAL).toEqual({ cols: 120, rows: 24 });
  expect(describeBrain(cli('codex')).voiceTerminal).toEqual(CONVERSATION_TERMINAL);
  expect(describeBrain(cli('codex')).transport).toBe('exec'); // its chat CLI is still one process per turn
});

it('a Claude persona says the same: its voice CLI is the session\'s real terminal, and its chat CLI is still a terminal of its own', () => {
  // Changed on purpose when Claude got conversation mode (was: Claude says nothing, with Grok).
  expect(describeBrain(cli('claude')).voiceTerminal).toEqual(CONVERSATION_TERMINAL);
  expect(describeBrain(cli('claude')).transport).toBe('pty');
});

it('Grok (per turn for every role) and a command Nakama does not manage say nothing', () => {
  expect(describeBrain(cli('grok')).voiceTerminal).toBeUndefined();
  expect(describeBrain(cli('some-other-cli')).voiceTerminal).toBeUndefined();
});
