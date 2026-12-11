/**
 * Claude Code as a companion brain: the interactive CLI in a PTY (readiness read off its input
 * box, pty/readiness), locked down by a Nakama-managed settings file, hardened args and the
 * persona's instruction file handed over by flag.
 * The conversation role alone runs on one locked-down CLI from On to Off (conversation/), owned by the code the
 * Codex session runs on (../conversation/).
 */
import { resolvePath } from '../../path.js';
import { findCliAdapter } from '../../adapters.js';
import { CONVERSATION_TERMINAL } from '../conversation/terminal.js';
import type { PtyProvider } from '../types.js';
import { ClaudeConversationSession } from './conversation/session.js';
import { claudeLockdownInstructions, ensureCliGuard, hardenClaudeArgs } from './guard.js';

export const claudeProvider: PtyProvider = {
  adapter: findCliAdapter('claude')!,
  transport: 'pty',
  resolve: resolvePath,
  harden: (args, safeOn) => hardenClaudeArgs(args, safeOn),
  prepare: (cwd, safeOn) => ensureCliGuard(cwd, safeOn),
  withInstructions: (args, instructionFile, safeOn) => claudeLockdownInstructions(args, instructionFile, safeOn),
  checkArgs: (args, safeOn) => ['-p', ...hardenClaudeArgs(args, safeOn).args],
  // The conversation role runs on one CLI from On to Off; which role lands here is decided in roleTransport.ts.
  conversation: {
    isolation: 'Claude conversation session ready (one running CLI: every customization off, no tools, no MCP servers, no user settings; its tool list is read from its own record)',
    createSession: (options) => new ClaudeConversationSession(options),
    terminal: CONVERSATION_TERMINAL,
  },
  signIn: 'Open a terminal, run claude and sign in, then restart the persona.',
  isolation: 'Claude Code in a terminal: tools denied by a Nakama-managed settings file, no MCP servers',
};
