/** Fix round (end review 7): the Theme row says "Theme" once; the choice keeps it as its accessible name. */
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThemeRow } from './ThemeRow.tsx';

it('says Theme once on screen, and the choice is still named Theme', () => {
  const html = renderToStaticMarkup(<ThemeRow />);
  expect(html.match(/>Theme</g) ?? []).toHaveLength(1);
  expect(html).toContain('aria-label="Theme"');
});
