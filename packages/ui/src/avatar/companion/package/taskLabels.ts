/**
 * The Tasks set on a companion package. The clips use the same `set` label as an energy row
 * (`CLIP_SETS`); this file only groups those labels. A set word never refuses the manifest.
 * A task the engine will play has two or three variations of the right kind. Anything else is not a Tasks set.
 */
import {
  TASK_LOOPS, TASK_SETS, TASK_SHOTS, type TaskName,
} from '@nakama/contracts/avatar';
import type { ManifestClip } from '@nakama/contracts/companion';

const LOOP = new Set<string>(TASK_LOOPS);
const SHOT = new Set<string>(TASK_SHOTS);

export function isTaskShot(task: TaskName): boolean {
  return SHOT.has(task);
}

type TaskRow = { name: string; set?: string; loop?: boolean };

/** Two or three variations, and each one a loop or a one-shot as that task requires. Anything else is not a task the engine plays. */
export function taskPlayable(clips: readonly TaskRow[], task: TaskName): boolean {
  const rows = clips.filter((c) => c.set === task);
  if (rows.length < 2 || rows.length > 3) return false;
  const loop = LOOP.has(task);
  return rows.every((c) => c.loop === loop);
}

/** True when the package has at least one task the engine can play. A stray label is not a Tasks set. */
export function hasTaskSet(clips: readonly TaskRow[]): boolean {
  return TASK_SETS.some((task) => taskPlayable(clips, task));
}

/** Clip names filed under one playable task, in manifest order. Empty when that task is not playable. */
export function taskClips(clips: readonly TaskRow[], task: TaskName): string[] {
  if (!taskPlayable(clips, task)) return [];
  return clips.filter((c) => c.set === task).map((c) => c.name);
}

/**
 * The idle mix's draw (`v2/body.ts` idleStep): random, and never the clip that just played when another exists.
 */
export function pickTaskClip(names: readonly string[], last: string | null, rnd: () => number): string {
  if (names.length === 0) throw new Error('a task draw needs a clip');
  if (names.length === 1) return names[0]!;
  const i = Math.min(names.length - 1, Math.floor(rnd() * names.length));
  const n = names[i]!;
  if (n !== last) return n;
  const rest = names.filter((x) => x !== last);
  const j = Math.min(rest.length - 1, Math.floor(rnd() * rest.length));
  return rest[j]!;
}

/**
 * A Tasks label that cannot play: fewer or more than two or three variations, or a loop filed as a one-shot
 * (and the reverse). Empty when the package has no Tasks set, or every task it does name is well formed.
 * A task it does not name is absent, not an error: the command for that one is ignored.
 * One reason starts with the task's quoted name, so {@link taskWarningLines} can group a task onto one line.
 */
export function taskLabelReasons(clips: readonly ManifestClip[]): string[] {
  const reasons: string[] = [];
  for (const task of TASK_SETS) {
    const rows = clips.filter((c) => c.set === task);
    if (!rows.length) continue;
    if (rows.length < 2 || rows.length > 3) {
      const n = rows.length;
      reasons.push(`'${task}' has ${n} clip${n === 1 ? '' : 's'}; it needs 2 or 3`);
    }
    const loop = LOOP.has(task);
    for (const c of rows) {
      if (c.loop !== loop) reasons.push(`'${task}' clip '${c.name}' is a ${c.loop ? 'loop' : 'one-shot'}; ${task} is a ${loop ? 'loop' : 'one-shot'}`);
    }
  }
  return reasons;
}

/** One plain Settings line per task the engine will not play. Empty when nothing is named, or every named task can play. */
export function taskWarningLines(clips: readonly ManifestClip[]): string[] {
  const reasons = taskLabelReasons(clips);
  const lines: string[] = [];
  for (const task of TASK_SETS) {
    const parts = reasons.filter((r) => r.startsWith(`'${task}'`));
    if (parts.length) lines.push(`Tasks: ${parts.join('. ')}. The companion will skip it.`);
  }
  return lines;
}
