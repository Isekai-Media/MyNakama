/**
 * Settings → Mic and speakers (wake word design §D, §F, §G).
 *
 * - The microphone and speaker lists from `listAudioDevices()`, "System default" first. No device name is shown before
 *   the mic is allowed; `unlock()` asks once, when the panel opens, and the lists refresh when a device is plugged or
 *   pulled. The choice is saved as `audio.input` / `audio.output` `{id, label}`; the fallback notice is shown.
 * - Its name (D4/D6): the companion's name, read only (it is the wake word; it is changed
 *   in the Persona Editor). The extra names (`conversation.wake.heardAs`) are edited in ONE place, the persona's Voice
 *   tab (`pages/personas/WakeWordsBox.tsx`); here one line links there. The wake
 *   words and "agent"/"bot" are retired: their rows are gone, and an old stored `words`/`general` is kept and ignored.
 * - "Heard near its name" (D4): from `GET HEARD_AFTER_WAKE_ROUTE`, the heard words near the name and their counts,
 *   most heard first. It adds nothing by itself; each line has one button that adds it to the companion's "heard as"
 *   when the streamer taps it (item 3: a user action, so ruling 7 holds).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useHref, useInRouterContext, useLinkClickHandler } from 'react-router-dom';
import { Btn, Select, TextLink } from '@nakama/kit';
import { WAKE_LIMITS, type AudioDeviceChoice, type SettingsPatch, type WakeSettings } from '@nakama/contracts/settings';
import { HEARD_AFTER_WAKE_ROUTE, type HeardAfterWake, type HeardAfterWakeWord } from '@nakama/contracts/memory';
import { AudioDevices, matchDevice, SYSTEM_DEFAULT_ROW, useDeviceNotices, type AudioDeviceLists, type AudioDeviceRow } from '../../../voice/audioDevices.ts';
import { refreshTalkWake } from '../../../voice/talkState.ts';
import { WAKE_HINT, WakeSwitch } from '../../chatWindow/TalkControl.tsx';
import { daemonHttpUrl } from '../../../lib/daemon.ts';
import { companionPersona } from '../../../lib/overlayLink.ts';
import { personaTabPath } from '../../../lib/personaSections.ts';
import type { PersonaConfig } from '../../../api/types.ts';
import { usePersonas } from '../../../store/personas.ts';
import { useSettings } from '../../../store/settings.ts';

export const AUDIO_PANEL_TITLE = 'Mic and speakers';
export const MIC_LABEL = 'Microphone';
export const SPEAKERS_LABEL = 'Speakers';
export const NAMES_HIDDEN = 'Allow the mic to see your devices by name.';
const SPEAKERS_HINT = 'For this window only. The OBS overlay always plays through OBS.';
export const NAME_LABEL = 'Its name';
const NAME_HINT = 'Say it anywhere and your companion answers. Change it in the persona editor.';
/** The one line where the per-persona field was: more names live in the persona's Voice tab. */
export const WAKE_WORDS_MOVED = 'More names it answers to are set in its persona, under Voice.';
const WAKE_WORDS_LINK = 'Open its Voice settings';
export const HEARD_TITLE = 'Heard near its name';
const HEARD_HINT = 'Words the mic heard close to your companion’s name that did not wake it. Tap "Add" on one that was its name; nothing is added for you.';
export const ACCEPT_HEARD = (name: string): string => `Add as ${name}`;
export const HEARD_EMPTY = 'Nothing heard near its name yet.';
export const HEARD_OFF = 'Not available while the record is off.';

/** The link to a persona's Voice settings: in place inside the app's router, a plain address outside it. */
function RoutedWakeWordsLink({ to }: { to: string }) {
  const href = useHref(to);
  const onClick = useLinkClickHandler<HTMLAnchorElement>(to);
  return <TextLink href={href} onClick={onClick}>{WAKE_WORDS_LINK}</TextLink>;
}
export function WakeWordsLink({ personaId }: { personaId: string }) {
  const to = personaTabPath(personaId, 'voice');
  return useInRouterContext() ? <RoutedWakeWordsLink to={to} /> : <TextLink href={to}>{WAKE_WORDS_LINK}</TextLink>;
}

/**
 * One heard line accepted as a spelling of a persona's name (the one tap), or null when there is nothing to add: a
 * blank line, the name itself, a spelling it already has, or the per-persona cap reached.
 */
export function acceptHeardPatch(wake: WakeSettings | undefined, personaId: string, name: string, word: string): SettingsPatch | null {
  const w = word.trim().toLowerCase();
  const have = wake?.heardAs?.[personaId] ?? [];
  const taken = [name, ...have].map((x) => x.toLowerCase());
  if (!w || taken.includes(w) || have.length >= WAKE_LIMITS.heardAsPerPersona) return null;
  return { conversation: { wake: { ...(wake ?? {}), heardAs: { ...(wake?.heardAs ?? {}), [personaId]: [...have, w] } } } };
}

/** The saved choice for a row: the system default is null (no device constraint). */
function choiceOf(row: AudioDeviceRow | undefined): AudioDeviceChoice | null {
  return row && row.id ? { id: row.id, label: row.label } : null;
}

/** A row's text: its name, or a plain number while names are hidden. */
function rowLabel(row: AudioDeviceRow, index: number, kind: string): string {
  return row.id ? row.label || `${kind} ${index}` : SYSTEM_DEFAULT_ROW.label;
}

export async function fetchHeardAfterWake(signal?: AbortSignal): Promise<HeardAfterWake> {
  const res = await fetch(daemonHttpUrl(HEARD_AFTER_WAKE_ROUTE), { signal });
  if (!res.ok) throw new Error(`heard after wake ${res.status}`);
  return (await res.json()) as HeardAfterWake;
}

/** Most heard first, then by word: the daemon sends them so, and the page keeps that order whatever arrives. */
export function heardOrder(words: readonly HeardAfterWakeWord[]): HeardAfterWakeWord[] {
  return [...words].sort((a, b) => b.count - a.count || a.word.localeCompare(b.word));
}

interface AudioPanelViewProps {
  lists: AudioDeviceLists;
  input: AudioDeviceChoice | null | undefined;
  output: AudioDeviceChoice | null | undefined;
  notices: { input: string | null; output: string | null };
  onDevice: (side: 'input' | 'output', choice: AudioDeviceChoice | null) => void;
  wake: WakeSettings | undefined;
  /** The companion's name, read only; null before there is a persona. */
  companionName: string | null;
  /** The companion's id, for the link to its wake words; null before there is a companion. */
  companionId: string | null;
  busy: boolean;
  /** The daemon's word when a save was refused. */
  error: string | null;
  heard: HeardAfterWake | null | 'off';
  /** The one tap: the companion's name for the button, and the save; null before there is a companion. */
  accept: { name: string; can: (word: string) => boolean; onAccept: (word: string) => void } | null;
  /** The wake switch itself (the toggle a desktop user sees), drawn first in its name's section. */
  wakeSwitch?: ReactNode;
}

function AudioPanelView(p: AudioPanelViewProps) {
  const device = (side: 'input' | 'output', label: string, kind: string, hint?: string) => {
    const rows = p.lists[side];
    const saved = side === 'input' ? p.input : p.output;
    const matched = matchDevice(saved, rows, p.lists.labelled);
    const choices = rows.map((row, i) => ({ id: row.id, label: rowLabel(row, i, kind) }));
    return (
      <div className="flex flex-col gap-1 min-w-0">
        <Select label={label} value={rows.some((row) => row.id === matched.id) ? matched.id! : ''} choices={choices} hint={hint}
          onChange={(id) => p.onDevice(side, choiceOf(rows.find((row) => row.id === id)))} />
        {p.notices[side] && <p role="status" data-device-notice={side} className="text-caption text-attention">{p.notices[side]}</p>}
      </div>
    );
  };
  const heard = p.heard;
  return (
    <div className="flex flex-col gap-4 min-w-0">
      <section className="flex flex-col gap-2 min-w-0" aria-label="Devices">
        {device('input', MIC_LABEL, 'Microphone')}
        {device('output', SPEAKERS_LABEL, 'Speakers', SPEAKERS_HINT)}
        {!p.lists.labelled && <p className="text-caption text-ink-muted">{NAMES_HIDDEN}</p>}
      </section>
      <section className="flex flex-col gap-2 min-w-0" aria-label={NAME_LABEL}>
        {p.wakeSwitch}
        <p className="text-body text-ink"><span className="text-caption text-ink-muted">{NAME_LABEL} </span><span data-companion-name="">{p.companionName ?? 'No companion yet'}</span></p>
        <p className="text-caption text-ink-muted">{NAME_HINT}</p>
        <p className="text-caption text-ink-muted" data-wake-words-moved="">{WAKE_WORDS_MOVED}</p>
        {p.companionId && <span><WakeWordsLink personaId={p.companionId} /></span>}
        {p.error && <p role="alert" className="text-caption text-action">{p.error}</p>}
      </section>
      <section className="flex flex-col gap-1 min-w-0" aria-label={HEARD_TITLE}>
        <h3 className="text-body text-ink">{HEARD_TITLE}</h3>
        <p className="text-caption text-ink-muted">{HEARD_HINT}</p>
        {heard === 'off' ? <p className="text-caption text-ink-muted">{HEARD_OFF}</p>
          : !heard || heard.words.length === 0 ? <p className="text-caption text-ink-muted">{HEARD_EMPTY}</p>
          : <ul aria-label={HEARD_TITLE} className="flex flex-col gap-1">
              {heardOrder(heard.words).map((w) => (
                <li key={w.word} data-heard-word={w.word} className="flex items-center gap-3 text-body text-ink"><span className="font-mono">{w.word}</span><span className="text-ink-muted">{`${w.count}×`}</span>
                  {p.accept && p.accept.can(w.word) && <Btn variant="secondary" disabled={p.busy} onClick={p.busy ? undefined : () => p.accept!.onAccept(w.word)}>{ACCEPT_HEARD(p.accept.name)}</Btn>}</li>
              ))}
            </ul>}
      </section>
    </div>
  );
}

const EMPTY_LISTS: AudioDeviceLists = { input: [SYSTEM_DEFAULT_ROW], output: [SYSTEM_DEFAULT_ROW], labelled: false };
const nameOf = (p: PersonaConfig) => p.displayName || p.name;

/** The panel with its reads: the device lists (asked for once), the settings, the personas, and the heard list. */
export function AudioPanel() {
  const snapshot = useSettings((s) => s.snapshot);
  const save = useSettings((s) => s.save);
  const byId = usePersonas((s) => s.byId);
  const order = usePersonas((s) => s.order);
  const notices = useDeviceNotices();
  const devices = useMemo(() => (typeof navigator !== 'undefined' && navigator.mediaDevices ? new AudioDevices() : null), []);
  const [lists, setLists] = useState<AudioDeviceLists>(EMPTY_LISTS);
  const [heard, setHeard] = useState<HeardAfterWake | null | 'off'>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!useSettings.getState().snapshot) void useSettings.getState().load();
    if (usePersonas.getState().order.length === 0) void usePersonas.getState().refresh();
    const ctrl = new AbortController();
    void fetchHeardAfterWake(ctrl.signal).then(setHeard, () => { if (!ctrl.signal.aborted) setHeard('off'); });
    if (!devices) return () => ctrl.abort();
    let live = true;
    void devices.unlock().then((next) => { if (live) setLists(next); }, () => undefined);
    const unwatch = devices.watch((next) => { if (live) setLists(next); });
    return () => { live = false; ctrl.abort(); unwatch(); };
  }, [devices]);

  const settings = snapshot?.settings;
  const wake = settings?.conversation?.wake;
  const personas = order.map((id) => byId[id]).filter((p): p is PersonaConfig => Boolean(p));
  const companionId = companionPersona(personas);
  const companion = companionId ? byId[companionId] : undefined;

  /** Saves through the store; true when the daemon took it. A refusal keeps the store's old snapshot and its word. */
  const send = async (patch: SettingsPatch): Promise<boolean> => {
    setBusy(true);
    setError(null);
    await save(patch);
    const refused = useSettings.getState().error;
    setBusy(false);
    if (refused) { setError(refused); return false; }
    return true;
  };
  const sendWake = async (patch: SettingsPatch): Promise<boolean> => {
    const ok = await send(patch);
    if (ok) await refreshTalkWake();
    return ok;
  };

  return (
    <AudioPanelView
      lists={lists} input={settings?.audio?.input} output={settings?.audio?.output} notices={notices}
      onDevice={(side, choice) => void send({ audio: { [side]: choice } })}
      wake={wake} companionName={companion ? nameOf(companion) : null}
      companionId={companion?.id ?? null}
      busy={busy} error={error} heard={heard}
      wakeSwitch={<div className="flex flex-col gap-1"><WakeSwitch /><span className="text-caption text-ink-muted">{WAKE_HINT}</span></div>}
      accept={companion ? {
        name: nameOf(companion),
        can: (word) => acceptHeardPatch(wake, companion.id, nameOf(companion), word) !== null,
        onAccept: (word) => { const patch = acceptHeardPatch(wake, companion.id, nameOf(companion), word); if (patch) void sendWake(patch); },
      } : null}
    />
  );
}
