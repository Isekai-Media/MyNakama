import { Btn } from './Btn.tsx';
import { Icon } from './icons.tsx';
import { Segmented } from './Segmented.tsx';

/** The voice's mode and where it plays: the same words as Nakama's `VoiceMode` and `VoiceOutput`. */
export type VoiceMode = 'on' | 'muted' | 'off';
export type VoiceOutput = 'here' | 'obs' | 'both';

const OUTPUTS: ReadonlyArray<{ id: VoiceOutput; label: string; sentence: string }> = [
  { id: 'here', label: 'Here', sentence: 'OBS captures it with your desktop audio.' },
  { id: 'obs', label: 'OBS', sentence: 'Through OBS: for a stream that captures game audio only.' },
  { id: 'both', label: 'Both', sentence: 'Here and through OBS.' },
];

/**
 * The broadcast controls: Talk (push to talk to the companion), Mute (the voice mode), Stop voice (cut the line it is
 * saying), and where the voice plays. `compact` is the Personas page's voice-output card; the full bar spans the
 * bottom of Streamer.
 */
export function BroadcastBar({ mode, output, talking, speaking, onTalk, onMute, onStop, onOutput, compact = false }: {
  mode: VoiceMode;
  output: VoiceOutput;
  talking: boolean;
  speaking: boolean;
  onTalk?: (next: boolean) => void;
  onMute?: (next: VoiceMode) => void;
  onStop?: () => void;
  onOutput?: (next: VoiceOutput) => void;
  compact?: boolean;
}) {
  const muted = mode === 'muted';
  const off = mode === 'off';
  return (
    <div
      data-kit="broadcast-bar"
      data-mode={mode}
      className={compact
        ? 'flex flex-col gap-3'
        : 'flex flex-col lg:flex-row lg:items-center gap-4 p-card rounded-card border border-line bg-surface shadow-raised'}
    >
      {!compact && (
        <span className="flex items-center gap-3 lg:flex-1 min-w-0">
          <span className="text-accent"><Icon name="broadcast" size="xl" /></span>
          <span className="flex flex-col min-w-0">
            <span className="text-card-title text-ink">Broadcast control</span>
            <span className="text-caption text-ink-muted">Speak, mute, or stop the companion's voice on stream.</span>
          </span>
        </span>
      )}
      <span className="grid grid-cols-3 gap-2">
        <Btn variant={talking ? 'primary' : 'secondary'} size="md" aria-pressed={talking} disabled={off} icon={<Icon name="mic" />} onClick={() => onTalk?.(!talking)}>
          Talk
        </Btn>
        <Btn variant={muted ? 'primary' : 'secondary'} size="md" aria-pressed={muted} disabled={off} icon={<Icon name="micOff" />} onClick={() => onMute?.(muted ? 'on' : 'muted')}>
          {muted ? 'Muted' : 'Mute'}
        </Btn>
        <Btn variant="secondary" size="md" disabled={!speaking} icon={<Icon name="stop" />} onClick={() => onStop?.()}>
          Stop voice
        </Btn>
      </span>
      <Segmented label="Output to" choices={OUTPUTS} value={output} isDefault={output === 'here'} onPick={(id) => onOutput?.(id)} />
    </div>
  );
}
