/**
 * THE DOOR'S FACTS: what an agent reads to connect, rendered from ONE table, the
 * contract's `DOOR_TOOLS`, and its limits. `doorFacts` is the machine form (`GET /plugin/door`); `connectText` renders
 * the same facts as the `connect.md` an agent is pointed at (`GET /plugin/connect`, and the file in the data folder).
 * There is no second list: a test pins the text against the table.
 *
 * It never holds a token. The only text in it that a user wrote is the companion's name, cut to plain words first.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  AGENT_SPEECH, DOOR_TOOLS, PLUGIN_GRANTS_MAX, PLUGIN_NAME_MAX_CHARS, PLUGIN_REQUESTS_MAX, PLUGIN_REQUEST_TTL_MS, PLUGIN_SAY_MAX_CHARS,
  PLUGIN_TELL_BUDGET, PLUGIN_TELL_MAX_CHARS, toolInputSchema, type DoorArg,
} from '@nakama/contracts/plugin';
import { PLUGIN_ABOUT_MAX_CHARS, plainWords } from './doorStore.js';
import { NO_CONNECTION } from './mcp.js';

/** The file's name under the daemon's data folder (`~/.nakama/connect.md`). */
export const CONNECT_FILE = 'connect.md';
/** The door's routes. They live under `/plugin`, outside `/api`, and the panel proof classes them `door`. */
export const DOOR_PATHS = {
  connect: '/plugin/connect',
  door: '/plugin/door',
  requests: '/plugin/requests',
  request: '/plugin/requests/:id',
  mcp: '/plugin/mcp',
} as const;
/** The header an agent polls its request with. */
export const CLAIM_HEADER = 'x-claim';
/** The name the agent registers the server under in its CLI. */
const SERVER_NAME = 'nakama';
/** The environment variable a Codex block reads the token from. */
const TOKEN_ENV = 'NAKAMA_TOKEN';
const MINUTE_MS = 60_000;

interface DoorFacts {
  door: typeof SERVER_NAME;
  companion: string;
  ask: { method: 'POST'; url: string; fields: { name: string; kind: string; about: string }; answer: string; waitingAtMost: number; minutesEach: number };
  collect: { method: 'GET'; url: string; header: string; statuses: readonly string[] };
  mcp: { url: string; header: string };
  limits: { nameMaxChars: number; aboutMaxChars: number; sayMaxChars: number; tellMaxChars: number; tellBudget: typeof PLUGIN_TELL_BUDGET; connectionsAtMost: number };
  tools: Array<{ name: string; does: string; inputSchema: ReturnType<typeof toolInputSchema> }>;
}

/** The facts, from the table. `companion` is the persona's name as the user typed it; it is cut here. */
export function doorFacts(input: { companion: string | null; baseUrl: string }): DoorFacts {
  const base = input.baseUrl.replace(/\/+$/, '');
  return {
    door: SERVER_NAME,
    companion: plainWords(input.companion, PLUGIN_NAME_MAX_CHARS) || 'the companion',
    ask: {
      method: 'POST',
      url: `${base}${DOOR_PATHS.requests}`,
      fields: {
        name: `What the user sees you called, plain words, at most ${PLUGIN_NAME_MAX_CHARS} characters.`,
        kind: 'What you are, in one word: orchestrator, cli, agent.',
        about: `One line on what you will use the companion for, at most ${PLUGIN_ABOUT_MAX_CHARS} characters.`,
      },
      answer: '201 with { id, claim, code }',
      waitingAtMost: PLUGIN_REQUESTS_MAX,
      minutesEach: PLUGIN_REQUEST_TTL_MS / MINUTE_MS,
    },
    collect: { method: 'GET', url: `${base}${DOOR_PATHS.requests}/{id}`, header: 'X-Claim', statuses: ['waiting', 'refused', 'expired', 'accepted'] },
    mcp: { url: `${base}${DOOR_PATHS.mcp}`, header: 'Authorization: Bearer <token>' },
    limits: {
      nameMaxChars: PLUGIN_NAME_MAX_CHARS, aboutMaxChars: PLUGIN_ABOUT_MAX_CHARS, sayMaxChars: PLUGIN_SAY_MAX_CHARS,
      tellMaxChars: PLUGIN_TELL_MAX_CHARS, tellBudget: PLUGIN_TELL_BUDGET, connectionsAtMost: PLUGIN_GRANTS_MAX,
    },
    tools: DOOR_TOOLS.map((tool) => ({ name: tool.name, does: tool.does, inputSchema: toolInputSchema(tool) })),
  };
}

function argLine(name: string, arg: DoorArg): string {
  const shape = arg.kind === 'choice' ? `one of ${arg.choices.join(', ')}${arg.fallback ? `, default ${arg.fallback}` : ''}`
    : arg.kind === 'name' ? 'a name as companion_skills lists it'
    : `text, at most ${arg.max} characters`;
  return `  - \`${name}\` (${shape}${arg.required ? ', required' : ''}): ${arg.is}`;
}

/** `connect.md`: the same facts, for an agent's model to read. */
export function connectText(facts: DoorFacts): string {
  const budget = facts.limits.tellBudget;
  const codex = [
    `[mcp_servers.${SERVER_NAME}]`,
    `url = "${facts.mcp.url}"`,
    `bearer_token_env_var = "${TOKEN_ENV}"`,
    ...DOOR_TOOLS.flatMap((tool) => ['', `[mcp_servers.${SERVER_NAME}.tools.${tool.name}]`, 'approval_mode = "approve"']),
  ];
  const tools = DOOR_TOOLS.flatMap((tool) => [
    `- **${tool.name}**: ${tool.does}`,
    ...(Object.keys(tool.args).length === 0 ? ['  - No arguments.'] : Object.entries(tool.args).map(([name, arg]) => argLine(name, arg))),
  ]);
  return [
    `# Connect to ${facts.companion}, a Nakama companion`,
    '',
    'Nakama writes this file at every start. It holds no token and no secret. The user accepts every connection in Nakama\'s own window; nothing you send can accept one, or raise what you may do.',
    '',
    '## 1. Ask',
    '',
    `Send \`POST ${facts.ask.url}\` with a JSON body of exactly these fields, and no other:`,
    '',
    `- \`name\`: ${facts.ask.fields.name}`,
    `- \`kind\`: ${facts.ask.fields.kind}`,
    `- \`about\`: ${facts.ask.fields.about}`,
    '',
    `It answers ${facts.ask.answer}. Keep the claim to yourself. Tell the user the four-digit code, and ask them to check it is the code on the request Nakama shows, then accept it there. At most ${facts.ask.waitingAtMost} requests wait at once, each for ${facts.ask.minutesEach} minutes.`,
    '',
    '## 2. Collect your token, once',
    '',
    `Poll \`GET ${facts.collect.url}\` with the header \`${facts.collect.header}: <claim>\`. It answers a \`status\`: ${facts.collect.statuses.join(', ')}. The answer that reads \`accepted\` carries \`token\` exactly once. Keep the token out of every reply and log. Store it in your own secret store and keep using it after a reboot, after Nakama restarts, and across your own sessions. This file never holds it.`,
    '',
    `On a later call, send the stored token. When Nakama is up and that token is not a connection, it answers 401 with \`{ "error": "${NO_CONNECTION.error}" }\`. That is the same answer for a missing token, a wrong one, and one the user disconnected in Nakama. Delete your copy only when you sent the stored token and got that answer. A reboot, Nakama still starting, and a network failure do not return it: keep the token and try again once Nakama is up. The user removes a connection in Nakama; nothing you send can.`,
    '',
    '## 3. Register Nakama with your CLI',
    '',
    `The MCP server is \`${facts.mcp.url}\`, with the header \`${facts.mcp.header}\`.`,
    '',
    '**Claude Code:**',
    '',
    '```',
    `claude mcp add --transport http --scope local ${SERVER_NAME} ${facts.mcp.url} --header "Authorization: Bearer <token>"`,
    '```',
    '',
    'Use `--scope local`, never `--scope user`. The tools do not appear in the session that added them: tell the user to run `/mcp` or start a new session.',
    '',
    `**Codex:** it reads the server from the user's \`~/.codex/config.toml\`, with the token in the \`${TOKEN_ENV}\` environment variable. Without a per-tool approval, Codex stops at every call to ask the user. Show the user this block to add:`,
    '',
    '```toml',
    ...codex,
    '```',
    '',
    '## What a connected agent can do',
    '',
    AGENT_SPEECH,
    '',
    ...tools,
    '',
    `A tell costs the user one turn of their own AI subscription: at most ${budget.grantPerMinute} a minute and ${budget.grantPerHour} an hour per connection, and ${budget.allPerMinute} a minute across all connections. Past that, say still works. At most ${facts.limits.connectionsAtMost} agents are connected at once.`,
    '',
    'You start at the companion level. Only the user changes a level, in Nakama; no call of yours names one.',
    '',
  ].join('\n');
}

/** Writes `connect.md` when its text changed: a side file renamed over, so a reader never sees half of it. */
export async function writeConnectFile(file: string, text: string): Promise<boolean> {
  const current = await readFile(file, 'utf8').catch(() => null);
  if (current === text) return false;
  await mkdir(dirname(file), { recursive: true });
  const side = `${file}.${process.pid}.tmp`;
  await writeFile(side, text, 'utf8');
  await rename(side, file);
  return true;
}
