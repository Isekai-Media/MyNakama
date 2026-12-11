import { useEffect, useState } from 'react';
import type { AlertEvent } from '@nakama/contracts/events';
import { EventRow } from '@nakama/kit';
import { eventRowProps } from '../../../adapters/streamer.ts';
import { alertHistoryReader, alertKey, alertWord, appendAlert } from './alertFeed.ts';
import { subscribePanelEvents } from './panelReads.ts';

export function AlertRows({ rows }: { rows: readonly AlertEvent[] }) {
  if (!rows.length) return <p className="text-caption text-ink-muted">No alerts yet.</p>;
  return <ol aria-label="Stream events" className="flex flex-col gap-2 min-w-0">
    {[...rows].reverse().map(event => <li className="list-none" key={alertKey(event)}>
      <EventRow {...eventRowProps(event, alertWord(event.kind), new Date(event.ts).toLocaleTimeString())} />
    </li>)}
  </ol>;
}

export function EventsPanel() {
  const [rows, setRows] = useState<readonly AlertEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [history, setHistory] = useState('Loading alert history…');
  useEffect(() => {
    const controller = new AbortController();
    const seed = alertHistoryReader(controller.signal, alerts => setRows(current => alerts.reduce(appendAlert, current)),
      available => setHistory(available ? 'Retained alert history; cleared when the daemon restarts.' : 'Alert history unavailable.'));
    const stop = subscribePanelEvents(raw => setRows(current => appendAlert(current, raw)),
      connected => { setConnected(connected); if (connected) seed(); });
    seed();
    return () => { controller.abort(); stop(); };
  }, []);
  return <div className="flex flex-col gap-3 min-w-0"><p className="text-caption text-ink-muted">{connected ? 'Live feed connected.' : 'Live feed disconnected; retained alerts may be old.'} {history}</p><AlertRows rows={rows} /></div>;
}
