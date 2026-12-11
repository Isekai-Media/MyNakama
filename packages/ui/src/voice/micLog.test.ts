import { expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => `http://127.0.0.1:3747${path}` }));
import { postMicEvent } from './micLog.ts';
import { MIC_EVENT_ROUTE } from '@nakama/contracts/voice';

it('posts the event as JSON to the daemon route and swallows a refused post', async () => {
  const post = vi.fn(async () => { throw new Error('daemon down'); });
  postMicEvent({ evt: 'speech.lost', why: 'playback', persona: 'tovar' }, post as unknown as typeof fetch);
  await Promise.resolve();
  const [url, init] = post.mock.calls[0] as unknown as [string, RequestInit];
  expect(url.endsWith(MIC_EVENT_ROUTE)).toBe(true);
  expect(init.method).toBe('POST');
  expect(JSON.parse(String(init.body))).toEqual({ evt: 'speech.lost', why: 'playback', persona: 'tovar' });
});
