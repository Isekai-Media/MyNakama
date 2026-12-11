/** The stream's banner follows Stream mode and its own screens. */
import { describe, expect, it } from 'vitest';
import { placeIssues, streamPlace, systemIssues, type IssuesInput } from './issues.ts';

const LIVE: IssuesInput = {
  daemon: 'connected',
  error: null,
  streamerBot: 'disconnected',
  obs: { problem: 'password-wrong' } as IssuesInput['obs'],
  streamer: true,
};

describe('with Stream mode off, the stream raises nothing', () => {
  it('Stream mode off: no Streamer.bot banner and no OBS notice', () => {
    expect(systemIssues({ ...LIVE, streamingNow: false })).toEqual([]);
  });

  it('Stream mode on: today\'s issues return, each marked as the stream\'s', () => {
    const issues = systemIssues({ ...LIVE, streamingNow: true });
    expect(issues.map((i) => [i.id, i.stream])).toEqual([['streamer-bot', true], ['obs', true]]);
  });

  it('the daemon being away is still said with Stream mode off: it is the app\'s, not the stream\'s', () => {
    const issues = systemIssues({ ...LIVE, daemon: 'disconnected', streamingNow: false });
    expect(issues.map((i) => [i.id, i.stream])).toEqual([['daemon', undefined]]);
  });
});

describe('the stream\'s banner shows only on the Streamer section and Settings › Streamer', () => {
  it('the stream\'s places are the Streamer section and the Streamer settings tab, nothing else', () => {
    for (const p of ['/streamer', '/streamer/overlays', '/settings/streamer']) expect(streamPlace(p)).toBe(true);
    for (const p of ['/', '/personas', '/memory', '/settings', '/settings/desktop', '/streamers', '/settings/streamerx']) expect(streamPlace(p)).toBe(false);
  });

  it('off its places, a stream issue never takes the banner; it waits behind the bell', () => {
    const issues = systemIssues({ ...LIVE, streamingNow: true });
    const away = placeIssues(issues, { streamPlace: false });
    expect(away.banner).toBeNull();
    expect(away.notices.map((n) => n.id)).toEqual(['streamer-bot', 'obs']);
    const home = placeIssues(issues, { streamPlace: true });
    expect(home.banner?.id).toBe('streamer-bot');
    expect(home.notices.map((n) => n.id)).toEqual(['obs']);
  });

  it('an app issue still takes the banner anywhere', () => {
    const { banner } = placeIssues(systemIssues({ ...LIVE, daemon: 'disconnected' }), { streamPlace: false });
    expect(banner?.id).toBe('daemon');
  });
});
