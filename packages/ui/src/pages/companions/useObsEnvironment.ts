import { useEffect, useState } from 'react';
import { getSceneSources, watchObsScenes, type ObsSceneSnapshot } from '../../api/obsScenes.ts';
import type { SourceMark, SourceMarks } from '@nakama/contracts/settings';
import type { ObsSourcesView } from './ObsSources.tsx';
import { sceneMarks } from './obsEnvironment.ts';

type List = Extract<ObsSourcesView, { kind: 'on' }>['list'];

/**
 * The Studio's OBS environment, live (slice B): the OBS scenes from the obs.scene feed, the live one preselected, and the
 * chosen scene's sources: the live scene's from the feed itself (it follows moves and switches), any other scene's
 * read once from `GET /api/obs/scene-sources`. A mark is saved through the streamer setup (`save`), the one writer.
 * Inactive (another world chosen): nothing is watched.
 */
export function useObsEnvironment(active: boolean, marks: SourceMarks | undefined, save: (sourceMark: { scene: string; source: string; mark: SourceMark | null }) => void) {
  const [snapshot, setSnapshot] = useState<ObsSceneSnapshot | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [other, setOther] = useState<{ scene: string; list: List } | null>(null);
  useEffect(() => (active ? watchObsScenes(setSnapshot) : undefined), [active]);

  const connected = snapshot?.state === 'connected';
  const live = connected ? snapshot.scene : null;
  const scenes = connected ? snapshot.scenes : [];
  // The streamer's pick while OBS still lists it; else the live scene.
  const scene = picked && scenes.includes(picked) ? picked : (live ?? scenes[0] ?? null);
  const needsRead = connected && scene !== null && scene !== live;
  useEffect(() => {
    if (!needsRead || !scene) return;
    const controller = new AbortController();
    setOther({ scene, list: { state: 'loading' } });
    void getSceneSources(scene, controller.signal).then((answer) => {
      if (controller.signal.aborted) return;
      setOther({ scene, list: answer.ok ? { state: 'ready', sources: answer.sources.sources } : { state: 'error', problem: answer.problem } });
    });
    return () => controller.abort();
  }, [needsRead, scene]);

  let view: ObsSourcesView;
  if (!active || !connected || scene === null) view = { kind: 'off', problem: snapshot?.problem ?? null };
  else {
    const liveList = snapshot.sources?.scene === scene ? snapshot.sources : null;
    const list: List = scene === live
      ? (liveList ? { state: 'ready', sources: liveList.sources } : { state: 'loading' })
      : (other?.scene === scene ? other.list : { state: 'loading' });
    view = { kind: 'on', scenes, live, scene, list, marks: sceneMarks(marks, scene) };
  }
  return {
    view,
    /** OBS answers: the list replaces the hand-drawn face-cam frame. */
    reachable: view.kind === 'on',
    onScene: (next: string) => setPicked(next),
    onMark: (source: string, mark: SourceMark | null) => { if (scene) save({ scene, source, mark }); },
  };
}
