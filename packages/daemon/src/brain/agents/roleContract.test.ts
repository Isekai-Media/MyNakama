/**
 * The agent catalog and the CLI roles (`@nakama/contracts/agents`, frozen when the brain topology was set). The
 * catalog keeps its two rule seats; exactly three agents are CLIs, one trusted and two helpers. Read from the contract
 * alone, so it holds while the daemon's own registry is still being moved onto it.
 */
import { describe, expect, it } from 'vitest';
import {
  AGENT_ROLE_IDS, AGENT_ROLE_LABEL, CLI_ROLE_IDS, HELPER_ROLE_IDS, TRUSTED_ROLE, isAgentRoleId, isCliRoleId, isHelperRoleId,
} from '@nakama/contracts/agents';

describe('the agent catalog', () => {
  it('is the two rule seats and the three CLIs, in the page`s order', () => {
    expect(AGENT_ROLE_IDS).toEqual(['watcher', 'brain', 'chat', 'data', 'choreographer']);
  });

  it('the analyst is gone, and a pool or transport name is not an agent', () => {
    for (const gone of ['analyst', 'conversation', 'main', '', 'Brain']) expect(isAgentRoleId(gone)).toBe(false);
    for (const value of [undefined, null, 0, ['brain']]) expect(isAgentRoleId(value)).toBe(false);
    for (const id of AGENT_ROLE_IDS) expect(isAgentRoleId(id)).toBe(true);
  });

  it('each agent has the name the pages show, and no other key', () => {
    expect(AGENT_ROLE_LABEL).toEqual({ watcher: 'Watcher', brain: 'Brain', chat: 'Chat', data: 'Data Scientist', choreographer: 'Choreographer' });
  });
});

describe('the CLI roles', () => {
  it('are exactly brain, chat and data, each one in the catalog', () => {
    expect(CLI_ROLE_IDS).toEqual(['brain', 'chat', 'data']);
    for (const id of CLI_ROLE_IDS) expect(isAgentRoleId(id)).toBe(true);
  });

  it('the rule seats are agents and not CLI roles', () => {
    for (const rules of ['watcher', 'choreographer']) {
      expect(isAgentRoleId(rules)).toBe(true);
      expect(isCliRoleId(rules)).toBe(false);
      expect(isHelperRoleId(rules)).toBe(false);
    }
    for (const value of ['analyst', '', undefined, null, 0]) expect(isCliRoleId(value)).toBe(false);
    for (const id of CLI_ROLE_IDS) expect(isCliRoleId(id)).toBe(true);
  });

  it('one CLI role is trusted and every other CLI role is a helper', () => {
    expect(TRUSTED_ROLE).toBe('brain');
    expect(HELPER_ROLE_IDS).toEqual(CLI_ROLE_IDS.filter((id) => id !== TRUSTED_ROLE));
    expect(isHelperRoleId(TRUSTED_ROLE)).toBe(false);
    for (const id of HELPER_ROLE_IDS) expect(isHelperRoleId(id)).toBe(true);
  });
});
