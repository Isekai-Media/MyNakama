import { expect, it } from 'vitest';
import { ownedTestWork } from './ownedWork.js';

it('cleanup waits for a body even after its caller stops waiting', async () => {
  const owner = ownedTestWork();
  let finish!: () => void;
  const events: string[] = [];
  const work = owner.run(async () => {
    await new Promise<void>(resolve => { finish = resolve; });
    events.push('last write');
  });
  let cleaned = false;
  const cleanup = owner.drain().then(() => { events.push('remove fixture'); cleaned = true; });
  await Promise.resolve();
  expect(cleaned).toBe(false);
  finish();
  await Promise.all([work, cleanup]);
  expect(events).toEqual(['last write', 'remove fixture']);
});

it('the original test still receives a failure and teardown can drain it', async () => {
  const owner = ownedTestWork();
  await expect(owner.run(async () => { throw new Error('writer failed'); })).rejects.toThrow('writer failed');
  await owner.drain();
});
