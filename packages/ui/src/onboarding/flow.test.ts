import { expect, it } from 'vitest';
import { FIRST_STEP, nextStep, progressOf, type FlowAnswers, type OnboardingStep } from './flow.ts';

function walk(answers: FlowAnswers): OnboardingStep[] {
  const seen: OnboardingStep[] = [FIRST_STEP];
  while (seen.at(-1) !== 'done') seen.push(nextStep(seen.at(-1)!, answers));
  return seen;
}

it("runs the final order for a non-streamer: logo, name, streamer, brain, voice, companion, persona, meet", () => {
  expect(walk({ streamer: false })).toEqual(['intro', 'name', 'streamer', 'brain', 'voice', 'companion', 'persona', 'meet', 'done']);
});

it('a streamer walks the Streamer.bot and OBS setup right after saying yes, then the same order', () => {
  expect(walk({ streamer: true })).toEqual(['intro', 'name', 'streamer', 'streamerSetup', 'brain', 'voice', 'companion', 'persona', 'meet', 'done']);
});

it('has no egg and no hatch, and done stays done', () => {
  expect(walk({ streamer: true }).some((s) => ['egg', 'hatch', 'home', 'firstLook'].includes(s))).toBe(false);
  expect(nextStep('done')).toBe('done');
});

it('counts the seven asking steps, and not the logo or the streamer setup', () => {
  expect(progressOf('name')).toEqual({ index: 1, total: 7 });
  expect(progressOf('meet')).toEqual({ index: 7, total: 7 });
  expect(progressOf('intro')).toBeNull();
  expect(progressOf('streamerSetup')).toBeNull();
});
