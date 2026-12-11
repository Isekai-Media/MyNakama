/** The Personas page with no persona at all: nothing ships, so the page
 *  says there is none yet and offers to make the first one; it never speaks of a bundled seed. */
import { expect, it, vi } from 'vitest';
import type React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../store/connection.ts', () => ({ useConnection: (pick: (s: { daemon: string }) => unknown) => pick({ daemon: 'connected' }) }));
vi.mock('../voice/micRule.tsx', () => ({ MicInstallNotice: () => null }));
vi.mock('../shell/AppPage.tsx', () => ({ AppPage: ({ subtitle, children }: { subtitle?: string; children: React.ReactNode }) => <>{subtitle ? <p data-subtitle>{subtitle}</p> : null}{children}</> }));
import { NO_PERSONAS, Personas } from './Personas.tsx';

it('with zero personas the page says none yet, says what a persona is, and offers Create a persona', () => {
  const html = renderToStaticMarkup(<Personas />);
  expect(html).toContain(NO_PERSONAS.title);
  expect(html).toContain(NO_PERSONAS.action);
  expect(html).toContain('the brain it thinks with');
  expect(html.toLowerCase()).not.toMatch(/seed|bundled|starter/);
  expect(html).not.toContain('New persona'); // one way in while the list is empty
});

// Rider R1 (the read of B1's shots, 2026-12-07): with none, only the empty card's words show; the "0 configured …
// turn one persona On" subtitle appears once a persona exists.
it('with zero personas there is no subtitle: no count, no "turn one persona On"', () => {
  const html = renderToStaticMarkup(<Personas />);
  expect(html).not.toContain('data-subtitle');
  expect(html).not.toContain('configured');
  expect(html).not.toContain('turn one persona On');
});
