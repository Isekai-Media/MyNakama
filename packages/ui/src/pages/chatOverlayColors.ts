import type { ChatPlatform } from '../api/events.ts';

// The default one-pixel text halo, not the translucent glass, provides contrast.
// Match CSS --chat-text-halo. Custom colours/opacity and time fades need rechecking.
export const CONTRAST_BACKGROUNDS = { dark: '#000000', light: '#ffffff' };
export const MIN_KEEP_OPACITY = 0.8;
const MIN_NAME_CONTRAST = 4.5;
const HEX_COLOR = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;

function rgb(hex: string): number[] {
  return [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
}

function hex(channels: number[]): string {
  return '#' + channels.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('');
}

function luminance(color: string): number {
  return rgb(color).reduce((sum, channel, index) => {
    const value = channel / 255;
    return sum + (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
      * ([0.2126, 0.7152, 0.0722][index] ?? 0);
  }, 0);
}

export function contrastRatio(a: string, b: string): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export function compositeColor(color: string, background: string, opacity: number): string {
  const bg = rgb(background);
  return hex(rgb(color).map((channel, i) => channel * opacity + bg[i]! * (1 - opacity)));
}

/** Conservative bound: weakest text and halo composites, even over different game pixels. */
export function haloContrast(color: string, theme: 'dark' | 'light'): number {
  const textBackground = theme === 'dark' ? '#000000' : '#ffffff';
  const haloBackground = theme === 'dark' ? '#ffffff' : '#000000';
  return contrastRatio(compositeColor(color, textBackground, MIN_KEEP_OPACITY),
    compositeColor(CONTRAST_BACKGROUNDS[theme], haloBackground, MIN_KEEP_OPACITY));
}

export function nameColor(name: string, platform: ChatPlatform, supplied?: string, theme: 'dark' | 'light' = 'dark'): string {
  let hash = 2166136261;
  for (const character of name.toLowerCase()) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  let color = hex([0, 8, 16].map(shift => 70 + ((hash >>> shift) & 127)));
  if (platform === 'twitch' && typeof supplied === 'string' && HEX_COLOR.test(supplied)) {
    color = (supplied.length === 4 ? '#' + [...supplied.slice(1)].map(c => c + c).join('') : supplied).toLowerCase();
  }
  const channels = rgb(color);
  const target = theme === 'dark' ? 255 : 0;
  for (let step = 1; haloContrast(color, theme) < MIN_NAME_CONTRAST && step <= 255; step++) {
    color = hex(channels.map(channel => channel + (target - channel) * step / 255));
  }
  return color;
}
