/** Overnight G2, THE ONE MIC RULE: while the voice engine is not installed no mic can be turned on; every mic says
 *  "Install voice engine" and takes the user to Settings › Voice. Installed, or not yet read, the mic follows its own
 *  rules as before (the daemon still refuses mic.wanted without a voice). */
import { afterEach, expect, it, vi } from 'vitest';
// The one install store, as a plain state the test sets: a server render would read a zustand store's initial state only.
vi.mock('./install/store.ts', () => {
  const state: Record<string, unknown> = { snapshot: null, error: null, load: () => Promise.resolve() };
  const hook = (select: (s: typeof state) => unknown) => select(state);
  return { useVoiceInstallStore: Object.assign(hook, { getState: () => state, setState: (patch: object) => { Object.assign(state, patch); } }) };
});
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { VOICE_NOT_INSTALLED_ACTION, VOICE_NOT_INSTALLED_REASON } from '@nakama/contracts/voice';
import { VOICE_SETTINGS_PATH } from './install/paths.ts';
import { useVoiceInstallStore } from './install/store.ts';
import { InstallVoiceLink, MIC_INSTALL_BLOCK, MicInstallNotice, micInstallBlock, useMicInstallBlock } from './micRule.tsx';

afterEach(() => { useVoiceInstallStore.setState({ snapshot: null, error: null }); });

it('the path is the one frozen with H', () => {
  expect(VOICE_SETTINGS_PATH).toBe('/settings/more/voice');
});

it('not installed blocks every mic with the contract words and the Settings › Voice path; installed or unknown does not', () => {
  expect(micInstallBlock(false)).toEqual({ action: VOICE_NOT_INSTALLED_ACTION, reason: VOICE_NOT_INSTALLED_REASON, to: VOICE_SETTINGS_PATH });
  expect(MIC_INSTALL_BLOCK.action).toBe('Install voice engine');
  expect(micInstallBlock(true)).toBeNull();
  expect(micInstallBlock(null)).toBeNull();
  expect(micInstallBlock(undefined)).toBeNull();
});

it('the hook reads the one installed fact the voice install store holds (no second check)', () => {
  const Probe = () => <i>{useMicInstallBlock()?.action ?? 'free'}</i>;
  expect(renderToStaticMarkup(<Probe />)).toContain('free');
  useVoiceInstallStore.setState({ snapshot: { installed: false } as never });
  expect(renderToStaticMarkup(<Probe />)).toContain(VOICE_NOT_INSTALLED_ACTION);
  useVoiceInstallStore.setState({ snapshot: { installed: true } as never });
  expect(renderToStaticMarkup(<Probe />)).toContain('free');
});

it('the install link says Install voice engine and points at Settings › Voice', () => {
  const html = renderToStaticMarkup(<MemoryRouter><InstallVoiceLink /></MemoryRouter>);
  expect(html).toContain(`href="${VOICE_SETTINGS_PATH}"`);
  expect(html).toContain(VOICE_NOT_INSTALLED_ACTION);
  expect(html).toContain('data-install-voice');
});


it('the page notice says why and offers the install, once; nothing while the mic is free', () => {
  useVoiceInstallStore.setState({ snapshot: { installed: false } as never });
  const html = renderToStaticMarkup(<MemoryRouter><MicInstallNotice /></MemoryRouter>);
  expect(html).toContain(VOICE_NOT_INSTALLED_REASON);
  expect(html.match(/data-install-voice/g)).toHaveLength(1);
  useVoiceInstallStore.setState({ snapshot: { installed: true } as never });
  expect(renderToStaticMarkup(<MemoryRouter><MicInstallNotice /></MemoryRouter>)).toBe('');
});
