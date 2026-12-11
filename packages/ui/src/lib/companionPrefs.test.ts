import { describe, expect, it } from 'vitest';
import { DEFAULT_COMPANION_PREFS, FRAME_CAP_CHOICES, FRAME_CAP_UNCAPPED, SHOW_FPS_COPY, frameCapParam, fpsCounterOn, pickFrameCap, quietSummary, shownFrameCap, sizePercent } from './companionPrefs.ts';

it('summarises quiet hours plainly', () => {
  expect(quietSummary({ enabled: false, start: '22:00', end: '08:00' })).toBe('Off');
  expect(quietSummary({ enabled: true, start: '22:00', end: '08:00' })).toBe('Quiet from 22:00 to 08:00, overnight');
  expect(quietSummary({ enabled: true, start: '13:00', end: '14:30' })).toBe('Quiet from 13:00 to 14:30');
  expect(quietSummary({ enabled: true, start: '09:00', end: '09:00' })).toBe('Start and end are the same, so it is never quiet');
});

describe('Show FPS counter (the FPS counter, stage 2)', () => {
  it('is off in the default prefs, and says what it shows in one plain sentence', () => {
    expect(DEFAULT_COMPANION_PREFS.showFps).toBe(false);
    expect(SHOW_FPS_COPY.label).toBe('Show FPS counter');
    expect(SHOW_FPS_COPY.sentence).toMatch(/frame rate/i);
    expect(SHOW_FPS_COPY.sentence).toMatch(/lowest/i);
  });

  it('the counter is on only when the daemon command says true: absent (an old daemon) or anything else is off', () => {
    expect(fpsCounterOn({ showFps: true })).toBe(true);
    expect(fpsCounterOn({ showFps: false })).toBe(false);
    expect(fpsCounterOn({})).toBe(false);
    expect(fpsCounterOn({ showFps: 'true' as never })).toBe(false);
  });
});

it('shows the size as a percentage', () => {
  expect(sizePercent(1)).toBe('100%');
  expect(sizePercent(1.25)).toBe('125%');
  expect(sizePercent(0.5)).toBe('50%');
});

describe('the frame cap (contract C1: the app owns 30, 60, 120 and uncapped, the renderer takes a number)', () => {
  it('offers 30, 60, 120 and uncapped, each with a plain sentence; unset shows 60 as the default', () => {
    expect(FRAME_CAP_CHOICES.map((c) => c.id)).toEqual([30, 60, 120, FRAME_CAP_UNCAPPED]);
    expect(FRAME_CAP_CHOICES.map((c) => c.label)).toEqual(['30 fps', '60 fps', '120 fps', 'Uncapped']);
    expect(FRAME_CAP_CHOICES.every((c) => c.label && c.sentence)).toBe(true);
    expect(shownFrameCap(null)).toEqual({ id: 60, isDefault: true });
    expect(shownFrameCap(60)).toEqual({ id: 60, isDefault: false });
    expect(shownFrameCap(30)).toEqual({ id: 30, isDefault: false });
    expect(shownFrameCap(FRAME_CAP_UNCAPPED)).toEqual({ id: FRAME_CAP_UNCAPPED, isDefault: false });
  });

  it('reads the same four choices from a page link (fps=30, 60, 120, or uncapped), and nothing else', () => {
    expect(frameCapParam(new URLSearchParams('persona=x&fps=60'))).toBe(60);
    expect(frameCapParam(new URLSearchParams('fps=30'))).toBe(30);
    expect(frameCapParam(new URLSearchParams('fps=120'))).toBe(120);
    expect(frameCapParam(new URLSearchParams('fps=uncapped'))).toBe(FRAME_CAP_UNCAPPED);
    expect(frameCapParam(new URLSearchParams(`fps=${FRAME_CAP_UNCAPPED}`))).toBe(FRAME_CAP_UNCAPPED);
    for (const bad of ['fps=45', 'fps=', 'fps=60fps', 'fps=144', 'fps=-1', 'fps=Infinity', 'persona=x']) expect(frameCapParam(new URLSearchParams(bad))).toBeNull();
  });

  it('precedence: the link, then the prefs the daemon sent, then 60', () => {
    expect(pickFrameCap(60, 30)).toBe(60);
    expect(pickFrameCap(30, 60)).toBe(30);
    expect(pickFrameCap(120, 30)).toBe(120);
    expect(pickFrameCap(null, 60)).toBe(60);
    expect(pickFrameCap(null, 120)).toBe(120);
    expect(pickFrameCap(null, undefined)).toBe(60);
    // A value outside the vocabulary from an old or foreign daemon reads as unset.
    expect(pickFrameCap(null, 144)).toBe(60);
  });

  it('uncapped, from the link or the prefs, is the renderer\'s no cap (Infinity)', () => {
    expect(pickFrameCap(FRAME_CAP_UNCAPPED, 30)).toBe(Infinity);
    expect(pickFrameCap(null, FRAME_CAP_UNCAPPED)).toBe(Infinity);
    expect(pickFrameCap(60, FRAME_CAP_UNCAPPED)).toBe(60);
  });
});
