/**
 * The stage hand-off of the OBS environment (slice B; the type frozen
 * in `@nakama/contracts/settings`): for the LIVE OBS scene, its visible sources that the streamer marked an
 * obstacle or a perch, rect in OBS canvas pixels. Built from the obs.scene snapshot's `sources` and the saved marks; the
 * engine maps the OBS canvas onto its picture. Names are outside text: lookup keys and data only.
 */
import type { ObsSceneSnapshot } from '@nakama/contracts/obs';
import { SOURCE_MARKS, type SourceMark, type SourceMarks, type StageMarkedSources } from '@nakama/contracts/settings';
import { readSceneSources } from '../api/obsScenes.ts';

const NO_CANVAS = { w: 0, h: 0 } as const;
const own = <T>(o: Record<string, T> | undefined, key: string): T | undefined =>
  o && Object.prototype.hasOwnProperty.call(o, key) ? o[key] : undefined;
const isMark = (v: unknown): v is SourceMark => (SOURCE_MARKS as readonly unknown[]).includes(v);

/** The hand-off for the live scene; an empty `marked` when OBS is unreachable, not yet read, or nothing is marked. */
export function stageMarkedSources(snapshot: Pick<ObsSceneSnapshot, 'state' | 'scene' | 'sources'> | null, marks: SourceMarks | undefined): StageMarkedSources {
  const scene = snapshot?.state === 'connected' ? (snapshot.scene ?? '') : '';
  const list = snapshot?.state === 'connected' ? readSceneSources(snapshot.sources) : null;
  if (!scene || !list || list.scene !== scene) return { scene, canvas: { ...NO_CANVAS }, marked: [] };
  const sceneMarks = own(marks, scene);
  const marked: StageMarkedSources['marked'] = [];
  for (const s of list.sources) {
    const mark = own(sceneMarks, s.name);
    if (!s.visible || !isMark(mark) || !(s.rect.w > 0 && s.rect.h > 0)) continue;
    marked.push({ name: s.name, mark, rect: { x: s.rect.x, y: s.rect.y, w: s.rect.w, h: s.rect.h } });
  }
  return { scene, canvas: { w: list.canvas.w, h: list.canvas.h }, marked };
}

/** The stage hook the hand-off reaches (the engine's `useAvatarStage`, slice C); a build without it is skipped. */
export interface MarkedSourcesStage {
  setMarkedSources?: (marked: StageMarkedSources) => void;
}

/**
 * Tell the stage the hand-off when it changed since `last` (the key of what it was last told); returns the new key, or
 * null when nothing was told (not ready, or no hook), so the next ready stage is told again.
 */
export function deliverMarked(
  stage: MarkedSourcesStage,
  last: string | null,
  snapshot: Pick<ObsSceneSnapshot, 'state' | 'scene' | 'sources'> | null,
  marks: SourceMarks | undefined,
  ready: boolean,
): string | null {
  if (!ready || !stage.setMarkedSources) return null;
  const next = stageMarkedSources(snapshot, marks);
  const key = JSON.stringify(next);
  if (key !== last) stage.setMarkedSources(next);
  return key;
}
