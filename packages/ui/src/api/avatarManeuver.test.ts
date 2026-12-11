/** M1 and S1 on the wire: the studio's maneuver request, and a silent test alert. */
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ daemonHttpUrl: (path: string) => `http://127.0.0.1:3747${path}`, daemonWsUrl: (path: string) => path }));
import { postAvatarAlert, postAvatarManeuver } from './avatar.ts';

afterEach(() => { vi.unstubAllGlobals(); });

it('M1: posts the clip to the maneuver route, and a refusal throws', async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, status: 202 }).mockResolvedValueOnce({ ok: false, status: 400 });
  vi.stubGlobal('fetch', fetchMock);
  await postAvatarManeuver('fly_flip');
  expect(fetchMock).toHaveBeenCalledWith('http://127.0.0.1:3747/api/avatar/maneuver', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clip: 'fly_flip' }) });
  await expect(postAvatarManeuver('fly_roll')).rejects.toThrow('avatar maneuver 400');
});

it('S1: a test alert sends speak as given', async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal('fetch', fetchMock);
  await postAvatarAlert('follow', { user: 'TestViewer', speak: false });
  expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ kind: 'follow', user: 'TestViewer', speak: false });
});
