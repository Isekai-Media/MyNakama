/**
 * The Companion Studio's OBS environment, pure parts (slice B): one mark per
 * source, and OBS's problems in plain words. The worlds offered and their names are the one list in
 * `lib/streamerSetup.ts` (`stageChoices`, `stageChoiceLabel`), shared with onboarding and Settings.
 */
import type { ObsProblem } from '@nakama/contracts/obs';
import { OBS_ENVIRONMENT_WORLD, type SourceMark, type SourceMarks } from '@nakama/contracts/settings';

export const isObsWorld = (world: string | null | undefined): boolean => world === OBS_ENVIRONMENT_WORLD;

/** At most one mark per source: the clicked mark, or none when it was already set. */
export function nextMark(current: SourceMark | undefined, clicked: SourceMark): SourceMark | null {
  return current === clicked ? null : clicked;
}

/** One scene's marks, looked up by name as a plain key (never an inherited property). */
export function sceneMarks(marks: SourceMarks | undefined, scene: string | null): Record<string, SourceMark> {
  if (!marks || !scene || !Object.prototype.hasOwnProperty.call(marks, scene)) return {};
  return marks[scene] ?? {};
}

/** Why the OBS list is not there, in plain words (null: still connecting). */
export function obsProblemLine(problem: ObsProblem | null): string {
  switch (problem) {
    case 'password-needed': return 'OBS asks for its WebSocket password. Add it in Settings, Streamer.';
    case 'password-wrong': return "OBS did not accept the saved WebSocket password. Check it in Settings, Streamer.";
    case 'not-obs': return 'Something other than OBS answered on the WebSocket port. Check the port in Settings, Streamer.';
    case 'unreachable': return "Nakama can't reach OBS. Is OBS open with its WebSocket server on?";
    default: return 'Looking for OBS…';
  }
}
