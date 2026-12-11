/** The streaming-now switch's one call: `PUT /api/settings/facts`, the daemon's answer or its refusal in plain words. */
import { afterEach, expect, it, vi } from 'vitest';
import { FACTS_FAILED, FactsError, STREAMER_NOT_SET_UP, putFacts } from './facts.ts';

vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => `http://127.0.0.1:4372${path}` }));
afterEach(() => vi.unstubAllGlobals());

const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

it('PUTs the patch to the facts route and returns the daemon\'s snapshot', async () => {
  const answer = { profile: 'desktop', facts: { streamerSetUp: true, streamingNow: false, streamDrawIn: 'obs-scene' } };
  const fetch = reply(200, answer);
  vi.stubGlobal('fetch', fetch);
  await expect(putFacts({ streamingNow: false })).resolves.toEqual(answer);
  expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:4372/api/settings/facts', expect.objectContaining({ method: 'PUT', body: '{"streamingNow":false}' }));
});

it('a 409 streamer_not_set_up says, in a plain sentence, to set up streamer mode first', async () => {
  vi.stubGlobal('fetch', reply(409, { error: 'streamer_not_set_up', message: 'streaming now needs the streamer set up first' }));
  const err = await putFacts({ streamingNow: true }).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(FactsError);
  expect((err as FactsError).code).toBe('streamer_not_set_up');
  expect((err as FactsError).message).toBe(STREAMER_NOT_SET_UP);
  expect(STREAMER_NOT_SET_UP).toBe('Set up streamer mode first, then you can turn streaming on.');
});

it('any other refusal keeps the daemon\'s message, or a plain fallback with no body', async () => {
  vi.stubGlobal('fetch', reply(400, { error: 'invalid', message: 'streamingNow must be a boolean' }));
  await expect(putFacts({ streamingNow: true })).rejects.toThrow('streamingNow must be a boolean');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
  await expect(putFacts({ streamingNow: true })).rejects.toThrow(FACTS_FAILED);
});
