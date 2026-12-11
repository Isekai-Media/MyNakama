import { useState } from 'react';
import { postAvatarAlert, postAvatarManeuver, type AlertVoiceOverride } from '../../api/avatar.ts';
import { Collapsible } from '@nakama/kit';
import { STUDIO_COPY } from '../../lib/companionStudio.ts';
import { alertRequest } from './alerts.ts';
import { TestControls, type TestAlert, type TestManeuver } from './TestControls.tsx';
import type { PreviewBridge } from './usePreviewBridge.ts';

/**
 * The Stream events section of the Movements tab: the test buttons, in one collapsible section (2026-11-19).
 * The event reactions and their cooldowns that sat under them moved to the persona editor's Stream tab
 *, the one place a reaction cooldown is edited. The buttons left the strip
 * under the canvas to give the canvas room. The test alerts (silent unless "Speak test lines" is on,
 * contract S1) and Roll and Flip (contract M1); the engine's readout line (R1) stays under the canvas. Every press is
 * real: it reaches every renderer, the OBS source included. The speak switch is the studio's (this session's only, off each
 * time it opens), so a trip to another tab keeps it; the voice is the persona's saved one.
 */
export function TestPanel({ bridge, voice, speak, onSpeak }: {
  bridge: PreviewBridge;
  voice?: AlertVoiceOverride;
  speak: boolean;
  onSpeak: (on: boolean) => void;
}) {
  // The reaction count at each test press, by alert kind: a pressed button waits for a reaction reported after it.
  const [pressedAt, setPressedAt] = useState<Record<string, number>>({});
  const pressAlert = (a: TestAlert): void => {
    setPressedAt((p) => ({ ...p, [a.kind]: bridge.reaction?.seq ?? 0 }));
    void postAvatarAlert(a.kind, alertRequest(a, { speak, voice })).catch(() => undefined);
  };
  const pressManeuver = (m: TestManeuver): void => {
    void postAvatarManeuver(m.clip).catch(() => undefined);
  };
  return (
    <Collapsible id="movements.events" title={STUDIO_COPY.streamEvents}>
      <TestControls pressedAt={pressedAt} reaction={bridge.reaction} onPress={pressAlert} speak={speak} onSpeak={onSpeak} onManeuver={pressManeuver} />
    </Collapsible>
  );
}
