/**
 * The tool list a Codex 0.167.0 conversation declares under Nakama's launch line, in the live record's shape
 * (read from five real sessions' `additional_tools` rows, 2026-11-11). Names and kinds are live; every description
 * is made up. `exec`'s own declaration lists the tools nested in it under "### `name`" headings.
 */
export const NESTED = ['apply_patch', 'list_mcp_resource_templates', 'list_mcp_resources', 'read_mcp_resource', 'clock__curr_time'];
const heading = (name: string) => `\n\n### \`${name}\`\nMade-up description of ${name}.\n`;
export const fn = (name: string) => ({ type: 'function', name, description: 'made up', parameters: {} });
export const exec = (nested: readonly string[] = NESTED) => ({ type: 'custom', name: 'exec', description: `Run code.${nested.map(heading).join('')}`, format: { type: 'grammar' } });
export const functions = (execTool = exec()) => ({ type: 'namespace', name: 'functions', tools: [execTool, fn('wait'), fn('request_user_input'), fn('request_user_input_async')] });
export const collaboration = () => ({ type: 'namespace', name: 'collaboration', tools: ['followup_task', 'interrupt_agent', 'list_agents', 'send_message', 'spawn_agent', 'wait_agent'].map(fn) });
export const measured = () => [functions(), collaboration()];
