/** The watcher: a rule pass over chat (no model call) that decides when the brain is worth waking. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { WATCH_RULES, Watcher, CHAT_CALLS_PER_HOUR } from './watcher.js';
import { AgentUsage } from './usage.js';

const sample = JSON.parse(readFileSync(new URL('./__fixtures__/chatSample.json', import.meta.url), 'utf8')) as Array<{ username: string; text: string; expect: string; rule: string | null }>;
const t0 = new Date('2026-10-16T20:00:00Z').getTime();
const msg = (username: string, text: string, ts: number) => ({ id: `${username}-${ts}`, ts, platform: 'twitch' as const, username, displayName: username, message: text });

describe('the rules are data', () => {
  it('spam is dropped first, then a mention, a question or a first-time chatter wakes the brain', () => {
    expect(WATCH_RULES.map((r) => `${r.id}:${r.action}`)).toEqual(['spam:drop', 'mention:wake', 'question:wake', 'first-time:wake']);
  });
});

describe('Watcher over a recorded chat sample', () => {
  it('decides each line as recorded, with no model call', () => {
    const watcher = new Watcher({ names: ['Nova'], usage: new AgentUsage() });
    sample.forEach((line, i) => {
      const d = watcher.decide(msg(line.username, line.text, t0 + i * 5000));
      expect({ text: line.text, action: d.action, rule: d.rule }).toEqual({ text: line.text, action: line.expect, rule: line.rule });
    });
  });

  it('a wake carries a short context: the last few lines', () => {
    const watcher = new Watcher({ names: ['Nova'], usage: new AgentUsage() });
    watcher.decide(msg('sam', 'hello', t0));
    const d = watcher.decide(msg('sam', 'what game is next?', t0 + 1000));
    expect(d.context).toEqual(['sam: hello', 'sam: what game is next?']);
  });
});

describe('the chat CLI on demand, within its budget', () => {
  it('an hour of busy fake chat (a question a second, every chatter new) makes at most the budgeted chat calls, counted as the chat role', () => {
    const usage = new AgentUsage();
    const watcher = new Watcher({ names: ['Nova'], usage });
    let wakes = 0;
    for (let s = 0; s < 3600; s++) {
      if (watcher.decide(msg(`viewer${s}`, `question number ${s}, how are you?`, t0 + s * 1000)).action === 'wake') wakes++;
    }
    expect(wakes).toBe(CHAT_CALLS_PER_HOUR);
    expect(usage.today('chat', t0 + 3600 * 1000)).toBe(CHAT_CALLS_PER_HOUR);
  });

  it('past the budget the decision says why', () => {
    const watcher = new Watcher({ names: ['Nova'], usage: new AgentUsage(), callsPerHour: 1 });
    watcher.decide(msg('a', 'hi?', t0));
    const d = watcher.decide(msg('b', 'you there?', t0 + 1000));
    expect(d).toMatchObject({ action: 'ignore', rule: 'budget' });
  });
});
