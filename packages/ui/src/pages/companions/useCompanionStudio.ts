import { useEffect, useState } from 'react';
import { getAvatarState, type AvatarState } from '../../api/avatar.ts';
import { getSpeciesDetail, type SpeciesDetail } from '../../api/species.ts';
import { useSpecies } from '../../store/species.ts';
import { useSettings } from '../../store/settings.ts';
import { previewLink } from '../../lib/companionStudio.ts';
import { useStageLink } from './useStageLink.ts';
import { detailIsFor } from './companionSwitch.ts';
import { useLiveConnections } from './useLiveConnections.ts';

/** How often the renderer list is read (the one connection state: the header's count, the OBS tab's count and list). */
const LIVE_POLL_MS = 2000;

/** Everything the Companion Studio shows, read from the stores it shares with Settings and the streamer setup, and
 *  the loading pipeline's first stage: the app is ready once the companions, the chosen one's detail and (streamer)
 *  the preview link are in; a failure to read any of them is its error, and `retryApp` reads them again. */
export function useCompanionStudio(streamer: boolean) {
  const snapshot = useSpecies((s) => s.snapshot);
  const speciesError = useSpecies((s) => s.error);
  const choose = useSpecies((s) => s.choose);
  const link = useStageLink();
  const [detail, setDetail] = useState<SpeciesDetail | null>(null);
  const [live, setLive] = useState<AvatarState['renderers']>([]);
  const [detailError, setDetailError] = useState<string | null>(null);
  const settingsError = useSettings((s) => s.error);
  /** Bumped by the loading overlay's Retry on the app stage: the companions and the detail are read again. */
  const [appAttempt, setAppAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void useSpecies.getState().load(controller.signal);
    return () => controller.abort();
  }, [appAttempt]);

  const chosen = snapshot?.chosen ?? null;
  useEffect(() => {
    setDetail(null);
    setDetailError(null);
    if (!chosen) return;
    const controller = new AbortController();
    getSpeciesDetail(chosen, controller.signal).then(setDetail, (err: unknown) => {
      if (!controller.signal.aborted) setDetailError(err instanceof Error && err.message ? err.message : 'could not read the companion');
    });
    return () => controller.abort();
  }, [chosen, appAttempt]);

  useEffect(() => {
    let alive = true;
    const tick = () => getAvatarState().then((s) => { if (alive) setLive(s.renderers); }, () => undefined);
    void tick();
    const timer = setInterval(tick, LIVE_POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  // Built once, here: the header, the OBS tab's count and its list all read this (liveConnections.ts).
  const connections = useLiveConnections(live);

  return {
    ...link,
    species: snapshot?.species ?? [],
    /** Read once the companions are in: how many are installed, and the packages missing their model (NAK-LOAD-001). */
    companions: snapshot ? { installed: snapshot.species.length, missing: (snapshot.missing ?? []).map((m) => m.name) } : undefined,
    chosen,
    speciesError,
    choose,
    detail,
    preview: streamer && link.link ? previewLink(link.link) : null,
    /** The raw renderer list: only for the one-dragon-source rules (useStudioControl), never for a count. */
    live,
    connections,
    dropLive: (id: string) => setLive((prev) => prev.filter((c) => c.id !== id)),
    app: {
      // The detail must be the companion in use's: for one render after a switch it is still the one before.
      done: snapshot !== null && detailIsFor(detail, chosen) && (!streamer || link.link !== null),
      error: speciesError ?? detailError ?? (streamer && !link.link ? settingsError : null),
    },
    retryApp: () => {
      if (useSettings.getState().error) void useSettings.getState().load();
      setAppAttempt((n) => n + 1);
    },
  };
}
