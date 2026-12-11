import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ shell: true, invoke: vi.fn() }));
vi.mock('./daemon.ts', () => ({ isTauri: () => mocks.shell }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
import { signModerationClick, prepareModerationBan } from './moderationSign.ts';
const request = { action: 'timeout', platform: 'twitch', targetId: '1001', targetName: 'spambot9', durationSec: 600 } as const;
// Unit fixtures exercise the branch only; they are not evidence of a native gesture.
const click = () => ({ isTrusted: true, type: 'click', button: 0 }) as MouseEvent;
const scriptedClick = () => {
  const event = new Event('click');
  Object.defineProperty(event, 'button', { value: 0 });
  return event;
};
beforeEach(() => { vi.clearAllMocks(); mocks.shell = true; mocks.invoke.mockResolvedValue({ nonce: 'n', expiresAt: 1, sig: 's' }); });

it('scripted DOM activation requests no proof', async () => {
  await expect(signModerationClick(scriptedClick(), request)).rejects.toThrow('trusted');
  expect(mocks.invoke).not.toHaveBeenCalled();
});
it.each(['pointermove', 'focus', 'keyup'])('a trusted %s is not activation', async type => {
  await expect(signModerationClick({ ...click(), type } as Event, request)).rejects.toThrow('trusted');
  expect(mocks.invoke).not.toHaveBeenCalled();
});
it('a browser never requests a shell proof', async () => {
  mocks.shell = false;
  await expect(signModerationClick(click(), request)).rejects.toThrow('desktop');
  expect(mocks.invoke).not.toHaveBeenCalled();
});
it.each(['Enter', ' '])('a fresh trusted %s key activation signs the exact snapshot', async key => {
  const signed = await signModerationClick({ isTrusted: true, type: 'keydown', key, repeat: false } as KeyboardEvent, request);
  expect(mocks.invoke).toHaveBeenCalledWith('sign_moderation', { request });
  expect(signed.request).toEqual(request);
});
it('an activation is consumed once and a repeated key is rejected', async () => {
  const event = click();
  await signModerationClick(event, request);
  await expect(signModerationClick(event, request)).rejects.toThrow('used');
  await expect(signModerationClick({ isTrusted: true, type: 'keydown', key: 'Enter', repeat: true } as KeyboardEvent, request)).rejects.toThrow('trusted');
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
});
it('ban cannot bypass the separately trusted confirmation', async () => {
  await expect(signModerationClick(click(), { ...request, action: 'ban', confirmed: true })).rejects.toThrow('confirmation');
  const confirm = prepareModerationBan(click(), { ...request, action: 'ban' });
  await expect(confirm(scriptedClick())).rejects.toThrow('trusted');
  expect(mocks.invoke).not.toHaveBeenCalled();
});
it('ban preparation itself requires a trusted first activation', () => {
  expect(() => prepareModerationBan(scriptedClick(), { ...request, action: 'ban' })).toThrow('trusted');
  expect(mocks.invoke).not.toHaveBeenCalled();
});
it('ban freezes the first target and spends the second click once', async () => {
  const mutable = { ...request, action: 'ban' as const };
  const first = click();
  const confirm = prepareModerationBan(first, mutable);
  mutable.targetName = 'changed' as typeof mutable.targetName;
  await expect(confirm(first)).rejects.toThrow('used');
  const signed = await confirm(click());
  expect(signed.request.targetName).toBe('spambot9');
  expect(signed.request.confirmed).toBe(true);
  await expect(confirm(click())).rejects.toThrow('used');
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
});
