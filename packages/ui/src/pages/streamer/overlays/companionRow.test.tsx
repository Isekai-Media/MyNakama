import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
const stage = vi.hoisted(() => ({ width: 1920, height: 1080 }));
vi.mock('../../companions/useStageLink.ts', () => ({ useStageLink: () => ({ stage }) }));
const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));

import { COMPANION_ROW, CompanionPreviewBody, LIVE_IN_OBS_LINE } from './companionRow.tsx';

const LINK = 'http://127.0.0.1:3737/overlay/avatar?persona=dragon&world=obs_stage_stone';
const body = (live: boolean, shown: boolean) => renderToStaticMarkup(<CompanionPreviewBody link={LINK} live={live} shown={shown} onToggle={() => undefined} />);

describe('the companion preview (overlays B, fix round 1)', () => {
  it('live in OBS: no preview page is mounted (no second engine), the row says so in plain words', () => {
    for (const shown of [false, true]) {
      const html = body(true, shown);
      expect(html).not.toContain('<iframe');
      expect(html).not.toContain('Show preview');
      expect(html).toContain(LIVE_IN_OBS_LINE);
    }
    expect(LIVE_IN_OBS_LINE).toMatch(/live in OBS/);
  });

  it('judges "live in OBS" by the Studio\'s own rule, imported, never copied', () => {
    const hook = readFileSync(new URL('./useLiveInObs.ts', import.meta.url), 'utf8');
    expect(hook).toContain("import { liveInObs } from '../../companions/studioControl.ts';");
    expect(hook).not.toMatch(/source\s*===\s*'overlay'/);
  });

  it('not live: the preview loads only when asked, as the muted preview page', () => {
    expect(body(false, false)).toContain('Show preview');
    expect(body(false, false)).not.toContain('<iframe');
    const html = body(false, true);
    expect(html).toContain('Hide preview');
    expect(html).toMatch(/<iframe src="[^"]*preview=1"/);
  });

  it('shown: the page is laid out at the saved stage\'s own size (1920 × 1080, or a Full screen of any shape) and scaled to the row', () => {
    Object.assign(stage, { width: 1920, height: 1080 });
    let html = body(false, true);
    expect(html).toMatch(/<iframe [^>]*width="1920" height="1080"[^>]*style="width:1920px;height:1080px;transform:scale\(0\.1666/);
    expect(html).toContain('style="width:320px;height:180px"');
    expect(html).toContain('at 1920 × 1080');
    Object.assign(stage, { width: 2560, height: 1600 });
    html = body(false, true);
    expect(html).toContain('width="2560" height="1600"');
    expect(html).toContain('style="width:320px;height:200px"');
  });

  it('"Its look is in Settings" opens Settings → Streamer with the Overlay topic open (rider 2)', () => {
    const row = (COMPANION_ROW.Look as unknown as () => { props: { onOpen: () => void } })();
    row.props.onOpen();
    expect(navigate).toHaveBeenCalledWith('/settings/streamer?topic=overlay');
  });
});
