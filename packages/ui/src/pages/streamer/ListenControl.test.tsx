import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
const h = vi.hoisted(() => ({ state: 'stopped', connected: true, daemon: 'connected', source: 'listen', enabled: true, update: vi.fn(), displayName: 'Proof' }));
vi.mock('../../store/personas.ts', () => ({ usePersonas: () => ({
  byId: { proof: { id: 'proof', name: 'Proof', displayName: h.displayName, avatar: { tts: { enabled: h.enabled } } } }, order: ['proof'], refresh: vi.fn(), update: h.update,
}) }));
vi.mock('../../store/runtime.ts', () => ({ useRuntime: (pick: any) => pick({ byId: { proof: { state: h.state } } }) }));
vi.mock('../../store/connection.ts', () => ({ useConnection: (pick: any) => pick({ daemon: h.daemon }) }));
vi.mock('../../voice/VoicePlayer.tsx', () => ({ useListen: () => ({ owner: { id: 'r1', source: h.source }, rendererId: 'r1', connected: h.connected, error: null }) }));
vi.mock('../../api/voiceOutput.ts', async original => ({ ...await original<typeof import('../../api/voiceOutput.ts')>(),
  useVoiceOutput: () => h.connected ? { choice: 'here', owner: { id: 'r1', source: h.source }, recipients: [{ id: 'r1', source: h.source }], fallback: h.source !== 'listen' } : null,
}));
vi.mock('../../api/voiceControl.ts', async original => ({ ...await original<typeof import('../../api/voiceControl.ts')>(),
  useVoiceControl: () => ({ mode: 'on', changing: false, error: null, replies: [], library: true }),
}));
import { ListenControl } from './ListenControl.tsx';
import { GLANCE_CONTROLS } from './glanceControls.ts';

it('links disabled read-aloud to the persona editor without a second checkbox', () => {
  h.state = 'running'; h.enabled = false; h.daemon = 'connected';
  const html = renderToStaticMarkup(<MemoryRouter><ListenControl /></MemoryRouter>);
  expect(html).toMatch(/<a[^>]*href="\/personas\/proof"[^>]*>read-aloud disabled in persona settings<\/a>/);
  expect(html).not.toContain('type="checkbox"');
});

it('the registered control keeps module state separate from stopped-persona eligibility', () => {
  h.state = 'stopped'; h.enabled = true;
  const html = renderToStaticMarkup(<ListenControl />);
  expect(html).not.toContain('type="checkbox"'); expect(html).toContain('persona is off');
  expect(html).not.toContain('playing here'); expect(html).toContain('Stop voice');
  expect(html).toContain('Voice output'); expect(html).toContain('Through OBS: for a stream that captures game audio only.');
  expect(h.update).not.toHaveBeenCalled();
  expect(GLANCE_CONTROLS.map(c => c.id)).toEqual(['voice.listen']);
});
it('reports the real selected destination only while the persona and read-aloud are on', () => {
  h.state = 'running'; h.source = 'listen'; h.enabled = true; h.daemon = 'connected';
  expect(renderToStaticMarkup(<ListenControl />)).toContain('playing here');
  h.source = 'overlay';
  expect(renderToStaticMarkup(<ListenControl />)).toContain('playing through OBS');
  h.enabled = false;
  expect(renderToStaticMarkup(<MemoryRouter><ListenControl /></MemoryRouter>)).not.toContain('playing through OBS');
  h.daemon = 'disconnected'; h.enabled = true;
  expect(renderToStaticMarkup(<ListenControl />)).toContain('connection unknown');
});

it('a renamed persona is listed by the name it was given, not its old internal name', () => {
  h.state = 'running'; h.enabled = true; h.displayName = 'DragyBot';
  const html = renderToStaticMarkup(<MemoryRouter><ListenControl /></MemoryRouter>);
  expect(html).toContain('DragyBot');
  expect(html.replace(/<[^>]*>/g, ' ')).not.toContain('Proof');
  h.displayName = 'Proof';
});
