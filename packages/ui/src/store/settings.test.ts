import { beforeEach, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn(), reset: vi.fn() }));
vi.mock('../api/settings.ts', () => ({ getSettings: h.get, updateSettings: h.update, resetCompanionPrefs: h.reset }));
import { useSettings } from './settings.ts';
import { DEFAULT_COMPANION_EVENTS, DEFAULT_COMPANION_IDLE } from '../lib/companionBehaviour.ts';

const prefs = { size: 1, monitor: null, quietHours: { enabled: false, start: '22:00', end: '08:00' }, sleepWhenFullscreen: true, species: null, stretchReminder: null, goodMorning: null, bedtime: null, quietWhileGaming: null, bubbleFollow: true, showFps: false, energy: null, range: null, frameCap: null, idleRate: null, events: structuredClone(DEFAULT_COMPANION_EVENTS), idle: { ...DEFAULT_COMPANION_IDLE } };
const snap = (companion = prefs) => ({ settings: { companion, theme: 'dark' }, botUsernames: { configured: [], learned: [] }, sbState: 'disconnected' });

beforeEach(() => {
  useSettings.setState({ snapshot: null, error: null });
  h.get.mockReset().mockResolvedValue(snap());
  h.update.mockReset().mockResolvedValue(snap({ ...prefs, size: 1.5 }));
  h.reset.mockReset().mockResolvedValue({ ...snap(), memoriesKept: true });
});

it('loads, saves a patch and keeps the daemon\'s answer', async () => {
  await useSettings.getState().load();
  expect(useSettings.getState().snapshot?.settings.companion?.size).toBe(1);
  await useSettings.getState().save({ companion: { size: 1.5 } });
  expect(h.update).toHaveBeenCalledWith({ companion: { size: 1.5 } });
  expect(useSettings.getState().snapshot?.settings.companion?.size).toBe(1.5);
});

it('a failed save says why and keeps what was there', async () => {
  await useSettings.getState().load();
  h.update.mockRejectedValue(new Error('quietHours.start must be HH:MM'));
  await useSettings.getState().save({ companion: { quietHours: { start: 'x' } } });
  expect(useSettings.getState().error).toContain('HH:MM');
  expect(useSettings.getState().snapshot?.settings.companion?.size).toBe(1);
});

it('reset goes through its own route', async () => {
  await useSettings.getState().resetCompanion();
  expect(h.reset).toHaveBeenCalledTimes(1);
  expect(useSettings.getState().snapshot?.settings.companion).toEqual(prefs);
});

it('a companion.live event lays the energy in force on the snapshot; the next save answer replaces it', async () => {
  await useSettings.getState().load();
  useSettings.getState().applyLive({ energy: 'idle', distance: { level: 'far', connected: true } });
  expect(useSettings.getState().snapshot?.live).toEqual({ energy: 'idle', distance: { level: 'far', connected: true } });
  expect(useSettings.getState().snapshot?.settings.companion?.energy).toBeNull(); // the saved setting is not touched
  h.update.mockResolvedValue({ ...snap(), live: { energy: null } });
  await useSettings.getState().save({ companion: { energy: 'calm' } });
  expect(useSettings.getState().snapshot?.live).toEqual({ energy: null });
});

it('a companion.live event before the settings are loaded is not lost: the load reads it', async () => {
  useSettings.getState().applyLive({ energy: 'idle', distance: { level: null, connected: false } });
  expect(useSettings.getState().snapshot).toBeNull();
  h.get.mockResolvedValue({ ...snap(), live: { energy: 'idle' } });
  await useSettings.getState().load();
  expect(useSettings.getState().snapshot?.live).toEqual({ energy: 'idle' });
});

it('a companion.prefs event from elsewhere (the tray, another window) updates the screen', async () => {
  await useSettings.getState().load();
  useSettings.getState().applyCompanion({ ...prefs, sleepWhenFullscreen: false });
  expect(useSettings.getState().snapshot?.settings.companion?.sleepWhenFullscreen).toBe(false);
});

it('Show FPS counter saves as a companion patch, and a companion.prefs event from another window shows it', async () => {
  await useSettings.getState().load();
  h.update.mockResolvedValue(snap({ ...prefs, showFps: true }));
  await useSettings.getState().save({ companion: { showFps: true } });
  expect(h.update).toHaveBeenCalledWith({ companion: { showFps: true } });
  expect(useSettings.getState().snapshot?.settings.companion?.showFps).toBe(true);
  useSettings.getState().applyCompanion({ ...prefs, showFps: false });
  expect(useSettings.getState().snapshot?.settings.companion?.showFps).toBe(false);
});
