/**
 * The mic and speakers the streamer chose (wake word design §D). Only the standard browser calls: `enumerateDevices`
 * to list, `getUserMedia` with `deviceId: { exact }` to capture, `AudioContext.setSinkId` to play.
 *
 * - The choice lives in the daemon's settings (`audio.input` / `audio.output`, `{id, label}`), never localStorage, so
 *   every window shares it. Chromium's ids are per origin (the dev page and the build differ), so a saved device is
 *   found by id, then by label, else the default is used and the line says so.
 * - No label is shown before the mic is allowed. Asking once through the mic's own `getUserMedia` is the one way the
 *   names appear.
 * - The choice applies to this window only: OBS's browser source plays through OBS and is never re-sinked.
 */
import { create } from 'zustand';
import type { AudioDeviceChoice, AudioSettings } from '@nakama/contracts/settings';
import { getSettings } from '../api/settings.ts';

export interface AudioDeviceRow { id: string; label: string }
/** The first row of each list; its empty id means "no device constraint". */
export const SYSTEM_DEFAULT_ROW: AudioDeviceRow = { id: '', label: 'System default' };
export interface AudioDeviceLists { input: AudioDeviceRow[]; output: AudioDeviceRow[]; labelled: boolean }
/** What the panel shows when a saved device could not be used. */
export const DEVICE_FALLBACK = 'Not found, using the default';

/** The last fallback per direction, for the settings panel; null when the chosen device (or the default) is in use. */
interface DeviceNotices { input: string | null; output: string | null }
export const useDeviceNotices = create<DeviceNotices>(() => ({ input: null, output: null }));
const notice = (kind: keyof DeviceNotices, missing: boolean) => useDeviceNotices.setState({ [kind]: missing ? DEVICE_FALLBACK : null });

type Media = Pick<MediaDevices, 'enumerateDevices' | 'getUserMedia'>;
/** Chromium's own entries that only point at another device; the "System default" row stands for them. */
const ALIASES = new Set(['default', 'communications']);
const SETTINGS_READ_MS = 2_000;
const media = (): Media => navigator.mediaDevices;

export async function listAudioDevices(devices: Media = media()): Promise<AudioDeviceLists> {
  const all = await devices.enumerateDevices();
  // A mic's name is the proof of permission; without it no name is shown, a leaked speaker name included.
  const labelled = all.some(d => d.kind === 'audioinput' && d.label);
  const rows = (kind: MediaDeviceKind): AudioDeviceRow[] => [SYSTEM_DEFAULT_ROW, ...all
    .filter(d => d.kind === kind && d.deviceId && !ALIASES.has(d.deviceId))
    .map(d => ({ id: d.deviceId, label: labelled ? d.label : '' }))];
  return { input: rows('audioinput'), output: rows('audiooutput'), labelled };
}

/** One window's lists: asks for the names at most once, and refreshes when a device is plugged or pulled. */
export class AudioDevices {
  private asked = false;
  constructor(private readonly devices: Media & Pick<MediaDevices, 'addEventListener' | 'removeEventListener'> = navigator.mediaDevices) {}
  list(): Promise<AudioDeviceLists> { return listAudioDevices(this.devices); }
  /** The lists with names: if none are allowed yet, the mic is asked once (its track stopped at once). */
  async unlock(): Promise<AudioDeviceLists> {
    const lists = await this.list();
    if (lists.labelled || this.asked) return lists;
    this.asked = true;
    try { (await this.devices.getUserMedia({ audio: true })).getTracks().forEach(track => track.stop()); }
    catch { return lists; }
    return this.list();
  }
  watch(onChange: (lists: AudioDeviceLists) => void): () => void {
    const refresh = () => { void this.list().then(onChange, () => undefined); };
    this.devices.addEventListener('devicechange', refresh);
    return () => this.devices.removeEventListener('devicechange', refresh);
  }
}

/** By id, then by label, else the default (`missing`). Without names nothing can be checked: the saved id is tried. */
export function matchDevice(saved: AudioDeviceChoice | null | undefined, rows: readonly AudioDeviceRow[], labelled: boolean): { id: string | null; missing: boolean } {
  if (!saved || (!saved.id && !saved.label)) return { id: null, missing: false };
  const real = rows.filter(row => row.id);
  const found = real.find(row => row.id === saved.id) ?? (labelled && saved.label ? real.find(row => row.label === saved.label) : undefined);
  if (found) return { id: found.id, missing: false };
  if (!labelled && saved.id) return { id: saved.id, missing: false };
  return { id: null, missing: true };
}

async function resolve(saved: AudioDeviceChoice | null | undefined, kind: 'input' | 'output', devices: Media) {
  if (!saved) return { id: null, missing: false };
  try { const lists = await listAudioDevices(devices); return matchDevice(saved, lists[kind], lists.labelled); }
  catch { return { id: saved.id || null, missing: !saved.id }; }
}

/** A device that is gone, as opposed to a refused permission (which is thrown, never hidden behind the default). */
const gone = (error: unknown) => error instanceof Object && 'name' in error && (error.name === 'OverconstrainedError' || error.name === 'NotFoundError');

/** Opens the chosen mic; a missing one opens the default and says so. */
export async function openMicrophone(audio: MediaTrackConstraints, saved: AudioDeviceChoice | null | undefined, devices: Media = media()): Promise<MediaStream> {
  let { id, missing } = await resolve(saved, 'input', devices);
  if (id) {
    try { const stream = await devices.getUserMedia({ audio: { ...audio, deviceId: { exact: id } } }); notice('input', false); return stream; }
    catch (error) { if (!gone(error)) throw error; missing = true; }
  }
  const stream = await devices.getUserMedia({ audio });
  notice('input', missing);
  return stream;
}

/** The part of a live mic track a device check reads. */
export type MicTrack = Pick<MediaStreamTrack, 'readyState'> & { getSettings?(): Pick<MediaTrackSettings, 'deviceId' | 'groupId'> };

/**
 * Whether an open mic is still on the device `openMicrophone` would choose now, so the mic follows a device
 * change. False when the track ended, its device left the list, the saved mic is back while the default was in
 * use, or (no saved mic) the system default now points at another device. A list that cannot be read is no reason
 * to reopen: only an ended track is.
 */
export async function micStillChosen(track: MicTrack, saved: AudioDeviceChoice | null | undefined, devices: Pick<Media, 'enumerateDevices'> = media()): Promise<boolean> {
  if (track.readyState === 'ended') return false;
  let all: MediaDeviceInfo[];
  try { all = (await devices.enumerateDevices()).filter(d => d.kind === 'audioinput'); } catch { return true; }
  const { deviceId, groupId } = track.getSettings?.() ?? {};
  if (deviceId && !all.some(d => d.deviceId === deviceId)) return false;
  const labelled = all.some(d => d.label);
  const rows = all.filter(d => d.deviceId && !ALIASES.has(d.deviceId)).map(d => ({ id: d.deviceId, label: labelled ? d.label : '' }));
  const target = matchDevice(saved, rows, labelled);
  if (target.id) return target.id === deviceId;
  const systemDefault = all.find(d => d.deviceId === 'default');
  return !systemDefault?.groupId || !groupId || systemDefault.groupId === groupId;
}

/** The part of an AudioContext a sink needs; absent where the browser cannot re-sink. */
interface Sinkable { sinkId?: unknown; setSinkId?(id: string): Promise<void> }

/** Plays the context through the chosen speakers; missing or refused ones stay on the default and say so. */
export async function sinkOutput(ctx: Sinkable, saved: AudioDeviceChoice | null | undefined, devices: Media = media()): Promise<void> {
  if (typeof ctx.setSinkId !== 'function') return;
  let { id, missing } = await resolve(saved, 'output', devices);
  const current = typeof ctx.sinkId === 'string' ? ctx.sinkId : '';
  if (id) {
    if (current === id) { notice('output', false); return; }
    try { await ctx.setSinkId(id); notice('output', false); return; }
    catch { missing = true; }
  }
  if (current) { try { await ctx.setSinkId(''); } catch { /* already the default */ } }
  notice('output', missing);
}

/** The saved choice from the daemon's settings; no answer is the system default. */
export async function readAudioSettings(load: (signal?: AbortSignal) => Promise<{ settings: { audio?: AudioSettings } }> = getSettings): Promise<AudioSettings> {
  try { return (await load(AbortSignal.timeout(SETTINGS_READ_MS))).settings.audio ?? {}; }
  catch { return {}; }
}

/** OBS's browser source (it exposes `window.obsstudio`): its audio is OBS's, whatever this window chose. */
export const inObs = (): boolean => typeof window !== 'undefined' && !!window && 'obsstudio' in window;

/** Applies the saved speakers to a context in this window. Never throws: the voice speaks either way. */
export async function applyChosenOutput(ctx: Sinkable, read: () => Promise<AudioSettings> = readAudioSettings): Promise<void> {
  if (inObs() || typeof ctx.setSinkId !== 'function') return;
  try { await sinkOutput(ctx, (await read()).output); } catch { /* the default stays */ }
}
