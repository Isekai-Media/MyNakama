import { useEffect, useState } from 'react';
import { readBrainLoad } from '../../api/brainLoad.ts';
import { describeLoad, pollBrainLoad, type LoadRead, type LoadView } from './loadView.ts';

/**
 * The load state as read: on mount and whenever `key` changes (a persona turned On or Off), then polled while `loaded`
 * is false or the voice is still waiting, and every 15 s after, so a seat that goes silent or a persona switch shows.
 * `undefined` until the first read answers; `null` when it cannot be known.
 */
export function useBrainLoadState(key: string): LoadRead | null | undefined {
  const [state, setState] = useState<LoadRead | null | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    const stop = pollBrainLoad({ read: () => readBrainLoad(controller.signal), onState: setState });
    return () => { stop(); controller.abort(); };
  }, [key]);
  return state;
}

/** The same, as the Streamer page's line says it. Before the first read answers, it is reading, never ready. */
export function useBrainLoad(key: string): LoadView {
  const state = useBrainLoadState(key);
  return state === undefined ? { status: 'loading', line: 'Reading the load state…', rows: [], holding: [], voice: 'off' } : describeLoad(state);
}
