/**
 * The three CLIs a companion thinks with (the brain topology, `CLI_ROLE_IDS` in `@nakama/contracts/agents`): Brain,
 * Chat and Data Scientist, always in that order and always under the contract's names (`AGENT_ROLE_LABEL`).
 *
 * The daemon names them by where they run: `/api/clis` rows by pool role (`main` is the persona's own CLI, the Chat
 * helper; `conversation` is the Brain; `data`), and `GET /api/brain/load` seats by seat id (`chat`, `data`, and the
 * Brain as `brain` or `conversation`). This is the one place that reads those names. Anything else (a retired role
 * such as the memory analyst) is no CLI role and is not shown.
 */
import { AGENT_ROLE_LABEL, CLI_ROLE_IDS, type CliRoleId } from '@nakama/contracts/agents';

export { CLI_ROLE_IDS, type CliRoleId };

const BY_NAME: Readonly<Record<string, CliRoleId>> = {
  main: 'chat', chat: 'chat',
  conversation: 'brain', brain: 'brain',
  data: 'data',
};

/** The CLI role a daemon row or seat name stands for, or null when it is none of the three. */
export function cliRoleOf(name: string): CliRoleId | null {
  return Object.hasOwn(BY_NAME, name) ? BY_NAME[name]! : null;
}

/** The role's name on every page. */
export function cliRoleLabel(role: CliRoleId): string {
  return AGENT_ROLE_LABEL[role];
}

/** A daemon seat or row by its contract name ("Data Scientist"), or by its own id when it is no CLI role. */
export function seatLabel(id: string): string {
  const role = cliRoleOf(id);
  return role ? cliRoleLabel(role) : id;
}
