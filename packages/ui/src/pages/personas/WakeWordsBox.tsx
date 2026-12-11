/**
 * The wake words box, first in a persona's Voice tab under the group heading "Wake words". The ONE editor of
 * `conversation.wake.heardAs[personaId]`: no second store. The persona's name is the first wake word, shown and fixed,
 * because `voice/wakeConfig.ts` always puts it first; the extra names are typed one per line, like the Stream tab's
 * keyword and mention boxes, held to `WAKE_LIMITS.heardAsPerPersona`. A save goes into the one wake object (the rest of
 * it kept, since a patch's `wake` replaces the stored one whole), then the open mic re-reads its names. No restart
 * control: measured, every reader of the list picks a saved change up live.
 */
import { useEffect, useState } from 'react';
import { Btn, TextField } from '@nakama/kit';
import { WAKE_LIMITS, type SettingsPatch, type WakeSettings } from '@nakama/contracts/settings';
import { useSettings } from '../../store/settings.ts';
import { refreshTalkWake } from '../../voice/talkState.ts';

export const WAKE_WORDS_TITLE = 'Wake words';
export const WAKE_WORDS_LABEL = 'More wake words';
const WAKE_WORDS_HINT = 'One per line: other names it answers to when you call it, or how the mic writes its name. Each one wakes it, exactly as written. Delete a line to remove it.';
const WAKE_WORDS_NAME_HINT = 'Its name always wakes it. Change it under General.';
export const WAKE_WORDS_SAVE = 'Save wake words';
const WAKE_WORDS_SAVED = 'Saved. The mic uses them now.';
const wakeWordsTooMany = (limit: number) => `At most ${limit} more wake words.`;

/** The typed lines as names: trimmed, blanks dropped, the persona's own name and repeats (any case) left out. */
function wakeWordsOf(text: string, name = ''): string[] {
  const seen = new Set([name.trim().toLowerCase()].filter(Boolean));
  return text.split('\n').map((s) => s.trim()).filter((s) => {
    const k = s.toLowerCase();
    if (!s || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** This persona's names laid on the stored wake object; every other key and persona is kept. An empty list leaves it. */
export function wakeWordsPatch(wake: WakeSettings | undefined, personaId: string, text: string, name = ''): SettingsPatch {
  const { [personaId]: _old, ...others } = wake?.heardAs ?? {};
  const names = wakeWordsOf(text, name);
  return { conversation: { wake: { ...(wake ?? {}), heardAs: names.length ? { ...others, [personaId]: names } : others } } };
}

export function WakeWordsBox({ personaId, name }: { personaId: string; name: string }) {
  const snapshot = useSettings((s) => s.snapshot);
  const save = useSettings((s) => s.save);
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!useSettings.getState().snapshot) void useSettings.getState().load();
  }, []);

  const wake = snapshot?.settings?.conversation?.wake;
  const value = typed ?? (wake?.heardAs?.[personaId] ?? []).join('\n');
  const tooMany = wakeWordsOf(value, name).length > WAKE_LIMITS.heardAsPerPersona;

  const onSave = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setSaved(false);
    await save(wakeWordsPatch(wake, personaId, value, name));
    const refused = useSettings.getState().error;
    setBusy(false);
    if (refused) { setError(refused); return; }
    setTyped(null);
    setSaved(true);
    try { await refreshTalkWake(); } catch { /* no open mic: the next start reads the saved names */ }
  };

  return (
    <section className="flex flex-col gap-2 min-w-0" aria-label={WAKE_WORDS_TITLE}>
      <p className="text-body text-ink"><span data-wake-name="">{name}</span></p>
      <p className="text-caption text-ink-muted">{WAKE_WORDS_NAME_HINT}</p>
      <TextField label={WAKE_WORDS_LABEL} multiline value={value} hint={WAKE_WORDS_HINT} disabled={busy}
        error={tooMany ? wakeWordsTooMany(WAKE_LIMITS.heardAsPerPersona) : null}
        onChange={(next) => { setTyped(next); setSaved(false); }} />
      <span>
        <Btn variant="secondary" disabled={busy || tooMany} onClick={busy || tooMany ? undefined : () => void onSave()}>{WAKE_WORDS_SAVE}</Btn>
      </span>
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
      {saved && <p role="status" className="text-caption text-ink-muted">{WAKE_WORDS_SAVED}</p>}
    </section>
  );
}
