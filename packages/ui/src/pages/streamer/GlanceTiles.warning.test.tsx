import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { GlanceTiles } from './GlanceTiles.tsx';
import type { GlanceData } from './glanceData.ts';

it('shows the warning as plain text and suppresses stale data when the daemon disconnects', () => {
  const warning = 'Unavailable: Kick.KicksGifted <img src=x onerror=alert(1)>';
  const data: GlanceData = { platforms: { answered: false, readAt: 1, platforms: { twitch: 'unknown', kick: 'unknown', youtube: 'unknown' }, subscriptionWarning: warning } };
  const markup = renderToStaticMarkup(<GlanceTiles daemon="connected" data={data} />);
  expect(markup).toContain('role="status"');
  expect(markup).toContain('Kick.KicksGifted &lt;img');
  expect(markup).not.toContain('<img');
  expect(renderToStaticMarkup(<GlanceTiles daemon="disconnected" data={data} />)).not.toContain('Kick.KicksGifted');
  expect(renderToStaticMarkup(<GlanceTiles daemon="connected" data={{}} />)).not.toContain('role="status"');
});
