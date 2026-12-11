/** The old More addresses keep working: the route sends each to the topic that now holds it. */
import { expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
const h = vi.hoisted(() => ({ panelId: undefined as string | undefined }));
vi.mock('react-router-dom', () => ({ useParams: () => ({ panelId: h.panelId }), Navigate: function Navigate() { return null; } }));
import { Navigate } from 'react-router-dom';
import { OldSettingsAddress } from './OldSettingsAddress.tsx';

it.each([['voice', '/settings?topic=voice'], ['audio', '/settings?topic=voice'], ['knowledge', '/settings?topic=memory'], ['brain', '/settings?topic=brain'], ['nope', '/settings'], [undefined, '/settings']])(
  '/settings/more/%s goes to %s, replacing the old address',
  (panelId, to) => {
    h.panelId = panelId;
    const el = OldSettingsAddress() as ReactElement<any>;
    expect(el.type).toBe(Navigate);
    expect(el.props).toMatchObject({ to, replace: true });
  },
);

it('the app routes /settings/more and /settings/more/:panelId through it', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8');
  expect(app).toMatch(/path="more" element={<OldSettingsAddress \/>}/);
  expect(app).toMatch(/path="more\/:panelId" element={<OldSettingsAddress \/>}/);
  expect(app).not.toMatch(/MoreList|PanelPage/);
});
