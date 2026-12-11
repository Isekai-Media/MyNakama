import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AlertEvent } from '@nakama/contracts/events';
import { DeskAlertRows } from './DeskAlertRows.tsx';

const alert: AlertEvent = { type: 'alert', kind: 'follow', platform: 'twitch', user: 'delete system32 <img src=x onerror=alert(1)>', ts: 1, test: true };

// Ported from the Streamer panel's test when the Streamer took the kit's EventRow: the desk keeps the same rows.
it('renders hostile viewer data only as text and keeps platform, the event word and test marking', () => {
  const html = renderToStaticMarkup(<DeskAlertRows rows={[alert]} />);
  expect(html).toContain('delete system32'); expect(html).toContain('&lt;img'); expect(html).not.toContain('<img');
  expect(html).toContain('Twitch'); expect(html).toContain('followed'); expect(html).toContain('Test');
  expect(renderToStaticMarkup(<DeskAlertRows rows={[]} />)).toContain('No alerts yet.');
});
