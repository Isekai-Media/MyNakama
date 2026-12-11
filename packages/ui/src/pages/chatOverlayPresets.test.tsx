import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { CHAT_OVERLAY_PRESETS, DEFAULT_CHAT_OVERLAY, applyChatOverlayPreset } from '@nakama/contracts/settings';
import { ChatOverlayFeed } from './ChatOverlay.tsx';
import { chatOverlayOptions } from './chatOverlayOptions.ts';
import { nameColor, haloContrast } from './chatOverlayColors.ts';

describe('preset rendering', () => {
  it('renders Big at 500 px with six messages, large names and wrapping', () => {
    const saved = applyChatOverlayPreset(DEFAULT_CHAT_OVERLAY, 'big');
    const options = chatOverlayOptions(new URLSearchParams(), 500, saved);
    expect(options.style).toMatchObject({ '--chat-size': '52px', '--chat-name-weight': '800', '--chat-max-messages': '6' });
    const events = Array.from({ length: 9 }, (_, i) => ({ id: String(i), ts: i, platform: 'twitch' as const, username: 'viewer', displayName: 'LongViewerName', message: 'A very long message '.repeat(12) }));
    const html = renderToStaticMarkup(<main style={{ width: 500, ...options.style }}><ChatOverlayFeed events={events} options={options} /></main>);
    expect(html.match(/<li /g)).toHaveLength(6);
    expect(html).toContain('<strong>LongViewerName:');
    const css = readFileSync(new URL('./chatOverlay.css', import.meta.url), 'utf8');
    expect(css).toContain('overflow-wrap: anywhere');
    expect(css).toContain('--chat-name-size: calc(var(--chat-font-size) + 4px)');
  });
  it('makes Clear fully transparent with a 2 px halo, preserving URL overrides', () => {
    const clear = applyChatOverlayPreset(DEFAULT_CHAT_OVERLAY, 'clear');
    expect(chatOverlayOptions(new URLSearchParams(), 500, clear).style).toMatchObject({ '--chat-surface-opacity': '0', '--chat-halo-width': '2px', '--chat-border-width': '0px', '--chat-shadow': 'none' });
    expect(chatOverlayOptions(new URLSearchParams('size=40&opacity=0.6'), 500, clear).style).toMatchObject({ '--chat-size': '40px', '--chat-surface-opacity': '0.6' });
  });
  it.each(CHAT_OVERLAY_PRESETS)('$label preserves AA name and message contrast', preset => {
    const saved = applyChatOverlayPreset(DEFAULT_CHAT_OVERLAY, preset.id);
    expect(saved.haloWidth).toBeGreaterThanOrEqual(DEFAULT_CHAT_OVERLAY.haloWidth);
    for (const theme of ['dark', 'light'] as const) {
      expect(haloContrast(theme === 'dark' ? '#f4f7fa' : '#17222b', theme)).toBeGreaterThanOrEqual(4.5);
      for (const color of ['#000000', '#ffffff', '#9146ff', '#ff0000']) {
        expect(haloContrast(nameColor('viewer', 'twitch', color, theme), theme)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
