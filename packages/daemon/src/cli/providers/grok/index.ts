/**
 * Grok as a companion brain: headless `grok` with Messages-format JSON lines, the prompt from a
 * private UTF-8 file, no tools at all (guard.ts), and a turn refused the moment Grok offers one. The one exception is a
 * turn the web gate opened (cli/providers/webGate: a clean mic turn of the Brain): it is offered Grok's own web lookup
 * and nothing else, and reads only that tool's blocks.
 */
import { findCliAdapter } from '../../adapters.js';
import { TurnSession } from '../turnSession.js';
import type { TurnProtocol, TurnProvider } from '../types.js';
import { GROK_GUARD_ENV, GROK_WEB_TOOL, grokGuardArgs, neutralizeGrokPrompt } from './guard.js';
import { resolveGrok } from './resolve.js';
import { GrokConversationSession } from './session.js';

const SIGN_IN = 'Sign in with grok login, then restart the persona.';
const OFFERED_TOOLS = 'Grok offered the companion tools, so Nakama stopped the turn. Update Grok, then check installed CLIs again.';

interface ContentBlock { type?: string; text?: string; name?: string; input?: { variant?: unknown } }
interface GrokEvent {
  type?: string; subtype?: string; is_error?: boolean; result?: unknown; errors?: unknown[];
  tools?: unknown[];
  message?: { content?: ContentBlock[] };
}

const nonEmpty = (list: unknown[] | undefined): boolean => Array.isArray(list) && list.length > 0;
/** On a web turn the one tool Grok may offer is its web lookup, and nothing beside it. */
const onlyWeb = (list: unknown[] | undefined): boolean => !Array.isArray(list) || list.every((tool) => tool === GROK_WEB_TOOL);
/** The shapes of Grok's own web lookup in its stream (probed on grok 1.0.104): the search call, its result, and the
 *  CLI's own record of the call. Any other tool block is a tool Nakama did not grant. */
const webBlock = (b: ContentBlock): boolean =>
  (b.type === 'server_tool_use' && b.name === GROK_WEB_TOOL) || b.type === 'web_search_tool_result'
  || (b.type === 'tool_use' && b.input?.variant === 'WebSearch');
const plain = (b: ContentBlock): boolean => b.type === 'text' || b.type === 'thinking';

export const grokProtocol: TurnProtocol = {
  name: 'Grok',
  workDir: '.nakama-grok',
  delivery: 'file',
  args: (personaArgs, promptFile, turn) => grokGuardArgs(personaArgs, promptFile ?? '', turn?.web === true),
  env: GROK_GUARD_ENV,
  sanitize: neutralizeGrokPrompt,
  read(raw, turn) {
    const web = turn?.web === true;
    const event = raw as GrokEvent;
    // MCP servers from the user's own config may still start; with no tool to call them through
    // they are inert, so only an offered tool stops the turn.
    if (event.type === 'system' && event.subtype === 'init') {
      return (web ? onlyWeb(event.tools) : !nonEmpty(event.tools)) ? {} : { refuse: OFFERED_TOOLS };
    }
    if (event.type === 'assistant') {
      const blocks = event.message?.content ?? [];
      if (blocks.some((b) => !plain(b) && !(web && webBlock(b)))) return { refuse: OFFERED_TOOLS };
      return {};
    }
    if (event.type === 'result') {
      if (event.subtype === 'success' && event.is_error === false && typeof event.result === 'string') {
        return { reply: event.result, completed: true };
      }
      const first = Array.isArray(event.errors) && typeof event.errors[0] === 'string' ? event.errors[0] : null;
      return { failure: first ?? 'Grok turn failed.' };
    }
    return {};
  },
  signIn: SIGN_IN,
  signInPattern: /not signed in|grok login|unauthori[sz]ed|\b401\b/i,
};

export const grokProvider: TurnProvider = {
  adapter: findCliAdapter('grok')!,
  transport: 'turn',
  resolve: (command) => resolveGrok(command),
  harden: (args) => ({ args: grokGuardArgs(args, '<prompt file>'), notes: ['Grok text-only execution: no tools, deny-by-default, compatibility sources off'] }),
  createSession: (options) => new TurnSession(grokProtocol, options),
  // The conversation role resumes one thread. Which role lands here is decided in roleTransport.ts.
  conversation: {
    isolation: 'Grok conversation session ready (headless turns on one thread: the notes once, later turns only the new words, no tools, deny-by-default)',
    createSession: (options) => new GrokConversationSession(options),
  },
  signIn: SIGN_IN,
  isolation: 'Grok text-only transport ready (UTF-8 prompt file, no tools, deny-by-default)',
};
