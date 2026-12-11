/**
 * A read-only look into OBS through its own WebSocket (obs-websocket 5): does a Browser Source show
 * Nakama's overlay, which scene is on, is OBS streaming or recording, and (on demand, stream/obs/sceneLook.ts) one
 * small screenshot of the program scene? It sends only the read requests below;
 * anything else throws before a byte leaves.
 * It never creates, renames, switches or changes anything in OBS, and never
 * logs the password (it is used only to answer OBS's challenge).
 */
import WebSocket from 'ws';
import { createHash, randomUUID } from 'node:crypto';
import { OVERLAY_PAGES } from '../../server/routes/overlays.js';
import type { ObsCheck, ObsOverlaySource, ObsProblem } from '@nakama/contracts/obs';
import { overlayAtPath, type OverlayId } from '@nakama/contracts/overlays';
export type { ObsCheck, ObsOverlaySource, ObsProblem } from '@nakama/contracts/obs';

export const OBS_READ_ONLY_REQUESTS = ['GetVersion', 'GetSceneList', 'GetInputList', 'GetInputSettings', 'GetStreamStatus', 'GetRecordStatus', 'GetSourceScreenshot', 'GetVideoSettings', 'GetSceneItemList'] as const;
type ObsReadRequest = (typeof OBS_READ_ONLY_REQUESTS)[number];

const DEFAULT_TIMEOUT_MS = 3000;
/** obs-websocket closes with this when the authentication is missing or wrong. */
const AUTH_FAILED_CLOSE = 4009;
const RPC_VERSION = 1;
const OP = { hello: 0, identify: 1, identified: 2, event: 5, request: 6, response: 7 } as const;
/** obs-websocket 5 EventSubscription::Scenes (read-only notifications). */
export const OBS_SCENES_SUBSCRIPTION = 1 << 2;
/** obs-websocket 5 EventSubscription::Inputs: an input created, removed or renamed (read-only notifications; the volume meters are a separate category, never asked). */
export const OBS_INPUTS_SUBSCRIPTION = 1 << 3;
/** obs-websocket 5 EventSubscription::Outputs: the stream and the recording starting and stopping (read-only notifications). */
export const OBS_OUTPUTS_SUBSCRIPTION = 1 << 6;
/** obs-websocket 5 EventSubscription::SceneItems: a scene's item added, removed, reordered, shown or hidden (read-only notifications). */
export const OBS_SCENE_ITEMS_SUBSCRIPTION = 1 << 7;
/** obs-websocket 5 EventSubscription::SceneItemTransformChanged, high volume and outside SceneItems: an item moved or resized. */
export const OBS_SCENE_ITEM_TRANSFORM_SUBSCRIPTION = 1 << 19;
interface ObsReaderOptions {
  url: string; password: string | null; timeoutMs?: number; signal?: AbortSignal;
  scenes?: boolean;
  /** Also be told when the stream or the recording starts or stops. */
  outputs?: boolean;
  /** Also be told when a scene's items are added, removed, reordered, shown, hidden, moved or resized. */
  sceneItems?: boolean;
  /** Also be told when an input is created, removed or renamed (events only; no request is added). */
  inputs?: boolean;
  onEvent?: (type: string, data: unknown) => void;
  onDisconnect?: () => void;
}
const BROWSER_SOURCE = 'browser_source';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
/** The notifications a connection asks OBS for: none unless its options name some. */
const subscriptions = (options: ObsReaderOptions): number => (options.scenes ? OBS_SCENES_SUBSCRIPTION : 0) | (options.outputs ? OBS_OUTPUTS_SUBSCRIPTION : 0)
  | (options.sceneItems ? OBS_SCENE_ITEMS_SUBSCRIPTION | OBS_SCENE_ITEM_TRANSFORM_SUBSCRIPTION : 0) | (options.inputs ? OBS_INPUTS_SUBSCRIPTION : 0);

export class ObsError extends Error {
  constructor(readonly kind: ObsProblem) {
    super(`OBS: ${kind}`);
  }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('base64');
/** obs-websocket 5's answer: base64(sha256(base64(sha256(password + salt)) + challenge)). */
const answer = (password: string, auth: { challenge: string; salt: string }) => sha256(sha256(password + auth.salt) + auth.challenge);

interface Pending {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class ObsReader {
  private readonly pending = new Map<string, Pending>();

  private constructor(private readonly ws: WebSocket, private readonly timeoutMs: number, private readonly options: ObsReaderOptions) {
    ws.on('message', (raw) => this.onMessage(raw));
    const disconnected = () => { this.failAll(new ObsError('unreachable')); options.onDisconnect?.(); };
    ws.on('close', disconnected);
    ws.on('error', disconnected);
  }

  /** Connect and identify (answering the password challenge when OBS asks); rejects with a plain kind. */
  static connect(options: ObsReaderOptions): Promise<ObsReader> {
    const { url, password, timeoutMs = DEFAULT_TIMEOUT_MS, signal } = options;
    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(new ObsError('unreachable')); return; }
      let ws: WebSocket;
      try {
        // 3 MiB: the Look's picture may be up to 1.5 MiB of JPEG (sceneLook.ts), sent as base64.
        ws = new WebSocket(url, { maxPayload: 3 * 1024 * 1024 });
      } catch {
        reject(new ObsError('unreachable'));
        return;
      }
      let settled = false;
      let answered = false;
      const fail = (kind: ObsProblem) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        ws.removeAllListeners();
        ws.on('error', () => undefined);
        ws.terminate();
        reject(new ObsError(kind));
      };
      const timer = setTimeout(() => fail('unreachable'), timeoutMs);
      const abort = () => fail('unreachable');
      signal?.addEventListener('abort', abort, { once: true });
      ws.on('error', () => fail('unreachable'));
      ws.on('close', (code) => fail(code === AUTH_FAILED_CLOSE ? (answered ? 'password-wrong' : 'password-needed') : 'unreachable'));
      ws.on('message', (raw) => {
        let msg: { op?: number; d?: { authentication?: { challenge: string; salt: string } } };
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return fail('not-obs');
        }
        if (!msg || typeof msg !== 'object') return fail('not-obs');
        if (msg.op === OP.hello) {
          const auth = msg.d?.authentication;
          if (auth && !password) return fail('password-needed');
          answered = Boolean(auth);
          ws.send(JSON.stringify({ op: OP.identify, d: { rpcVersion: RPC_VERSION, eventSubscriptions: subscriptions(options), ...(auth && password ? { authentication: answer(password, auth) } : {}) } }));
          return;
        }
        if (msg.op === OP.identified) {
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          ws.removeAllListeners();
          resolve(new ObsReader(ws, timeoutMs, options));
          return;
        }
        fail('not-obs');
      });
    });
  }

  /** One read request. Anything not on the read-only list is refused before it is sent. */
  request<T>(requestType: ObsReadRequest, requestData?: Record<string, unknown>): Promise<T> {
    if (!(OBS_READ_ONLY_REQUESTS as readonly string[]).includes(requestType)) {
      return Promise.reject(new Error(`OBS is read-only here: ${String(requestType)} is never sent`));
    }
    if (this.ws.readyState !== WebSocket.OPEN) return Promise.reject(new ObsError('unreachable'));
    const requestId = randomUUID();
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new ObsError('unreachable'));
      }, this.timeoutMs);
      this.pending.set(requestId, { resolve: resolve as (d: unknown) => void, reject, timer });
      this.ws.send(JSON.stringify({ op: OP.request, d: { requestType, requestId, ...(requestData ? { requestData } : {}) } }));
    });
  }

  close(): void {
    this.failAll(new ObsError('unreachable'));
    this.ws.removeAllListeners();
    this.ws.on('error', () => undefined);
    this.ws.terminate();
  }

  private onMessage(raw: WebSocket.RawData): void {
    let msg: { op?: number; d?: { requestId?: string; requestStatus?: { result?: boolean }; responseData?: unknown; eventType?: string; eventData?: unknown } };
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    if (msg.op === OP.event && subscriptions(this.options) && typeof msg.d?.eventType === 'string') {
      this.options.onEvent?.(msg.d.eventType, msg.d.eventData);
      return;
    }
    if (msg.op !== OP.response || !msg.d?.requestId) return;
    const p = this.pending.get(msg.d.requestId);
    if (!p) return;
    this.pending.delete(msg.d.requestId);
    clearTimeout(p.timer);
    if (msg.d.requestStatus?.result) p.resolve(msg.d.responseData ?? {});
    else p.reject(new Error('OBS refused the request'));
  }

  private failAll(err: Error): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
      this.pending.delete(id);
    }
  }
}

/** Does this Browser Source URL show our overlay page on this daemon (any query)? */
export function isOurOverlay(sourceUrl: unknown, overlayUrl: string): boolean {
  if (typeof sourceUrl !== 'string') return false;
  try {
    const a = new URL(sourceUrl);
    const b = new URL(overlayUrl);
    const path = (u: URL) => u.pathname.replace(/\/+$/, '');
    return a.protocol === b.protocol && LOOPBACK.has(a.hostname) && LOOPBACK.has(b.hostname) && a.port === b.port && path(a) === path(b);
  } catch {
    return false;
  }
}

/**
 * Which of Nakama's overlays this Browser Source URL shows on this daemon (`daemonBase`, e.g. `http://127.0.0.1:3737`):
 * the same protocol and port, a loopback host, no credentials, and an overlay's exact path (the query is ignored).
 * The desk and every other page are none. The URL is outside text: it is matched here and never kept or shown.
 */
export function overlayOfSource(sourceUrl: unknown, daemonBase: string): OverlayId | undefined {
  if (typeof sourceUrl !== 'string') return undefined;
  try {
    const a = new URL(sourceUrl);
    const b = new URL(daemonBase);
    if (a.protocol !== b.protocol || !LOOPBACK.has(a.hostname) || !LOOPBACK.has(b.hostname) || a.port !== b.port) return undefined;
    if (a.username || a.password) return undefined;
    return overlayAtPath(a.pathname);
  } catch {
    return undefined;
  }
}

/** Only local Nakama overlay URLs are probed; never follow an OBS-supplied redirect or send credentials. */
function localOverlayUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && LOOPBACK.has(url.hostname) && !url.username && !url.password
      && OVERLAY_PAGES.includes(url.pathname.replace(/\/$/, ''));
  } catch { return false; }
}

async function overlayAnswers(url: string, timeoutMs: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { return (await fetch(url, { method: 'HEAD', redirect: 'error', signal: controller.signal })).ok; }
  catch { return false; }
  finally { clearTimeout(timer); }
}

/** Look (only look) for Browser Sources showing our overlay. Never throws. */
export async function checkObs(opts: { url: string; password: string | null; overlayUrl: string; timeoutMs?: number }): Promise<ObsCheck> {
  let reader: ObsReader;
  try {
    reader = await ObsReader.connect(opts);
  } catch (err) {
    return { state: err instanceof ObsError ? err.kind : 'unreachable' };
  }
  try {
    const { inputs } = await reader.request<{ inputs?: Array<{ inputName?: string }> }>('GetInputList', { inputKind: BROWSER_SOURCE });
    const sources: string[] = [];
    const overlaySources: ObsOverlaySource[] = [];
    let inputReadFailed = false;
    const answers = new Map<string, Promise<boolean>>();
    for (const input of inputs ?? []) {
      if (!input.inputName) continue;
      const settings = await reader
        .request<{ inputSettings?: { url?: unknown } }>('GetInputSettings', { inputName: input.inputName })
        .catch(() => { inputReadFailed = true; return null; });
      if (isOurOverlay(settings?.inputSettings?.url, opts.overlayUrl)) sources.push(input.inputName);
      const url = settings?.inputSettings?.url;
      if (localOverlayUrl(url)) {
        if (!answers.has(url)) answers.set(url, overlayAnswers(url, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS));
        overlaySources.push({ name: input.inputName, url, answers: null });
      }
    }
    await Promise.all(overlaySources.map(async source => { source.answers = await answers.get(source.url)!; }));
    const facts = inputReadFailed ? {} : { overlaySources };
    return sources.length ? { state: 'found', sources, ...facts } : { state: 'missing', ...facts };
  } catch {
    return { state: 'unreachable' };
  } finally {
    reader.close();
  }
}
