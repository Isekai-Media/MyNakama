/** The agent roles, one registry: the contract's catalog (ids, order, names), plus tier, budget, profiles and one plain sentence each. */
import { describe, expect, it } from 'vitest';
import { AGENT_ROLE_IDS, AGENT_ROLE_LABEL } from '@nakama/contracts/agents';
import { AGENT_ROLES, BRAIN_BUDGET, CHAT_BUDGET, roleById } from './roles.js';
import { tierModel, withTier } from '../../cli/tiers.js';
import { AgentUsage } from './usage.js';

describe('AGENT_ROLES', () => {
  it('is the contract catalog in its order: the watcher, the three CLIs, the choreographer; the analyst is gone', () => {
    expect(AGENT_ROLES.map((r) => r.id)).toEqual(['watcher', 'brain', 'chat', 'data', 'choreographer']);
    expect(AGENT_ROLES.map((r) => r.id)).toEqual([...AGENT_ROLE_IDS]);
    expect(roleById('analyst')).toBeUndefined();
  });

  it('each role is shown by the contract name', () => {
    for (const r of AGENT_ROLES) expect(r.label, r.id).toBe(AGENT_ROLE_LABEL[r.id]);
    expect(roleById('chat')!.label).toBe('Chat');
    expect(roleById('data')!.label).toBe('Data Scientist');
  });

  it('streamer runs all five; desktop only the brain and the data scientist (no chat off stream)', () => {
    const on = (p: 'streamer' | 'desktop') => AGENT_ROLES.filter((r) => r.profiles.includes(p)).map((r) => r.id);
    expect(on('streamer')).toEqual(['watcher', 'brain', 'chat', 'data', 'choreographer']);
    expect(on('desktop')).toEqual(['brain', 'data']);
  });

  it('the watcher spends nothing; chat keeps the thirty an hour the brain spent on chat; every model role has a budget', () => {
    expect(roleById('watcher')!.tier).toBe('none');
    expect(roleById('watcher')!.budget.callsPerHour).toBe(0);
    expect(roleById('chat')!.budget).toBe(CHAT_BUDGET);
    expect(CHAT_BUDGET.callsPerHour).toBe(30);
    expect(roleById('brain')!.budget).toBe(BRAIN_BUDGET);
    for (const r of AGENT_ROLES.filter((x) => x.tier !== 'none')) {
      expect(r.budget.callsPerHour).toBeGreaterThan(0);
      expect(r.budget.maxTokensPerCall).toBeGreaterThan(0);
    }
  });

  it('each role says what it does in one plain sentence', () => {
    for (const r of AGENT_ROLES) {
      expect(r.sentence.trim().split(/[.!?](\s|$)/).filter((s) => s && s.trim()), r.id).toHaveLength(1);
      expect(r.sentence.toLowerCase()).not.toMatch(/dragon|\bd3\b/);
    }
  });
});

describe('model tiers through the adapter registry (CLI only)', () => {
  it('the small tier is the adapter\'s own cheap model; default is the user\'s choice (no flag)', () => {
    expect(tierModel('small', 'claude')).toBe('haiku');
    expect(tierModel('default', 'claude')).toBeNull();
    expect(tierModel('small', 'codex')).toBe('gpt-5.6-luna');
  });

  it('a role\'s launch takes the tier\'s model, replacing any model the launch already names', () => {
    expect(withTier({ command: 'claude', args: ['--model', 'opus', '--verbose'] }, 'small')).toEqual({ command: 'claude', args: ['--model', 'haiku', '--verbose'] });
    expect(withTier({ command: 'claude', args: ['--verbose'] }, 'default')).toEqual({ command: 'claude', args: ['--verbose'] });
    expect(withTier({ command: 'some-cli', args: ['-x'] }, 'small')).toEqual({ command: 'some-cli', args: ['-x'] });
  });
});

describe('AgentUsage', () => {
  it('counts calls per role today, and holds a role to its hourly budget', () => {
    const usage = new AgentUsage();
    const t0 = new Date('2026-10-16T10:00:00Z').getTime();
    expect(usage.allow('brain', 2, t0)).toBe(true);
    usage.record('brain', t0);
    usage.record('brain', t0 + 1000);
    expect(usage.allow('brain', 2, t0 + 2000)).toBe(false);
    expect(usage.allow('brain', 2, t0 + 60 * 60 * 1000 + 1)).toBe(true); // the hour rolled on
    expect(usage.today('brain', t0 + 3000)).toBe(2);
    expect(usage.today('chat', t0)).toBe(0);
  });

  it('today resets at the local day boundary', () => {
    const usage = new AgentUsage();
    const day1 = new Date(2026, 9, 16, 23, 30).getTime();
    usage.record('brain', day1);
    expect(usage.today('brain', new Date(2026, 9, 17, 0, 30).getTime())).toBe(0);
  });
});
