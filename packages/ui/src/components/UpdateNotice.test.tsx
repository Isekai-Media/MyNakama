/**
 * The "update available" notice: the new version and its release notes, one button that installs and
 * restarts, and a plain sentence when a check or an install fails. Its look comes from the kit card.
 */
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { INSTALL_LABEL, KEEPS_RUNNING, LATER_LABEL, UpdateNoticeView } from './UpdateNotice.tsx';
import type { UpdatePhase } from '../store/appUpdate.ts';

const INFO = { version: '0.1.1', currentVersion: '0.1.0', notes: 'Work in progress: expect bugs.\n<b>not markup</b>', date: null };
const view = (phase: UpdatePhase) => renderToStaticMarkup(<UpdateNoticeView phase={phase} onInstall={() => {}} onDismiss={() => {}} />);
const unescape = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

it('shows nothing while there is nothing to say', () => {
  expect(view({ kind: 'idle' })).toBe('');
  expect(view({ kind: 'dismissed' })).toBe('');
});

it('names the new version, the current one and the release notes, with one install button', () => {
  const html = unescape(view({ kind: 'available', info: INFO }));
  expect(html).toContain('data-update="available"');
  expect(html).toContain('Nakama 0.1.1 is available');
  expect(html).toContain('You have 0.1.0');
  expect(html).toContain('Work in progress: expect bugs.');
  expect(html).toContain(INSTALL_LABEL);
  expect(html.match(/<button/g)).toHaveLength(2);
});

it('shows the release notes as text, never as markup', () => {
  const html = view({ kind: 'available', info: INFO });
  expect(html).not.toContain('<b>not markup</b>');
  expect(html).toContain('&lt;b&gt;not markup&lt;/b&gt;');
});

it('while installing, the button is busy so a second click does nothing', () => {
  const html = view({ kind: 'installing', info: INFO });
  expect(html).toContain('data-update="installing"');
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-busy="true"/);
});

it('while installing, Later stays enabled so a stalled download never pins the notice', () => {
  const html = view({ kind: 'installing', info: INFO });
  const later = html.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${LATER_LABEL}`))?.[0] ?? '';
  expect(later).toContain(LATER_LABEL);
  expect(later).not.toContain('disabled=""');
});

it('a long unbroken token in the notes wraps instead of running out of the card', () => {
  const html = view({ kind: 'available', info: { ...INFO, notes: `https://example.invalid/${'a'.repeat(200)}` } });
  expect(html).toMatch(/class="[^"]*whitespace-pre-wrap[^"]*break-words/);
});

it('a failed install says so plainly and that the app keeps running', () => {
  const message = "The update's signature does not match this copy of Nakama, so it was refused. Nothing was installed.";
  const html = unescape(view({ kind: 'failed', stage: 'install', message, info: INFO }));
  expect(html).toContain('role="alert"');
  expect(html).toContain('The update to 0.1.1 did not go through');
  expect(html).toContain(message);
  expect(html).toContain(KEEPS_RUNNING);
});

it('a failed check says so plainly too', () => {
  const html = unescape(view({ kind: 'failed', stage: 'check', message: 'Nakama could not reach the update server.' }));
  expect(html).toContain('Could not check for updates');
  expect(html).toContain('Nakama could not reach the update server.');
  expect(html).toContain(KEEPS_RUNNING);
});

it('takes its look from the kit card and buttons, never from colours of its own', () => {
  const html = view({ kind: 'available', info: INFO });
  expect(html).toContain('data-kit="card"');
  expect(html).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
});

it('lives in the main window\'s frame, so no other window checks or installs', async () => {
  const { readFileSync } = await import('node:fs');
  const layout = readFileSync(new URL('./Layout.tsx', import.meta.url), 'utf8');
  expect(layout).toContain("import { UpdateNotice } from './UpdateNotice.tsx';");
  expect(layout).toContain('<UpdateNotice />');
});
