import type { CSSProperties } from 'react';
import type { ChatEvent, ChatPlatform } from '../api/events.ts';
import { COMPACT_CHAT_OVERLAY_FONT_SIZE, DEFAULT_CHAT_OVERLAY, normalizeChatOverlay, type ChatOverlaySettings } from '@nakama/contracts/settings';
import { MIN_KEEP_OPACITY } from './chatOverlayColors.ts';

export function mergeChatHistory(history: ChatEvent[], live: ChatEvent[]): ChatEvent[] {
  return [...new Map([...history, ...live].map(event => [event.id, event])).values()]
    .sort((a, b) => a.ts - b.ts);
}

export type OverlayStyle = CSSProperties & Record<`--chat-${string}`, string>;
export interface ChatOverlayOptions {
  mode: 'fade' | 'keep';
  showPlatform: boolean;
  fadeByAge: boolean;
  oldestOpacity: number;
  platform: ChatPlatform | 'all';
  theme: 'dark' | 'light';
  lifetime: number;
  fade: number;
  maxLines: number;
  style: OverlayStyle;
}

function number(value: string | null, fallback: number, min: number, max: number): number {
  if (value === null || value.trim() === '' || !Number.isFinite(Number(value))) return fallback;
  return Math.min(max, Math.max(min, Number(value)));
}

export function chatOverlayOptions(query: URLSearchParams, width = 700, saved?: Partial<ChatOverlaySettings>): ChatOverlayOptions {
  const compact = width < 500;
  const settings = normalizeChatOverlay(saved);
  const platform = query.get('platform');
  const hold = query.get('hold') ?? query.get('lifetime');
  const lifetime = number(hold, query.get('view') === 'all' ? 0 : settings.hold, 0, 86400);
  const explicitMode = query.get('mode');
  const legacyKeep = query.get('view') === 'all' || (query.has('lifetime') && lifetime === 0);
  const mode = explicitMode === 'fade' || explicitMode === 'keep' ? explicitMode
    : legacyKeep ? 'keep' : hold !== null ? 'fade' : settings.mode;
  const mark = query.get('marks');
  const showPlatform = mark === '0' || mark === 'false' ? false : mark === '1' || mark === 'true' ? true : settings.showPlatform;
  const age = query.get('age');
  const fadeByAge = age === '0' || age === 'false' ? false : age === '1' || age === 'true' ? true : settings.fadeByAge;
  const fade = number(query.get('fade'), settings.fade, 0, 60);
  const maxLines = Math.floor(number(query.get('lines'), saved ? settings.lines : compact ? 5 : 8, 1, 500));
  const style: OverlayStyle = { '--chat-size': `${number(query.get('size'), saved ? settings.fontSize : compact ? COMPACT_CHAT_OVERLAY_FONT_SIZE : DEFAULT_CHAT_OVERLAY.fontSize, 10, 96)}px` };
  if (saved) {
    style['--chat-name-weight'] = String(settings.nameWeight);
    style['--chat-halo-width'] = String(settings.haloWidth) + 'px';
  }
  const surfaceOpacity = number(query.get('opacity'), settings.surfaceOpacity, 0, 1);
  if (surfaceOpacity === 0 || query.get('background') === 'transparent') {
    style['--chat-border-width'] = '0px';
    style['--chat-shadow'] = 'none';
  }
  // Leave defaults in CSS so OBS custom CSS can override the sheet's tokens.
  if (saved || hold !== null || query.get('view') === 'all') style['--chat-hold-ms'] = String(lifetime * 1000);
  if (saved || query.has('fade')) style['--chat-fade-ms'] = String(fade * 1000);
  if (saved || query.has('lines')) style['--chat-max-messages'] = String(maxLines);
  if (saved || query.has('opacity')) style['--chat-surface-opacity'] = String(number(query.get('opacity'), settings.surfaceOpacity, 0, 1));
  if (saved || query.has('feather')) style['--chat-edge-feather'] = `${number(query.get('feather'), settings.feather, 0, 200)}px`;
  if (saved || query.has('age')) style['--chat-fade-by-age'] = fadeByAge ? '1' : '0';
  const font = query.get('font');
  if (font && /^[\w ,"'-]{1,100}$/.test(font)) style['--chat-font'] = font;
  for (const key of ['text', 'name', 'accent', 'background'] as const) {
    const value = query.get(key);
    if (value && /^(?:#[\da-f]{3}|#[\da-f]{4}|#[\da-f]{6}|#[\da-f]{8}|transparent)$/i.test(value)) style[`--chat-${key}`] = value;
  }
  return {
    mode, showPlatform, fadeByAge, oldestOpacity: MIN_KEEP_OPACITY,
    platform: platform === 'twitch' || platform === 'kick' || platform === 'youtube' ? platform : 'all',
    theme: query.get('theme') === 'light' ? 'light' : 'dark', lifetime, fade, maxLines, style,
  };
}

export function visibleChat(events: ChatEvent[], options: ChatOverlayOptions, now: number) {
  const visible = events.filter(event => options.platform === 'all' || event.platform === options.platform)
    .sort((a, b) => a.ts - b.ts)
    .map(event => {
      const age = Math.max(0, (now - event.ts) / 1000);
      const opacity = options.mode === 'keep' || age < options.lifetime ? 1
        : options.fade === 0 ? 0 : Math.max(0, 1 - (age - options.lifetime) / options.fade);
      return { event, opacity };
    }).filter(row => row.opacity > 0).slice(-options.maxLines);
  return visible.map((row, index) => ({
    ...row,
    opacity: options.mode === 'keep' && options.fadeByAge && visible.length > 1
      ? options.oldestOpacity + (1 - options.oldestOpacity) * index / (visible.length - 1) : row.opacity,
  }));
}

/** Timing/count tokens are unitless numbers, as specified in the design sheet. */
export function withCssTiming(options: ChatOverlayOptions, css: Pick<CSSStyleDeclaration, 'getPropertyValue'>): ChatOverlayOptions {
  return { ...options,
    fadeByAge: number(css.getPropertyValue('--chat-fade-by-age'), options.fadeByAge ? 1 : 0, 0, 1) > 0,
    oldestOpacity: number(css.getPropertyValue('--chat-oldest-opacity'), options.oldestOpacity, 0, 1),
    lifetime: number(css.getPropertyValue('--chat-hold-ms'), options.lifetime * 1000, 0, 86400000) / 1000,
    fade: number(css.getPropertyValue('--chat-fade-ms'), options.fade * 1000, 0, 60000) / 1000,
    maxLines: Math.floor(number(css.getPropertyValue('--chat-max-messages'), options.maxLines, 1, 500)),
  };
}
