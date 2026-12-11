import { ObsError, ObsReader, type ObsProblem } from './obsReader.js';
import { SceneBehaviourResolver, type ObsSceneSnapshot } from '../../avatar/sceneBehaviour.js';
import { isSceneName, MAX_SCENES, readObsSceneEnergies, readObsScenes } from '../../settings/obsScenes.js';
import type { ObsSceneSources, ObsSceneSourcesRefusal } from '@nakama/contracts/obs';
import { OverlayAddressBook, readSceneSources } from './sceneSources.js';

const RETRY_MS = 3000;
const MAX_RETRY_MS = 30000;
const HEARTBEAT_MS = 10000;
/** A source being dragged sends a transform event per frame: the list is read once this long after the last one. */
const SOURCES_SETTLE_MS = 150;
/** The live scene's item notifications that change what its list says. */
const ITEM_EVENTS = new Set(['SceneItemCreated', 'SceneItemRemoved', 'SceneItemListReindexed', 'SceneItemEnableStateChanged', 'SceneItemTransformChanged']);
interface Deps {
  connection: () => { url: string; password: string | null };
  mapping: () => unknown;
  /** The saved energy column, as the settings hold it; absent is no column. */
  energies?: () => unknown;
  publish: (snapshot: ObsSceneSnapshot) => void;
  logUnmapped: (scene: string) => void;
  enabled?: () => boolean;
  /**
   * This daemon's own address (`http://<host>:<port>`): a browser source showing one of its overlay pages is named
   * in the list as that overlay. Absent, no source is named.
   */
  overlayBase?: string;
  retryMs?: number; timeoutMs?: number; heartbeatMs?: number;
}
/** The two outputs OBS is asked about, and the notification that says each one started or stopped. */
const OUTPUTS = [
  { key: 'live', status: 'GetStreamStatus', changed: 'StreamStateChanged' },
  { key: 'recording', status: 'GetRecordStatus', changed: 'RecordStateChanged' },
] as const;

/** One connection, one retry/heartbeat timer, no dependency on chat, persona or speech. */
export class ObsScenes {
  private reader: ObsReader | null = null;
  private connecting: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private generation = 0;
  private revision = 0;
  private scene: string | null = null;
  private scenes: string[] = [];
  private connected = false;
  private live = false;
  private recording = false;
  private problem: ObsProblem | undefined;
  /** The last list read; shown only while it is the live scene's. */
  private sources: ObsSceneSources | undefined;
  private sourcesTimer: ReturnType<typeof setTimeout> | undefined;
  /** Each browser source's address, read once per input; cleared when OBS says it changed and at every new connection. */
  private readonly book: OverlayAddressBook | undefined;
  private retryMs: number;
  private lastPublished = '';
  private readonly resolver: SceneBehaviourResolver;
  constructor(private readonly deps: Deps) {
    this.resolver = new SceneBehaviourResolver(deps.logUnmapped);
    this.retryMs = deps.retryMs ?? RETRY_MS;
    this.book = deps.overlayBase ? new OverlayAddressBook(deps.overlayBase) : undefined;
  }

  snapshot(): ObsSceneSnapshot {
    const mapping = readObsScenes(this.deps.mapping());
    return { revision: this.revision, state: this.connected ? 'connected' : 'unknown', ...(this.problem ? { problem: this.problem } : {}), scene: this.scene, scenes: [...this.scenes], behaviour: this.resolver.resolve(this.scene, mapping), mapping,
      live: this.live, recording: this.recording, energies: readObsSceneEnergies(this.deps.energies?.()),
      ...(this.sources && this.sources.scene === this.scene ? { sources: this.sources } : {}) };
  }
  /**
   * Any scene's list, for the Studio's dropdown: the live scene's from the snapshot, another read once on the open
   * connection. Never throws: OBS not connected is its problem kind, a scene OBS does not list is 'unknown-scene'.
   */
  async sourcesOf(scene: string): Promise<ObsSceneSources | ObsSceneSourcesRefusal> {
    if (!this.connected || !this.reader) return { problem: this.problem ?? 'unreachable' };
    if (!this.scenes.includes(scene)) return { problem: 'unknown-scene' };
    if (this.sources && this.sources.scene === scene && scene === this.scene) return this.sources;
    try { return await readSceneSources(this.reader, scene, this.book); }
    catch (error) { return { problem: error instanceof ObsError ? error.kind : 'unknown-scene' }; }
  }
  refreshMapping(): void { this.emit(); }
  start(): void { if (this.running) return; this.running = true; void this.connect(); }
  stop(): void { this.running = false; this.reset(); }
  reconnect(): void { this.retryMs = this.deps.retryMs ?? RETRY_MS; this.reset(); if (this.running) void this.connect(); }
  private emit(): void {
    const { revision: _, ...state } = this.snapshot();
    const serialized = JSON.stringify(state);
    if (serialized === this.lastPublished) return;
    this.lastPublished = serialized;
    this.deps.publish({ ...state, revision: ++this.revision });
  }
  private reset(problem?: ObsProblem): void {
    ++this.generation;
    clearTimeout(this.timer); this.timer = undefined;
    clearTimeout(this.sourcesTimer); this.sourcesTimer = undefined; this.sources = undefined; this.book?.clear();
    this.connecting?.abort(); this.connecting = null;
    this.reader?.close(); this.reader = null;
    this.connected = false; this.live = false; this.recording = false;
    this.problem = problem; this.scene = null; this.scenes = []; this.emit();
  }
  private later(fn: () => void, ms: number): void {
    clearTimeout(this.timer); this.timer = setTimeout(fn, ms); this.timer.unref?.();
  }
  private failed(generation: number, error?: unknown): void {
    if (!this.running || generation !== this.generation) return;
    const problem = error instanceof ObsError ? error.kind : 'unreachable';
    this.reset(problem);
    if (problem === 'password-needed' || problem === 'password-wrong') return;
    this.later(() => void this.connect(), this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
  }
  private async connect(): Promise<void> {
    if (!this.running) return;
    if (this.deps.enabled && !this.deps.enabled()) return;
    const generation = ++this.generation;
    const valid = () => this.running && generation === this.generation;
    const controller = new AbortController(); this.connecting = controller;
    let sceneEvents = 0;
    let listEvents = 0;
    let listRead = 0;
    // A started-or-stopped notification that lands while its status read is out wins over the read's late answer.
    const outputEvents = { live: 0, recording: 0 };
    const readOutputs = (reader: ObsReader) => Promise.all(OUTPUTS.map(async ({ key, status }) => {
      const atRead = outputEvents[key];
      try {
        const result = await reader.request<{ outputActive?: unknown }>(status);
        if (valid() && atRead === outputEvents[key]) this[key] = result.outputActive === true;
      } catch (error) {
        // A lost or silent connection fails the whole read; an OBS that refuses the question leaves the answer off.
        if (error instanceof ObsError) this.failed(generation, error);
      }
    }));
    // The live scene's sources: one read at a time; a change during a read reads once more after it.
    let sourcesBusy = false, sourcesAgain = false;
    const readSources = async (reader: ObsReader): Promise<void> => {
      if (sourcesBusy) { sourcesAgain = true; return; }
      sourcesBusy = true;
      try {
        do {
          sourcesAgain = false;
          const scene = this.scene;
          if (!scene || !valid()) return;
          try {
            const list = await readSceneSources(reader, scene, this.book);
            if (!valid()) return;
            if (scene === this.scene) { this.sources = list; this.emit(); } else sourcesAgain = true;
          } catch (error) {
            if (!valid()) return;
            if (error instanceof ObsError) { this.failed(generation, error); return; }
            // OBS refused (a scene gone between the switch and the read): no list, the connection stays.
            if (scene === this.scene && this.sources) { this.sources = undefined; this.emit(); }
          }
        } while (sourcesAgain);
      } finally { sourcesBusy = false; }
    };
    const settleSources = (reader: ObsReader) => {
      if (this.sourcesTimer) return;
      this.sourcesTimer = setTimeout(() => { this.sourcesTimer = undefined; if (valid()) void readSources(reader); }, SOURCES_SETTLE_MS);
      this.sourcesTimer.unref?.();
    };
    const liveListShows = (name: string) => Boolean(this.sources && this.sources.scene === this.scene && this.sources.sources.some(s => s.name === name));
    const sourcesStale = () => Boolean(this.scene) && this.sources?.scene !== this.scene;
    const refreshList = async (reader: ObsReader) => {
      const ownRead = ++listRead, sceneAtRead = sceneEvents, listAtRead = listEvents;
      try {
        const result = await reader.request<{ currentProgramSceneName?: unknown; scenes?: unknown }>('GetSceneList');
        if (!valid() || ownRead !== listRead) return;
        if (!Array.isArray(result.scenes) || (sceneAtRead === sceneEvents && !isSceneName(result.currentProgramSceneName))) throw Error('unavailable');
        if (sceneAtRead === sceneEvents) this.scene = result.currentProgramSceneName as string;
        if (listAtRead === listEvents) this.scenes = sceneNames(result.scenes);
        this.connected = true; this.problem = undefined;
        this.retryMs = this.deps.retryMs ?? RETRY_MS;
        this.emit();
        if (sourcesStale()) void readSources(reader);
      } catch (error) { if (ownRead === listRead) this.failed(generation, error); }
    };
    try {
      const reader = await ObsReader.connect({ ...this.deps.connection(), timeoutMs: this.deps.timeoutMs, scenes: true, outputs: true, sceneItems: true, inputs: true, signal: controller.signal,
        onDisconnect: () => this.failed(generation),
        onEvent: (type, data) => {
          if (!valid() || !data || typeof data !== 'object') return;
          const event = data as Record<string, unknown>;
          if (type === 'CurrentProgramSceneChanged' && isSceneName(event.sceneName)) {
            ++sceneEvents; this.scene = event.sceneName; this.connected = true; this.problem = undefined; this.emit();
            if (this.reader && sourcesStale()) void readSources(this.reader);
          } else if (type === 'SceneListChanged' && Array.isArray(event.scenes)) {
            ++listEvents; this.scenes = sceneNames(event.scenes); this.emit();
          } else if (OUTPUTS.some(o => o.changed === type) && typeof event.outputActive === 'boolean') {
            const { key } = OUTPUTS.find(o => o.changed === type)!;
            ++outputEvents[key]; this[key] = event.outputActive; this.emit();
          } else if (ITEM_EVENTS.has(type)) {
            // Only the live scene's own items; a nested scene or a group's inside is not listed (no recursion in V1).
            if (this.reader && event.sceneName === this.scene) settleSources(this.reader);
          } else if (type === 'InputNameChanged') {
            // A rename sends no item event: read the live list again only when it shows the old name.
            if (typeof event.oldInputName === 'string') this.book?.forget(event.oldInputName);
            if (this.reader && typeof event.oldInputName === 'string' && liveListShows(event.oldInputName)) settleSources(this.reader);
          } else if (type === 'InputSettingsChanged' || type === 'InputRemoved') {
            // An address edited in OBS (or the input gone): its kept address is dropped, and the live list is read
            // again when it shows that input, so a source turned into or away from a Nakama overlay is named anew.
            if (typeof event.inputName !== 'string') return;
            this.book?.forget(event.inputName);
            if (this.book && this.reader && type === 'InputSettingsChanged' && liveListShows(event.inputName)) settleSources(this.reader);
          } else if (['SceneCreated', 'SceneRemoved', 'SceneNameChanged'].includes(type)) {
            // Keep the active behaviour while refreshing; newer reads/events win over late replies.
            if (this.reader) void refreshList(this.reader);
          }
        },
      });
      if (!valid()) { reader.close(); return; }
      this.connecting = null; this.reader = reader;
      await refreshList(reader);
      if (valid()) { await readOutputs(reader); if (valid()) this.emit(); }
      if (valid()) this.heartbeat(generation);
    } catch (error) { this.failed(generation, error); } // Only known problem kinds leave this service.
  }
  private heartbeat(generation: number): void {
    this.later(() => {
      if (generation !== this.generation || !this.reader) return;
      void this.reader.request('GetVersion').then(() => {
        if (generation === this.generation && this.running) this.heartbeat(generation);
      }, () => this.failed(generation));
    }, this.deps.heartbeatMs ?? HEARTBEAT_MS);
  }
}
function sceneNames(raw: unknown[]): string[] {
  return [...new Set(raw.map(v => v && typeof v === 'object' ? (v as Record<string, unknown>).sceneName : null).filter(isSceneName))].slice(0, MAX_SCENES);
}
