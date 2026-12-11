/** The rail's tagline: it reads for everyone unless the app hands it a streamer's line. */
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { NAV_TAGLINE, NavRail } from './NavRail.tsx';

const items = [{ id: 'overview', label: 'Overview', icon: 'home' as const }];

it('says no stream words by default', () => {
  const html = renderToStaticMarkup(<NavRail items={items} active="overview" />);
  expect(html).toContain(`>${NAV_TAGLINE}<`);
  expect(NAV_TAGLINE).not.toMatch(/stream/i);
});

it('shows the tagline it is handed', () => {
  const html = renderToStaticMarkup(<NavRail items={items} active="overview" tagline="AI co-hosts for your stream" />);
  expect(html).toContain('>AI co-hosts for your stream<');
  expect(html).not.toContain(`>${NAV_TAGLINE}<`);
});
