import { useCallback, useEffect, useRef, useState } from 'react';
import type { RecordPage } from '../../api/record.ts';

/**
 * One list read a page at a time: `next` reads the page after the last row held, `reload` starts again. `loaded`
 * turns true once the first page has answered (or failed), so "nothing yet" is never said before it is known.
 */
export function usePaged<T>(read: (last: T | undefined, signal: AbortSignal) => Promise<RecordPage<T>>, key: string) {
  const [rows, setRows] = useState<T[]>([]);
  const [more, setMore] = useState(true);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const held = useRef<T[]>([]);
  const readRef = useRef(read);
  readRef.current = read;
  const load = useCallback((reset: boolean, signal: AbortSignal) => {
    const from = reset ? [] : held.current;
    readRef.current(from.at(-1), signal).then((page) => {
      if (signal.aborted) return;
      held.current = [...from, ...page.rows];
      setRows(held.current); setMore(page.more); setFailed(false); setLoaded(true);
    }, () => { if (!signal.aborted) { setFailed(true); setLoaded(true); } });
  }, []);
  const controller = useRef<AbortController | null>(null);
  const start = useCallback((reset: boolean) => {
    controller.current?.abort();
    controller.current = new AbortController();
    load(reset, controller.current.signal);
  }, [load]);
  useEffect(() => {
    start(true);
    return () => controller.current?.abort();
  }, [key, start]);
  return { rows, more, failed, loaded, next: () => start(false), reload: () => start(true) };
}
