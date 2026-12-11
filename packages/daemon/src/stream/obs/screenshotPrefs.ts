/**
 * The screenshots' own two settings (`keepDays`, `noticeSeen`), in `<dataDir>/screenshots.json` beside the folder
 * rather than inside it, so deleting the pictures never resets them. Writes are serialised and atomic.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { normalizeScreenshotPrefs, type ScreenshotPrefs } from '@nakama/contracts/obs';
import { atomicWriteFile } from '../../core/atomicWrite.js';

export const SCREENSHOT_PREFS_FILE = 'screenshots.json';

export class ScreenshotPrefsStore {
  private queue: Promise<unknown> = Promise.resolve();
  private constructor(private readonly path: string, private prefs: ScreenshotPrefs) {}

  static async load(dataDir: string): Promise<ScreenshotPrefsStore> {
    const path = join(dataDir, SCREENSHOT_PREFS_FILE);
    let raw: unknown = null;
    try { raw = JSON.parse(await readFile(path, 'utf8')); } catch { /* missing or unreadable: the defaults */ }
    return new ScreenshotPrefsStore(path, normalizeScreenshotPrefs(raw));
  }

  get(): ScreenshotPrefs { return this.prefs; }

  update(patch: Partial<ScreenshotPrefs>): Promise<ScreenshotPrefs> {
    const run = this.queue.then(async () => {
      const next = normalizeScreenshotPrefs({ ...this.prefs, ...patch });
      await atomicWriteFile(this.path, JSON.stringify(next, null, 2));
      this.prefs = next;
      return next;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
