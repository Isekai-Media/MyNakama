/**
 * The streamer's marks on OBS sources (the Companion Studio's OBS environment): per scene, then per source name, an
 * obstacle or a perch. Both names are outside text: kept as data keys of null-prototype maps (a source called
 * `__proto__` is a plain key), never built into a path, a command or a prompt line. A broken or stale mark loads
 * harmlessly: what is not a mark is dropped, and a mark whose source is gone simply matches nothing.
 */
import { isSceneName } from '@nakama/contracts/obs';
import { MAX_MARKED_SCENES, MAX_MARKS_PER_SCENE, SOURCE_MARKS, type SourceMark, type SourceMarks, type StreamerSetupPatch } from '@nakama/contracts/settings';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isMark = (v: unknown): v is SourceMark => (SOURCE_MARKS as readonly unknown[]).includes(v);
const map = <T>(): Record<string, T> => Object.create(null) as Record<string, T>;

/** On-disk marks → the kept marks: valid names and marks only, at most the caps, empty scenes dropped. */
export function normalizeSourceMarks(raw: unknown): SourceMarks {
  const out = map<Record<string, SourceMark>>();
  if (!isObj(raw)) return out;
  let scenes = 0;
  for (const [scene, sources] of Object.entries(raw)) {
    if (scenes >= MAX_MARKED_SCENES) break;
    if (!isSceneName(scene) || !isObj(sources)) continue;
    const kept = map<SourceMark>();
    let n = 0;
    for (const [source, mark] of Object.entries(sources)) {
      if (n >= MAX_MARKS_PER_SCENE) break;
      if (isSceneName(source) && isMark(mark)) { kept[source] = mark; n++; }
    }
    if (n > 0) { out[scene] = kept; scenes++; }
  }
  return out;
}

function invalid(message: string): Error {
  return Object.assign(new Error(message), { statusCode: 400 });
}

/** The marks with one source's mark set (null clears it); the marks given are never changed. */
export function withSourceMark(current: SourceMarks | undefined, sent: StreamerSetupPatch['sourceMark']): SourceMarks {
  if (!isObj(sent) || !isSceneName(sent.scene) || !isSceneName(sent.source) || !(sent.mark === null || isMark(sent.mark))) {
    throw invalid(`sourceMark must be { scene, source, mark } with names of 1 to 512 characters and mark one of ${SOURCE_MARKS.join(', ')} or null`);
  }
  const next = normalizeSourceMarks(current);
  const scene = map<SourceMark>();
  Object.assign(scene, next[sent.scene] ?? {});
  if (sent.mark === null) delete scene[sent.source];
  else {
    if (!(sent.source in scene) && Object.keys(scene).length >= MAX_MARKS_PER_SCENE) throw invalid(`sourceMark: a scene keeps at most ${MAX_MARKS_PER_SCENE} marks`);
    scene[sent.source] = sent.mark;
  }
  if (Object.keys(scene).length > 0) {
    if (!(sent.scene in next) && Object.keys(next).length >= MAX_MARKED_SCENES) throw invalid(`sourceMark: at most ${MAX_MARKED_SCENES} scenes keep marks`);
    next[sent.scene] = scene;
  } else delete next[sent.scene];
  return next;
}
