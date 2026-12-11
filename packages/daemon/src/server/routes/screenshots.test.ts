import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScreenshotPrefsStore, SCREENSHOT_PREFS_FILE } from '../../stream/obs/screenshotPrefs.js';
import { screenshotsRoot } from '../../stream/obs/screenshotHome.js';
import { screenshotRoutes } from './screenshots.js';

let home: string;
let root: string;
let app: FastifyInstance;
let opened: Array<{ command: string; args: string[] }>;
const UI = { 'content-type': 'application/json', 'x-nakama-ui': '1' };
const NOW = new Date(2026, 10, 20, 9, 0, 0).getTime();

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'nk-shots-route-'));
  root = screenshotsRoot(home);
  opened = [];
  app = Fastify();
  await screenshotRoutes(app, { root, prefs: await ScreenshotPrefsStore.load(home), now: () => NOW, opener: (command, args) => { opened.push({ command, args }); } });
});
afterEach(async () => { await app.close(); rmSync(home, { recursive: true, force: true }); });

const shot = (day: string, name: string, body = 'jpeg') => {
  mkdirSync(join(root, day), { recursive: true });
  writeFileSync(join(root, day, name), body);
};

describe('/api/screenshots', () => {
  it('reports the folder, count, size and days; keep-everything by default; no notice before a first shot', async () => {
    expect((await app.inject({ url: '/api/screenshots' })).json()).toEqual({ path: root, count: 0, bytes: 0, days: 0, keepDays: null, lookWidth: 1280, noticeDue: false });
    shot('2026-11-20', '090000-a.jpg', '12345');
    shot('2026-11-19', '090000-b.jpg', '123');
    expect((await app.inject({ url: '/api/screenshots' })).json()).toEqual({ path: root, count: 2, bytes: 8, days: 2, keepDays: null, lookWidth: 1280, noticeDue: true });
  });

  it('the notice shows once: seen is kept on disk and survives a reload', async () => {
    shot('2026-11-20', '090000-a.jpg');
    expect((await app.inject({ method: 'POST', url: '/api/screenshots/notice-seen', headers: UI, payload: '{}' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/screenshots' })).json().noticeDue).toBe(false);
    expect((await ScreenshotPrefsStore.load(home)).get().noticeSeen).toBe(true);
  });

  it('a keep setting is saved and prunes at once; null keeps everything again', async () => {
    shot('2026-11-01', '1-a.jpg');
    shot('2026-11-20', '1-a.jpg');
    const res = await app.inject({ method: 'PUT', url: '/api/screenshots', headers: UI, payload: JSON.stringify({ keepDays: 7 }) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ keepDays: 7, count: 1, days: 1 });
    expect(existsSync(join(root, '2026-11-01'))).toBe(false);
    expect(JSON.parse(readFileSync(join(home, SCREENSHOT_PREFS_FILE), 'utf8')).keepDays).toBe(7);
    const back = await app.inject({ method: 'PUT', url: '/api/screenshots', headers: UI, payload: JSON.stringify({ keepDays: null }) });
    expect(back.json().keepDays).toBeNull();
  });

  it.each([0, -3, 2.5, '7', 99999, true])('refuses keepDays %j with a 400 and saves nothing', async (keepDays) => {
    const res = await app.inject({ method: 'PUT', url: '/api/screenshots', headers: UI, payload: JSON.stringify({ keepDays }) });
    expect(res.statusCode).toBe(400);
    expect(existsSync(join(home, SCREENSHOT_PREFS_FILE))).toBe(false);
  });

  it('a write without the panel header or a JSON body is refused', async () => {
    for (const headers of [{ 'content-type': 'application/json' }, { 'x-nakama-ui': '1', 'content-type': 'text/plain' }]) {
      expect((await app.inject({ method: 'PUT', url: '/api/screenshots', headers, payload: '{"keepDays":1}' })).statusCode).toBe(403);
      expect((await app.inject({ method: 'POST', url: '/api/screenshots/reveal', headers, payload: '{}' })).statusCode).toBe(403);
    }
    expect(opened).toEqual([]);
  });

  it('Open folder opens the one root, made if missing, with an argv array and no path from the request', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/screenshots/reveal', headers: UI, payload: JSON.stringify({ path: 'C:\\Windows' }) });
    expect(res.statusCode).toBe(200);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.args).toEqual([root]);
    expect(existsSync(root)).toBe(true);
  });
});

describe('the prefs file', () => {
  it('reads a missing or broken file as the defaults', async () => {
    expect((await ScreenshotPrefsStore.load(home)).get()).toEqual({ keepDays: null, noticeSeen: false, lookWidth: 1280 });
    writeFileSync(join(home, SCREENSHOT_PREFS_FILE), '{ not json');
    expect((await ScreenshotPrefsStore.load(home)).get()).toEqual({ keepDays: null, noticeSeen: false, lookWidth: 1280 });
    writeFileSync(join(home, SCREENSHOT_PREFS_FILE), JSON.stringify({ keepDays: -4, noticeSeen: 'yes' }));
    expect((await ScreenshotPrefsStore.load(home)).get()).toEqual({ keepDays: null, noticeSeen: false, lookWidth: 1280 });
  });
});
