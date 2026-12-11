import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ScaledFrame, fitPage } from './ScaledFrame.tsx';

const html = (page: { width: number; height: number }, width: number) =>
  renderToStaticMarkup(<ScaledFrame src="http://127.0.0.1:3737/overlay/avatar?preview=1" title="Preview" page={page} width={width} />);

describe('ScaledFrame: a page at its own pixels, scaled to a width', () => {
  it('a 1920 × 1080 page is laid out at 1920 × 1080 and drawn at a sixth in a 320 × 180 room', () => {
    const out = html({ width: 1920, height: 1080 }, 320);
    expect(out).toContain('style="width:320px;height:180px"');
    expect(out).toMatch(/<iframe [^>]*width="1920" height="1080"[^>]*style="width:1920px;height:1080px;transform:scale\(0\.1666/);
  });

  it('keeps any shape: 1280 × 720 at a quarter, a portrait or ultrawide full screen by its own ratio', () => {
    expect(fitPage({ width: 1280, height: 720 }, 320)).toEqual({ room: { width: 320, height: 180 }, scale: 0.25 });
    expect(fitPage({ width: 1080, height: 1920 }, 320).room).toEqual({ width: 320, height: 569 });
    expect(fitPage({ width: 3440, height: 1440 }, 320).room).toEqual({ width: 320, height: 134 });
    expect(fitPage({ width: 0, height: 0 }, 320)).toEqual({ room: { width: 320, height: 0 }, scale: 1 });
  });

  it('is read only: the page never takes the pointer, and it carries its title', () => {
    const out = html({ width: 560, height: 420 }, 280);
    expect(out).toContain('pointer-events-none');
    expect(out).toContain('title="Preview"');
  });
});
