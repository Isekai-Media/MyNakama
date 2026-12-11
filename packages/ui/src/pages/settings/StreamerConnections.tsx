import { useEffect, useMemo, useState } from 'react';
import { getSettings, updateSettings, type NakamaSettings, type SbState, type SettingsCooldowns, type SettingsSnapshot } from '../../api/settings.ts';
import { Btn, Card, StatusPill, TextField, Toggle, type Tone } from '@nakama/kit';

/** The stream connections (Settings → Streamer): Streamer.bot, bot accounts, chat cooldowns.
 *  Edited as a draft and saved together, because a connection change reconnects. */
interface Draft {
  sendAsBot: boolean;
  url: string;
  password: string;
  clearPassword: boolean;
  reconnectIntervalMs: number;
  botUsernames: string;
  defaultCooldowns: SettingsCooldowns;
}

function toDraft(s: NakamaSettings): Draft {
  return {
    sendAsBot: s.streamerBot.sendAsBot === true,
    url: s.streamerBot.url,
    password: '',
    clearPassword: false,
    reconnectIntervalMs: s.streamerBot.reconnectIntervalMs,
    botUsernames: s.streamerBot.botUsernames.join('\n'),
    defaultCooldowns: { ...s.defaultCooldowns },
  };
}

const SB_STATE: Record<SbState, { tone: Tone; label: string }> = {
  connected: { tone: 'ok', label: 'Connected' },
  reconnecting: { tone: 'loading', label: 'Reconnecting…' },
  disconnected: { tone: 'error', label: 'Disconnected' },
};

const PASSWORD_SET_HINT = 'A password is set. Leave blank to keep it, or type a replacement.';
const PASSWORD_UNSET_HINT = 'No password is set. Only needed when WebSocket authentication is enabled.';
const PASSWORD_UNREADABLE_HINT = 'A password is saved but unreadable: type it again.';
const PASSWORD_ENV_HINT = 'In use: the password from NAKAMA_STREAMERBOT_PASSWORD, where Nakama was started. It wins over one saved here.';
/** An unfinished move of the password out of settings.json (the daemon retries it at every start). */
const PASSWORD_NOTICE: Record<NonNullable<NakamaSettings['streamerBot']['authNotice']>, string> = {
  'not-moved': 'Your password is still in settings.json: moving it out did not finish. It still works, and Nakama tries again at the next start. Typing it again here moves it now.',
  'two-copies': 'An old copy of your password is still in settings.json. The next save here, or the next start, removes it.',
};

/** The password field's hint, from the daemon's state (an older daemon sends only passwordSet). */
function passwordHint(sb: NakamaSettings['streamerBot']): string {
  if (sb.authState === 'env') return PASSWORD_ENV_HINT;
  if (sb.authState === 'unreadable') return PASSWORD_UNREADABLE_HINT;
  return sb.passwordSet ? PASSWORD_SET_HINT : PASSWORD_UNSET_HINT;
}
const SAVED_MS = 2500;

export function StreamerConnections() {
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const snap = await getSettings(controller.signal);
        setSnapshot(snap);
        setDraft(toDraft(snap.settings));
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'load failed');
      }
    })();
    return () => controller.abort();
  }, []);

  const dirty = useMemo(
    () => Boolean(snapshot && draft && JSON.stringify(toDraft(snapshot.settings)) !== JSON.stringify(draft)),
    [snapshot, draft],
  );

  async function handleSave() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const snap = await updateSettings({
        streamerBot: {
          sendAsBot: draft.sendAsBot,
          url: draft.url.trim(),
          ...(draft.clearPassword ? { clearPassword: true } : draft.password ? { password: draft.password } : {}),
          reconnectIntervalMs: draft.reconnectIntervalMs,
          botUsernames: draft.botUsernames.split('\n').map((s) => s.trim()).filter(Boolean),
        },
        defaultCooldowns: draft.defaultCooldowns,
      });
      setSnapshot(snap);
      setDraft(toDraft(snap.settings));
      setSaved(true);
      setTimeout(() => setSaved(false), SAVED_MS);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'save failed');
    } finally {
      setSaving(false);
    }
  }

  if (!draft || !snapshot) {
    return error ? <p role="alert" className="text-caption text-action">{error}</p> : <p role="status" className="text-caption text-ink-muted">Loading…</p>;
  }
  const learned = snapshot.botUsernames.learned;
  const listed = draft.botUsernames.split('\n').map((s) => s.trim().toLowerCase());
  const cooldown = (key: keyof SettingsCooldowns, label: string) => (
    <TextField type="number" label={label} min={0} value={String(draft.defaultCooldowns[key])}
      onChange={(v) => setDraft({ ...draft, defaultCooldowns: { ...draft.defaultCooldowns, [key]: Number(v) } })} />
  );

  return (
    <div className="flex flex-col gap-4">
      <Card
        icon="link"
        title="Streamer.bot connection"
        subtitle="How Nakama reaches Streamer.bot's WebSocket Server. Saving a change here reconnects immediately."
        aside={<StatusPill tone={SB_STATE[snapshot.sbState].tone} label={SB_STATE[snapshot.sbState].label} />}
      >
        <p className="text-caption text-ink-muted">Nakama retries automatically with backoff.</p>
        <div className="grid gap-3 md:grid-cols-2">
          <TextField type="url" label="WebSocket URL" mono value={draft.url} placeholder="ws://127.0.0.1:8080/"
            hint="Default ws://127.0.0.1:8080/ — match SB → Servers/Clients → WebSocket Server."
            onChange={(v) => setDraft({ ...draft, url: v })} />
          <div className="flex flex-col gap-2">
            <TextField type="password" label="Password" value={draft.password} placeholder="New password"
              hint={passwordHint(snapshot.settings.streamerBot)}
              onChange={(v) => setDraft({ ...draft, password: v, clearPassword: false })} />
            {snapshot.settings.streamerBot.authNotice && (
              <p role="status" className="text-caption text-attention">{PASSWORD_NOTICE[snapshot.settings.streamerBot.authNotice]}</p>
            )}
            {(snapshot.settings.streamerBot.passwordSet || snapshot.settings.streamerBot.authState === 'unreadable') && (
              <Toggle label="Remove saved password" checked={draft.clearPassword} onChange={(checked) => setDraft({ ...draft, clearPassword: checked, password: '' })} />
            )}
          </div>
          <TextField type="number" label="Reconnect interval (ms)" min={500} step={500} value={String(draft.reconnectIntervalMs)}
            hint="Base backoff between reconnect attempts." onChange={(v) => setDraft({ ...draft, reconnectIntervalMs: Number(v) })} />
          <div className="flex flex-col gap-1">
            <span className="text-caption text-ink-muted">Chat replies</span>
            <Toggle label="Send as bot" checked={draft.sendAsBot} onChange={(checked) => setDraft({ ...draft, sendAsBot: checked })} />
            <span className="text-caption text-ink-muted">Uses a separate Twitch bot account connected in Streamer.bot. Without it, replies stay voice-only. Turn it off for voice only.</span>
          </div>
        </div>
      </Card>

      <Card
        icon="users"
        title="Bot account usernames"
        subtitle="Every message from these accounts is ignored — use it ONLY for a dedicated bot account that never chats as a human. Echoes of the bot's own replies are already suppressed automatically by text match, so most setups can leave this empty."
      >
        <TextField multiline label="Always-ignored usernames" value={draft.botUsernames} placeholder={'mystreambot\nmycoolbot'}
          hint="One per line. ⚠️ Do NOT add an account you also chat from (e.g. a shared broadcaster+bot account on Kick/YouTube) — Nakama would ignore your own messages."
          onChange={(v) => setDraft({ ...draft, botUsernames: v })} />
        <div className="flex flex-col gap-2">
          <span className="text-caption text-ink">Seen posting replies this session</span>
          {learned.length === 0 ? (
            <p className="text-caption text-ink-muted">None yet — Nakama lists an account here when it sees one of this persona's replies echo back from it.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {learned.map((u) => {
                const already = listed.includes(u.toLowerCase());
                return (
                  <Btn key={u} variant="secondary" disabled={already} title={already ? 'Already in the list' : 'Add to the permanent list'}
                    onClick={() => setDraft({ ...draft, botUsernames: (draft.botUsernames.trim() ? draft.botUsernames.trim() + '\n' : '') + u })}>
                    {`${u}${already ? ' ✓' : ' +'}`}
                  </Btn>
                );
              })}
            </div>
          )}
          <span className="text-caption text-ink-muted">Press one to add it to the always-ignore list — only if it's a dedicated bot account, not an account you also chat from.</span>
        </div>
      </Card>

      <Card
        icon="clock"
        title="Chat cooldowns for new personas"
        subtitle="Seed values copied into each newly-created persona. Existing personas keep their own — edit those in the persona's Cooldowns section."
      >
        <div className="grid gap-3 md:grid-cols-3">
          {cooldown('perPersonaSeconds', 'Per persona (seconds)')}
          {cooldown('perChatterSeconds', 'Per chatter (seconds)')}
          {cooldown('globalCapPerHour', 'Global cap (per hour)')}
        </div>
      </Card>

      {error && <p role="alert" className="text-caption text-action font-mono break-all">{error}</p>}
      <div className="flex items-center gap-2 self-end">
        <span className="text-caption text-ink-muted">{saved ? 'Saved ✓' : dirty ? 'Unsaved changes' : 'Saved'}</span>
        <Btn variant="quiet" onClick={() => setDraft(toDraft(snapshot.settings))} disabled={!dirty || saving}>Discard</Btn>
        <Btn variant="primary" onClick={() => void handleSave()} disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save'}</Btn>
      </div>
    </div>
  );
}
