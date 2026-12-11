/** A library file is served with a validator: an unchanged file answers 304 with no body, a changed one in full. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assetEtag, isUnchanged, streamFile } from './assetStream.js';

let dir: string, file: string, app: FastifyInstance;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nakama-asset-'));
  file = join(dir, 'prop.glb');
  await writeFile(file, Buffer.alloc(4096, 7));
  app = Fastify();
  app.get('/asset', (req, reply) => streamFile(req, reply, file, 'model/gltf-binary'));
  app.get('/missing', (req, reply) => streamFile(req, reply, join(dir, 'none.glb'), 'model/gltf-binary'));
});
afterEach(async () => { await app.close(); await rm(dir, { recursive: true, force: true }); });

it('serves the file in full with no-cache, an ETag and a modified time', async () => {
  const res = await app.inject('/asset');
  expect(res.statusCode).toBe(200);
  expect(res.rawPayload.length).toBe(4096);
  expect(res.headers['cache-control']).toBe('no-cache');
  expect(res.headers.etag).toMatch(/^W\/".+-.+"$/);
  expect(res.headers['last-modified']).toBeTruthy();
});

it('answers 304 with no body when the browser already holds this version', async () => {
  const { etag } = (await app.inject('/asset')).headers;
  const res = await app.inject({ url: '/asset', headers: { 'if-none-match': String(etag) } });
  expect(res.statusCode).toBe(304);
  expect(res.rawPayload.length).toBe(0);
});

it('sends the whole file again once it changed', async () => {
  const { etag } = (await app.inject('/asset')).headers;
  await utimes(file, new Date(), new Date(Date.now() + 60_000));
  const res = await app.inject({ url: '/asset', headers: { 'if-none-match': String(etag) } });
  expect(res.statusCode).toBe(200);
  expect(res.rawPayload.length).toBe(4096);
});

it('keeps the 404 for a missing file, and does not say where the library sits', async () => {
  const res = await app.inject('/missing');
  expect(res.statusCode).toBe(404);
  expect(res.json()).toEqual({ error: 'file_missing' });
  expect(res.body).not.toContain('nakama-asset-');
});

it('matches weak and strong forms, lists and the star', () => {
  const etag = assetEtag({ size: 10, mtimeMs: 1000.7 });
  expect(isUnchanged(etag, etag)).toBe(true);
  expect(isUnchanged(etag.replace('W/', ''), etag)).toBe(true);
  expect(isUnchanged(`"x", ${etag}`, etag)).toBe(true);
  expect(isUnchanged('*', etag)).toBe(true);
  expect(isUnchanged('"other"', etag)).toBe(false);
  expect(isUnchanged(undefined, etag)).toBe(false);
});
