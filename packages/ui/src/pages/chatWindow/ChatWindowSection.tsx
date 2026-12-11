import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Btn } from '@nakama/kit';
import { AppLink } from '../../shell/AppLink.tsx';
import { getSettings, updateSettings, type SettingsPatch, type SettingsSnapshot } from '../../api/settings.ts';
import { Checkbox, Field, NumberInput, Section } from '../../components/Field.tsx';
import { CHAT_WINDOW_LIMITS, DEFAULT_CHAT_WINDOW, normalizeChatWindow, type ChatWindowSettings } from '@nakama/contracts/settings';
import { CHAT_WINDOW_ROUTE, CHAT_WINDOW_SECTION_ID } from './route.ts';
import { copyDeskUrl, deskUrl } from '../../lib/chatWidget.ts';

const NUMERIC_CONTROLS = [
  { key: 'fontSize', label: 'Font size (pixels)' },
  { key: 'lines', label: 'Lines kept' },
  { key: 'stripShare', label: 'Strip height (% of the window)' },
] as const;

export { copyDeskUrl, deskUrl } from '../../lib/chatWidget.ts';

/** Sends the desk block and nothing else, so a desk save can never carry OBS's. */
export async function saveChatWindow(draft: ChatWindowSettings, update: (patch: SettingsPatch) => Promise<Pick<SettingsSnapshot, 'settings'>> = updateSettings): Promise<ChatWindowSettings> {
  const snapshot = await update({ chatWindow: draft });
  if (!snapshot.settings.chatWindow) throw new Error('This daemon did not save the desk window settings.');
  return normalizeChatWindow(snapshot.settings.chatWindow);
}

export interface SectionViewProps {
  draft: ChatWindowSettings;
  url: string;
  saving: boolean;
  status: string;
  error: string;
  onEdit: (next: ChatWindowSettings) => void;
  onSave: () => void;
  onCopy: () => void;
  anchor?: React.Ref<HTMLDivElement>;
}

export function ChatWindowSectionView({ draft, url, saving, status, error, onEdit, onSave, onCopy, anchor }: SectionViewProps) {
  return <div id={CHAT_WINDOW_SECTION_ID} ref={anchor} className="space-y-3">
    <form onSubmit={event => { event.preventDefault(); onSave(); }} className="space-y-3">
      <fieldset disabled={saving}>
        <Section title="Desk window (Nakama Chat)" hint="These size your own window, and it updates as you save. OBS never reads them.">
          {NUMERIC_CONTROLS.map(({ key, label }) => <Field key={key} label={label}>
            <NumberInput required {...CHAT_WINDOW_LIMITS[key]} value={Number.isNaN(draft[key]) ? '' : draft[key]}
              onChange={event => onEdit({ ...draft, [key]: event.target.valueAsNumber })} />
          </Field>)}
          <Checkbox label="Keep the strip collapsed" checked={draft.stripCollapsed}
            onChange={stripCollapsed => onEdit({ ...draft, stripCollapsed })} />
          <Checkbox label="Open Nakama Chat when Nakama starts" checked={draft.openAtStart}
            onChange={openAtStart => onEdit({ ...draft, openAtStart })} />
        </Section>
      </fieldset>
      <div className="flex items-center gap-3">
        <Btn type="submit" variant="primary" size="md" loading={saving}>
          {saving ? 'Saving…' : 'Save desk window'}
        </Btn>
        <AppLink to={CHAT_WINDOW_ROUTE}>Back to Nakama Chat</AppLink>
      </div>
    </form>
    <div className="flex items-center gap-2">
      <code className="text-mono font-mono text-ink break-all">{url}</code>
      <Btn variant="secondary" onClick={onCopy}>Copy</Btn>
    </div>
    {error && <p role="alert" className="text-body text-action">{error}</p>}
    <p role="status" className="text-body text-ok">{status}</p>
  </div>;
}

/** The gear's target. `ready` says the page above has settled, so the jump to the anchor lands where it stays. */
export function ChatWindowSection({ ready }: { ready: boolean }) {
  const { hash } = useLocation();
  const anchor = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<ChatWindowSettings>({ ...DEFAULT_CHAT_WINDOW });
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void getSettings(controller.signal).then(snapshot => {
      if (!controller.signal.aborted) setDraft(normalizeChatWindow(snapshot.settings.chatWindow));
    }).catch(err => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Could not load settings.');
    });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (ready && hash === `#${CHAT_WINDOW_SECTION_ID}`) anchor.current?.scrollIntoView();
  }, [ready, hash]);
  async function save() {
    if (saving) return;
    setSaving(true);
    setStatus('');
    setError('');
    try {
      setDraft(await saveChatWindow(draft));
      setStatus('Saved. Your open desk window updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  }
  const url = deskUrl();
  return <ChatWindowSectionView draft={draft} url={url} saving={saving} status={status} error={error} anchor={anchor}
    onEdit={next => { setDraft(next); setStatus(''); }} onSave={() => { void save(); }}
    onCopy={() => { void copyDeskUrl(url).then(setStatus); }} />;
}
