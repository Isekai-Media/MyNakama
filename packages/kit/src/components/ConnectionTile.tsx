import { Icon, type IconName } from './icons.tsx';
import { StatusPill } from './StatusPill.tsx';
import { TONE_SURFACE, type Tone } from './tone.ts';

/** One link's state. The words are Nakama's own: the daemon link's connecting / connected / disconnected, the
 *  Streamer.bot link's reconnecting (`SbConnectionEvent.state`), and a platform's unknown (`PlatformSession`). */
export type LinkState = 'connected' | 'connecting' | 'reconnecting' | 'disconnected' | 'unknown';

export const LINK: Record<LinkState, { tone: Tone; label: string }> = {
  connected: { tone: 'ok', label: 'Connected' },
  connecting: { tone: 'loading', label: 'Connecting' },
  reconnecting: { tone: 'loading', label: 'Reconnecting' },
  disconnected: { tone: 'error', label: 'Disconnected' },
  unknown: { tone: 'idle', label: 'Unknown' },
};

/** One outside service and its link state (the app, Streamer.bot, OBS): the strip at the top of Overview. */
export function ConnectionTile({ icon, name, detail, state, stateLabel }: {
  icon: IconName;
  name: string;
  detail: string;
  state: LinkState;
  /** Overrides the state's word, e.g. "Read-only". */
  stateLabel?: string;
}) {
  const { tone, label } = LINK[state];
  return (
    <div
      data-kit="connection-tile"
      data-state={state}
      className={`flex items-center gap-3 rounded-card border px-4 py-3 ${state === 'connected' ? TONE_SURFACE.ok : TONE_SURFACE.idle}`}
    >
      <span className="text-ink-muted"><Icon name={icon} size="xl" /></span>
      <span className="flex flex-col min-w-0 flex-1">
        <span className="text-card-title text-ink truncate">{name}</span>
        <span className="text-caption text-ink-muted truncate">{detail}</span>
      </span>
      <StatusPill tone={tone} label={stateLabel ?? label} />
    </div>
  );
}
