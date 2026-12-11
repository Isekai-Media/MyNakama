import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alreadyPinned, downloadPinned, DownloadFault, MAX_REDIRECTS, publisherFetch, publisherUrl, type Fetcher } from './download.js';
import type { PinnedFile } from './manifest.js';

const body = Buffer.from('the open weights, pretend edition '.repeat(64));
const pin = (over: Partial<PinnedFile> = {}): PinnedFile => ({
  step: 'speech', url: 'https://huggingface.co/kyutai/x/resolve/0000000000000000000000000000000000000000/f', bytes: body.length,
  sha256: createHash('sha256').update(body).digest('hex'), to: 'pocket/f', ...over,
});
/** A host that honours Range, optionally dying after `cut` bytes of one answer. */
function host(cut?: number): { fetcher: Fetcher; calls: Array<Record<string, string>> } {
  const calls: Array<Record<string, string>> = [];
  const fetcher: Fetcher = async (_url, init) => {
    calls.push(init.headers);
    const from = init.headers.Range ? Number(/bytes=(\d+)-/.exec(init.headers.Range)![1]) : 0;
    const slice = body.subarray(from);
    const dies = cut !== undefined && calls.length === 1;
    let sent = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent) { if (dies) controller.error(new Error('connection reset')); else controller.close(); return; }
        sent = true; controller.enqueue(new Uint8Array(dies ? slice.subarray(0, cut) : slice));
      },
    });
    return new Response(stream, { status: from ? 206 : 200 });
  };
  return { fetcher, calls };
}

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-dl-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('downloadPinned', () => {
  it('refuses a host outside the fixed list, and plain http, before any request', async () => {
    const fetcher = vi.fn<Fetcher>();
    await expect(downloadPinned(pin({ url: 'https://evil.example/f' }), join(dir, 'f'), { fetcher })).rejects.toMatchObject({ kind: 'host' });
    expect(() => publisherUrl('http://huggingface.co/f')).toThrow(DownloadFault);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('lands a checked file and reports its bytes', async () => {
    const seen: number[] = [];
    const { fetcher } = host();
    await downloadPinned(pin(), join(dir, 'f'), { fetcher, progress: bytes => seen.push(bytes) });
    expect(await readFile(join(dir, 'f'))).toEqual(body);
    expect(seen.at(-1)).toBe(body.length);
    expect(await alreadyPinned(pin(), join(dir, 'f'))).toBe(true);
  });
  it('resumes where a dropped connection stopped, asking for the rest only', async () => {
    const { fetcher, calls } = host(500);
    await expect(downloadPinned(pin(), join(dir, 'f'), { fetcher })).rejects.toMatchObject({ kind: 'network' });
    expect((await stat(join(dir, 'f.part'))).size).toBe(500);
    const { resumedFrom } = await downloadPinned(pin(), join(dir, 'f'), { fetcher });
    expect(resumedFrom).toBe(500);
    expect(calls[1]).toEqual({ Range: 'bytes=500-' });
    expect(await readFile(join(dir, 'f'))).toEqual(body);
  });
  it('throws away a file that fails its checksum, so the retry starts it clean', async () => {
    const { fetcher } = host();
    await expect(downloadPinned(pin({ sha256: '0'.repeat(64) }), join(dir, 'f'), { fetcher })).rejects.toMatchObject({ kind: 'checksum' });
    await expect(stat(join(dir, 'f.part'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(stat(join(dir, 'f'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('stops a host that sends more than the pinned size', async () => {
    const { fetcher } = host();
    await expect(downloadPinned(pin({ bytes: 100 }), join(dir, 'f'), { fetcher })).rejects.toMatchObject({ kind: 'size' });
  });
  it('starts over when the host ignores the range', async () => {
    await writeFile(join(dir, 'f.part'), body.subarray(0, 10));
    const fetcher: Fetcher = async () => new Response(new Uint8Array(body), { status: 200 });
    expect((await downloadPinned(pin(), join(dir, 'f'), { fetcher })).resumedFrom).toBe(10);
    expect(await readFile(join(dir, 'f'))).toEqual(body);
  });
});

describe('redirects (follow to https only)', () => {
  const redirect = (location: string, status = 302) => new Response(null, { status, headers: { location } });
  it('refuses a redirect to a non-https address before that address is ever asked, as a plain network fault', async () => {
    const asked: string[] = [];
    const fetcher: Fetcher = async url => { asked.push(url); return redirect('http://cdn-lfs.huggingface.co/f'); };
    await expect(downloadPinned(pin(), join(dir, 'f'), { fetcher })).rejects.toMatchObject({ kind: 'network', message: expect.stringMatching(/non-https.*refused/) });
    expect(asked).toEqual([pin().url]);
    await expect(stat(join(dir, 'f.part'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('refuses every non-https scheme a redirect can name, relative ones resolved first', async () => {
    for (const location of ['http://huggingface.co/f', 'ftp://huggingface.co/f', 'file:///C:/f', 'http://evil.example/f', 'data:text/plain,x']) {
      const asked: string[] = [];
      const fetcher: Fetcher = async url => { asked.push(url); return redirect(location); };
      await expect(downloadPinned(pin(), join(dir, 'f'), { fetcher })).rejects.toMatchObject({ kind: 'network' });
      expect(asked).toHaveLength(1);
    }
  });
  it('follows an https redirect (the CDN hop), keeps the range on a resume, and the pin still decides the file', async () => {
    const asked: Array<{ url: string; headers: Record<string, string> }> = [];
    const cdn = 'https://cas-bridge.xethub.hf.co/f?sig=1';
    const fetcher: Fetcher = async (url, init) => {
      asked.push({ url, headers: init.headers });
      if (url !== cdn) return redirect(url.endsWith('/f') && asked.length === 1 ? '/hop' : cdn, 307);
      const from = init.headers.Range ? Number(/bytes=(\d+)-/.exec(init.headers.Range)![1]) : 0;
      return new Response(new Uint8Array(body.subarray(from)), { status: from ? 206 : 200 });
    };
    await writeFile(join(dir, 'f.part'), body.subarray(0, 40));
    expect((await downloadPinned(pin(), join(dir, 'f'), { fetcher })).resumedFrom).toBe(40);
    expect(asked.map(hop => hop.url)).toEqual([pin().url, 'https://huggingface.co/hop', cdn]);
    expect(asked.every(hop => hop.headers.Range === 'bytes=40-')).toBe(true);
    expect(await readFile(join(dir, 'f'))).toEqual(body);
    const wrong: Fetcher = async url => url === cdn ? new Response(new Uint8Array(body.length).fill(1), { status: 200 }) : redirect(cdn);
    await expect(downloadPinned(pin(), join(dir, 'g'), { fetcher: wrong })).rejects.toMatchObject({ kind: 'checksum' });
  });
  it('stops a redirect loop', async () => {
    let asked = 0;
    const fetcher: Fetcher = async () => { asked++; return redirect('https://huggingface.co/again'); };
    await expect(downloadPinned(pin(), join(dir, 'f'), { fetcher })).rejects.toMatchObject({ kind: 'network' });
    expect(asked).toBe(MAX_REDIRECTS + 1);
  });
  it('the real transport never follows a redirect by itself: the next address is not asked', async () => {
    const seen: string[] = [];
    const server = createServer((request, response) => {
      seen.push(request.url ?? '');
      if (request.url === '/start') response.writeHead(302, { location: '/plain-http' }).end();
      else response.writeHead(200).end('should never be asked');
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await publisherFetch(`http://127.0.0.1:${port}/start`, { headers: {} });
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe('/plain-http');
      expect(seen).toEqual(['/start']);
    } finally { await new Promise(done => server.close(done)); }
  });
});
