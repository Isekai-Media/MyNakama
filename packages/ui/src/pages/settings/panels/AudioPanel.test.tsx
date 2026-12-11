/** Settings → Mic and speakers (wake word design §D, §F, §G): the device lists with "System default" first and
 *  no names before the mic is allowed (asked once, when the panel opens), a refresh on device change, the saved
 *  `audio.input`/`audio.output` `{id,label}`, the fallback notice; the wake words, the name read only, "agent" and "bot"
 *  as switches, "heard as" as plain text; a refused (400) word shown and nothing half-saved; the heard-after-wake list
 *  read only, most heard first. Driven as plain functions with a small hook harness: no browser. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const h = vi.hoisted(() => ({
  slots: [] as unknown[], i: 0, memo: [] as unknown[], mi: 0, effects: [] as (() => unknown)[],
  settings: {} as Record<string, any>, personas: {} as Record<string, any>, refresh: vi.fn(),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (init: unknown) => {
    const i = h.i++;
    if (!(i in h.slots)) h.slots[i] = typeof init === 'function' ? (init as () => unknown)() : init;
    return [h.slots[i], (v: unknown) => { h.slots[i] = typeof v === 'function' ? (v as (s: unknown) => unknown)(h.slots[i]) : v; }];
  },
  useEffect: (fn: () => unknown) => { h.effects.push(fn); },
  useMemo: (fn: () => unknown) => { const i = h.mi++; if (!(i in h.memo)) h.memo[i] = fn(); return h.memo[i]; },
  useSyncExternalStore: (_s: unknown, get: () => unknown) => get(),
  useCallback: (fn: unknown) => fn, useDebugValue: () => undefined, useRef: (v: unknown) => ({ current: v }),
}));
vi.mock('../../../lib/daemon.ts', () => ({ daemonHttpUrl: (p: string) => p }));
// The notice store is the real one; only its React hook reads it straight (zustand binds its own React).
vi.mock('../../../voice/audioDevices.ts', async (original) => {
  const real = await original<typeof import('../../../voice/audioDevices.ts')>();
  return { ...real, useDeviceNotices: Object.assign(() => real.useDeviceNotices.getState(), real.useDeviceNotices) };
});
vi.mock('../../../voice/talkState.ts', () => ({ refreshTalkWake: h.refresh }));
// The wake switch is the chat window's own (TalkControl.test.tsx proves it); here only that the panel draws it.
vi.mock('../../chatWindow/TalkControl.tsx', () => ({ WAKE_HINT: 'wake hint', WakeSwitch: function WakeSwitch() { return null; } }));
vi.mock('../../../store/settings.ts', () => {
  const useSettings = (pick: (s: any) => unknown) => pick(h.settings);
  useSettings.getState = () => h.settings;
  return { useSettings };
});
vi.mock('../../../store/personas.ts', () => {
  const usePersonas = (pick: (s: any) => unknown) => pick(h.personas);
  usePersonas.getState = () => h.personas;
  return { usePersonas };
});

import { Btn, Select, TextField } from '@nakama/kit';
import { HEARD_AFTER_WAKE_ROUTE } from '@nakama/contracts/memory';
import { DEVICE_FALLBACK, useDeviceNotices } from '../../../voice/audioDevices.ts';
import { ACCEPT_HEARD, AUDIO_PANEL_TITLE, AudioPanel, HEARD_EMPTY, HEARD_OFF, HEARD_TITLE, MIC_LABEL, NAMES_HIDDEN, NAME_LABEL, SPEAKERS_LABEL, WAKE_WORDS_MOVED, WakeWordsLink, acceptHeardPatch, heardOrder } from './AudioPanel.tsx';
import { personaTabPath } from '../../../lib/personaSections.ts';
import { SETTINGS_PANELS, panelById } from './registry.ts';

function elements(node: any): ReactElement<any>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object') return [];
  if (typeof node.type === 'function' && ![Select, TextField, Btn, WakeWordsLink].includes(node.type) && node.type.name !== 'Toggle') return [node, ...elements(node.type(node.props))];
  return [node, ...elements(node.props?.children)];
}
const text = (n: any): string => (typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : n?.props ? text(n.props.children) : '');
const all = (tree: any): string => elements(tree).map(text).join(' | ');

// ── The machine: two mics, one speaker; names hidden until getUserMedia is allowed. ───────────────────────────────
let allowed = false;
let devices: Array<{ kind: MediaDeviceKind; deviceId: string; label: string }> = [];
let onDeviceChange: (() => void) | null = null;
const media = {
  enumerateDevices: vi.fn(async () => devices.map((d) => ({ ...d, label: allowed ? d.label : '', groupId: '', toJSON: () => ({}) }))),
  getUserMedia: vi.fn(async () => { allowed = true; return { getTracks: () => [{ stop: vi.fn() }] }; }),
  addEventListener: vi.fn((_t: string, cb: () => void) => { onDeviceChange = cb; }),
  removeEventListener: vi.fn(() => { onDeviceChange = null; }),
};
let heardReply: { ok: boolean; body?: unknown } = { ok: true, body: { v: 1, rows: 0, words: [] } };
const fetchMock = vi.fn(async (_url: string) => ({ ok: heardReply.ok, status: heardReply.ok ? 200 : 503, json: async () => heardReply.body }));

const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
let cleanups: Array<() => void> = [];
const render = () => { h.i = 0; h.mi = 0; h.effects = []; return AudioPanel(); };
async function mount() {
  render();
  cleanups = h.effects.map((fn) => fn()).filter((c): c is () => void => typeof c === 'function');
  await flush();
  return render();
}
const selectOf = (tree: any, label: string) => elements(tree).find((n) => n.type === Select && n.props.label === label)!;

beforeEach(() => {
  h.slots = []; h.memo = []; h.refresh.mockReset(); cleanups.forEach((c) => c()); cleanups = [];
  allowed = false; onDeviceChange = null;
  devices = [
    { kind: 'audioinput', deviceId: 'default', label: 'Default - Shure MV7' },
    { kind: 'audioinput', deviceId: 'mv7', label: 'Shure MV7' },
    { kind: 'audioinput', deviceId: 'cam', label: 'Webcam mic' },
    { kind: 'audiooutput', deviceId: 'hp', label: 'Headphones' },
  ];
  media.getUserMedia.mockClear(); media.enumerateDevices.mockClear();
  vi.stubGlobal('navigator', { mediaDevices: media });
  vi.stubGlobal('fetch', fetchMock); fetchMock.mockClear();
  heardReply = { ok: true, body: { v: 1, rows: 0, words: [] } };
  useDeviceNotices.setState({ input: null, output: null });
  h.settings = {
    snapshot: { settings: { conversation: { silenceMs: 1500 } } }, error: null, load: vi.fn(),
    save: vi.fn(async (patch: any) => {
      const s = h.settings.snapshot.settings;
      h.settings.snapshot = { settings: { ...s, ...(patch.audio ? { audio: { ...s.audio, ...patch.audio } } : {}), conversation: { ...s.conversation, ...patch.conversation } } };
      h.settings.error = null;
    }),
  };
  const sable = { id: 'sable', name: 'sable', displayName: 'Sable', avatar: { enabled: true } };
  const rook = { id: 'rook', name: 'rook', displayName: 'Rook', avatar: {} };
  h.personas = { byId: { sable, rook }, order: ['sable', 'rook'], refresh: vi.fn() };
});

it('is one More row, "Mic and speakers", beside "Talking together" and "Voice"', () => {
  const ids = SETTINGS_PANELS.map((p) => p.id);
  expect(panelById('audio')).toMatchObject({ title: AUDIO_PANEL_TITLE, Panel: AudioPanel });
  expect(AUDIO_PANEL_TITLE).toBe('Mic and speakers');
  expect(ids.indexOf('audio')).toBe(ids.indexOf('voice') + 1);
  expect(ids.indexOf('voice')).toBe(ids.indexOf('conversation') + 1);
});

it('before the mic is allowed it shows no device name; opening the panel asks once, then the names come, "System default" first', async () => {
  const first = render();
  expect(selectOf(first, MIC_LABEL).props.choices).toEqual([{ id: '', label: 'System default' }]);
  expect(all(first)).toContain(NAMES_HIDDEN);
  // A machine that refuses: the lists stay nameless, and the mic is asked only once.
  media.getUserMedia.mockImplementationOnce(async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); });
  h.effects.forEach((fn) => { const c = fn(); if (typeof c === 'function') cleanups.push(c as () => void); }); await flush();
  let tree = render();
  expect(media.getUserMedia).toHaveBeenCalledTimes(1);
  expect(selectOf(tree, MIC_LABEL).props.choices).toEqual([{ id: '', label: 'System default' }, { id: 'mv7', label: 'Microphone 1' }, { id: 'cam', label: 'Microphone 2' }]);
  expect(JSON.stringify(selectOf(tree, MIC_LABEL).props.choices)).not.toContain('Shure');
  // Allowed (a new panel opening): asked once, the names show, and the "default" alias is the System default row.
  cleanups.forEach((c) => c()); cleanups = []; h.slots = []; h.memo = [];
  tree = await mount();
  expect(media.getUserMedia).toHaveBeenCalledTimes(2);
  expect(media.getUserMedia).toHaveBeenLastCalledWith({ audio: true });
  expect(selectOf(tree, MIC_LABEL).props.choices).toEqual([{ id: '', label: 'System default' }, { id: 'mv7', label: 'Shure MV7' }, { id: 'cam', label: 'Webcam mic' }]);
  expect(selectOf(tree, SPEAKERS_LABEL).props.choices).toEqual([{ id: '', label: 'System default' }, { id: 'hp', label: 'Headphones' }]);
  expect(all(tree)).not.toContain(NAMES_HIDDEN);
});

it('refreshes when a device is plugged in, and stops listening when it closes', async () => {
  await mount();
  devices.push({ kind: 'audioinput', deviceId: 'yeti', label: 'Yeti' });
  onDeviceChange!(); await flush();
  expect(selectOf(render(), MIC_LABEL).props.choices.map((c: any) => c.label)).toContain('Yeti');
  cleanups.forEach((c) => c()); cleanups = [];
  expect(media.removeEventListener).toHaveBeenCalled();
});

it('a choice is saved as audio.input / audio.output {id,label}; System default saves null; the saved one shows chosen', async () => {
  let tree = await mount();
  selectOf(tree, MIC_LABEL).props.onChange('mv7'); await flush();
  expect(h.settings.save).toHaveBeenLastCalledWith({ audio: { input: { id: 'mv7', label: 'Shure MV7' } } });
  selectOf(render(), SPEAKERS_LABEL).props.onChange('hp'); await flush();
  expect(h.settings.save).toHaveBeenLastCalledWith({ audio: { output: { id: 'hp', label: 'Headphones' } } });
  tree = render();
  expect(selectOf(tree, MIC_LABEL).props.value).toBe('mv7');
  expect(selectOf(tree, SPEAKERS_LABEL).props.value).toBe('hp');
  selectOf(tree, MIC_LABEL).props.onChange(''); await flush();
  expect(h.settings.save).toHaveBeenLastCalledWith({ audio: { input: null } });
  // A device choice is not a wake change: no open mic is told.
  expect(h.refresh).not.toHaveBeenCalled();
});

it('a saved device that is gone shows System default chosen, and the fallback notice is shown', async () => {
  h.settings.snapshot.settings.audio = { input: { id: 'gone', label: 'Old mic' } };
  await mount();
  useDeviceNotices.setState({ input: DEVICE_FALLBACK, output: null });
  const tree = render();
  expect(selectOf(tree, MIC_LABEL).props.value).toBe('');
  const notice = elements(tree).find((n) => n.props?.['data-device-notice'] === 'input');
  expect(text(notice)).toBe('Not found, using the default');
  expect(elements(tree).find((n) => n.props?.['data-device-notice'] === 'output')).toBeUndefined();
});

it('its name is shown read only; the wake words and "agent"/"bot" are gone (D6)', async () => {
  h.settings.snapshot.settings.conversation.wake = { on: true, words: ['hey'], general: { agent: true } }; // old settings still load
  const tree = await mount();
  expect(text(elements(tree).find((n) => n.props?.['data-companion-name'] !== undefined))).toBe('Sable');
  expect(all(tree)).toContain(NAME_LABEL);
  expect(elements(tree).some((n) => n.type === TextField && /wake words/i.test(n.props.label))).toBe(false);
  expect(elements(tree).some((n) => (n.type as any)?.name === 'Toggle' && /agent|bot/i.test(n.props.label))).toBe(false);
  expect(all(tree)).not.toMatch(/"agent"|"bot"|Wake words/);
});

// One store, one editor. The per-persona "heard as" fields left this panel for
// the persona's Voice tab (`pages/personas/WakeWordsBox.tsx`); one line and a link to the companion's Voice tab stay.
it('no per-persona "heard as" field here: one line points at the persona’s Voice tab, linked for the companion', async () => {
  h.settings.snapshot.settings.conversation.wake = { on: true, heardAs: { rook: ['ruk', 'rok'] } };
  const tree = await mount();
  expect(elements(tree).some((n) => n.type === TextField)).toBe(false);
  expect(all(tree)).toContain(WAKE_WORDS_MOVED);
  const link = elements(tree).find((n) => n.type === WakeWordsLink)!;
  expect(link.props.personaId).toBe('sable'); // the companion: the persona with the avatar on
  expect(personaTabPath(link.props.personaId, 'voice')).toBe('/personas/sable?tab=voice');
  expect(h.settings.save).not.toHaveBeenCalled();
});

it('before there is a companion the line stays and no link is drawn', async () => {
  h.personas = { byId: {}, order: [], refresh: vi.fn() };
  const tree = await mount();
  expect(all(tree)).toContain(WAKE_WORDS_MOVED);
  expect(elements(tree).some((n) => n.type === WakeWordsLink)).toBe(false);
});

it('a tap the daemon refuses (400) shows its message; nothing is half-saved and the mic is not refreshed', async () => {
  h.settings.snapshot.settings.conversation.wake = { on: true };
  heardReply = { ok: true, body: { v: 1, rows: 1, words: [{ word: 'herodius', count: 2, lastAt: 1 }] } };
  const before = JSON.stringify(h.settings.snapshot);
  h.settings.save = vi.fn(async () => { h.settings.error = 'update settings failed (400): a heard-as name is 1 to 3 words'; });
  let tree = await mount();
  elements(elements(tree).find((n) => n.props?.['data-heard-word'] === 'herodius')).find((n) => n.type === Btn)!.props.onClick();
  await flush();
  tree = render();
  expect(text(elements(tree).find((n) => n.props?.role === 'alert'))).toBe('update settings failed (400): a heard-as name is 1 to 3 words');
  expect(JSON.stringify(h.settings.snapshot)).toBe(before);
  expect(h.refresh).not.toHaveBeenCalled();
});

it('"heard near its name" (D4) is read from the route: the word and its count, most heard first', async () => {
  expect(HEARD_TITLE).toBe('Heard near its name');
  heardReply = { ok: true, body: { v: 1, rows: 9, words: [{ word: 'draggy', count: 2, lastAt: 1 }, { word: 'sabel', count: 5, lastAt: 2 }, { word: 'able', count: 2, lastAt: 3 }] } };
  const tree = await mount();
  expect(fetchMock).toHaveBeenCalledWith(HEARD_AFTER_WAKE_ROUTE, expect.anything());
  const rows = elements(tree).filter((n) => n.props?.['data-heard-word'] !== undefined);
  expect(rows.map((r) => text(r))).toEqual(['sabel5×Add as Sable', 'able2×Add as Sable', 'draggy2×Add as Sable']); // each with its one tap (item 3)
  // No switch and no field in the list, and showing it saved nothing: a line is kept only on the streamer's tap.
  const list = elements(tree).find((n) => n.type === 'ul' && n.props['aria-label'] === HEARD_TITLE)!;
  expect(elements(list).some((n) => n.type === TextField || n.type === 'button')).toBe(false);
  expect(h.settings.save).not.toHaveBeenCalled();
});

// Item 3 ("make the heard list one tap … for every user that comes across
// this issue they can just add it"): each line can be accepted as a spelling of the companion's name with one tap.
it('one tap accepts a heard line as a spelling of the companion: saved into its "heard as", the rest kept, the wake refreshed', async () => {
  h.settings.snapshot.settings.conversation.wake = { on: true, words: ['hey'], heardAs: { sable: ['sabel'], rook: ['ruk'] } };
  heardReply = { ok: true, body: { v: 1, rows: 9, words: [{ word: 'herodius', count: 2, lastAt: 1 }, { word: 'sabel', count: 5, lastAt: 2 }] } };
  let tree = await mount();
  const accept = (word: string, t: any) => elements(elements(t).find((n) => n.props?.['data-heard-word'] === word)).find((n) => n.type === Btn);
  // Already one of its spellings: nothing to accept.
  expect(accept('sabel', tree)).toBeUndefined();
  const btn = accept('herodius', tree)!;
  expect(text(btn)).toBe(ACCEPT_HEARD('Sable'));
  btn.props.onClick(); await flush();
  expect(h.settings.save).toHaveBeenCalledTimes(1);
  expect(h.settings.save).toHaveBeenLastCalledWith({ conversation: { wake: { on: true, words: ['hey'], heardAs: { sable: ['sabel', 'herodius'], rook: ['ruk'] } } } });
  expect(h.refresh).toHaveBeenCalledTimes(1);
  tree = render();
  expect(accept('herodius', tree)).toBeUndefined();
  expect(h.settings.snapshot.settings.conversation.wake.heardAs.sable).toEqual(['sabel', 'herodius']);
});

it('the accept patch: no duplicate, never the name itself, and the per-persona cap holds; a retired word may be a spelling now', () => {
  const wake = { on: true, words: ['hey', 'yo'], heardAs: { sable: ['sabel'] } };
  expect(acceptHeardPatch(wake, 'sable', 'Sable', 'herodius')).toEqual({ conversation: { wake: { ...wake, heardAs: { sable: ['sabel', 'herodius'] } } } });
  expect(acceptHeardPatch(wake, 'sable', 'Sable', 'bot')).not.toBeNull();
  for (const word of ['sabel', 'SABEL', 'sable', '']) expect(acceptHeardPatch(wake, 'sable', 'Sable', word), word).toBeNull();
  const full = { on: true, heardAs: { sable: Array.from({ length: 12 }, (_, i) => `s${i}`) } };
  expect(acceptHeardPatch(full, 'sable', 'Sable', 'herodius')).toBeNull();
});

it('the heard list says so when empty, and when the record is off', async () => {
  expect(all(await mount())).toContain(HEARD_EMPTY);
  heardReply = { ok: false };
  cleanups.forEach((c) => c()); cleanups = []; h.slots = []; h.memo = [];
  expect(all(await mount())).toContain(HEARD_OFF);
});

it('the heard list is ordered most heard first, then by word', () => {
  expect(heardOrder([{ word: 'b', count: 1, lastAt: 0 }, { word: 'a', count: 1, lastAt: 0 }, { word: 'c', count: 3, lastAt: 0 }]).map((w) => w.word)).toEqual(['c', 'a', 'b']);
});

it('the wake switch itself is drawn first in the name section, with its hint (the toggle a desktop user sees)', async () => {
  const tree = await mount();
  const nodes = elements(tree);
  const sw = nodes.findIndex((n) => (n.type as any)?.name === 'WakeSwitch');
  const words = nodes.findIndex((n) => n.props?.['data-wake-words-moved'] !== undefined);
  expect(sw).toBeGreaterThan(-1);
  expect(sw).toBeLessThan(words);
  expect(all(tree)).toContain('wake hint');
});
