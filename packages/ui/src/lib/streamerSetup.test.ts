/** The streamer setup's rules and words: who sees it, the stages it offers, the stream size it
 *  suggests, and chat's status in plain words. */
import { describe, expect, it } from 'vitest';
import {
  SETUP_STEP_COPY,
  STREAMER_BOT_SITE,
  chatStatusLine,
  obsSteps,
  setupShown,
  shadowOn,
  withShadow,
  desktopStage,
  pixelLabel,
  sizeLabel,
  sizeOf,
  offeredStages,
  stageChoices,
  stageChoiceLabel,
  suggestedSize,
} from './streamerSetup.ts';
import { OBS_ENVIRONMENT_WORLD, STUDIO_WORLDS } from '@nakama/contracts/settings';
import { worldLabel } from '@nakama/contracts/obs';
import { streamerFacts } from './profile.ts';
import { factsSnapshot } from '../shell/moduleSnapshot.fixture.ts';

const display = (width: number, height: number, primary = true) => ({ id: `${width}`, name: '', width, height, x: 0, y: 0, scale: 1, primary });

describe('who sees it', () => {
  // The gate reads "set up" (streamerFacts), never "live": under A1 the profile reads desktop until a stream goes live.
  const setUpNotLive = streamerFacts(factsSnapshot({ streamerSetUp: true, streamingNow: false })).setUp;
  const notSetUp = streamerFacts(factsSnapshot({ streamerSetUp: false, streamingNow: false })).setUp;
  const noAnswer = streamerFacts(undefined).setUp;

  it('a streamer who set up but is not live: shown while it is due, or after opening it from the Streamer tab', () => {
    expect(setupShown({ setUp: setUpNotLive, due: true, opened: false })).toBe(true);
    expect(setupShown({ setUp: setUpNotLive, due: false, opened: true })).toBe(true);
  });

  it('set up but neither due nor opened: not shown', () => {
    expect(setupShown({ setUp: setUpNotLive, due: false, opened: false })).toBe(false);
  });

  it('not set up, even due and opened: not shown; no answer from the daemon yet: not shown (the app)', () => {
    expect(setupShown({ setUp: notSetUp, due: true, opened: true })).toBe(false);
    expect(setupShown({ setUp: noAnswer, due: true, opened: true })).toBe(false);
  });

  it('live streaming changes nothing: set up and live, due, is shown too', () => {
    const live = streamerFacts(factsSnapshot({ streamerSetUp: true, streamingNow: true })).setUp;
    expect(setupShown({ setUp: live, due: true, opened: false })).toBe(true);
  });
});

describe('the stages', () => {
  it('only OBS and Stone, in that order, from the one list; every trimmed floor and the plain stage are left out (onboarding, Settings and the Studio)', () => {
    const ids = ['some_room', 'obs_stage_wood', 'obs_stage', 'obs_stage_stone', 'obs_stage_autumn', 'obs_stage_grass', 'obs_stage_cloud', 'obs_stage_snow', OBS_ENVIRONMENT_WORLD];
    const worlds = ids.map((id) => ({ id, name: id === 'obs_stage_stone' ? 'OBS Stage - Stone' : id }));
    const choices = stageChoices(worlds);
    expect(choices.map((w) => w.id)).toEqual([...STUDIO_WORLDS]);
    expect(choices.map(stageChoiceLabel)).toEqual(['OBS', 'Stone']);
    // A missing world is simply not offered.
    expect(stageChoices(worlds.filter((w) => w.id !== 'obs_stage_stone')).map((w) => w.id)).toEqual([OBS_ENVIRONMENT_WORLD]);
  });

  it('the Studio offers the OBS world only while OBS is connected; Stone always', () => {
    const both = [{ id: OBS_ENVIRONMENT_WORLD }, { id: 'obs_stage_stone' }];
    expect(offeredStages(both, false).map((w) => w.id)).toEqual(['obs_stage_stone']);
    expect(offeredStages(both, true).map((w) => w.id)).toEqual([OBS_ENVIRONMENT_WORLD, 'obs_stage_stone']);
  });

  it('there is no Plain stage anywhere a world is named (V1 library cut): an old bare obs_stage is not called Plain', () => {
    expect(worldLabel('obs_stage')).not.toBe('Plain');
    expect(worldLabel('obs_stage_stone')).toBe('Stone');
  });

  it('the name a stage shows is the name the Brain is given for it (contracts `worldLabel`)', () => {
    for (const w of [{ id: OBS_ENVIRONMENT_WORLD, name: 'OBS Stage - Face-cam' }, { id: 'obs_stage_stone', name: 'OBS Stage - Stone' }]) {
      expect(stageChoiceLabel(w)).toBe(worldLabel(w.id));
    }
  });
});

describe('the stream size', () => {
  it('suggests the size class of the main monitor, 1080p when it cannot tell', () => {
    expect(suggestedSize([display(2560, 1440)])).toBe('2560x1440');
    expect(suggestedSize([display(3840, 2160)])).toBe('2560x1440');
    expect(suggestedSize([display(1366, 768)])).toBe('1280x720');
    expect(suggestedSize([display(1280, 720, false), display(1920, 1080)])).toBe('1920x1080');
    expect(suggestedSize([])).toBe('1920x1080');
  });

  it('width and height as OBS asks for them', () => {
    expect(sizeOf('1920x1080')).toEqual({ width: 1920, height: 1080 });
  });

  it('Full screen is the main screen pixels, 1080p when no screen is known', () => {
    expect(sizeOf('full', { width: 3840, height: 2160 })).toEqual({ width: 3840, height: 2160 });
    expect(sizeOf('full', null)).toEqual({ width: 1920, height: 1080 });
    expect(sizeLabel('full', { width: 3840, height: 2160 })).toBe('Full screen (3840 × 2160)');
    expect(sizeLabel('2560x1440', null)).toBe('2560 × 1440');
  });

  it('desktop mode is the primary screen itself, not the 1440p stream cap', () => {
    expect(suggestedSize([display(3840, 2160)])).toBe('2560x1440');
    expect(desktopStage({ width: 3840, height: 2160 })).toEqual({ width: 3840, height: 2160 });
    expect(pixelLabel(desktopStage({ width: 3840, height: 2160 }))).toBe('3840 × 2160');
    expect(desktopStage(null)).toEqual({ width: 1920, height: 1080 });
    expect(desktopStage({ width: 0, height: 0 })).toEqual({ width: 1920, height: 1080 });
  });
});

describe('the words', () => {
  it('one sentence per step', () => {
    for (const step of ['stage', 'obs', 'chat'] as const) {
      expect(SETUP_STEP_COPY[step].sentence.split(/[.!?](\s|$)/).filter((x) => x && x.trim())).toHaveLength(1);
    }
  });

  it('the OBS steps name the exact values, in OBS\'s own words', () => {
    const steps = obsSteps({ width: 1920, height: 1080 }).join(' ');
    expect(steps).toMatch(/Browser/);
    expect(steps).toMatch(/URL/);
    expect(steps).toMatch(/Width.*1920/);
    expect(steps).toMatch(/Height.*1080/);
    expect(steps).toMatch(/Shutdown source when not visible/);
  });

  it('chat\'s status: connected, or a plain reason with the port', () => {
    expect(chatStatusLine({ state: 'connected', problem: null, port: 8080 })).toEqual({ ok: true, text: 'Connected to Streamer.bot.' });
    const off = chatStatusLine({ state: 'reconnecting', problem: 'unreachable', port: 8080 });
    expect(off.ok).toBe(false);
    expect(off.text).toMatch(/WebSocket Server/);
    expect(off.text).toMatch(/8080/);
    expect(chatStatusLine({ state: 'reconnecting', problem: 'password-needed', port: 8080 }).text).toMatch(/password/);
    expect(chatStatusLine({ state: 'reconnecting', problem: 'password-wrong', port: 8080 }).text).toMatch(/password/);
    expect(chatStatusLine({ state: 'reconnecting', problem: 'not-streamerbot', port: 9000 }).text).toMatch(/9000/);
    for (const problem of ['bad-address', 'connecting', 'unknown'] as const) {
      expect(chatStatusLine({ state: 'reconnecting', problem, port: null }).text).not.toMatch(/null|undefined/);
    }
  });

  it('where to get Streamer.bot, never an install from the app', () => {
    expect(STREAMER_BOT_SITE).toBe('https://streamer.bot');
  });
});

describe('the proof that chat arrives', () => {
  it('a real line heard after Connect, in plain words', async () => {
    const { heardLine } = await import('./streamerSetup.ts');
    expect(heardLine({ name: 'Mo', text: 'hello there', at: 1 })).toBe('Got it: Mo said "hello there".');
    expect(heardLine(null)).toBe('Say hi in your chat: your companion will show it here.');
  });
});

describe('what Nakama sees in OBS', () => {
  it('one plain sentence for each answer, in OBS\'s own words', async () => {
    const { obsCheckLine } = await import('./streamerSetup.ts');
    expect(obsCheckLine({ state: 'found', sources: ['Nakama'] })).toEqual({ ok: true, text: 'Nakama sees your companion in OBS (Nakama).' });
    expect(obsCheckLine({ state: 'missing' }).text).toMatch(/Browser Source/);
    expect(obsCheckLine({ state: 'unreachable' }).text).toMatch(/Tools → WebSocket Server Settings/);
    expect(obsCheckLine({ state: 'password-needed' }).text).toMatch(/password/);
    expect(obsCheckLine({ state: 'password-wrong' }).text).toMatch(/password/);
    expect(obsCheckLine({ state: 'not-obs' }).text).toMatch(/port/);
    expect(obsCheckLine(null).text).toBe('Looking for OBS…');
    for (const state of ['missing', 'unreachable', 'password-needed', 'password-wrong', 'not-obs'] as const) {
      const { ok, text } = obsCheckLine({ state });
      expect(ok).toBe(false);
      expect(text.split(/[.!?](\s|$)/).filter((x) => x && x.trim())).toHaveLength(1);
    }
  });
});

describe('the shadow switch, per world', () => {
  it('the shadow of a world is on unless it is listed off; no world or no list reads on', () => {
    expect(shadowOn(['facecam'], 'facecam')).toBe(false);
    expect(shadowOn(['facecam'], 'obs_stage_wood')).toBe(true);
    expect(shadowOn(undefined, 'facecam')).toBe(true);
    expect(shadowOn(['facecam'], null)).toBe(true);
  });

  it('switching one world changes only its entry, once, and never the list it was given', () => {
    const off = ['facecam'];
    expect(withShadow(off, 'obs_stage_wood', false)).toEqual(['facecam', 'obs_stage_wood']);
    expect(withShadow(off, 'facecam', false)).toEqual(['facecam']);
    expect(withShadow(off, 'facecam', true)).toEqual([]);
    expect(withShadow(undefined, 'facecam', false)).toEqual(['facecam']);
    expect(off).toEqual(['facecam']);
  });
});
