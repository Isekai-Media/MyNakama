import type { ObsProblem, ObsSceneSource, ObsSceneSourcesRefusal } from '@nakama/contracts/obs';
import type { SourceMark } from '@nakama/contracts/settings';
import { nextMark, obsProblemLine } from './obsEnvironment.ts';

const SELECT = 'px-2.5 py-1.5 rounded-lg bg-surface-raised border border-line text-ink text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70';
const LABEL = 'text-[10px] font-semibold text-ink-muted uppercase tracking-wider';
const MARK_BUTTON = 'px-2 py-0.5 rounded-md border text-[11px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70';

/** What the OBS list shows: OBS not there (and why), or its scenes and the chosen scene's sources with their marks. */
export type ObsSourcesView =
  | { kind: 'off'; problem: ObsProblem | null }
  | {
      kind: 'on';
      scenes: string[];
      /** The scene OBS shows now. */
      live: string | null;
      /** The scene whose sources are listed (the live one until the streamer picks another). */
      scene: string;
      list: { state: 'loading' } | { state: 'error'; problem: ObsSceneSourcesRefusal['problem'] | 'failed' } | { state: 'ready'; sources: ObsSceneSource[] };
      /** The chosen scene's marks, by source name. */
      marks: Record<string, SourceMark>;
    };

export interface ObsSourcesProps {
  view: ObsSourcesView;
  onScene: (scene: string) => void;
  onMark: (source: string, mark: SourceMark | null) => void;
}

const MARKS: ReadonlyArray<{ mark: SourceMark; label: string; text: string; title: string }> = [
  { mark: 'obstacle', label: 'Obstacle', text: 'X', title: 'An obstacle: your companion goes around it, never over it.' },
  { mark: 'perch', label: 'Perch', text: 'Perch', title: 'A perch: your companion can sit on top of it.' },
];

function listLine(list: Exclude<ObsSourcesView, { kind: 'off' }>['list']): string | null {
  if (list.state === 'loading') return 'Reading this scene from OBS…';
  if (list.state === 'error') return list.problem === 'unknown-scene' ? 'OBS no longer has this scene.' : obsProblemLine(list.problem === 'failed' ? 'unreachable' : list.problem);
  return list.sources.length === 0 ? 'This scene has no sources to mark.' : null;
}

/**
 * The OBS environment's list (2026-11-16: "whatever scene is shown it would show the cam and the other little
 * elements on the scene, so the user can decide if they want to cross it off with an X"): the OBS scenes, then each
 * source of the chosen one with an X (obstacle) and a perch, at most one mark each. Source names are shown as text only.
 * OBS not reachable: one plain line, and the hand-drawn face-cam frame stands in.
 */
export function ObsSources({ view, onScene, onMark }: ObsSourcesProps) {
  if (view.kind === 'off') {
    return (
      <p role="status" className="basis-full text-xs text-ink-muted">
        {obsProblemLine(view.problem)} Until then, the face-cam frame below stands in for your OBS layout.
      </p>
    );
  }
  const line = listLine(view.list);
  return (
    <div data-group="obs-sources" className="basis-full flex flex-col gap-2 min-w-0">
      <label className="flex items-center gap-2">
        <span className={LABEL}>OBS scene</span>
        <select aria-label="OBS scene" value={view.scene} onChange={(e) => onScene(e.target.value)} className={SELECT}>
          {view.scenes.map((scene) => (
            <option key={scene} value={scene}>{scene === view.live ? `${scene} (live now)` : scene}</option>
          ))}
        </select>
      </label>
      {line !== null && <p className="text-xs text-ink-muted">{line}</p>}
      {view.list.state === 'ready' && view.list.sources.length > 0 && (
        <ul aria-label="OBS sources" className="flex flex-col gap-1 max-h-40 overflow-y-auto pr-1">
          {view.list.sources.map((source) => {
            const current = view.marks[source.name];
            return (
              <li key={source.id} className="flex items-center gap-2 min-w-0 text-xs">
                <span className={`truncate ${source.visible ? 'text-ink' : 'text-ink-muted'}`} title={source.name}>{source.name}</span>
                {!source.visible && <span className="text-[10px] text-ink-muted">hidden in OBS</span>}
                <span className="ml-auto flex items-center gap-1 shrink-0">
                  {MARKS.map((m) => {
                    const on = current === m.mark;
                    return (
                      <button
                        key={m.mark}
                        type="button"
                        aria-label={`${m.label}: ${source.name}`}
                        aria-pressed={on}
                        title={m.title}
                        onClick={() => onMark(source.name, nextMark(current, m.mark))}
                        className={`${MARK_BUTTON} ${on ? 'bg-accent border-accent text-white' : 'bg-surface-raised border-line text-ink hover:bg-line'}`}
                      >
                        {m.text}
                      </button>
                    );
                  })}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
