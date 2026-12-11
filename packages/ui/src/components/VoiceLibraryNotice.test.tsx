/** Settings › Voice (V1 speaks without a voice; a broken library is told from a missing one): one plain line and a link,
 *  only when the daemon says the Voice Library can't be used, worded by the daemon's cause (missing, or found but
 *  couldn't load). Unknown (not read yet, or the daemon unreachable) shows nothing: the UI never guesses. */
import { expect, it, vi } from 'vitest';
vi.mock('../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (p: string) => p, daemonWsUrl: (p: string) => p }));
import { renderToStaticMarkup } from 'react-dom/server';
import { VoiceLibraryLine, noticeCause } from './VoiceLibraryNotice.tsx';
import { ExternalLink } from './ExternalLink.tsx';
import * as contract from '@nakama/contracts/voice';
import type { VoiceLibraryCause } from '@nakama/contracts/voice';

const URL = 'https://example.test/voice-library';
const html = (cause: VoiceLibraryCause | null, setupUrl: string | null = null) => renderToStaticMarkup(<VoiceLibraryLine cause={cause} setupUrl={setupUrl} />);
const linksOf = (cause: VoiceLibraryCause) => {
  const links: any[] = [];
  const walk = (n: any): void => { if (!n || typeof n !== 'object') return; if (Array.isArray(n)) { n.forEach(walk); return; } if (n.type === ExternalLink) links.push(n); walk(n.props?.children); };
  walk(VoiceLibraryLine({ cause, setupUrl: URL }));
  return links.map((l) => l.props.href);
};

it('missing: the missing line, naming the Voice Library and saying the bubble still talks', () => {
  const out = html('missing');
  expect(out).toContain(contract.VOICE_LIBRARY_MISSING);
  expect(out).not.toContain(contract.VOICE_LIBRARY_BROKEN);
  expect(contract.VOICE_LIBRARY_MISSING).toMatch(/Voice Library/);
  expect(contract.VOICE_LIBRARY_MISSING).toMatch(/bubble/);
});

it('broken: the "found but couldn\'t load" line, not the missing one', () => {
  const out = html('broken');
  expect(out).toContain(renderToStaticMarkup(<>{contract.VOICE_LIBRARY_BROKEN}</>));
  expect(out).not.toContain(renderToStaticMarkup(<>{contract.VOICE_LIBRARY_MISSING}</>));
  expect(contract.VOICE_LIBRARY_BROKEN).toMatch(/found .*but couldn't load/);
  expect(contract.VOICE_LIBRARY_BROKEN).toMatch(/bubble/);
});

it('one phrasing: each line is the contract\'s constant for its cause, the same the daemon hands a screen', () => {
  expect(contract.VOICE_LIBRARY_LINES).toEqual({ missing: contract.VOICE_LIBRARY_MISSING, broken: contract.VOICE_LIBRARY_BROKEN });
  for (const line of [contract.VOICE_LIBRARY_MISSING, contract.VOICE_LIBRARY_BROKEN]) expect(line).not.toMatch(/master|publish/i);
});

it('present, or not known yet: nothing at all', () => {
  expect(html(null)).toBe('');
  expect(noticeCause({ mode: 'on', changing: false, error: null, replies: [], library: true })).toBeNull();
  expect(noticeCause(null)).toBeNull();
});

it('the cause shown is the daemon\'s, read off the snapshot', () => {
  const lost = { mode: 'on', changing: false, error: null, replies: [], library: false } as const;
  expect(noticeCause({ ...lost, cause: 'missing' })).toBe('missing');
  expect(noticeCause({ ...lost, cause: 'broken' })).toBe('broken');
});

it('with a setup page named, both lines link the same page as an outside link', () => {
  expect(linksOf('missing')).toEqual([URL]);
  expect(linksOf('broken')).toEqual([URL]);
  expect(html('missing', URL)).toContain(`href="${URL}"`);
  expect(html('broken', URL)).toContain(`href="${URL}"`);
});
