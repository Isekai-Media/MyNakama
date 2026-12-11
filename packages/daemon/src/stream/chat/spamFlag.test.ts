import { expect, it } from 'vitest';
import { SpamFlagger } from './spamFlag.js';
import type { ChatEvent } from './types.js';

const EXPECTED_SENDER_CAP = 5_000;
const line = (id: number): ChatEvent => ({ id: String(id), userId: String(id), platform: 'twitch', ts: 1, username: `viewer${id}`, displayName: 'Viewer', message: 'hello' });

it('keeps the first 5000 identities at the cap, then evicts oldest first without refreshing it on a repeat', () => {
  const flagger = new SpamFlagger();
  for (let i = 0; i < EXPECTED_SENDER_CAP; i++) expect(flagger.flags(line(i), [])).toContain('first-time');
  expect(flagger.flags(line(0), [])).not.toContain('first-time');
  expect(flagger.flags(line(EXPECTED_SENDER_CAP - 1), [])).not.toContain('first-time');
  expect(flagger.flags(line(EXPECTED_SENDER_CAP), [])).toContain('first-time');
  expect(flagger.flags(line(1), [])).not.toContain('first-time');
  expect(flagger.flags(line(0), [])).toContain('first-time');
  expect(flagger.flags(line(1), [])).toContain('first-time');
});
