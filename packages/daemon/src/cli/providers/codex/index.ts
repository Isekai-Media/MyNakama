/**
 * Codex as a companion brain: `codex exec` with JSON events, the prompt on UTF-8 stdin, isolated
 * from the user's config, rules, tools, plugins and connectors, read-only and never approving.
 * The conversation role alone runs on one locked-down CLI from On to Off (conversation/).
 * A turn's answer is released only on what the turn's own record says (turnRecord.ts): the JSON events report no
 * tool call, so they are read as a first line only, and any item in them that is not a message stops the turn.
 */
import { findCliAdapter } from '../../adapters.js';
import { shownName } from '../conversation/refusal.js';
import { TurnSession } from '../turnSession.js';
import type { TurnProtocol, TurnProvider } from '../types.js';
import { CodexConversationSession } from './conversation/session.js';
import { CONVERSATION_TERMINAL } from '../conversation/terminal.js';
import { codexGuardArgs } from './guard.js';
import { resolveCodex } from './resolve.js';
import { CodexTurnRecord } from './turnRecord.js';

const SIGN_IN = 'Sign in with codex login, then restart the persona.';

interface CodexEvent { type?: string; item?: { type?: string; text?: string }; error?: { message?: string }; message?: string }

/** The items a text-only turn's events may hold: what the model wrote, what it thought, and Codex's own notices
 *  (the dead code runner's standing one arrives as an `error` item on every turn, measured on 0.167.0). Every other
 *  kind is a tool at work (`collab_tool_call`, `mcp_tool_call`, `command_execution`, `file_change`, `web_search`,
 *  `todo_list`), or one Nakama never saw. */
const TEXT_ITEMS: readonly string[] = ['agent_message', 'reasoning', 'error'];

export const codexProtocol: TurnProtocol = {
  name: 'Codex',
  workDir: '.nakama-codex',
  delivery: 'stdin',
  args: (personaArgs) => codexGuardArgs(personaArgs),
  read(raw) {
    const event = raw as CodexEvent;
    if (event.type?.startsWith('item.') && !TEXT_ITEMS.includes(String(event.item?.type))) {
      const kind = shownName(event.item?.type);
      return { stop: { reason: `Codex reported a tool item (${kind}) in its turn, which Nakama does not allow.`, what: 'a tool item in the stream', call: kind } };
    }
    if (event.type === 'item.completed' && event.item?.type === 'agent_message') return { reply: event.item.text ?? '' };
    if (event.type === 'turn.completed') return { completed: true };
    if (event.type === 'turn.failed' || event.type === 'error') return { failure: event.error?.message ?? event.message ?? 'Codex turn failed.' };
    return {};
  },
  signIn: SIGN_IN,
  signInPattern: /auth|login|unauthorized|401/i,
  recordCheck: (turn) => new CodexTurnRecord(turn),
};

export const codexProvider: TurnProvider = {
  adapter: findCliAdapter('codex')!,
  transport: 'turn',
  resolve: (command) => resolveCodex(command),
  harden: (args) => ({ args: codexGuardArgs(args), notes: ['Codex text-only execution: isolated config, no code executor, helper agents or clock, read-only, approvals never'] }),
  createSession: (options) => new TurnSession(codexProtocol, options),
  // The conversation role runs on one CLI from On to Off; which role lands here is decided in roleTransport.ts.
  conversation: {
    isolation: 'Codex conversation session ready (one running CLI: read-only, approvals never, no shell, code executor, goals, clock or web search)',
    createSession: (options) => new CodexConversationSession(options),
    terminal: CONVERSATION_TERMINAL,
  },
  signIn: SIGN_IN,
  isolation: 'Codex text-only transport ready (UTF-8 stdin, read-only, no code executor, helper agents or clock; each answer released on its own record)',
};
