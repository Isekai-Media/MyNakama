import { expect, it } from 'vitest';
import { FIRST_RUN_LOG_REASON_MAX } from '@nakama/contracts/onboarding';
import { meetLine, parseFirstRunLog } from './firstRun.js';

it('takes a step line with a token kind, and a reason kept to one capped line', () => {
  expect(parseFirstRunLog({ step: 'voice', event: 'failed', reason: 'The download stopped.\nTry again.' }))
    .toEqual({ ok: true, line: { step: 'voice', event: 'failed', reason: 'The download stopped. Try again.' } });
  const long = parseFirstRunLog({ step: 'voice', event: 'failed', reason: 'x'.repeat(500) });
  expect(long.ok && long.line.reason?.length).toBe(FIRST_RUN_LOG_REASON_MAX);
});

it('refuses the egg, the hatch, an unknown event, a non-token kind and extra fields', () => {
  for (const bad of [null, [], { step: 'hatch', event: 'entered' }, { step: 'name', event: 'typed' },
    { step: 'name', event: 'answered', kind: 'My Name' }, { step: 'name', event: 'answered', text: 'Sam' }]) {
    expect(parseFirstRunLog(bad).ok).toBe(false);
  }
});

it('greets by name, or plainly with none; asks for a brain only when there is none', () => {
  expect(meetLine('Mo', 'ready')).toBe("Hi Mo! I'm waking up, one moment…");
  expect(meetLine(null, 'asking')).toBe("Hi there! I'm waking up, one moment…");
  expect(meetLine(undefined, 'none')).toContain('I need a brain to talk');
});
