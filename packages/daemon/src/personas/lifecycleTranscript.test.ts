import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logger } from '../core/logger.js';

// The pin: the sessions folder disappears between the `mkdir` and the async
// open of the transcript stream (a moved or deleted Nakama folder, or a test's
// `rm(root)`). The real `mkdir` runs, then the folder is removed before
// `createWriteStream` opens its file, so the open fails with ENOENT.
const vanish = vi.hoisted(() => ({ root: null as string | null }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...real,
    mkdir: async (...args: Parameters<typeof real.mkdir>) => {
      const made = await real.mkdir(...args);
      if (vanish.root) await real.rm(vanish.root, { recursive: true, force: true });
      return made;
    },
  };
});

const { PersonaLifecycle } = await import('./lifecycle.js');

function makeLifecycle(sessionsDir: string) {
  const published: unknown[] = [];
  const bus = { publish: (e: unknown) => published.push(e) } as never;
  return new PersonaLifecycle({ personaId: 'p1', sessionsDir, bus });
}

describe('PersonaLifecycle transcript — a vanished sessions folder never crashes the daemon', () => {
  let root: string;
  const uncaught: unknown[] = [];
  const onUncaught = (err: unknown) => uncaught.push(err);
  // The warns these tests provoke are asserted here, never printed: a printed
  // `{ err }` stack reads as a failure in a gate's raw output.
  let warn: MockInstance;
  const warnedWith = (msg: string, code: RegExp) =>
    warn.mock.calls.some(([obj, text]) => text === msg && code.test(String((obj as { err?: Error }).err?.message)));

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'nakama-transcript-'));
    vanish.root = null;
    uncaught.length = 0;
    process.prependListener('uncaughtException', onUncaught);
    warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    process.removeListener('uncaughtException', onUncaught);
    warn.mockRestore();
    vanish.root = null;
    await rm(root, { recursive: true, force: true });
  });

  it('a failed open is recorded, the transcript is dropped, and nothing is thrown', async () => {
    const life = makeLifecycle(join(root, 'sessions'));
    vanish.root = join(root, 'sessions');

    const path = await life.openTranscript();
    // Let any late open error surface before reading the state.
    await new Promise((r) => setTimeout(r, 50));

    expect(uncaught).toEqual([]);
    expect(path).toBeNull();
    expect(life.transcriptPath).toBeNull();
    const failed = life.recent().find((e) => e.kind === 'transcript_opened');
    expect(failed?.message).toMatch(/transcript open failed/);
    expect(String(failed?.detail?.error)).toMatch(/ENOENT/);
    expect(life.recent().some((e) => e.message.startsWith('transcript opened at'))).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warnedWith('failed to open transcript', /ENOENT/)).toBe(true);
  });

  it('write and close after a failed open are safe no-ops that do not throw or hang', async () => {
    const life = makeLifecycle(join(root, 'sessions'));
    vanish.root = join(root, 'sessions');
    await life.openTranscript();
    await new Promise((r) => setTimeout(r, 50));

    expect(() => life.appendTranscript('hello')).not.toThrow();
    expect(() => life.closeTranscript()).not.toThrow();
    await new Promise((r) => setTimeout(r, 50));
    expect(uncaught).toEqual([]);
    expect(warnedWith('failed to open transcript', /ENOENT/)).toBe(true);
  });

  it('a healthy open still records the path, writes and closes cleanly', async () => {
    const life = makeLifecycle(join(root, 'sessions'));
    const path = await life.openTranscript();
    expect(path).not.toBeNull();
    expect(life.transcriptPath).toBe(path);
    // The path lives in the ring's detail (the private lifecycle read), never in the message.
    expect(life.recent().some((e) => e.kind === 'transcript_opened' && e.message === 'transcript opened' && e.detail?.path === path)).toBe(true);

    life.appendTranscript('line one\n');
    life.closeTranscript();
    await vi.waitFor(async () => expect(await readFile(path!, 'utf8')).toBe('line one\n'));
    expect(life.transcriptPath).toBeNull();
    expect(life.recent()[0]?.kind).toBe('transcript_closed');
    expect(uncaught).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a stream that errors after a good open drops the transcript with a record, and close stays safe', async () => {
    const life = makeLifecycle(join(root, 'sessions'));
    const path = await life.openTranscript();
    expect(path).not.toBeNull();

    const stream = (life as unknown as { transcript: { stream: NodeJS.WritableStream } }).transcript.stream;
    stream.emit('error', Object.assign(new Error('EIO: i/o error, write'), { code: 'EIO' }));

    expect(uncaught).toEqual([]);
    expect(life.transcriptPath).toBeNull();
    const dropped = life.recent()[0];
    expect(dropped?.kind).toBe('transcript_closed');
    expect(dropped?.message).toMatch(/transcript dropped/);
    expect(String(dropped?.detail?.error)).toMatch(/EIO/);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warnedWith('transcript dropped after a stream error', /EIO/)).toBe(true);
    expect(() => life.appendTranscript('after')).not.toThrow();
    expect(() => life.closeTranscript()).not.toThrow();
  });
});
