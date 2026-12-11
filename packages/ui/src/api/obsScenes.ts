import { daemonHttpUrl, daemonWsUrl } from '../lib/daemon.ts';
import { isSceneBehaviour, isSceneName, MAX_SCENES, parseObsSceneEnergies, parseObsScenes, type ObsSceneEnergies, type ObsSceneMapping } from '@nakama/contracts/obs';
import { MAX_SCENE_SOURCES, type ObsSceneSnapshot, type ObsSceneSource, type ObsSceneSources, type ObsSceneSourcesRefusal } from '@nakama/contracts/obs';
export { OBS_SCENE_BEHAVIOURS } from '@nakama/contracts/obs';
export type { ObsSceneEnergies, ObsSceneSnapshot, ObsSceneMapping, ObsSceneSource, ObsSceneSources };

export const unknownObsScene = (): ObsSceneSnapshot => ({ revision: 0, state: 'unknown', scene: null, scenes: [], behaviour: 'default', mapping: {}, live: false, recording: false, energies: {} });
export function readObsSnapshot(raw: unknown): ObsSceneSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as ObsSceneSnapshot;
  if (!Number.isSafeInteger(s.revision) || s.revision < 0 || !['unknown', 'connected'].includes(s.state)
    || !(s.scene === null || isSceneName(s.scene)) || !Array.isArray(s.scenes) || s.scenes.length > MAX_SCENES
    || !s.scenes.every(isSceneName) || !isSceneBehaviour(s.behaviour)) return null;
  if (typeof s.live !== 'boolean' || typeof s.recording !== 'boolean') return null;
  // Not connected holds no scene, and is never live or recording.
  if (s.state === 'unknown' && (s.scene !== null || s.behaviour !== 'default' || s.live || s.recording)) return null;
  if (s.problem !== undefined && (s.state !== 'unknown' || !['unreachable', 'password-needed', 'password-wrong', 'not-obs'].includes(s.problem))) return null;
  try { return { ...s, mapping: parseObsScenes(s.mapping), energies: parseObsSceneEnergies(s.energies) }; } catch { return null; }
}
async function responseSnapshot(response: Response): Promise<ObsSceneSnapshot> {
  if (!response.ok) throw Error('OBS scene settings could not be saved or read.');
  const s = readObsSnapshot(await response.json());
  if (!s) throw Error('OBS scene state is unavailable.');
  return s;
}
export async function saveObsScenes(mapping: ObsSceneMapping): Promise<ObsSceneSnapshot> {
  return responseSnapshot(await fetch(daemonHttpUrl('/api/obs/scenes'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mapping) }));
}
/** The energy each scene sets, as one whole column; a scene left out sets none. */
export async function saveObsSceneEnergies(energies: ObsSceneEnergies): Promise<ObsSceneSnapshot> {
  return responseSnapshot(await fetch(daemonHttpUrl('/api/obs/scene-energies'), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(energies) }));
}
const RETRY_MS = 1500;
const READ_TIMEOUT_MS = 4000;
/** Subscribe first, then fetch. Revisions prevent an older HTTP response from undoing a newer event. */
export function watchObsScenes(onState: (state: ObsSceneSnapshot) => void): () => void {
  let url: string;
  try { url = daemonWsUrl('/ws?only=obs.scene'); } catch {
    // Standalone engine consumers have no daemon. App pages initialise it before mounting.
    onState(unknownObsScene());
    return () => undefined;
  }
  let disposed = false, generation = 0;
  let socket: WebSocket | undefined, retry: ReturnType<typeof setTimeout> | undefined;
  let abort: AbortController | undefined;
  let readTimer: ReturnType<typeof setTimeout> | undefined;
  const connect = () => {
    if (disposed) return;
    const own = ++generation;
    let revision = -1;
    const accept = (raw: unknown) => {
      if (disposed || own !== generation) return;
      const next = readObsSnapshot(raw);
      if (next && next.revision > revision) { revision = next.revision; onState(next); }
    };
    let ws: WebSocket;
    try { ws = new WebSocket(url); } catch {
      // An isolated renderer or an unavailable transport must still draw its companion.
      retry = setTimeout(connect, RETRY_MS);
      return;
    }
    socket = ws;
    ws.addEventListener('message', e => {
      if (disposed || own !== generation) return;
      let event: { type?: string; snapshot?: unknown };
      try { event = JSON.parse(String(e.data)); } catch { return; }
      if (event.type === 'obs.scene') accept(event.snapshot);
      // The daemon has installed the event subscription by the time its hello reaches us.
      if (event.type === 'hello') {
        abort?.abort(); clearTimeout(readTimer);
        const controller = new AbortController(); abort = controller;
        readTimer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
        void fetch(daemonHttpUrl('/api/obs/scene'), { signal: controller.signal }).then(responseSnapshot).then(accept).catch(() => {
          // Even a healthy /ws must retry an unavailable snapshot (old daemon or transient HTTP failure).
          if (!disposed && own === generation) ws.close();
        }).finally(() => { if (abort === controller) clearTimeout(readTimer); });
      }
    });
    ws.addEventListener('error', () => ws.close());
    ws.addEventListener('close', () => {
      if (disposed || own !== generation) return;
      ++generation; abort?.abort(); clearTimeout(readTimer);
      onState(unknownObsScene()); retry = setTimeout(connect, RETRY_MS);
    });
  };
  onState(unknownObsScene()); connect();
  return () => { disposed = true; ++generation; clearTimeout(retry); clearTimeout(readTimer); abort?.abort(); socket?.close(); };
}

const isRect = (r: unknown): r is ObsSceneSource['rect'] => !!r && typeof r === 'object'
  && (['x', 'y', 'w', 'h'] as const).every((k) => Number.isFinite((r as Record<string, unknown>)[k]));
/** A scene's source list as outside data (the snapshot's `sources`, or the route's answer); null when malformed. */
export function readSceneSources(raw: unknown): ObsSceneSources | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as ObsSceneSources;
  if (!isSceneName(s.scene) || !s.canvas || !(Number.isFinite(s.canvas.w) && s.canvas.w > 0 && Number.isFinite(s.canvas.h) && s.canvas.h > 0)) return null;
  if (!Array.isArray(s.sources) || s.sources.length > MAX_SCENE_SOURCES) return null;
  const ok = s.sources.every((i) => !!i && Number.isSafeInteger(i.id) && isSceneName(i.name) && isRect(i.rect) && typeof i.visible === 'boolean');
  return ok ? s : null;
}
/** Any scene's sources for the Studio's OBS list, or why not (`failed`: no answer the panel can read). */
type SceneSourcesAnswer = { ok: true; sources: ObsSceneSources } | { ok: false; problem: ObsSceneSourcesRefusal['problem'] | 'failed' };
const REFUSALS: readonly string[] = ['unreachable', 'password-needed', 'password-wrong', 'not-obs', 'unknown-scene'];
export async function getSceneSources(scene: string, signal?: AbortSignal): Promise<SceneSourcesAnswer> {
  try {
    const res = await fetch(daemonHttpUrl(`/api/obs/scene-sources?scene=${encodeURIComponent(scene)}`), { signal });
    const body: unknown = await res.json().catch(() => null);
    if (res.ok) {
      const sources = readSceneSources(body);
      return sources ? { ok: true, sources } : { ok: false, problem: 'failed' };
    }
    const problem = (body as { problem?: unknown } | null)?.problem;
    return typeof problem === 'string' && REFUSALS.includes(problem) ? { ok: false, problem: problem as ObsSceneSourcesRefusal['problem'] } : { ok: false, problem: 'failed' };
  } catch {
    return { ok: false, problem: 'failed' };
  }
}
