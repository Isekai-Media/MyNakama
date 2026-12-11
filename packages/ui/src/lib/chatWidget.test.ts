import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ shell: true, label: 'main', get: vi.fn(), profile: vi.fn(), invoke: vi.fn(), close: vi.fn(), currentWindow: vi.fn(), external: vi.fn() }));
vi.mock('./daemon.ts', () => ({ isTauri: () => mocks.shell, daemonHttpUrl: (path: string) => 'http://127.0.0.1:4372' + path }));
vi.mock('./openLink.ts', () => ({ openExternal: mocks.external }));
vi.mock('../api/settings.ts', () => ({ getSettings: mocks.get }));
vi.mock('../api/profile.ts', () => ({ getProfile: mocks.profile }));
import { profileSnapshot } from '../shell/moduleSnapshot.fixture.ts';
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: mocks.currentWindow }));
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.shell = true;
  mocks.label = 'main';
  vi.stubGlobal('window', {});
  mocks.currentWindow.mockImplementation(() => ({ label: mocks.label, close: mocks.close }));
  mocks.get.mockResolvedValue({ settings: { chatWindow: { openAtStart: true } } });
  mocks.profile.mockResolvedValue(profileSnapshot('streamer'));
  mocks.invoke.mockResolvedValue(undefined);
});
afterEach(() => { vi.unstubAllGlobals(); });

it('returns false without a window, without consulting shell metadata', async () => {
  vi.stubGlobal('window', undefined);
  mocks.label = 'nakama-chat';
  const { isChatWidget } = await import('./chatWidget.ts');
  expect(isChatWidget()).toBe(false);
  expect(mocks.currentWindow).not.toHaveBeenCalled();
});
it('returns false in an ordinary browser without consulting shell metadata', async () => {
  mocks.shell = false;
  const { isChatWidget } = await import('./chatWidget.ts');
  expect(isChatWidget()).toBe(false);
  expect(mocks.currentWindow).not.toHaveBeenCalled();
});
it.each(['main', 'nakama-chat', 'stage-preview', 'presenter'])('identifies only the widget shell window: %s', async label => {
  mocks.label = label;
  const { isChatWidget } = await import('./chatWidget.ts');
  expect(isChatWidget()).toBe(label === 'nakama-chat');
});
it('returns false rather than throwing when shell metadata is unavailable', async () => {
  mocks.currentWindow.mockImplementation(() => { throw new Error('window metadata unavailable'); });
  const { isChatWidget } = await import('./chatWidget.ts');
  expect(isChatWidget()).toBe(false);
});

it('opens once after reading the saved opt-in, even when the startup effect is repeated', async () => {
  const { openChatWidgetAtStart } = await import('./chatWidget.ts');
  await Promise.all([openChatWidgetAtStart(), openChatWidgetAtStart()]);
  expect(mocks.get).toHaveBeenCalledTimes(1);
  expect(mocks.profile).toHaveBeenCalledTimes(1);
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  expect(mocks.invoke).toHaveBeenCalledWith('open_chat_widget');
});
it.each([{}, { openAtStart: false }, { openAtStart: 'true' }])('does not open for an unset, false or malformed preference: %j', async preference => {
  mocks.get.mockResolvedValueOnce({ settings: { chatWindow: preference } });
  await (await import('./chatWidget.ts')).openChatWidgetAtStart();
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(mocks.profile).not.toHaveBeenCalled(); // the profile is asked only when the preference says open
});
it('propagates a startup failure for the main window to report', async () => {
  mocks.get.mockRejectedValueOnce(new Error('daemon unavailable'));
  await expect((await import('./chatWidget.ts')).openChatWidgetAtStart()).rejects.toThrow('daemon unavailable');
});
it.each(['desktop', 'streamer', null] as const)('opens only where the chat watcher belongs to the profile: %j', async profile => {
  mocks.profile.mockResolvedValueOnce(profileSnapshot(profile));
  await (await import('./chatWidget.ts')).openChatWidgetAtStart();
  expect(mocks.invoke).toHaveBeenCalledTimes(profile === 'streamer' ? 1 : 0);
});
it('never opens when the profile cannot be read, and reports it', async () => {
  mocks.profile.mockRejectedValueOnce(new Error('profile unavailable'));
  await expect((await import('./chatWidget.ts')).openChatWidgetAtStart()).rejects.toThrow('profile unavailable');
  expect(mocks.invoke).not.toHaveBeenCalled();
});
it('never starts from a browser, the widget, or another shell window', async () => {
  const { openChatWidgetAtStart } = await import('./chatWidget.ts');
  mocks.shell = false;
  await openChatWidgetAtStart();
  mocks.shell = true;
  for (const label of ['nakama-chat', 'stage-preview', 'presenter']) {
    mocks.label = label;
    await openChatWidgetAtStart();
  }
  expect(mocks.get).not.toHaveBeenCalled();
});
it('the close action only closes the widget itself', async () => {
  const { closeChatWidget } = await import('./chatWidget.ts');
  await closeChatWidget();
  expect(mocks.close).not.toHaveBeenCalled();
  mocks.label = 'nakama-chat';
  await closeChatWidget();
  expect(mocks.close).toHaveBeenCalledTimes(1);
});

it('the one open-chat door: the shell opens (or brings forward) the widget, never the browser', async () => {
  const { openChat } = await import('./chatWidget.ts');
  await openChat();
  expect(mocks.invoke).toHaveBeenCalledWith('open_chat_widget');
  expect(mocks.external).not.toHaveBeenCalled();
});
it('the one open-chat door: outside the shell it opens the desk address in the browser', async () => {
  mocks.shell = false;
  const { openChat } = await import('./chatWidget.ts');
  await openChat();
  expect(mocks.external).toHaveBeenCalledWith('http://127.0.0.1:4372/overlay/chat/desk');
  expect(mocks.invoke).not.toHaveBeenCalled();
});
it('the one open-chat door passes a refusal on to its caller', async () => {
  mocks.invoke.mockRejectedValueOnce(new Error('Cannot open Nakama Chat: no display'));
  const { openChat } = await import('./chatWidget.ts');
  await expect(openChat()).rejects.toThrow('Cannot open Nakama Chat: no display');
});
