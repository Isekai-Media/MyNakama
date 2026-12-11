import { useEffect, useMemo } from 'react';
import { useVoiceInstallStore } from './store.ts';
import { voiceInstallView, type VoiceInstallView } from './progress.ts';
import type { VoiceInstallSnapshot } from '../../api/voiceInstall.ts';

interface VoiceInstall {
  snapshot: VoiceInstallSnapshot | null;
  /** null until the daemon answered. */
  view: VoiceInstallView | null;
  /** The daemon could not be asked. */
  error: string | null;
  /** Start, retry or join; the install runs on in the daemon whatever the screen does. */
  start: () => Promise<void>;
}

/** The voice install for any screen: read once on mount (and followed while it runs), with its view and its start. */
export function useVoiceInstall(): VoiceInstall {
  const snapshot = useVoiceInstallStore((s) => s.snapshot);
  const error = useVoiceInstallStore((s) => s.error);
  const start = useVoiceInstallStore((s) => s.start);
  useEffect(() => {
    const controller = new AbortController();
    void useVoiceInstallStore.getState().load(controller.signal);
    return () => controller.abort();
  }, []);
  const view = useMemo(() => (snapshot ? voiceInstallView(snapshot) : null), [snapshot]);
  return { snapshot, view, error, start };
}
