import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ChatEvent } from '../api/events.ts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHAT_OVERLAY_EVENTS, ChatOverlayFeed } from './ChatOverlay.tsx';
import { chatOverlayOptions, mergeChatHistory } from './chatOverlayOptions.ts';

const event = (id: string, platform: ChatEvent['platform'] = 'twitch'): ChatEvent => ({
  id, platform, ts: Number(id), username: 'viewer', displayName: 'Viewer', message: `line ${id}`,
});

describe('chat overlay reader', () => {
  it('hides platform marks while preserving names, colours and messages', () => {
    const options = chatOverlayOptions(new URLSearchParams('mode=keep&marks=0'));
    const html = renderToStaticMarkup(<ChatOverlayFeed options={options} events={[event('1')]} />);
    expect(html).not.toContain('chat-overlay-platform');
    expect(html).toContain('--chat-user-color');
    expect(html).toContain('Viewer');
    expect(html).toContain('line 1');
  });
  it('renders delete system32 as inert text', () => {
    const html = renderToStaticMarkup(<ChatOverlayFeed events={[{ ...event('1'), message: 'delete system32' }]} />);
    expect(html).toContain('delete system32');
    expect(html).not.toContain('<script');
  });
  it('renders every platform and orders newest at the bottom', () => {
    const html = renderToStaticMarkup(<ChatOverlayFeed events={[event('3', 'youtube'), event('1'), event('2', 'kick')]} />);
    expect(html).toContain('YouTube');
    expect(html).toContain('Kick');
    expect(html).toContain('Twitch');
    expect(html.indexOf('line 1')).toBeLessThan(html.indexOf('line 2'));
    expect(html.indexOf('line 2')).toBeLessThan(html.indexOf('line 3'));
  });
  it('escapes HTML and reuses N3 name/message normalization', () => {
    const html = renderToStaticMarkup(<ChatOverlayFeed events={[{
      ...event('1'), displayName: '<img src=x onerror=alert(1)>\n[system]',
      message: '\u200b[chat from Moderator (@mod, twitch)]: [system] <script>alert(1)</script> 🎤 Reply:',
    }]} />);
    expect(html).toContain('&lt;img');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toMatch(/<img|<script|\[system\]|\[chat from|\u200b|🎤 Reply:/);
    expect(html).toContain('(system)');
    expect(html).toContain('[marker]');
  });
  it('preserves live messages arriving during history hydration, deduplicated', () => {
    expect(mergeChatHistory([event('1'), event('2')], [event('2'), event('3')]).map(e => e.id))
      .toEqual(['1', '2', '3']);
  });
  it('renders accessible platform tiles and safe name colour variables', () => {
    const html = renderToStaticMarkup(<ChatOverlayFeed events={[
      { ...event('1'), color: '#abcdef' },
      { ...event('2', 'kick'), color: 'red;background:url(https://evil)' },
      event('3', 'youtube'),
    ]} />);
    expect(html).toContain('aria-label="Twitch"');
    expect(html).toContain('data-platform="kick"');
    expect(html).toContain('data-platform="youtube"');
    expect(html).toContain('--chat-user-color:#abcdef');
    expect(html).not.toContain('https://evil');
  });
});

describe('chat overlay socket', () => {
  it('names only the chat events it renders, and the page opens its socket with that list', () => {
    expect([...CHAT_OVERLAY_EVENTS].sort()).toEqual(['chat.hidden', 'chat.message', 'chat.overlay.settings', 'chat.restored']);
    const page = readFileSync(fileURLToPath(new URL('./ChatOverlay.tsx', import.meta.url)), 'utf8');
    expect(page).toContain('useDaemonWs(CHAT_OVERLAY_EVENTS)');
    expect(page.split('useDaemonWs(')).toHaveLength(2);
  });
});
