import { useEffect, useState } from 'react';
import { READ_ALOUD_SAVED_GAPS } from '@nakama/contracts/avatar';
import { Toggle } from '@nakama/kit';
import { updatePersona } from '../../../api/personas.ts';
import type { PersonaConfig } from '../../../api/types.ts';
import { companionPersona } from '../../../lib/overlayLink.ts';
import { usePersonas } from '../../../store/personas.ts';
import { WAKE_HINT, WakeSwitch } from '../../chatWindow/TalkControl.tsx';

/** The wake switch, the same one the chat window's mic row draws (`conversation.wake.on`), with its mark beside it. */
export function WakeRow() {
  return <div className="flex flex-col gap-1"><WakeSwitch /><span className="text-caption text-ink-muted">{WAKE_HINT}</span></div>;
}

/** A new persona's read-aloud switches (`avatar.tts`), as `defaultAvatarConfig` writes them: all on but idle thoughts. */
export const READ_ALOUD_DEFAULT = { enabled: true, alerts: true, commands: true, thoughts: false, mentions: true };
type ReadAloud = typeof READ_ALOUD_DEFAULT;

/** The mentions switch: whether the chat CLI's answer to a mention is said aloud (`avatar.tts.mentions`). */
export const MENTIONS_HINT = 'On by default for a new persona.';

/** The events it can read out loud, each a switch of the same `avatar.tts` field the persona tab used to hold. */
export const READ_ALOUD_EVENTS: ReadonlyArray<{ key: Exclude<keyof ReadAloud, 'enabled'>; label: string; hint?: string }> = [
  { key: 'alerts', label: 'Alerts (follows, subs, raids)' },
  { key: 'commands', label: 'Chat command replies' },
  { key: 'thoughts', label: 'Idle thoughts' },
  { key: 'mentions', label: 'Replies to mentions', hint: MENTIONS_HINT },
];

/** A saved persona's switches; a missing one reads as the daemon reads it (`READ_ALOUD_SAVED_GAPS`: mentions off). */
export function readAloudOf(persona: Pick<PersonaConfig, 'avatar'> | undefined): ReadAloud {
  return { ...READ_ALOUD_SAVED_GAPS, ...(persona?.avatar?.tts ?? {}) };
}

/** The save: the persona's avatar with these switches changed and nothing else (the daemon replaces `avatar` whole,
 *  so the rest of it is sent as read). No new storage. */
export function readAloudPatch(persona: PersonaConfig, patch: Partial<ReadAloud>): Pick<PersonaConfig, 'avatar'> {
  return { avatar: { ...persona.avatar, tts: { ...readAloudOf(persona), ...patch } } };
}

/**
 * Read events out loud (2026-11-24: it "should belong in the streamer section"): the companion persona's
 * read-aloud switches, saved the moment one is flipped.
 */
export function ReadAloudPanel() {
  const byId = usePersonas((s) => s.byId);
  const order = usePersonas((s) => s.order);
  const refresh = usePersonas((s) => s.refresh);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (usePersonas.getState().order.length === 0) void usePersonas.getState().refresh();
  }, []);
  const personas = order.map((id) => byId[id]).filter((p): p is PersonaConfig => Boolean(p));
  const id = companionPersona(personas);
  const persona = id ? byId[id] : undefined;
  if (!persona) return <div className="flex flex-col gap-3 min-w-0"><WakeRow /><p className="text-caption text-ink-muted">Make a persona first; it reads events out loud in its own voice.</p></div>;
  const tts = readAloudOf(persona);
  const save = (patch: Partial<ReadAloud>): void => {
    setBusy(true);
    setError(null);
    void updatePersona(persona.id, readAloudPatch(persona, patch))
      .then(() => refresh())
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'The change was not saved.'))
      .finally(() => setBusy(false));
  };
  return (
    <div className="flex flex-col gap-3 min-w-0">
      <WakeRow />
      <p className="text-caption text-ink-muted">{`${persona.displayName || persona.name} reads these in its own voice.`}</p>
      <label className="flex items-center gap-3">
        <Toggle checked={tts.enabled} label="Read events out loud" disabled={busy} onChange={busy ? undefined : (enabled) => save({ enabled })} />
        <span className="text-body text-ink">Read events out loud</span>
      </label>
      {tts.enabled && (
        <ul aria-label="Events read out loud" className="flex flex-col gap-2 pl-1">
          {READ_ALOUD_EVENTS.map((e) => (
            <li key={e.key} className="flex items-start gap-3">
              <Toggle checked={tts[e.key]} label={e.label} disabled={busy} onChange={busy ? undefined : (on) => save({ [e.key]: on })} />
              <span className="flex flex-col"><span className="text-body text-ink">{e.label}</span>{e.hint && <span className="text-caption text-ink-muted">{e.hint}</span>}</span>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
    </div>
  );
}
