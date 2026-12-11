import { useEffect, useState } from 'react';
import { Btn, Segmented, Select, SettingRow, TextField, Toggle } from '@nakama/kit';
import { getSettings, updateSettings } from '../api/settings.ts';
import {
  CHAT_OVERLAY_LIMITS, CHAT_OVERLAY_PRESETS, applyChatOverlayPreset, editChatOverlay, normalizeChatOverlay,
  type ChatOverlayPresetId, type ChatOverlaySettings,
} from '@nakama/contracts/settings';

const NUMERIC_CONTROLS = [
  { key: 'hold', label: 'Hold (seconds)' },
  { key: 'fade', label: 'Fade (seconds)' },
  { key: 'lines', label: 'Maximum lines' },
  { key: 'fontSize', label: 'Font size (pixels)' },
  { key: 'nameWeight', label: 'Name weight' },
  { key: 'haloWidth', label: 'Text halo (pixels)' },
  { key: 'surfaceOpacity', label: 'Surface opacity (0–1)' },
  { key: 'feather', label: 'Edge feather (pixels)' },
] as const;
type NumericKey = (typeof NUMERIC_CONTROLS)[number]['key'];

const PRESET_ROWS = [
  { group: 'size', label: 'Size', key: 'sizePreset' },
  { group: 'look', label: 'Look', key: 'lookPreset' },
] as const;

const MODES = [{ id: 'fade', label: 'Fade' }, { id: 'keep', label: 'Keep' }] as const;

/** The chat overlay's look as one form's state: the saved look read once, edited as a draft, saved in the one
 *  settings store (`PUT /api/settings` → `chatOverlay`), which tells every open overlay at once (`chat.overlay.settings`). */
interface ChatOverlayForm {
  draft: ChatOverlaySettings | null;
  saving: boolean;
  status: string;
  error: string;
  /** One field changed in the draft; it reaches the overlays at the next save. */
  edit: <K extends keyof ChatOverlaySettings>(key: K, value: ChatOverlaySettings[K]) => void;
  /** A preset is applied and saved in one press. */
  pickPreset: (id: ChatOverlayPresetId) => void;
  save: () => void;
}

export function useChatOverlayForm(): ChatOverlayForm {
  const [draft, setDraft] = useState<ChatOverlaySettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void getSettings(controller.signal).then(snapshot => {
      if (controller.signal.aborted) return;
      if (!snapshot.settings.chatOverlay) throw new Error('Chat overlay settings are not available on this daemon yet.');
      setDraft(normalizeChatOverlay(snapshot.settings.chatOverlay));
    }).catch(err => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load settings.');
    });
    return () => controller.abort();
  }, []);

  async function save(next = draft) {
    if (!next || saving) return;
    setSaving(true);
    setStatus('');
    setError('');
    try {
      const snapshot = await updateSettings({ chatOverlay: next });
      if (!snapshot.settings.chatOverlay) throw new Error('This daemon did not save the overlay settings.');
      setDraft(normalizeChatOverlay(snapshot.settings.chatOverlay));
      setStatus('Saved. Connected overlays updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  }

  return {
    draft, saving, status, error,
    edit: (key, value) => {
      if (!draft) return;
      setDraft(editChatOverlay(draft, key, value));
      setStatus('');
    },
    pickPreset: id => {
      if (!draft) return;
      const next = applyChatOverlayPreset(draft, id);
      setDraft(next);
      void save(next);
    },
    save: () => void save(),
  };
}

/** A typed value reaches the preview and OBS only once saved (the preview is the live page, which
 *  follows only the saved look, as OBS does), so the fields say so plainly instead of showing a look OBS does not have. */
export const SAVE_NOTE = 'Typed values show in the preview and in OBS once saved: press Save settings, or Enter in a box.';

/** Enter in a typed box saves, as the old page's form did (the kit's Btn is never a submit button).
 *  Only a text box: Enter on a button or a list keeps its own meaning, and an IME still composing is left alone. */
export function saveOnEnter(save: () => void) {
  return (e: { key: string; target: unknown; nativeEvent?: { isComposing?: boolean }; preventDefault: () => void }) => {
    if (e.key !== 'Enter' || e.nativeEvent?.isComposing) return;
    const t = e.target as { tagName?: string; type?: string } | null;
    if (t?.tagName !== 'INPUT' || t.type === 'checkbox' || t.type === 'radio') return;
    e.preventDefault();
    save();
  };
}

/** The preset a row shows pressed: none while the look is custom. */
function presetValue(id: ChatOverlaySettings['sizePreset'] | ChatOverlaySettings['lookPreset']): ChatOverlayPresetId | null {
  return id === 'custom' ? null : id;
}

/** A typed number, or null while the box holds no number yet (the draft keeps its last value). */
function typedNumber(text: string): number | null {
  const n = Number(text);
  return text.trim() !== '' && Number.isFinite(n) ? n : null;
}

/**
 * The chat overlay's look controls, one form for every place that sets it: the Streamer section's Overlays area and
 * the overlay settings page (`/overlay/chat/settings`). Presets apply and save at once; the other changes save with
 * the button, or Enter in a box. Query options on a source's own link still win over these for that source.
 */
export function ChatOverlayControls({ form }: { form: ChatOverlayForm }) {
  const { draft, saving, status, error } = form;
  return (
    <div data-part="chat-overlay-controls" className="flex flex-col gap-4 min-w-0" onKeyDown={saveOnEnter(form.save)}>
      {error && <p role="alert" className="text-caption text-action">{error}</p>}
      {!draft && !error && <p role="status" className="text-caption text-ink-muted">Loading settings…</p>}
      {draft && <>
        <div className="flex flex-wrap gap-4">
          {PRESET_ROWS.map(row => (
            <Segmented key={row.group} label={draft[row.key] === 'custom' ? `${row.label} (custom)` : row.label}
              choices={CHAT_OVERLAY_PRESETS.filter(p => p.group === row.group).map(p => ({ id: p.id, label: p.label }))}
              value={presetValue(draft[row.key])} isDefault={false} disabled={saving}
              onPick={form.pickPreset} />
          ))}
        </div>
        <SettingRow label="Mode" help="Keep holds recent lines, the oldest leaving as new ones arrive. Fade uses each line's age."
          control={<Select label="Mode" hideLabel value={draft.mode} choices={MODES} disabled={saving}
            onChange={mode => form.edit('mode', mode)} />} />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {NUMERIC_CONTROLS.map(({ key, label }) => (
            <TextField key={key} label={label} type="number" {...CHAT_OVERLAY_LIMITS[key as NumericKey]} value={String(draft[key])}
              disabled={saving || (draft.mode === 'keep' && (key === 'hold' || key === 'fade'))}
              onChange={text => { const n = typedNumber(text); if (n !== null) form.edit(key, n); }} />
          ))}
        </div>
        <p data-part="chat-overlay-save-note" className="text-caption text-ink-muted">{SAVE_NOTE}</p>
        <SettingRow label="Show platform marks"
          control={<Toggle label="Show platform marks" checked={draft.showPlatform} disabled={saving} onChange={on => form.edit('showPlatform', on)} />} />
        <SettingRow label="Fade older lines toward the top" help="Applies in Keep mode."
          control={<Toggle label="Fade older lines toward the top" checked={draft.fadeByAge} disabled={saving} onChange={on => form.edit('fadeByAge', on)} />} />
        <div className="flex flex-wrap items-center gap-3">
          <Btn variant="primary" loading={saving} onClick={form.save}>{saving ? 'Saving…' : 'Save settings'}</Btn>
          <span role="status" className="text-caption text-ok">{status}</span>
        </div>
      </>}
    </div>
  );
}
