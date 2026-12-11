/**
 * The logs routes over Fastify `inject`: a scratch `NAKAMA_DATA_DIR`, no listener, nothing sent anywhere.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { BugReportWritten, LogsFolderView } from '@nakama/contracts/logs';
import { logsRoutes, type LogsRouteDeps } from './logs.js';
import { logDir } from '../../core/logFile.js';
import { logFileName, dayKey } from '../../core/logFileName.js';
import { BUG_REPORT_WORDS } from '../../diagnostics/bugReport.js';

const SECRET = 'sb-pass-route-PLANTED-19f0';

let dataDir: string;
let app: FastifyInstance;

async function build(over: Partial<LogsRouteDeps> = {}): Promise<FastifyInstance> {
  const a = Fastify();
  await logsRoutes(a, { env: { NAKAMA_DATA_DIR: dataDir }, secretValues: () => [SECRET], ...over });
  return a;
}

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'nakama-logs-route-'));
  app = await build();
});
afterEach(async () => {
  await app.close();
  await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('GET /api/logs/folder', () => {
  it('answers the logger\'s own logDir(), nothing else', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/logs/folder' });
    expect(res.statusCode).toBe(200);
    expect(res.json<LogsFolderView>()).toEqual({ path: logDir({ NAKAMA_DATA_DIR: dataDir }) });
    expect(res.json<LogsFolderView>().path).toBe(join(dataDir, 'logs'));
  });
});

describe('POST /api/logs/bug-report', () => {
  it('writes one file beside the logs, lists its contents, and keeps the planted secret out', async () => {
    await mkdir(logDir({ NAKAMA_DATA_DIR: dataDir }), { recursive: true });
    await writeFile(join(dataDir, 'logs', logFileName(dayKey(new Date()), 0)), `${JSON.stringify({ msg: `pw ${SECRET}`, token: 'tok-x' })}\n`);
    const res = await app.inject({ method: 'POST', url: '/api/logs/bug-report', payload: { security: false } });
    expect(res.statusCode).toBe(200);
    const body = res.json<BugReportWritten>();
    expect(body.ok).toBe(true);
    expect(body.folder).toBe(join(dataDir, 'bug-reports'));
    expect(dirname(body.path)).toBe(body.folder);
    expect(body.mayHoldConversation).toBe(true);
    expect(body.wordingDraft).toBe(true);
    expect(body.contents.join(' ')).toMatch(/conversation text/);
    expect(body.share.kind).toBe('public-issue');
    const text = await readFile(body.path, 'utf8');
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain('tok-x');
    expect(res.body).not.toContain(SECRET);
  });

  it('a security problem is pointed at SECURITY.md, never at public issues', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/logs/bug-report', payload: { security: true } });
    const body = res.json<BugReportWritten>();
    expect(body.share).toEqual({ kind: 'private-security', text: BUG_REPORT_WORDS.privateSecurity });
    expect(body.share.text).not.toMatch(/attach this file to a new issue/i);
  });

  it('a request that does not say whether it is a security problem is refused in a plain sentence', async () => {
    for (const payload of [{}, { security: 'yes' }]) {
      const res = await app.inject({ method: 'POST', url: '/api/logs/bug-report', payload });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ ok: false, message: expect.stringMatching(/security problem/) });
    }
  });

  it('a failure to write is one plain sentence, and the cause goes to the log', async () => {
    await app.close();
    const onError = vi.fn();
    // A file where the reports folder must go: mkdir fails.
    await writeFile(join(dataDir, 'bug-reports'), 'not a folder');
    app = await build({ onError });
    const res = await app.inject({ method: 'POST', url: '/api/logs/bug-report', payload: { security: false } });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ ok: false, message: BUG_REPORT_WORDS.failed });
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('the timeline joins the report when the daemon has one', async () => {
    await app.close();
    app = await build({ timeline: () => ({ v: 1, sources: { daemon: [{ run: 'r1' }] } }) });
    const body = (await app.inject({ method: 'POST', url: '/api/logs/bug-report', payload: { security: false } })).json<BugReportWritten>();
    expect(await readFile(body.path, 'utf8')).toContain('"run":"r1"');
  });
});

describe('through the daemon own server (http.ts)', () => {
  it('Save a bug report and the logs folder answer on the composed server, and the Streamer.bot password never reaches the file', async () => {
    const { buildServer } = await import('../http.js');
    const { SettingsStore } = await import('../../settings/store.js');
    const { defaultSettings } = await import('../../settings/defaults.js');
    const { PersonaStore } = await import('../../personas/store.js');
    const { EventBus } = await import('../../core/eventBus.js');
    const { AlertRing } = await import('../../stream/alerts/ring.js');
    const { ChatStore } = await import('../../stream/chat/store.js');
    vi.stubEnv('NAKAMA_DATA_DIR', dataDir);
    const initial = { ...defaultSettings(), dataDir, port: 3749 };
    const { SecureKeyStore } = await import('../../core/secureKeyStore.js');
    const { SB_PASSWORD_KEY, SbPassword } = await import('../../settings/sbPassword.js');
    const keys = await SecureKeyStore.load(dataDir);
    await keys.set(SB_PASSWORD_KEY, SECRET);
    const settings = new SettingsStore(initial, { sbPassword: new SbPassword(keys, {}) });
    const bus = new EventBus();
    const ring = new AlertRing(bus);
    const personas = new PersonaStore({ personasDir: join(dataDir, 'personas'), defaults: () => ({ cooldowns: initial.defaultCooldowns }) });
    await mkdir(logDir({ NAKAMA_DATA_DIR: dataDir }), { recursive: true });
    await writeFile(join(logDir({ NAKAMA_DATA_DIR: dataDir }), logFileName(dayKey(new Date()), 0)), `{"msg":"sb login with ${SECRET}"}\n`);
    const server = await buildServer({
      host: '127.0.0.1', port: 3749, settings, personas, personasDir: join(dataDir, 'personas'), bus, chat: new ChatStore({ sessionsDir: join(dataDir, 'sessions') }),
      alertRing: ring, sbConnected: () => false, sbState: () => 'disconnected',
      platformsRead: {}, moderationGate: { handle: async () => ({ ok: false, reason: 'moderation_off' }) },
      manager: { applyConfigChange: async () => {}, save: async () => ({}), snapshot: () => [], get: () => null },
      dispatcher: { getBotUsernames: () => [], setBotUsernames: () => {} }, applySbConnection: () => {}, beforeShutdown: () => {},
      avatarHub: { setAudioOutput: () => {} }, thoughtDirector: {}, conversation: {}, cliPool: {}, entitlement: {},
      streamDir: join(dataDir, 'stream'), voiceService: { stop: async () => {} },
    } as never);
    try {
      const headers = { host: '127.0.0.1:3749' };
      const folder = await server.inject({ url: '/api/logs/folder', headers });
      expect(folder.statusCode).toBe(200);
      expect(folder.json<LogsFolderView>().path).toBe(logDir({ NAKAMA_DATA_DIR: dataDir }));
      const res = await server.inject({ method: 'POST', url: '/api/logs/bug-report', headers, payload: { security: true } });
      expect(res.statusCode).toBe(200);
      const body = res.json<BugReportWritten>();
      expect(body.share.kind).toBe('private-security');
      expect(await readFile(body.path, 'utf8')).not.toContain(SECRET);
    } finally {
      await server.close();
      ring.stop();
      vi.unstubAllEnvs();
    }
  });
});

describe('Open logs folder', () => {
  const UI = { 'x-nakama-ui': '1', 'content-type': 'application/json' };

  it('opens the logs folder, or the bug reports folder, in the file manager; the path never comes from the request', async () => {
    await app.close();
    const opener = vi.fn();
    app = await build({ opener });
    const logs = await app.inject({ method: 'POST', url: '/api/logs/reveal', headers: UI, payload: { folder: 'logs' } });
    expect(logs.statusCode).toBe(200);
    expect(opener).toHaveBeenLastCalledWith(expect.any(String), [logDir({ NAKAMA_DATA_DIR: dataDir })]);
    const reports = await app.inject({ method: 'POST', url: '/api/logs/reveal', headers: UI, payload: { folder: 'bug-reports' } });
    expect(reports.statusCode).toBe(200);
    expect(opener).toHaveBeenLastCalledWith(expect.any(String), [join(dirname(logDir({ NAKAMA_DATA_DIR: dataDir })), 'bug-reports')]);
    const path = await app.inject({ method: 'POST', url: '/api/logs/reveal', headers: UI, payload: { folder: 'C:/Windows' } });
    expect(path.statusCode).toBe(400);
    expect(opener).toHaveBeenCalledTimes(2);
  });

  it('only the panel may open it (a page elsewhere cannot make the PC open a window)', async () => {
    await app.close();
    const opener = vi.fn();
    app = await build({ opener });
    const res = await app.inject({ method: 'POST', url: '/api/logs/reveal', payload: { folder: 'logs' } });
    expect(res.statusCode).toBe(403);
    expect(opener).not.toHaveBeenCalled();
  });
});
