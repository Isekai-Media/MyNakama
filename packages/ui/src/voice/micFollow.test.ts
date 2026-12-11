/** The follower alone: event-driven, bounded, and final on a failed reopen (the P3 rule: no loop, no timer). */
import { expect, it, vi } from 'vitest';
import { followMic, MIC_LOST } from './micFollow.ts';

const live = () => Object.assign(new EventTarget(), { readyState: 'live' as MediaStreamTrackState, getSettings: () => ({ deviceId: 'yeti', groupId: 'g' }) });
function setup(reopen = vi.fn(async () => {})) {
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const media = Object.assign(new EventTarget(), {
    enumerateDevices: vi.fn(async () => { await gate; return [{ kind: 'audioinput', deviceId: 'yeti', groupId: 'g', label: 'Yeti' }] as MediaDeviceInfo[]; }),
  });
  const lost = vi.fn();
  const follower = followMic({ saved: async () => ({ id: 'yeti', label: 'Yeti' }), reopen, lost, media });
  return { media, lost, reopen, follower, release };
}

it('a burst of device changes folds into at most two checks', async () => {
  const f = setup(); f.follower.watch(live());
  for (let i = 0; i < 5; i++) f.media.dispatchEvent(new Event('devicechange'));
  f.release();
  await vi.waitFor(() => expect(f.media.enumerateDevices).toHaveBeenCalledTimes(2));
  await new Promise(r => setTimeout(r, 10));
  expect(f.media.enumerateDevices).toHaveBeenCalledTimes(2);
  expect(f.reopen).not.toHaveBeenCalled();
  f.follower.stop();
});

it('a failed reopen calls lost once with the reason, and later events do nothing', async () => {
  const f = setup(vi.fn(async () => { throw new Error('NotFoundError'); })); f.release();
  const track = live(); f.follower.watch(track);
  track.readyState = 'ended'; track.dispatchEvent(new Event('ended'));
  await vi.waitFor(() => expect(f.lost).toHaveBeenCalledOnce());
  expect(f.lost.mock.calls[0]![0].message).toBe(MIC_LOST);
  f.media.dispatchEvent(new Event('devicechange')); track.dispatchEvent(new Event('ended'));
  await new Promise(r => setTimeout(r, 10));
  expect(f.reopen).toHaveBeenCalledOnce(); expect(f.lost).toHaveBeenCalledOnce();
});

it('after stop, nothing listens', async () => {
  const f = setup(); f.release(); const track = live(); f.follower.watch(track); f.follower.stop();
  track.readyState = 'ended'; track.dispatchEvent(new Event('ended')); f.media.dispatchEvent(new Event('devicechange'));
  await new Promise(r => setTimeout(r, 10));
  expect(f.reopen).not.toHaveBeenCalled(); expect(f.media.enumerateDevices).not.toHaveBeenCalled();
});
