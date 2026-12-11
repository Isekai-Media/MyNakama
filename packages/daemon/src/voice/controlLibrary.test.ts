/**
 * V1 speaks without a voice: no Voice Library found means the bubble only. The control snapshot carries
 * `library`; with none found the hub runs quiet (each reply goes to every renderer as text, `audioOwner: false`, no
 * FIFO wait, no worker), the streamer's saved mode untouched. With the library found, nothing changes.
 */
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { expect, it, vi } from 'vitest';
import { VoiceControl, voiceControlRoutes } from './controlModule.js';
import { VoiceService } from './service.js';
import { AvatarHub } from '../avatar/hub.js';
import { AvatarChannel } from '../avatar/avatarChannel.js';
import { EventBus } from '../core/eventBus.js';
import type { SettingsStore } from '../settings/store.js';
import { VoiceLibraryUnavailable, type PublishedVoiceLibrary } from './library.js';
import type { VoiceLibraryCause } from '@nakama/contracts/voice';

function rig(found: { value: boolean; cause?: VoiceLibraryCause }, mode: 'on' | 'muted' | 'off' = 'on') {
  const hub = new AvatarHub({ bus: new EventBus() }), wire: any[] = [], text: unknown[] = [];
  const channel = new AvatarChannel({ send: c => hub.broadcast(c) }); hub.attachChannel(channel);
  hub.addClient(m => wire.push(JSON.parse(m)), 'overlay');
  hub.subscribeSilentReplies(r => text.push(r));
  const factory = vi.fn(() => ({ request: vi.fn(async () => ({})), stop: vi.fn(async () => {}) }));
  const discover = vi.fn(async () => { if (!found.value) throw new VoiceLibraryUnavailable(found.cause ?? 'missing'); return { voices: [] } as unknown as PublishedVoiceLibrary; });
  const service = new VoiceService(discover, factory);
  const settings = { voiceMode: () => mode, setVoiceMode: async () => {} } as unknown as SettingsStore;
  const probe = vi.fn(async (): Promise<VoiceLibraryCause | null> => found.value ? null : found.cause ?? 'missing');
  const say = (t: string) => hub.send({ v: 1, cmd: 'say', text: t, caption: t }, { personaId: 'p', source: 'chat' });
  const says = () => wire.filter(c => c.cmd === 'say');
  return { hub, channel, service, settings, probe, factory, say, says, text };
}

it('no library: the snapshot says so, the saved mode stays on, and a reply goes out as text with no audio wait', async () => {
  const r = rig({ value: false });
  const control = new VoiceControl(r.hub, r.settings, r.service); // the default probe: the service's own discovery
  try {
    await control.initialize();
    expect(control.snapshot()).toMatchObject({ mode: 'on', library: false, error: null });
    r.say('Hello chat');
    expect(r.says()).toEqual([expect.objectContaining({ text: 'Hello chat', caption: 'Hello chat', audioOwner: false })]);
    expect(r.hub.sayBusy()).toEqual({ speaking: false, queued: 0 }); // nothing waits on audio that never starts
    expect(r.text).toHaveLength(1);
    expect(r.factory).not.toHaveBeenCalled(); // no worker, no retry
  } finally { r.channel.dispose(); await control.dispose(); }
});

it('no library: choosing On again neither warms nor errors', async () => {
  const r = rig({ value: false }, 'muted');
  const control = new VoiceControl(r.hub, r.settings, r.service, r.probe);
  try {
    await control.initialize();
    await expect(control.change('on')).resolves.toMatchObject({ mode: 'on', library: false, error: null });
    expect(r.factory).not.toHaveBeenCalled();
    r.say('Still text');
    expect(r.says().at(-1)).toMatchObject({ audioOwner: false });
  } finally { r.channel.dispose(); await control.dispose(); }
});

it('with the library: unchanged, the elected renderer owns the audio and the line holds the say lane', async () => {
  const r = rig({ value: true });
  const control = new VoiceControl(r.hub, r.settings, r.service, r.probe);
  try {
    await control.initialize();
    expect(control.snapshot()).toMatchObject({ mode: 'on', library: true });
    r.say('Hello chat');
    expect(r.says()).toEqual([expect.objectContaining({ audioOwner: true })]);
    expect(r.hub.sayBusy().speaking).toBe(true);
    expect(r.text).toHaveLength(0);
  } finally { r.channel.dispose(); await control.dispose(); }
});

it('GET /api/voice/control reads the library again: one installed later is picked up without a restart', async () => {
  const found = { value: false }, r = rig(found);
  const app = Fastify(); await app.register(websocket);
  await voiceControlRoutes(app, r.hub, r.settings, r.service, r.probe);
  try {
    expect((await app.inject({ method: 'GET', url: '/api/voice/control' })).json()).toMatchObject({ library: false });
    found.value = true;
    expect((await app.inject({ method: 'GET', url: '/api/voice/control' })).json()).toMatchObject({ library: true, mode: 'on' });
    r.say('Now spoken');
    expect(r.says().at(-1)).toMatchObject({ audioOwner: true });
  } finally { r.channel.dispose(); await app.close(); }
});

it('the cause comes from the same discovery: missing and broken are told apart, and a found library carries none', async () => {
  for (const cause of ['missing', 'broken'] as const) {
    const r = rig({ value: false, cause });
    const control = new VoiceControl(r.hub, r.settings, r.service); // the default probe: the service's own discovery
    try { await control.initialize(); expect(control.snapshot()).toMatchObject({ library: false, cause }); }
    finally { r.channel.dispose(); await control.dispose(); }
  }
  const r = rig({ value: true });
  const control = new VoiceControl(r.hub, r.settings, r.service);
  try { await control.initialize(); expect(control.snapshot().library).toBe(true); expect('cause' in control.snapshot()).toBe(false); }
  finally { r.channel.dispose(); await control.dispose(); }
});

it('GET picks up a change of cause (missing, then found but broken, then found) and publishes it', async () => {
  const found: { value: boolean; cause?: VoiceLibraryCause } = { value: false, cause: 'missing' }, r = rig(found);
  const app = Fastify(); await app.register(websocket);
  const control = await voiceControlRoutes(app, r.hub, r.settings, r.service, r.probe);
  const seen: unknown[] = []; control.subscribe(s => seen.push(s.cause));
  try {
    expect((await app.inject({ method: 'GET', url: '/api/voice/control' })).json()).toMatchObject({ library: false, cause: 'missing' });
    found.cause = 'broken';
    expect((await app.inject({ method: 'GET', url: '/api/voice/control' })).json()).toMatchObject({ library: false, cause: 'broken' });
    found.value = true;
    const body = (await app.inject({ method: 'GET', url: '/api/voice/control' })).json();
    expect(body.library).toBe(true); expect('cause' in body).toBe(false);
    expect(seen).toEqual(['missing', 'broken', undefined]);
  } finally { r.channel.dispose(); await app.close(); }
});
