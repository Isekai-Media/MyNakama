import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { PUBLISHER_HOSTS, type PinnedFile } from './manifest.js';

/** A download that failed one plain way; the installer words it for the screen, the log keeps the detail. */
export class DownloadFault extends Error {
  constructor(message: string, readonly kind: 'network' | 'checksum' | 'size' | 'host' | 'disk') { super(message); this.name = 'DownloadFault'; }
}
/**
 * One hop of a request: it must NOT follow redirects itself. `downloadPinned` follows them, one hop at a time, and
 * refuses any hop that is not https before it is sent.
 */
export type Fetcher = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;
/** The real transport: Node's fetch with `redirect: 'manual'`, so a 3xx comes back to us instead of being followed. */
export const publisherFetch: Fetcher = (url, init) => fetch(url, { ...init, redirect: 'manual' });
/** How many redirects one file may take (Hugging Face sends one, to its CDN). */
export const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * Send the request, following each redirect only to an https address. A redirect to anything else is a plain
 * `network` fault, raised before that address is ever asked; the pinned size and sha256 still decide the file.
 */
async function requestFollowingHttps(fetcher: Fetcher, start: URL, init: Parameters<Fetcher>[1]): Promise<Response> {
  let target = start;
  for (let hop = 0; ; hop++) {
    let response: Response;
    try {
      response = await fetcher(target.href, init);
    } catch (error) {
      throw new DownloadFault(`could not reach ${target.hostname}: ${error instanceof Error ? error.message : String(error)}`, 'network');
    }
    if (!REDIRECTS.has(response.status)) return response;
    await response.body?.cancel().catch(() => undefined);
    const location = response.headers.get('location');
    if (!location) throw new DownloadFault(`${target.hostname} answered ${response.status} with no address`, 'network');
    let next: URL;
    try { next = new URL(location, target); } catch { throw new DownloadFault(`${target.hostname} redirected to an unreadable address`, 'network'); }
    if (next.protocol !== 'https:') throw new DownloadFault(`${target.hostname} redirected to a non-https address (${next.protocol}//${next.hostname}); refused`, 'network');
    if (hop + 1 > MAX_REDIRECTS) throw new DownloadFault(`${start.hostname} redirected more than ${MAX_REDIRECTS} times`, 'network');
    target = next;
  }
}

/** The publisher's own host, https only; anything else is refused before a byte moves. */
export function publisherUrl(url: string): URL {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !(PUBLISHER_HOSTS as readonly string[]).includes(parsed.hostname)) {
    throw new DownloadFault(`not on the fixed list: ${parsed.hostname}`, 'host');
  }
  return parsed;
}

async function sizeOf(path: string): Promise<number> {
  try { return (await stat(path)).size; } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0; throw error;
  }
}
async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

/** A finished file whose size and sha256 both match its pin. */
export async function alreadyPinned(file: PinnedFile, path: string): Promise<boolean> {
  return await sizeOf(path) === file.bytes && await sha256Of(path) === file.sha256;
}

/**
 * Fetch one pinned file to `path`: into `path.part`, resuming from the bytes a previous attempt left there (an HTTP
 * Range request), then checked against the pin's size and sha256 before it is renamed into place. A part that fails
 * the check is deleted, so the retry starts that file clean. `progress` gets this file's bytes on disk so far.
 */
export async function downloadPinned(file: PinnedFile, path: string, opts: {
  fetcher?: Fetcher; progress?: (bytes: number) => void; signal?: AbortSignal;
} = {}): Promise<{ resumedFrom: number }> {
  const url = publisherUrl(file.url);
  const fetcher = opts.fetcher ?? publisherFetch;
  const part = `${path}.part`;
  await mkdir(dirname(path), { recursive: true });
  let have = await sizeOf(part);
  if (have > file.bytes) { await rm(part, { force: true }); have = 0; }
  const resumedFrom = have;
  if (have < file.bytes) {
    const response = await requestFollowingHttps(fetcher, url, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: opts.signal });
    if (have && response.status === 200) have = 0; // the host ignored the range: start this file over
    else if (have && response.status !== 206) throw new DownloadFault(`${url.hostname} answered ${response.status} to a resume`, 'network');
    if (!have && response.status !== 200) throw new DownloadFault(`${url.hostname} answered ${response.status}`, 'network');
    if (!response.body) throw new DownloadFault(`${url.hostname} sent no body`, 'network');
    // Every received byte reaches the part file before a failure is reported, so the retry resumes after it.
    const out = await open(part, have ? 'a' : 'w');
    let written = have;
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        if (written + chunk.length > file.bytes) throw new DownloadFault(`${url.hostname} sent more than the pinned size`, 'size');
        await out.write(chunk);
        written += chunk.length;
        opts.progress?.(written);
      }
    } catch (error) {
      await out.close();
      if (error instanceof DownloadFault) { await rm(part, { force: true }); throw error; }
      const code = (error as NodeJS.ErrnoException).code;
      throw new DownloadFault(`the download stopped: ${error instanceof Error ? error.message : String(error)}`,
        code === 'ENOSPC' || code === 'EACCES' || code === 'EPERM' ? 'disk' : 'network');
    }
    await out.close();
  }
  const size = await sizeOf(part);
  if (size !== file.bytes) throw new DownloadFault(`got ${size} of ${file.bytes} bytes`, 'network');
  if (await sha256Of(part) !== file.sha256) {
    await rm(part, { force: true });
    throw new DownloadFault('the file did not match its checksum', 'checksum');
  }
  await rename(part, path);
  return { resumedFrom };
}
