import { describe, expect, it } from 'vitest';
import { OVERLAYS, OVERLAY_KEEP_OUT, isOverlayId, overlayAtPath, overlayById, overlaySettingsEvent } from './overlays.js';

describe('the overlay registry', () => {
  it('declares the chat and the companion, each with every field', () => {
    expect(OVERLAYS.map(o => o.id)).toEqual(['chat', 'companion']);
    for (const o of OVERLAYS) {
      expect(o.name).toBeTruthy();
      expect(o.path.startsWith('/overlay/')).toBe(true);
      expect(o.listens.length).toBeGreaterThan(0);
      expect(o.settingsKey).toBeTruthy();
      expect(o.place).toBeTruthy();
    }
    expect(new Set(OVERLAYS.map(o => o.id)).size).toBe(OVERLAYS.length);
    expect(new Set(OVERLAYS.map(o => o.path)).size).toBe(OVERLAYS.length);
    expect(new Set(OVERLAYS.map(o => o.place)).size).toBe(OVERLAYS.length);
  });

  it('a settings event is a rule of the id; the chat keeps chat.overlay.settings', () => {
    expect(overlaySettingsEvent('chat')).toBe('chat.overlay.settings');
    expect(overlaySettingsEvent('follow_alert')).toBe('follow_alert.overlay.settings');
    expect(overlayById('chat').listens).toContain('chat.overlay.settings');
    expect(overlayById('chat').settingsKey).toBe('chatOverlay');
  });

  it('a path is recognised on its exact path only: the desk, the settings page and the test stage are not overlays', () => {
    expect(overlayAtPath('/overlay/chat')).toBe('chat');
    expect(overlayAtPath('/overlay/chat/')).toBe('chat');
    expect(overlayAtPath('/overlay/avatar')).toBe('companion');
    for (const page of ['/overlay/chat/desk', '/overlay/chat/settings', '/overlay', '/', '/overlay/chatx', '/OVERLAY/CHAT'])
      expect(overlayAtPath(page)).toBeUndefined();
  });

  it('isOverlayId reads only a registered id', () => {
    expect(isOverlayId('chat')).toBe(true);
    expect(isOverlayId('companion')).toBe(true);
    for (const v of ['desk', 'avatar', '', null, undefined, 1]) expect(isOverlayId(v)).toBe(false);
  });

  it('every overlay keeps the companion out by default, its switch declared under the streamer setup (no new store)', () => {
    for (const o of OVERLAYS) expect(o.keepsOutByDefault).toBe(true);
    expect(OVERLAY_KEEP_OUT).toEqual({ settingsKey: 'streamerSetup', field: 'overlayKeepOut' });
  });
});
