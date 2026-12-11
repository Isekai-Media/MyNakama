/**
 * The Companion Studio's loading pipeline (2026-10-29: "load it in stages for the app first then the model, then
 * the animations… once its done, it unlocks the studio"). Pure: the stages are derived from real events only, never a
 * timer.
 *
 * - **app:** the studio's own data (the companions, the chosen one's detail, the settings that make the preview link).
 * - **model, animations, stage:** the preview's engine reports them over the bridge (contract L1). The stage is the
 *   world on stage and the first frame drawn, so when it is done the preview is already playing.
 *
 * An engine build without the emitter says so in its `ready` (`can.load` false). Its three stages then read "not
 * reported", and the studio unlocks on the preview page's own readiness. A failure is named, with what a retry reloads.
 *
 * No companion installed (NAK-LOAD-001, 2026-11-02): the preview has nothing to load and will never report, so the
 * model stage fails at once by name, from the daemon's own list of packages without their model. A stage that stays
 * silent past its budget fails too (`stageBudget.ts`); neither is ever an endless spinner.
 *
 * Every companion loads the same way (port S8, Part B): its model and clips are reported by the engine that draws
 * it. A load that fails keeps the studio locked, and the overlay then
 * offers the other installed companions (`companionSwitch.ts` `wayOut`), so the choice can always be changed back.
 */
import type { PreviewLoadReport, PreviewLoadStage } from '../../lib/previewBridge.ts';

const LOAD_STAGES = ['app', 'model', 'animations', 'stage'] as const;
export type LoadStageId = (typeof LOAD_STAGES)[number];
type StageStatus = 'waiting' | 'loading' | 'done' | 'failed' | 'unreported';

const LABELS: Readonly<Record<LoadStageId, { label: string; what: string }>> = {
  app: { label: 'The app', what: 'settings and your companions' },
  model: { label: 'The model', what: 'mesh, materials and eyes' },
  animations: { label: 'The animations', what: 'clips and the chain' },
  stage: { label: 'The stage', what: 'the world and the first frame' },
};

export interface StageView {
  id: LoadStageId;
  label: string;
  what: string;
  status: StageStatus;
  /** Real progress in words ("11.8 of 71.4 MB", "18 of 42 clips"), or null. */
  detail: string | null;
  /** 0–1 when a total is known, else null. */
  fraction: number | null;
  /** The reason, safe to show and to log (`safeReason`), when failed. */
  error: string | null;
}

export interface PipelineInput {
  /** Whether the stage preview runs (stagePreview.ts: the OBS module is running); a desk or an off-air streamer loads the app only. */
  streamer: boolean;
  app: { done: boolean; error: string | null };
  preview: {
    /** The preview page answered `ready`. */
    ready: boolean;
    /** Its engine reports its load (`can.load`). */
    canLoad: boolean;
    /** The latest report per stage. */
    loads: Partial<Record<PreviewLoadStage, PreviewLoadReport>>;
  };
  /** The installed companions and the names of the packages missing their model; omitted while not yet read. */
  companions?: { installed: number; missing: readonly string[] };
}

export type RetryTarget = 'app' | 'preview';

export interface Pipeline {
  stages: StageView[];
  /** Every stage done (or not reported by this engine build) and none failed: the studio unlocks. */
  done: boolean;
  failed: StageView | null;
  /** What a Retry reloads for the failed stage: the studio's data, or the preview. */
  retry: RetryTarget | null;
}

const MB = 1024 * 1024;
const NO_REASON = 'it failed without a reason';
const MAX_REASON = 160;
const HIDDEN = '[hidden]';

const mb = (n: number): string => (n / MB).toFixed(1);

function progressWords(r: PreviewLoadReport): { detail: string | null; fraction: number | null } {
  if (r.loaded === undefined) return { detail: null, fraction: null };
  const fraction = r.total && r.total > 0 ? Math.min(1, r.loaded / r.total) : null;
  if (r.unit === 'bytes') return { detail: r.total ? `${mb(r.loaded)} of ${mb(r.total)} MB` : `${mb(r.loaded)} MB`, fraction };
  if (r.unit === 'clips') return { detail: r.total ? `${r.loaded} of ${r.total} clips` : `${r.loaded} clips`, fraction };
  return { detail: null, fraction };
}

/**
 * A failure reason that is safe on screen and in a log (2026-10-29: logs readable, never critical
 * infrastructure or tokens): a link or a file path becomes its file name, a token, key, password or bearer value
 * becomes [hidden], and the text is one short line.
 */
export function safeReason(raw: string): string {
  let s = raw.replace(/\s+/g, ' ');
  // Secrets first, while their names still sit beside them.
  s = s.replace(/\b(bearer)\s+[^\s,;]+/gi, `$1 ${HIDDEN}`);
  s = s.replace(/\b(token|access_token|api[_-]?key|apikey|key|secret|password|passwd|pwd|auth|authorization|sig|signature)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s&,;]+)/gi, `$1$2${HIDDEN}`);
  // A link: only its last path segment survives (no scheme, host, port or query).
  s = s.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s]+/gi, (url) => url.split(/[?#]/)[0]!.split('/').filter(Boolean).pop() ?? 'a link');
  // A Windows or POSIX absolute path: its file name.
  s = s.replace(/(^|\s)((?:[a-z]:)?[\\/][^\s]+)/gi, (_m, lead: string, path: string) => lead + (path.split(/[\\/]/).filter(Boolean).pop() ?? 'a file'));
  s = s.trim();
  if (!s) return NO_REASON;
  return s.length > MAX_REASON ? `${s.slice(0, MAX_REASON - 1)}…` : s;
}

function appStage(app: PipelineInput['app']): Pick<StageView, 'status' | 'error'> {
  if (app.error) return { status: 'failed', error: safeReason(app.error) };
  return { status: app.done ? 'done' : 'loading', error: null };
}

function previewStage(p: PipelineInput['preview'], id: PreviewLoadStage): Pick<StageView, 'status' | 'detail' | 'fraction' | 'error'> {
  const r = p.loads[id];
  if (r?.state === 'failed') return { status: 'failed', detail: null, fraction: null, error: safeReason(r.error ?? '') };
  if (r?.state === 'done') return { status: 'done', detail: null, fraction: 1, error: null };
  if (p.ready && !p.canLoad) return { status: 'unreported', detail: 'not reported by this engine build', fraction: null, error: null };
  return { status: r ? 'loading' : 'waiting', ...progressWords(r ?? { stage: id, state: 'progress' }), error: null };
}

const complete = (s: StageStatus): boolean => s === 'done' || s === 'unreported';

const NO_COMPANION = 'No companion is installed';

/** Why there is nothing to draw, naming each package whose model file is missing (its own name; never a species word). */
function noCompanionReason(missing: readonly string[]): string {
  if (missing.length === 0) return NO_COMPANION;
  if (missing.length === 1) return `${NO_COMPANION}: the model file of ${missing[0]} is missing`;
  return `${NO_COMPANION}: the model files of ${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]} are missing`;
}

/** The streamer's studio has read its companions and there are none: the preview can never load one. */
const nothingToDraw = (input: PipelineInput): boolean =>
  input.streamer && input.app.done && !input.app.error && input.companions !== undefined && input.companions.installed === 0;

/** What a Retry reloads for a failure: a missing companion is fixed by reading the companions again, not the preview. */
export const retryFor = (stage: LoadStageId, noCompanion = false): RetryTarget => (stage === 'app' || noCompanion ? 'app' : 'preview');

export function loadPipeline(input: PipelineInput): Pipeline {
  const ids: LoadStageId[] = input.streamer ? [...LOAD_STAGES] : ['app'];
  const stages: StageView[] = ids.map((id) => {
    const base = { id, ...LABELS[id], detail: null, fraction: null, error: null };
    if (id === 'app') return { ...base, ...appStage(input.app) };
    return { ...base, ...previewStage(input.preview, id) };
  });
  const empty = nothingToDraw(input);
  if (empty) {
    const model = stages.find((s) => s.id === 'model');
    if (model) Object.assign(model, { status: 'failed', detail: null, fraction: null, error: safeReason(noCompanionReason(input.companions?.missing ?? [])) });
  }
  // The first stage not yet complete is the one under way, even before its first report.
  const current = stages.find((s) => !complete(s.status));
  if (current && current.status === 'waiting') current.status = 'loading';
  const failed = stages.find((s) => s.status === 'failed') ?? null;
  return {
    stages,
    done: !failed && stages.every((s) => complete(s.status)),
    failed,
    retry: failed ? retryFor(failed.id, empty && failed.id === 'model') : null,
  };
}

/** The one log line per open: the time from opening the studio to its unlock, and each stage from the open (ms). */
export function firstInteractionLine(unlockMs: number, stageMs: Partial<Record<LoadStageId, number>>): string {
  const parts = LOAD_STAGES.filter((id) => stageMs[id] !== undefined).map((id) => `${id} ${Math.round(stageMs[id]!)}`);
  return [`[studio] ready to use in ${Math.round(unlockMs)} ms`, ...parts].join(' · ');
}
