/** Controls for the Layout-owned microphone. Page lifetime never owns capture. */
import { useState } from 'react';
import { startPersona } from '../api/persona-runtime.ts';
import { nobodyCanHear, useRendererState, type VoiceCli } from './voiceCli.ts';
import { useTalk, startTalk, stopTalk } from '../voice/talkState.ts';
import { talkUnavailable, talkVoiceUnavailable } from '../voice/talkController.ts';
import type { TalkState } from './conversationLoop.ts';
import { TalkStartChoices } from '../voice/TalkStartChoices.tsx';
import { InstallVoiceLink, useMicInstallBlock } from '../voice/micRule.tsx';
import { usePersonaNameMap } from '../hooks/usePersonaNameMap.ts';
const STATE_LABEL: Record<TalkState, string> = { off: 'Mic off', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' };

export function ConversationTalk({ personaId, voice, onTalking }: { personaId?: string; voice?: VoiceCli | null; onTalking?: (on: true) => void }) {
  const { micOn, starting, view, gate, activityReady, voice: moduleVoice, waiting } = useTalk();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const renderers = useRendererState();
  /** The talking persona as the person reads it: its given name, never its id. */
  const names = usePersonaNameMap();
  const talker = gate.personaId ? names.get(gate.personaId) ?? gate.personaId : null;
  /** The one mic rule (G2): without the voice engine, Talk cannot start, whatever else is ready. */
  const install = useMicInstallBlock();
  const other = !!personaId && !!gate.personaId && personaId !== gate.personaId;
  const reason = talkVoiceUnavailable(moduleVoice) ?? talkUnavailable(gate);
  const canStartPersona = gate.known && !gate.running && !!gate.personaId && !other;
  const blocked = !!install || other || !!reason || !activityReady;
  return <div className="flex items-start gap-2 py-2 text-xs" aria-label="Talk">
    <button type="button" aria-pressed={micOn} disabled={!micOn && (blocked || starting)}
      title={micOn ? 'Turn the mic off and discard unfinished words' : 'Talk to the running companion'}
      onClick={() => {
        if (micOn || starting) stopTalk();
        else void startTalk()?.then(() => { if (useTalk.getState().micOn) onTalking?.(true); });
      }}
      className={['shrink-0 rounded border px-2 py-1', micOn ? 'border-accent bg-accent text-white' : 'border-line text-ink disabled:opacity-50'].join(' ')}>
      {micOn ? 'Stop talking' : starting ? 'Checking mic' : 'Talk'}
    </button>
    <div className="min-w-0 flex-1 space-y-1">
      <p role="status" className={micOn ? 'text-attention' : 'text-ink-muted'}>
        {micOn ? 'Mic on' : 'Mic off'}{talker && ` · ${talker}`}{micOn && ` · ${STATE_LABEL[view.state]}`}
        {view.turnMs > 0 && <span className="ml-2 font-mono">turn {view.turnMs} ms</span>}
        {voice?.available && <span className="ml-2">voice CLI {voice.state}</span>}
      </p>
      {install && !micOn ? <p className="text-ink-muted">{install.reason} <InstallVoiceLink /></p>
        : other ? <p>Talk speaks to {talker}. Open its CLI page to talk.</p>
        : reason ? <p className="text-ink-muted">{reason}.{gate.held && gate.running && gate.detail ? ` ${gate.detail}` : ''}</p>
        : !activityReady && <p className="text-ink-muted">Waiting for the speech connection.</p>}
      {canStartPersona && <button type="button" disabled={busy} className="rounded bg-accent px-2 py-1 text-white disabled:opacity-50"
        onClick={async () => {
          setBusy(true); setError(null);
          try { await startPersona(gate.personaId!); }
          catch (e) { setError(e instanceof Error ? e.message : 'Could not start persona'); }
          finally { setBusy(false); }
        }}>Start {talker}</button>}
      {gate.known && !gate.personaId && <TalkStartChoices personaId={personaId} />}
      {micOn && waiting && <p role="status" data-notice="speech-waiting" className="text-attention">{waiting}.</p>}
      {view.heard && <p className="truncate">You: {view.heard}</p>}
      {view.reply && <p className="truncate">Reply: {view.reply}</p>}
      {nobodyCanHear(renderers) && <p role="status" data-notice="nobody-hears" className="text-attention">Nobody can hear the dragon: no voice player is connected. Check Listen or open the OBS scene.</p>}
      {(error || view.error) && <p role="alert" className="text-action">{error || view.error}</p>}
    </div>
  </div>;
}
