import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { CHAT_WINDOW_LIMITS, DEFAULT_CHAT_WINDOW } from '@nakama/contracts/settings';
import { ChatWindowSectionView, copyDeskUrl, deskUrl, saveChatWindow, type SectionViewProps } from './ChatWindowSection.tsx';

vi.mock('../../lib/daemon.ts', () => ({ isTauri: () => false, daemonHttpUrl: (path: string) => `http://127.0.0.1:3737${path}` }));

const view = (over: Partial<SectionViewProps> = {}) => renderToStaticMarkup(<MemoryRouter><ChatWindowSectionView
  draft={DEFAULT_CHAT_WINDOW} url="http://127.0.0.1:3737/overlay/chat/desk" saving={false} status="" error=""
  onEdit={() => {}} onSave={() => {}} onCopy={() => {}} {...over} /></MemoryRouter>);

describe('the desk section', () => {
  it('sits at the gear\'s anchor', () => {
    expect(view()).toContain('id="desk"');
  });
  it('offers the persisted open-at-start choice, off by default', () => {
    expect(view()).toContain('Open Nakama Chat when Nakama starts');
    const enabled = view({ draft: { ...DEFAULT_CHAT_WINDOW, openAtStart: true } });
    expect(enabled).toMatch(/checked=""/);
  });
  it('holds font size, lines, the strip\'s share and the collapse default, bounded by the block\'s limits', () => {
    const html = view();
    for (const label of ['Font size', 'Lines kept', 'Strip height', 'Keep the strip collapsed']) expect(html).toContain(label);
    for (const key of ['fontSize', 'lines', 'stripShare'] as const) {
      expect(html).toContain(`min="${CHAT_WINDOW_LIMITS[key].min}"`);
      expect(html).toContain(`max="${CHAT_WINDOW_LIMITS[key].max}"`);
    }
  });
  it('shows the full desk URL with a copy control', () => {
    const html = view();
    expect(html).toContain('http://127.0.0.1:3737/overlay/chat/desk');
    expect(html).toMatch(/<button[^>]*>Copy<\/button>/);
  });
  it('links back to the desk page', () => {
    expect(view()).toContain('href="/overlay/chat/desk"');
  });
  it('says plainly that OBS never reads these', () => {
    expect(view()).toMatch(/OBS/);
  });
  it('shows what a half-typed number is, rather than NaN', () => {
    expect(view({ draft: { ...DEFAULT_CHAT_WINDOW, fontSize: Number.NaN } })).not.toContain('NaN');
  });
});

describe('the desk URL', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('is the daemon\'s address, even where the page\'s own origin is the app\'s scheme', () => {
    vi.stubGlobal('window', { location: { origin: 'http://tauri.localhost' } });
    expect(deskUrl()).toBe('http://127.0.0.1:3737/overlay/chat/desk');
    expect(deskUrl()).not.toContain('tauri.localhost');
  });
  it('never reads the page\'s origin', () => {
    expect(readFileSync(new URL('./ChatWindowSection.tsx', import.meta.url), 'utf8')).not.toContain('location.origin');
  });
});

describe('saving the section', () => {
  it('sends the desk block and nothing else, so a desk save can never carry OBS\'s', async () => {
    const update = vi.fn(async () => ({ settings: { chatWindow: { ...DEFAULT_CHAT_WINDOW, lines: 9 } } }));
    const saved = await saveChatWindow({ ...DEFAULT_CHAT_WINDOW, lines: 9 }, update as never);
    expect(update).toHaveBeenCalledWith({ chatWindow: { ...DEFAULT_CHAT_WINDOW, lines: 9 } });
    expect(Object.keys((update.mock.calls as unknown as Array<[object]>)[0]![0])).toEqual(['chatWindow']);
    expect(saved.lines).toBe(9);
  });
  it('refuses to claim a save the daemon did not make', async () => {
    await expect(saveChatWindow(DEFAULT_CHAT_WINDOW, (async () => ({ settings: {} })) as never)).rejects.toThrow(/did not save/i);
  });
});

describe('the copy control', () => {
  it('copies the URL and says so', async () => {
    const writeText = vi.fn(async () => {});
    await expect(copyDeskUrl('u', { writeText })).resolves.toMatch(/copied/i);
    expect(writeText).toHaveBeenCalledWith('u');
  });
  it('says plainly when the clipboard refused, or is not there', async () => {
    await expect(copyDeskUrl('u', { writeText: async () => { throw new Error('denied'); } })).resolves.toMatch(/could not copy/i);
    await expect(copyDeskUrl('u', undefined)).resolves.toMatch(/could not copy/i);
  });
});

describe('the settings page holds one section', () => {
  const page = readFileSync(new URL('../ChatOverlaySettings.tsx', import.meta.url), 'utf8');
  it('renders the section once, told when the page above it has settled', () => {
    expect(page.match(/<ChatWindowSection\b/g)).toHaveLength(1);
    expect(page).toContain('<ChatWindowSection ready={Boolean(draft || error)} />');
  });
  it('the section sits outside the OBS form, so its save never submits OBS\'s', () => {
    const form = page.indexOf('<ChatOverlayControls');
    expect(form).toBeGreaterThan(-1);
    expect(page.indexOf('<ChatOverlayControls form={form} />')).toBe(form);
    expect(form).toBeLessThan(page.indexOf('<ChatWindowSection'));
  });
});
