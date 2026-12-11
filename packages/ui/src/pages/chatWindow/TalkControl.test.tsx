import { beforeEach, expect, it, vi } from 'vitest';
import { EMPTY_TALK } from '../../voice/talkController.ts';
const h = vi.hoisted(() => ({ local: false, native: true, talk: {} as any, status: {} as any,
  request: vi.fn(), start: vi.fn(), stop: vi.fn(), refresh: vi.fn(), settings: {} as Record<string, any> }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useEffect: () => undefined }));
vi.mock('../../lib/chatWidget.ts', () => ({ isChatWidget: () => h.native }));
vi.mock('../../voice/talkState.ts', async importOriginal => ({ ...await importOriginal<typeof import('../../voice/talkState.ts')>(),
  useTalk: () => h.talk, useTalkOwner: (pick: any) => pick({ present: h.local }), startTalk: h.start, stopTalk: h.stop, refreshTalkWake: h.refresh }));
vi.mock('../../store/settings.ts', () => {
  const useSettings = (pick: (s: any) => unknown) => pick(h.settings);
  useSettings.getState = () => h.settings;
  return { useSettings };
});
vi.mock('../../voice/useMicControl.ts', () => ({ useMicControl: () => ({ status: h.status, request: h.request }) }));
const g2 = vi.hoisted(() => ({ block: null as null | { action: string; reason: string; to: string } }));
vi.mock('../../voice/micRule.tsx', async original => ({ ...await original<typeof import('../../voice/micRule.tsx')>(), useMicInstallBlock: () => g2.block }));
import { Btn } from '@nakama/kit';
import { InstallVoiceLink, MIC_INSTALL_BLOCK } from '../../voice/micRule.tsx';
import { VOICE_NOT_INSTALLED_REASON } from '@nakama/contracts/voice';
import { TalkControl } from './TalkControl.tsx';
import { AUDITION_UNCERTAIN } from '../../voice/talkState.ts';
const voice = { mode: 'on' as const, changing: false, error: null, replies: [], library: true };
const nodes = (n: any): any[] => Array.isArray(n) ? n.flatMap(nodes) : n?.props ? [n, ...nodes(n.props.children)] : [];
const buttons = (readOnly = false, state: any = voice) => nodes(TalkControl({ readOnly, state })).filter(n => n.type === Btn);
beforeEach(() => {
  vi.clearAllMocks(); h.local = false; h.native = true; g2.block = null;
  h.talk = { ...EMPTY_TALK, voice, activityReady: true, gate: { personaId: 'p', known: true, held: false, running: true } };
  h.status = { known: true, micOn: false, starting: false, canStart: true, pending: false };
});
it('rendering is passive, and a native widget press sends once without creating or starting local capture', () => {
  const [button] = buttons(); expect(h.request).not.toHaveBeenCalled(); expect(h.start).not.toHaveBeenCalled();
  button.props.onClick(); expect(h.request).toHaveBeenCalledTimes(1); expect(h.request).toHaveBeenCalledWith('start', { nativeWidget: true, readOnly: false, voice });
  expect(h.start).not.toHaveBeenCalled();
});
it('browser and read-only mounts show status and have no action', () => {
  expect(buttons(true)).toHaveLength(0); h.native = false; expect(buttons()).toHaveLength(0);
  h.local = true; expect(buttons(true)).toHaveLength(0); expect(h.request).not.toHaveBeenCalled();
});
it.each([null, { ...voice, mode: 'off' }, { ...voice, changing: true }, { ...voice, error: 'failed' }])('refuses widget start for %j even if its owner status is ready', state => {
  const [button] = buttons(false, state); expect(button.props.disabled).toBe(true); button.props.onClick(); expect(h.request).not.toHaveBeenCalled();
});
it('stale owner is unavailable and cannot fall back to the local store', () => {
  h.status.known = false; const [button] = buttons(); expect(button.props.disabled).toBe(true);
  button.props.onClick(); expect(h.start).not.toHaveBeenCalled(); expect(h.request).not.toHaveBeenCalled();
});
it('the local row uses the existing owner and keeps Stop reachable while voice changes', () => {
  h.local = true; buttons()[0].props.onClick(); expect(h.start).toHaveBeenCalledTimes(1);
  h.talk.micOn = true; const [button] = buttons(false, { ...voice, changing: true });
  expect(button.props.disabled).toBe(false); button.props.onClick(); expect(h.stop).toHaveBeenCalledTimes(1); expect(h.request).not.toHaveBeenCalled();
});
it('Stop remains available for a widget start awaiting its owner acknowledgement', () => {
  h.status.starting = true; h.status.pending = true;
  const [button] = buttons(false, { ...voice, changing: true });
  expect(button.props.disabled).toBe(false); button.props.onClick(); expect(h.request).toHaveBeenCalledWith('stop', expect.anything());
});
it.each([true, false])('shows restart recovery with mic off and Start disabled on the local=%s row', local => {
  h.local = local;
  if (local) h.talk.localAudition = { busy: true, error: AUDITION_UNCERTAIN };
  else h.status = { ...h.status, canStart: false, recovery: 'restart-required' };
  const rendered = nodes(TalkControl({ state: voice, readOnly: false }));
  expect(rendered.some(n => n.props.children === AUDITION_UNCERTAIN)).toBe(true);
  expect(rendered.find(n => n.props['data-mic-on'] !== undefined)?.props).toMatchObject({ 'data-mic-on': false, children: 'Mic off' });
  const button = rendered.find(n => n.type === Btn);
  expect(button.props).toMatchObject({ disabled: true, 'aria-pressed': false, children: 'Talk' });
  button.props.onClick(); expect(h.start).not.toHaveBeenCalled(); expect(h.request).not.toHaveBeenCalled();
  if (local) h.talk.localAudition = { busy: false, error: null };
  else h.status = { known: true, micOn: false, starting: false, canStart: true, pending: false };
  const recovered = nodes(TalkControl({ state: voice, readOnly: false }));
  expect(recovered.some(n => n.props.children === AUDITION_UNCERTAIN)).toBe(false);
  expect(recovered.find(n => n.type === Btn).props.disabled).toBe(false);
  expect(h.start).not.toHaveBeenCalled(); expect(h.request).not.toHaveBeenCalled();
});

// ── The wake switch and its mark (wake word design §F) ──────────────────────────────────────────────────────
import { WAKE_HINT, WAKE_LABEL, WAKE_MARK_WORDS, WakeSwitch, WakeSwitchView, saveWakeSwitch, wakeSwitchPatch } from './TalkControl.tsx';
import { WakeRow } from '../streamer/panels/ReadAloudPanel.tsx';
const textOf = (n: any): string => typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n?.props ? textOf(n.props.children) : '';
/** Expands the wake switch into what it draws (the kit's Toggle left as an element). */
const drawn = (el: any): any[] => {
  if (Array.isArray(el)) return el.flatMap(drawn);
  if (!el || typeof el !== 'object') return [];
  if (typeof el.type === 'function' && el.type.name !== 'Toggle') return drawn(el.type(el.props));
  return [el, ...drawn(el.props?.children)];
};
const toggleIn = (el: any) => drawn(el).find(n => n.type?.name === 'Toggle');
const markIn = (el: any) => drawn(el).find(n => n.props?.['data-wake-mark'] !== undefined);
const switchIn = (row: any[]) => row.find(n => n.type === WakeSwitch);
function settingsHolding(wake?: Record<string, unknown>, profile?: string | null) {
  h.settings = { snapshot: { settings: { ...(profile !== undefined ? { profile } : {}), conversation: { silenceMs: 1500, ...(wake ? { wake } : {}) } } }, error: null, load: vi.fn(),
    save: vi.fn(async (patch: any) => { h.settings.snapshot = { settings: { conversation: { ...h.settings.snapshot.settings.conversation, ...patch.conversation } } }; }) };
}
const listening = (wake?: string) => ({ ...h.talk, micOn: true, view: { ...h.talk.view, state: 'listening', ...(wake ? { wake } : {}) } });

it('the mic row carries the wake switch, with this window\'s mark when it owns the mic and the owner\'s mark in the widget', () => {
  settingsHolding({ on: true });
  h.local = true; h.talk = listening('heard');
  expect(switchIn(nodes(TalkControl({ state: voice, readOnly: false }))).props).toMatchObject({ mark: 'heard', readOnly: false });
  h.talk = { ...h.talk, micOn: false };
  expect(switchIn(nodes(TalkControl({ state: voice, readOnly: false }))).props.mark).toBeNull();
  h.local = false; h.status = { ...h.status, micOn: true, wake: 'listening' };
  expect(switchIn(nodes(TalkControl({ state: voice, readOnly: true }))).props).toMatchObject({ mark: 'listening', readOnly: true });
  h.status = { ...h.status, micOn: false, wake: 'listening' };
  expect(switchIn(nodes(TalkControl({ state: voice, readOnly: false }))).props.mark).toBeNull();
});

it('is off by default, reads conversation.wake.on back from the daemon, and shows no mark at all with wake off', () => {
  settingsHolding(); h.talk = listening('waiting');
  expect(toggleIn(WakeSwitch({})).props).toMatchObject({ checked: false, label: WAKE_LABEL });
  expect(markIn(WakeSwitch({}))).toBeUndefined();
  settingsHolding({ on: false, words: ['hey'] });
  expect(toggleIn(WakeSwitch({})).props.checked).toBe(false); expect(markIn(WakeSwitch({}))).toBeUndefined();
  h.settings.snapshot = null; // not loaded yet: off
  expect(toggleIn(WakeSwitch({})).props.checked).toBe(false);
  settingsHolding({ on: true });
  expect(toggleIn(WakeSwitch({})).props.checked).toBe(true);
});

it('unset, the profile decides: off at a desk, on a stream or undecided; a stored choice wins', () => {
  settingsHolding({}, 'desktop');
  expect(toggleIn(WakeSwitch({})).props.checked).toBe(false);
  settingsHolding(undefined, 'desktop');
  expect(toggleIn(WakeSwitch({})).props.checked).toBe(false);
  settingsHolding({ on: true }, 'desktop');
  expect(toggleIn(WakeSwitch({})).props.checked).toBe(true);
  settingsHolding({ on: false }, 'desktop');
  expect(toggleIn(WakeSwitch({})).props.checked).toBe(false);
  settingsHolding({}, 'streamer');
  expect(toggleIn(WakeSwitch({})).props.checked).toBe(false);
  settingsHolding({}, null);
  expect(toggleIn(WakeSwitch({})).props.checked).toBe(false);
});

it.each([['waiting', 'Waiting for its name'], ['heard', 'Heard you'], ['listening', 'Listening']] as const)(
  'the mark says %s in plain words beside the switch', (mark, words) => {
    settingsHolding({ on: true }); h.talk = listening(mark);
    expect(WAKE_MARK_WORDS[mark]).toBe(words);
    expect(textOf(markIn(WakeSwitch({})))).toBe(words); // from wakeMarkOf(this window's talk)
    expect(textOf(markIn(WakeSwitch({ mark })))).toBe(words); // or the caller's (the widget's owner status)
  });

it('with the mic off there is no mark, even with wake on', () => {
  settingsHolding({ on: true }); h.talk = { ...listening('waiting'), micOn: false };
  expect(markIn(WakeSwitch({}))).toBeUndefined();
  expect(markIn(WakeSwitchView({ on: true, mark: null, error: null, onChange: () => {} }))).toBeUndefined();
});

it('a flip saves conversation.wake.on alone, keeping the rest of the stored wake object, then tells an open mic', async () => {
  settingsHolding({ on: false, words: ['yo'], general: { bot: false }, heardAs: { p: ['draggy'] } });
  toggleIn(WakeSwitch({})).props.onChange(true);
  await vi.waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(1));
  expect(h.settings.save).toHaveBeenCalledWith({ conversation: { wake: { on: true, words: ['yo'], general: { bot: false }, heardAs: { p: ['draggy'] } } } });
  expect(wakeSwitchPatch(undefined, false)).toEqual({ conversation: { wake: { on: false } } });
});

it('a refused flip tells the open mic nothing, and the daemon\'s word is shown', async () => {
  const save = vi.fn(async () => {}), refresh = vi.fn();
  await saveWakeSwitch({ on: false }, true, save, () => false, refresh);
  expect(save).toHaveBeenCalledTimes(1); expect(refresh).not.toHaveBeenCalled();
  await saveWakeSwitch({ on: false }, true, save, () => true, refresh);
  expect(refresh).toHaveBeenCalledTimes(1);
  const alert = drawn(WakeSwitchView({ on: false, mark: null, error: 'update settings failed (400): no', onChange: () => {} })).find(n => n.props?.role === 'alert');
  expect(textOf(alert)).toBe('update settings failed (400): no');
});

it('one setting, two switches: a flip in the chat window shows in the Streamer section and back', async () => {
  settingsHolding(); h.talk = listening('waiting');
  const streamer = () => toggleIn(WakeRow());
  expect(streamer().props.checked).toBe(false);
  toggleIn(WakeSwitch({})).props.onChange(true); await vi.waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(1));
  expect(streamer().props.checked).toBe(true);
  expect(textOf(markIn(WakeRow()))).toBe('Waiting for its name');
  streamer().props.onChange(false); await vi.waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(2));
  expect(toggleIn(WakeSwitch({})).props.checked).toBe(false);
  expect(markIn(WakeRow())).toBeUndefined();
});

it('a read-only mount shows the switch and mark but cannot flip it', () => {
  settingsHolding({ on: true });
  const t = toggleIn(WakeSwitch({ mark: 'heard', readOnly: true }));
  expect(t.props.disabled).toBe(true); expect(t.props.onChange).toBeUndefined();
});

it('the switch reads "Answer only when named" and its hint says the name wakes it anywhere (D6)', () => {
  expect(WAKE_LABEL).toBe('Answer only when named');
  expect(WAKE_HINT).toMatch(/its name/);
  expect(WAKE_HINT).not.toMatch(/wake word/i);
});

// "Start <persona>" lives only on the Overview and the Personas section, so the mic row (drawn in
// the Streamer section's At a glance) offers no Start of its own.
it('offers no Start <persona> in the mic row', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('./TalkControl.tsx', import.meta.url), 'utf8');
  expect(source).not.toContain('TalkStartChoices');
});

it('G2: without the voice engine the chat window’s Talk cannot start, locally or in the widget, and offers Install voice engine', () => {
  g2.block = MIC_INSTALL_BLOCK;
  for (const local of [false, true]) {
    h.local = local;
    const all = nodes(TalkControl({ readOnly: false, state: voice }));
    const [button] = all.filter(n => n.type === Btn);
    expect(button.props.disabled).toBe(true);
    expect(button.props.title).toBe(VOICE_NOT_INSTALLED_REASON);
    button.props.onClick();
    expect(all.filter(n => n.type === InstallVoiceLink)).toHaveLength(local ? 1 : 0); // the widget gets the reason in words (H2 rider c)
  }
  expect(h.request).not.toHaveBeenCalled();
  expect(h.start).not.toHaveBeenCalled();
  // A mic that is on can still be stopped.
  h.talk = { ...h.talk, micOn: true };
  const [stop] = buttons();
  expect(stop.props.disabled).toBe(false);
  g2.block = null; h.talk = { ...h.talk, micOn: false };
  expect(nodes(TalkControl({ readOnly: false, state: voice })).some(n => n.type === InstallVoiceLink)).toBe(false);
});

it('H2 rider (c): in the shell chat widget the install is the reason in words, never a link that turns the widget into Settings', () => {
  g2.block = MIC_INSTALL_BLOCK;
  h.local = false; h.native = true;
  const widget = nodes(TalkControl({ readOnly: false, state: voice }));
  expect(widget.some(n => n.type === InstallVoiceLink)).toBe(false);
  expect(widget.some(n => n.props?.['data-install-voice-reason'] !== undefined && n.props.children === VOICE_NOT_INSTALLED_REASON)).toBe(true);
  // The main window keeps the link.
  h.local = true; h.native = false;
  const main = nodes(TalkControl({ readOnly: false, state: voice }));
  expect(main.some(n => n.type === InstallVoiceLink)).toBe(true);
  expect(main.some(n => n.props?.['data-install-voice-reason'] !== undefined)).toBe(false);
});
