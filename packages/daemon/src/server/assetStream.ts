/**
 * Streams one library file (a model, a clip, a world, an image) with a validator, so a browser that already holds it
 * revalidates instead of downloading it again (the load-time survey, 2026-11-02: the 87.6 MB dragon came down in full
 * on every load, `no-cache` with no ETag). `no-cache` stays: every load still asks, and a changed file is never served
 * stale. The ETag is weak, from the size and the modified time; an unchanged file answers 304 with no body.
 */
import { createReadStream, type Stats } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { FastifyReply, FastifyRequest } from 'fastify';

export const assetEtag = (s: Pick<Stats, 'size' | 'mtimeMs'>): string => `W/"${s.size.toString(36)}-${Math.floor(s.mtimeMs).toString(36)}"`;

/** True when the browser's `If-None-Match` names this ETag (or `*`). */
export function isUnchanged(ifNoneMatch: string | string[] | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const tags = (Array.isArray(ifNoneMatch) ? ifNoneMatch.join(',') : ifNoneMatch).split(',').map((t) => t.trim());
  const bare = (t: string): string => t.replace(/^W\//, '');
  return tags.some((t) => t === '*' || bare(t) === bare(etag));
}

export async function streamFile(req: FastifyRequest, reply: FastifyReply, path: string, contentType: string): Promise<unknown> {
  try {
    const s = await stat(path);
    if (!s.isFile()) return reply.status(404).send({ error: 'not_a_file' });
    const etag = assetEtag(s);
    reply.header('cache-control', 'no-cache');
    reply.header('etag', etag);
    reply.header('last-modified', s.mtime.toUTCString());
    if (isUnchanged(req.headers['if-none-match'], etag)) return reply.status(304).send();
    reply.header('content-type', contentType);
    reply.header('content-length', s.size);
    return reply.send(createReadStream(path));
  } catch {
    // No path in the body: it would tell any caller where the library sits on this machine.
    return reply.status(404).send({ error: 'file_missing' });
  }
}
