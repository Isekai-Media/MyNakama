// The desktop's walking bounds are the real screen the companion is on, not the Studio's stage size (with a larger
// screen and a 2K stage, "move right a little" went a little way and then read out of bounds). The numbers: a
// 3840x2160 screen at 125 %, so the presenter window's page is 3072x1728 CSS px, and the Studio's stage pref is 2560x1440.
// The pref is the OBS stage's size; the desktop never reads it. Here the feed even starts from it (a feed knows only its
// fallback until the shell's first snapshot), and the body still walks to the real right edge.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { desktopPresenter } from './desktopPresenter.ts';
import { LiveDesktopFeed } from '../../../presenter/desktopFeed.ts';
import { StageHost } from '../host/stageHost.ts';
import { V2Engine } from '../../companion/v2/engine.ts';
import { seededRandom } from '../../companion/machine.ts';
import { foxClips, foxModel } from '../../companion/v2/testkit.ts';
import type { V2Cover } from '../v2/v2Cover.ts';

const SCREEN = { widthPx: 3840, heightPx: 2160 }, PAGE = { widthPx: 3072, heightPx: 1728 }, STAGE_PREF = { widthPx: 2560, heightPx: 1440 };

function until(host: StageHost, done: () => boolean, s = 60): boolean {
  for (let i = 0; i < s * 60; i++) { if (done()) return true; host.update(1 / 60); }
  return done();
}

describe('the desktop walks the real screen it is on', () => {
  it('a 3840x2160 screen with a 2560x1440 stage pref: the body walks to the real right edge, past where a 2K stage ends', { timeout: 120_000 }, async () => {
    const feed = new LiveDesktopFeed(STAGE_PREF);
    expect(feed.update({ screen: SCREEN, workArea: { x: 0, y: 0, width: SCREEN.widthPx, height: SCREEN.heightPx }, windows: [], foregroundFullscreen: false })).toBe(true);
    expect(feed.screen()).toEqual(SCREEN);
    const lines: string[] = [];
    const host = new StageHost(desktopPresenter(feed), new THREE.Object3D(), { log: (_level: string, l: string) => lines.push(l), random: seededRandom(3), heightPx: 240 } as never);
    const { man, clips } = await foxClips();
    const e = new V2Engine(man, clips, await foxModel(), { random: seededRandom(5) });
    host.attachEngine(e);
    host.layout(PAGE);
    e.hold(true);
    expect(lines.some((l) => l.includes(`stage (desktop) ${PAGE.widthPx}x${PAGE.heightPx}`)), lines.join('\n')).toBe(true);
    const cover = (host as unknown as { cover: V2Cover }).cover, walk = host.v2Frame!.walk!;

    expect(host.v2Commands!.goTo(99, 0).ok).toBe(true);
    expect(until(host, () => !e.going)).toBe(true);
    const right = cover.rect!;
    expect(host.v2Commands!.goTo(-99, 0).ok).toBe(true);
    expect(until(host, () => !e.going)).toBe(true);
    const left = cover.rect!, body = right.maxX - right.minX;
    console.log(`walk x ${walk.x.map((v) => v.toFixed(2)).join('..')} m; at the right the body is ${right.minX.toFixed(0)}..${right.maxX.toFixed(0)} px, at the left ${left.minX.toFixed(0)}..${left.maxX.toFixed(0)} px (${body.toFixed(0)} px wide boxed)`);

    expect(right.minX, 'the whole body is past the 2K stage\'s right edge').toBeGreaterThan(STAGE_PREF.widthPx);
    expect(PAGE.widthPx - right.maxX, 'it stops within one body of the real edge').toBeLessThanOrEqual(body);
    expect(right.maxX, 'and on the screen').toBeLessThanOrEqual(PAGE.widthPx);
    expect(Math.abs(left.minX - (PAGE.widthPx - right.maxX)), 'the bounds are the page\'s, the same room on both sides').toBeLessThan(body * 0.25);
  });
});
