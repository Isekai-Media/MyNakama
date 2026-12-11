/** A first run closed after its persona was made, then opened again (Nakama ships no starter persona):
 *  the persona step offers the persona already made, and a create that meets a name already taken carries on with
 *  that persona instead of failing on the daemon's 409 `already_exists`. */
import { afterEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../voice/install/VoiceInstallPanel.tsx', () => ({ VoiceInstallPanel: () => null }));
vi.mock('../../lib/daemon.ts', async (original) => ({ ...(await original<typeof import('../../lib/daemon.ts')>()), daemonHttpUrl: (path: string) => `http://daemon.test${path}` }));
// A static render reads a zustand store's initial state, so the two stores the step reads are fixtures here.
const store = vi.hoisted(() => {
  const fixture = (get: () => unknown) => Object.assign((pick: (s: never) => unknown) => pick(get() as never), {
    getState: () => ({ ...(get() as object), load: async () => undefined, refresh: async () => undefined }) });
  const state = { settings: null as unknown, personas: { byId: {} as Record<string, unknown> } };
  return Object.assign(state, { useSettings: fixture(() => ({ snapshot: state.settings })), usePersonas: fixture(() => state.personas) });
});
vi.mock('../../store/settings.ts', () => ({ useSettings: store.useSettings }));
vi.mock('../../store/personas.ts', () => ({ usePersonas: store.usePersonas }));
import { createPersona, PersonaExistsError } from '../../api/personas.ts';
import type { PersonaConfig } from '../../api/types.ts';
import { adoptExisting, PersonaStep, RESUME_COPY, resumedPersona } from './PersonaStep.tsx';

const tovar = { id: 'tovar', name: 'Tovar', displayName: '' } as unknown as PersonaConfig;
afterEach(() => { vi.unstubAllGlobals(); store.settings = null; store.personas = { byId: {} }; });

it('the persona made in an earlier visit is the stored default; none stored, or one that is gone, offers nothing', () => {
  expect(resumedPersona('tovar', { tovar })).toBe(tovar);
  expect(resumedPersona(null, { tovar })).toBeNull();
  expect(resumedPersona(undefined, { tovar })).toBeNull();
  expect(resumedPersona('gone', { tovar })).toBeNull();
});

it('closed mid first run (startedAt set, one persona made): the persona step offers it, not a fresh walk', () => {
  store.settings = ({ settings: { defaultPersona: 'tovar', onboarding: { startedAt: '2026-12-07T10:00:00Z' }, defaultCooldowns: { perPersonaSeconds: 0, perChatterSeconds: 0, globalCapPerHour: 100 } } });
  store.personas = { byId: { tovar } };
  const html = renderToStaticMarkup(<PersonaStep onDone={() => undefined} onLater={() => undefined} />);
  expect(html).toContain(RESUME_COPY.title('Tovar'));
  expect(html).toContain(RESUME_COPY.keep('Tovar'));
  expect(html).toContain(RESUME_COPY.another);
});

it("the daemon's 409 already_exists is read as PersonaExistsError, naming the persona", async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'already_exists', id: 'tovar' }), { status: 409 })));
  await expect(createPersona({ name: 'Tovar' } as never)).rejects.toMatchObject({ name: 'PersonaExistsError', id: 'tovar' });
});

it('a create that meets the persona already made carries on with it; every other refusal still throws', async () => {
  const read = vi.fn(async () => tovar);
  const taken = adoptExisting(async () => { throw new PersonaExistsError('tovar'); }, read);
  await expect(taken({ name: 'Tovar' } as never)).resolves.toBe(tovar);
  expect(read).toHaveBeenCalledWith('tovar');
  const broken = adoptExisting(async () => { throw new Error('create failed (500)'); }, read);
  await expect(broken({ name: 'Tovar' } as never)).rejects.toThrow('create failed (500)');
});
