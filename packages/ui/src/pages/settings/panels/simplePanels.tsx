import { useState } from 'react';
import { resolveSaveHeard } from '@nakama/contracts/settings';
import { Btn, Card, FactList, Slider } from '@nakama/kit';
import { useSettings } from '../../../store/settings.ts';
import { useOnboarding } from '../../../store/onboarding.ts';
import { useConnection } from '../../../store/connection.ts';
import type { NakamaSettings } from '../../../api/settings.ts';
import { displayPath } from '../../../lib/displayPath.ts';
import { AppLink } from '../../../shell/AppLink.tsx';
import { Switch } from '../rows/Row.tsx';
import { ThemeRow } from '../rows/ThemeRow.tsx';
import { SpeciesPicker } from './SpeciesPicker.tsx';
import { TaskWarnings } from './TaskWarnings.tsx';
import { EnergyRangeControls } from '../../../components/EnergyRangeControls.tsx';
import { CompanionSwitches } from './companionSwitches.tsx';
import { BackgroundDaemon } from './BackgroundDaemon.tsx';
import { LOG_FOLDER_LABEL, logFolder } from './aboutView.ts';
import { VoiceLibraryNotice } from '../../../components/VoiceLibraryNotice.tsx';
import { VoiceTierPanel } from '../../../components/VoiceTierPanel.tsx';
import { TIER_OFFERS_SHOWN } from '../../../lib/tierOffers.ts';
import { VoiceInstallPanel } from '../../../voice/install/VoiceInstallPanel.tsx';
import { LogsActions } from './LogsActions.tsx';

/** The daemon's range and default (daemon settings/silence.ts): 1500 ms since 2026-11-22, was 3000. */
const SILENCE_MS = { min: 500, max: 5000, step: 100, default: 1500 } as const;

function useSettingsValue<T>(pick: (s: NakamaSettings) => T, fallback: T): T {
  return useSettings((s) => (s.snapshot ? pick(s.snapshot.settings) : fallback));
}

/** A path in the data folder, said from it (lib/displayPath.ts): "Nakama data › logs", never the home folder. */
function useDataPath(): (path: string) => string {
  const dataDir = useSettingsValue((s) => s.dataDir, '');
  return (path) => displayPath(path, { dataDir });
}

/** A setting written as a line of words with its switch on the right. */
function SwitchLine({ words, children }: { words: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-body text-ink">{words}</span>
      {children}
    </div>
  );
}

/** Companion: who it is (the installed companions), and where its look and behaviour are edited. */
export function CompanionPanel() {
  return (
    <Card icon="paw" title="Your companion">
      <SpeciesPicker />
      <TaskWarnings />
      <EnergyRangeControls withSentences />
      <CompanionSwitches />
      <AppLink to="/personas">Personality and behaviour →</AppLink>
      <AppLink to="/companions">Companion Studio: movements, voice and the OBS preview →</AppLink>
    </Card>
  );
}

/** "Save everything heard": its own switch, beside `memory.save` and never the same one. */
export const SAVE_HEARD_LABEL = 'Save everything heard';
const SAVE_HEARD_WORDS = 'Save everything the mic hears while Nakama and the mic are on, not only what you say to your companion';

/** Talking together: the mic pause before a turn is sent, the "let me think" filler, and what is saved of what is heard. */
export function ConversationPanel() {
  const save = useSettings((s) => s.save);
  const silenceMs = useSettingsValue((s) => s.conversation?.silenceMs ?? SILENCE_MS.default, SILENCE_MS.default);
  const fillerAcks = useSettingsValue((s) => s.conversation?.fillerAcks === true, false); // off unless turned on
  // Unset, the profile decides (off at a desk, on on a stream); before the settings arrive it reads off.
  const saveHeard = useSettingsValue((s) => resolveSaveHeard(s.conversation?.saveHeard, s.profile), false);
  const [pause, setPause] = useState(silenceMs);
  return (
    <Card icon="chat" title="Talking together">
      <div className="flex flex-col gap-1">
        <span className="text-body text-ink">How long you can pause before it answers: {(pause / 1000).toFixed(1)} s</span>
        <Slider
          label="Pause before it answers"
          min={SILENCE_MS.min}
          max={SILENCE_MS.max}
          step={SILENCE_MS.step}
          value={pause}
          onChange={setPause}
          onCommit={(v) => { if (v !== silenceMs) void save({ conversation: { silenceMs: v } }); }}
          format={(v) => `${(v / 1000).toFixed(1)} s`}
        />
      </div>
      <SwitchLine words={'Say "Hmm, let me think" when an answer takes a moment'}>
        <Switch on={fillerAcks} label="Thinking out loud" onChange={(on) => void save({ conversation: { fillerAcks: on } })} />
      </SwitchLine>
      <SwitchLine words={SAVE_HEARD_WORDS}>
        <Switch on={saveHeard} label={SAVE_HEARD_LABEL} onChange={(on) => void save({ conversation: { saveHeard: on } })} />
      </SwitchLine>
    </Card>
  );
}

/** The guard that keeps chat away from this computer: a fact, not a choice (brain topology S3, ruling 3). */
export const CHAT_GUARD_LINE = 'Chat messages can never make the AI touch this computer: the CLIs that read chat and keep the record have no tools, and no setting gives them one.';

/** Privacy: what stays on this computer, and the guard that keeps chat away from it. */
export function PrivacyPanel() {
  const dataDir = useSettingsValue((s) => s.dataDir, '');
  const show = useDataPath();
  return (
    <Card icon="eye" title="What stays here">
      <p className="text-body text-ink">
        Your companion's memories, settings and sessions are files in this folder, on this computer: <span className="font-mono">{show(dataDir)}</span>
      </p>
      <p className="text-body text-ink-muted">
        What you say to your companion goes to the AI you chose under Brain, the same way it does when you use that AI yourself. The microphone is only ever measured for loudness here; nothing is recorded.
      </p>
      <p className="text-body text-ink-muted">{CHAT_GUARD_LINE}</p>
    </Card>
  );
}

/** Voice: the Voice Library line (only when the daemon finds none), then the voice and what the plan includes. */
/** Draft words: the voice is never required. */
const VOICE_TEXT_MODE = 'Until a voice is installed, your companion talks with you in text.';

export function VoicePanel() {
  return (
    <div className="flex flex-col gap-3">
      <VoiceLibraryNotice />
      {/* The voice install's place in Settings: the first run's own panel, with its size, progress, Retry
          and the text-mode line. */}
      <Card icon="mic" title="Voice install" subtitle={VOICE_TEXT_MODE} collapsible={false}>
        <VoiceInstallPanel />
      </Card>
      {TIER_OFFERS_SHOWN && <VoiceTierPanel />}
    </div>
  );
}

/** Appearance: the theme, the one place it is chosen (lib/theme.ts). */
export function AppearancePanel() {
  return <ThemeRow />;
}

/** First run: meet the companion again from the start. */
export function FirstRunPanel() {
  return (
    <Card icon="refresh" title="Meet your companion again">
      <span><Btn variant="secondary" onClick={() => useOnboarding.getState().rerun()}>Run it again</Btn></span>
    </Card>
  );
}

/** About: version, where Nakama listens, where the data lives (said from Nakama's data, never the home folder). */
export function AboutPanel() {
  const health = useConnection((s) => s.health);
  const address = useSettingsValue((s) => `${s.host}:${s.port}`, '');
  const dataDir = useSettingsValue((s) => s.dataDir, '');
  const show = useDataPath();
  return (
    <Card icon="info" title="Nakama">
      <FactList
        items={[
          { id: 'version', label: 'Version', value: health?.version ? `v${health.version}` : 'unknown' },
          { id: 'address', label: 'Address', value: address },
          { id: 'data', label: 'Data folder', value: dataDir ? show(dataDir) : 'unknown' },
          { id: 'logs', label: LOG_FOLDER_LABEL, value: dataDir ? show(logFolder(dataDir)) : 'unknown' },
        ]}
      />
      <LogsActions show={show} />
      <dl><BackgroundDaemon /></dl>
    </Card>
  );
}
