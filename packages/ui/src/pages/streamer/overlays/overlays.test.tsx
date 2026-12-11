import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { OVERLAYS, type OverlayId } from '@nakama/contracts/overlays';
import type { ObsSceneSnapshot } from '@nakama/contracts/obs';
import { STREAMER_PANELS } from '../panels.ts';
import { DESK_IS_NOT_AN_OVERLAY, OVERLAY_TABS_ID, OverlaysPanel } from './OverlaysPanel.tsx';
import { DESKTOP_MODE_LINES, DESKTOP_MODE_TITLE, OverlayFrame, previewInDesktopMode } from './OverlayFrame.tsx';
import { OverlayRow } from './OverlayRow.tsx';
import { OVERLAY_ROWS } from './registry.ts';

// main.tsx resolves this before rendering; the static renderer has no browser origin.
vi.mock('../../../lib/daemon.ts', () => ({
  isTauri: () => false,
  daemonHttpUrl: (path: string) => `http://127.0.0.1:3737${path}`,
}));
// The server render reads a store's initial state, so each store the rows read is a hook over this state.
const live = vi.hoisted(() => ({ obs: null as unknown, settings: null as unknown, setup: null as unknown, personas: { byId: {}, order: [] } as unknown, profile: undefined as unknown }));
vi.mock('../../../store/profile.ts', () => ({ useProfile: (pick: (s: unknown) => unknown) => pick({ snapshot: live.profile }) }));
vi.mock('../../../store/obsScene.ts', () => ({ useObsScene: (pick: (s: unknown) => unknown) => pick({ snapshot: live.obs }) }));
vi.mock('../../../store/settings.ts', () => ({
  useSettings: Object.assign((pick: (s: unknown) => unknown) => pick({ snapshot: live.settings }), { getState: () => ({ snapshot: live.settings, load: async () => undefined }) }),
}));
vi.mock('../../../store/streamerSetup.ts', () => ({
  useStreamerSetup: Object.assign((pick: (s: unknown) => unknown) => pick({ view: live.setup, patch: async () => undefined }), { getState: () => ({ load: async () => undefined }) }),
}));
vi.mock('../../../store/personas.ts', () => ({
  usePersonas: Object.assign((pick: (s: unknown) => unknown) => pick(live.personas), { getState: () => ({ refresh: async () => undefined }) }),
}));

const render = (initial?: OverlayId) => renderToStaticMarkup(<MemoryRouter><OverlaysPanel initial={initial} /></MemoryRouter>);
const rowOf = (html: string, id: string) => {
  const start = html.indexOf(`data-overlay-row="${id}"`);
  const next = html.indexOf('data-overlay-row="', start + 1);
  return html.slice(start, next < 0 ? undefined : next);
};
function liveScene(sources: NonNullable<ObsSceneSnapshot['sources']>['sources']): void {
  live.obs = {
    revision: 1, state: 'connected', scene: 'Gaming', scenes: ['Gaming'], behaviour: 'default', mapping: {}, live: false, recording: false, energies: {},
    sources: { scene: 'Gaming', canvas: { w: 1920, h: 1080 }, sources },
  } satisfies ObsSceneSnapshot;
}
afterEach(() => {
  live.obs = null;
  live.settings = null;
  live.setup = null;
  live.personas = { byId: {}, order: [] };
  live.profile = undefined;
});

describe('the Overlays area in the Streamer section', () => {
  it('is a Streamer card right under At a glance', () => {
    const detail = STREAMER_PANELS.filter((p) => !p.top);
    expect(detail[0]).toMatchObject({ id: 'streamer.overlays', title: 'Overlays for your scene', Component: OverlaysPanel });
  });

  // The overlays are tabs inside the one card, one row on show at a time
  // (was: every row stacked in one render).
  it('holds one tab per overlay in the registry, in its order, shows the picked one only, and never the desk', () => {
    const html = render();
    expect([...html.matchAll(/role="tab"[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(OVERLAYS.map((o) => o.name));
    expect(html).toContain(`id="${OVERLAY_TABS_ID}-tab-chat"`);
    expect(html).toContain(`role="tabpanel" id="${OVERLAY_TABS_ID}-panel" aria-labelledby="${OVERLAY_TABS_ID}-tab-chat"`);
    expect([...html.matchAll(/data-overlay-row="([^"]+)"/g)].map((m) => m[1])).toEqual([OVERLAYS[0]!.id]);
    for (const o of OVERLAYS) expect([...render(o.id).matchAll(/data-overlay-row="([^"]+)"/g)].map((m) => m[1])).toEqual([o.id]);
    expect(Object.keys(OVERLAY_ROWS).sort()).toEqual(OVERLAYS.map((o) => o.id).sort());
    expect(html).not.toContain('/overlay/chat/desk');
    expect(html).toContain(DESK_IS_NOT_AN_OVERLAY);
    expect(DESK_IS_NOT_AN_OVERLAY).toMatch(/working view.*never goes on the stream/);
  });

  it('takes a new overlay as a registry entry: the row needs nothing of its own', () => {
    const parts = { useLink: () => 'http://127.0.0.1:3737/overlay/follow', Preview: () => <i>follow preview</i>, Look: () => <i>follow look</i> };
    const html = renderToStaticMarkup(<MemoryRouter><OverlayRow overlay={{ id: 'follow' as never, name: 'Follow alert' }} parts={parts} /></MemoryRouter>);
    for (const bit of ['Follow alert', 'http://127.0.0.1:3737/overlay/follow', 'Copy link', 'follow preview', 'follow look', 'OBS is not connected']) expect(html).toContain(bit);
    const panel = readFileSync(new URL('./OverlaysPanel.tsx', import.meta.url), 'utf8');
    expect(panel).toContain('OVERLAYS.map(');
    expect(panel).not.toMatch(/['"](?:chat|companion)['"]/);
  });

  it('the chat row: its own link with Copy, the live page as its preview, and its look form', () => {
    const chat = rowOf(render(), 'chat');
    expect(chat).toContain('<code class="text-mono font-mono text-ink-muted break-all select-all">http://127.0.0.1:3737/overlay/chat</code>');
    expect(chat).toContain('Copy link');
    expect(chat).toMatch(/<iframe src="http:\/\/127\.0\.0\.1:3737\/overlay\/chat" title="Chat overlay preview"/);
    expect(chat).toContain('data-part="chat-overlay-controls"');
    expect(chat).toContain('data-section="streamer.overlays.chat.look"');
  });

  it('the companion row: the same link Settings copies, the preview on demand, and a link out for its look (ruling 1)', () => {
    live.settings = { settings: { host: '127.0.0.1', port: 3737 } };
    live.setup = { overlayWorld: 'obs_stage_stone' };
    live.personas = { byId: { dragon: { id: 'dragon', avatar: { enabled: true } } }, order: ['dragon'] };
    const companion = rowOf(render('companion'), 'companion');
    expect(companion).toContain('http://127.0.0.1:3737/overlay/avatar?persona=dragon&amp;world=obs_stage_stone');
    expect(companion).toContain('Show preview');
    expect(companion).not.toContain('<iframe');
    expect(companion).toContain('Settings → Streamer → Overlay');
    expect(companion).not.toContain('chat-overlay-controls');
  });

  it('each row reads where its overlay sits from the live scene, with room for one switch beside it', () => {
    liveScene([{ id: 1, name: 'Stream chat', rect: { x: 40, y: 620, w: 560, h: 420 }, visible: true, overlay: 'chat' }, { id: 2, name: 'Desk', rect: { x: 0, y: 0, w: 10, h: 10 }, visible: true }]);
    expect(rowOf(render('chat'), 'chat')).toContain('On Gaming: bottom left, 560 × 420.');
    expect(rowOf(render('companion'), 'companion')).toContain('Not on your live scene (Gaming). Copy its link');
    for (const o of OVERLAYS) expect(render(o.id).match(/<span data-slot="keeps-out"><\/span>/g)).toHaveLength(1);
  });

  // In desktop mode the preview is a themed box with the note inside, not the
  // daemon's plain page in a frame; not known yet stays the live page.
  it('in desktop mode the preview is the themed placeholder with the note inside, and loads no page', () => {
    const page = { width: 560, height: 420 };
    const frame = () => renderToStaticMarkup(<OverlayFrame src="http://127.0.0.1:3737/overlay/chat" title="Chat overlay preview" page={page} width={280} />);
    expect(previewInDesktopMode(undefined)).toBe(false);
    expect(frame()).toContain('<iframe');
    const desktop = { profile: 'desktop', modules: [{ id: 'obs-overlay', state: 'stopped', profiles: ['streamer'] }] } as never;
    live.profile = desktop;
    expect(previewInDesktopMode(desktop)).toBe(true);
    const html = frame();
    expect(html).not.toContain('<iframe');
    expect(html).toContain('data-part="desktop-mode-preview"');
    expect(html).toContain(DESKTOP_MODE_TITLE);
    for (const line of DESKTOP_MODE_LINES) expect(html).toContain(line);
    expect(html).toContain('data-kit="empty-state"');
    expect(html).toContain('at 560 × 420');
    expect(html).not.toMatch(/#[0-9a-f]{3,6}|rgba?\(/i);
    const onAir = { profile: 'streamer', modules: [{ id: 'obs-overlay', state: 'running', profiles: ['streamer'] }] } as never;
    live.profile = onAir;
    expect(previewInDesktopMode(onAir)).toBe(false);
    expect(frame()).toContain('<iframe');
  });
});
