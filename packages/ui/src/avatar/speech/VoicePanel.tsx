import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  postAvatarAlert,
  type AvatarCommand,
} from '../../api/avatar.ts';
import type { AvatarConfig } from '../../api/types.ts';
import { ConversationTalk } from '../../components/ConversationTalk.tsx';
import { pocketCatalog, type PocketVoice } from './voiceSession.ts';
import { missingVoiceLine, storedVoiceId } from '../../components/VoicePicker.tsx';
import { AuditionUncertainError, beginLocalAudition } from '../../voice/talkState.ts';
import { personaTabPath } from '../../lib/personaSections.ts';
import { STUDIO_COPY } from '../../lib/companionStudio.ts';

type Provider = 'web-speech' | 'local' | 'cloud';
type VoiceCfg = NonNullable<AvatarConfig['voice']>;
interface SavedVoice { provider: Provider; voiceId?: string; rate: number; pitch: number; volume: number; fx?: string }

/** Pocket is the only engine; every preview speaks through it. */
const PREVIEW_PROVIDER: Provider = 'local';

/** The persona's saved voice as the previews speak it: the stored id (the default when none), its dials and effect. */
export function savedVoice(voice?: VoiceCfg): SavedVoice {
  return { provider: PREVIEW_PROVIDER, voiceId: storedVoiceId(voice), rate: voice?.rate ?? 1, pitch: voice?.pitch ?? 1, volume: voice?.volume ?? 1, fx: voice?.fx };
}

/** Full alert roster (mirrors daemon DEFAULT_ALERT_VOICE) → real brain path via postAvatarAlert. */
const ALERT_KINDS: { kind: string; label: string }[] = [
  { kind: 'follow', label: 'Follow' },
  { kind: 'sub', label: 'Sub' },
  { kind: 'resub', label: 'Resub' },
  { kind: 'giftsub', label: 'Gift sub' },
  { kind: 'member', label: 'Member' },
  { kind: 'raid', label: 'Raid' },
  { kind: 'host', label: 'Host' },
  { kind: 'cheer', label: 'Cheer' },
  { kind: 'superchat', label: 'Super chat' },
];

const SAMPLE_LINE = "Hey everyone, thanks for hanging out — let's get into it!";
const MENTION_LINE = '@you nice — yeah I totally agree, that part was wild.';

/**
 * The Studio's voice previews (the persona owns its voice). It changes nothing: the voice, its dials and
 * its effect are the persona's saved ones, set in the persona editor's Voice section, which the link opens. What it
 * keeps is HEARING them: the sample line and the mention line through the local audition (this window only, never the
 * live source), the alerts through the real daemon brain in the saved voice, and Talk.
 */
export function VoicePanel({
  persona,
  fire,
  previewSay,
  onSelectionChange,
}: {
  persona: { id: string; avatar?: AvatarConfig } | undefined;
  fire: (cmd: AvatarCommand) => void | Promise<void>;
  /** Speak the sample LOCALLY (Studio only) so a voice audition plays once and never
   *  leaks to the live OBS overlay. Resolves only once local playback settles. */
  previewSay?: (text: string, opts?: { provider?: string; voice?: string; rate?: number; pitch?: number; volume?: number; fx?: string }) => Promise<void>;
  /** Report the persona's saved voice up to the Studio so its alert test buttons speak in it. */
  onSelectionChange?: (override: SavedVoice) => void;
}) {
  const voice = savedVoice(persona?.avatar?.voice);
  const [sample, setSample] = useState(SAMPLE_LINE);
  const [voiceOptions, setVoiceOptions] = useState<PocketVoice[]>([]);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [open, setOpen] = useState<Record<string, boolean>>({ preview: true, convo: true });

  useEffect(() => {
    const controller = new AbortController();
    pocketCatalog(controller.signal).then(result => {
      setVoiceOptions(result.voices); setLibraryError(null);
    }).catch(error => { if (!controller.signal.aborted) setLibraryError(String(error.message || error)); })
      .finally(() => { if (!controller.signal.aborted) setCatalogLoading(false); });
    return () => controller.abort();
  }, []);
  const enginePending = catalogLoading || !!libraryError;
  const voiceLabel = voiceOptions.find((v) => v.id === voice.voiceId)?.label ?? voice.voiceId;
  const missing = missingVoiceLine(voiceOptions, voice.voiceId ?? '');

  function speak(text: string): void {
    const opts = { provider: voice.provider, voice: voice.voiceId, rate: voice.rate, pitch: voice.pitch, volume: voice.volume, fx: voice.fx };
    if (!previewSay || !text.trim()) return;
    let lease;
    try { lease = beginLocalAudition(); }
    catch (error) { setLibraryError(error instanceof Error ? error.message : 'Voice preview unavailable'); return; }
    const active = lease;
    void (async () => {
      try { await previewSay(text, opts); active.settle(); }
      catch (error) {
        if (error instanceof AuditionUncertainError) active.uncertain();
        else active.settle();
        setLibraryError(error instanceof Error ? error.message : 'Voice preview failed');
      }
    })();
  }

  // Report the saved voice so the Studio's alert previews use it.
  useEffect(() => {
    onSelectionChange?.(savedVoice(persona?.avatar?.voice));
  }, [voice.voiceId, voice.rate, voice.pitch, voice.volume, voice.fx, onSelectionChange]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (k: string) => setOpen((s) => ({ ...s, [k]: !s[k] }));

  return (
    <section className="border-b border-line flex flex-col">
      <div className="px-4 pt-3 pb-2 flex flex-col gap-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Voice</span>
        <span className="text-xs text-ink">{voiceLabel} <span className="text-ink-muted">· Pocket TTS</span></span>
        {catalogLoading && <span className="text-xs text-ink-muted">Checking Voice Library…</span>}
        {libraryError && <span role="alert" className="text-xs text-attention">{libraryError}</span>}
        {missing && <span role="status" className="text-xs text-attention">{missing}</span>}
        {persona && <Link to={personaTabPath(persona.id, 'voice')} className="self-start text-xs text-accent hover:underline">{STUDIO_COPY.voiceLink}</Link>}
      </div>

      <div className="px-3 pb-3 flex flex-col gap-2">
        {/* ── Preview: voice + alert/mention (SEE + HEAR talking) ── */}
        <Sub title="Preview (hear it)" k="preview" open={open.preview} toggle={toggle}>
          <input
            value={sample}
            onChange={(e) => setSample(e.target.value)}
            className="px-2 py-1.5 rounded-md bg-surface-raised border border-line text-xs text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            placeholder="Type a line to preview…"
          />
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            <button
              type="button"
              onClick={() => speak(sample)}
              disabled={enginePending}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold bg-accent text-white cursor-pointer hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed"
              title={enginePending ? 'Waiting for the voice engine to load…' : 'Speak the sample in the persona’s saved voice — watch the mouth move'}
            >
              {enginePending && <span className="inline-block w-3 h-3 rounded-full border-2 border-white/40 border-t-white animate-spin" />}
              {enginePending ? 'Loading…' : '▶ Speak sample'}
            </button>
            <button
              type="button"
              onClick={() => speak(MENTION_LINE)}
              disabled={enginePending}
              className="rounded-md px-2.5 py-1 text-[11px] font-medium bg-surface-raised border border-line text-ink cursor-pointer hover:bg-line disabled:opacity-50 disabled:cursor-not-allowed"
              title="Preview a chat-mention reply — the companion talks back"
            >
              💬 Mention
            </button>
          </div>
          <div className="mt-2">
            <span className="text-[10px] text-ink-muted">Alerts (real brain path — gesture + the saved voice)</span>
            <div className="flex flex-wrap gap-1 mt-1">
              {ALERT_KINDS.map((a) => (
                <button
                  key={a.kind}
                  type="button"
                  disabled={enginePending}
                  onClick={() =>
                    void postAvatarAlert(a.kind, { user: 'TestViewer', voice }).catch(() => undefined)
                  }
                  className="rounded px-1.5 py-0.5 text-[10px] bg-surface-raised border border-line text-ink cursor-pointer hover:bg-line disabled:opacity-50 disabled:cursor-not-allowed"
                  title={`Fire a ${a.label} alert → the companion reacts + speaks the templated line in the saved voice`}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </div>
          <p className="text-[10px] text-ink-muted/70 mt-2 leading-snug">
            Speech is generated locally with Pocket TTS. Voice Library errors appear above.
          </p>
        </Sub>

        <Sub title="Talk" k="convo" open={open.convo} toggle={toggle}>
          <ConversationTalk personaId={persona?.id} />
        </Sub>
      </div>
    </section>
  );
}

function Sub({
  title,
  k,
  open,
  toggle,
  children,
}: {
  title: string;
  k: string;
  open: boolean | undefined;
  toggle: (k: string) => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-line bg-surface-raised/40">
      <button
        type="button"
        onClick={() => toggle(k)}
        className="w-full flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-ink cursor-pointer"
      >
        <span className={`transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
        {title}
      </button>
      {open && <div className="px-2.5 pb-2.5 flex flex-col">{children}</div>}
    </div>
  );
}
