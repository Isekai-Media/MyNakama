/** The keep-cue words: "remind me" is how the streamer asks for a timed note (a scratch run). */
import { expect, it } from 'vitest';
import { hasKeepCue, hasTimeCue } from './checks.js';

it('"remind" is a keep-cue word: "remind me at six to call mom" is kept, and a sentence with no cue still is not', () => {
  expect(hasKeepCue('remind me at six to call mom', 'remember')).toBe(true);
  expect(hasKeepCue('Remind me at six to call mom.', 'remember')).toBe(true);
  expect(hasKeepCue('at six I call mom', 'remember')).toBe(false);
});

// A live test's finding 6: "help me you know just jot this you know project idea down" kept nothing.
it('"jot", "write … down" and "save this" are keep cues; "save me a seat" and "jotted" are not', () => {
  expect(hasKeepCue('help me you know just jot this you know project idea down', 'remember')).toBe(true);
  expect(hasKeepCue('Jot this game idea down in a community games folder', 'remember')).toBe(true);
  expect(hasKeepCue('write this game idea down for me', 'remember')).toBe(true);
  expect(hasKeepCue('are you able to save that document', 'remember')).toBe(true);
  expect(hasKeepCue('save me a seat at the table', 'remember')).toBe(false);
  expect(hasKeepCue('the wizard jotted a rune', 'remember')).toBe(false);
});

// Review fix (must-fix): the added forms are keep REQUESTS, never ordinary or negated speech.
it('"save" is a cue only as a request, and a negated "jot" or "write … down" is no cue', () => {
  expect(hasKeepCue('I can save this run with a lucky critical hit', 'remember')).toBe(false);
  expect(hasKeepCue('we need to save it for the boss fight', 'remember')).toBe(false);
  expect(hasKeepCue('save this, the raid code is seven', 'remember')).toBe(true);
  expect(hasKeepCue('ok, save that idea for later', 'remember')).toBe(true);
  expect(hasKeepCue('can you save this raid plan', 'remember')).toBe(true);
  expect(hasKeepCue('please save it', 'remember')).toBe(true);
  expect(hasKeepCue('I want you to save this idea to the notebook', 'remember')).toBe(true);
  expect(hasKeepCue('we could save this plan in the community games folder', 'remember')).toBe(true);
  expect(hasKeepCue('do not jot this down, the raid code is seven', 'remember')).toBe(false);
  expect(hasKeepCue("don't jot that", 'remember')).toBe(false);
  expect(hasKeepCue('never write this down', 'remember')).toBe(false);
  expect(hasKeepCue('no need to write it down', 'remember')).toBe(false);
  expect(hasKeepCue("don't save this", 'remember')).toBe(false);
});

it('a spelled hour is a time cue only inside a time phrase: "my six cats" is not 18:00', () => {
  expect(hasTimeCue('remember my six cats', '18:00')).toBe(false);
  expect(hasTimeCue('remember I have one dog', '13:00')).toBe(false);
  expect(hasTimeCue('remind me at six to call mom', '18:00')).toBe(true);
  expect(hasTimeCue('remind me by six to call mom', '18:00')).toBe(true);
  expect(hasTimeCue('call mom around six', '18:00')).toBe(true);
});

it('an hour said as a word is a time cue: "at six" carries 18:00 and 06:00, "at seven" does not carry 18:00', () => {
  expect(hasTimeCue('remind me at six to stream the kingdom idea', '18:00')).toBe(true);
  expect(hasTimeCue('remind me at six to stream the kingdom idea', '06:00')).toBe(true);
  expect(hasTimeCue('remind me at twelve to eat', '12:00')).toBe(true);
  expect(hasTimeCue('remind me at seven to eat', '18:00')).toBe(false);
});
