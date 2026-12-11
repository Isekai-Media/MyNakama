import { useEffect, useState } from 'react';
import { listPersonas } from '../../api/personas.ts';
import { useSettings } from '../../store/settings.ts';
import { useStreamerSetup } from '../../store/streamerSetup.ts';
import { companionPersona, overlayUrl } from '../../lib/overlayLink.ts';

/** The OBS overlay link for the companion on the chosen stage (the same one OBS loads); null until the
 *  daemon's address is known. `world` overrides the saved stage (the stage step's live choice). */
export function useOverlayLink(world?: string | null): string | null {
  const snapshot = useSettings((s) => s.snapshot);
  const saved = useStreamerSetup((s) => s.view?.overlayWorld ?? null);
  const [persona, setPersona] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    if (!useSettings.getState().snapshot) void useSettings.getState().load(controller.signal);
    listPersonas(controller.signal).then((p) => setPersona(companionPersona(p)), () => undefined);
    return () => controller.abort();
  }, []);
  return snapshot ? overlayUrl(snapshot.settings, { persona, world: world === undefined ? saved : world }) : null;
}
