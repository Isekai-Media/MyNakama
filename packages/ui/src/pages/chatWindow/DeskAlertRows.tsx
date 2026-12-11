import type { AlertEvent } from '@nakama/contracts/events';
import { PLATFORM_NAMES, alertKey, alertWord } from '../streamer/panels/alertFeed.ts';

/** The desk's compact alert list (styled by chatWindow.css). Moved here unchanged when the Streamer screen took the
 *  kit's EventRow (UI swap phase 3), so the desk keeps its own look. */
export function DeskAlertRows({ rows }: { rows: readonly AlertEvent[] }) {
  if (!rows.length) return <p className="streamer-note">No alerts yet.</p>;
  return <ol className="streamer-feed">
    {[...rows].reverse().map(event => <li className="streamer-tile" key={alertKey(event)}>
      <p><strong>{event.user}</strong> {alertWord(event.kind)} · {PLATFORM_NAMES[event.platform]}
        {event.test && <strong className="streamer-test">Test</strong>}</p>
      <p className="streamer-note"><time dateTime={new Date(event.ts).toISOString()}>{new Date(event.ts).toLocaleTimeString()}</time>
        {typeof event.params?.amount === 'number' && Number.isFinite(event.params.amount) && <> · Amount: {event.params.amount}</>}
        {typeof event.params?.tier === 'string' && <> · {event.params.tier}</>}</p>
    </li>)}
  </ol>;
}
