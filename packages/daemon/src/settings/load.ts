import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultSettings } from './defaults.js';
import type { NakamaSettings } from './types.js';
import { atomicWriteFile } from '../core/atomicWrite.js';
import { normalizeChatOverlay } from './chatOverlay.js';
import { normalizeChatWindow } from './chatWindow.js';
import { normalizeProfile } from './profile.js';
import { normalizeCompanionPrefs } from './companionPrefs.js';
import { resetFillerAcksOnce } from './fillerAcks.js';
import { migrateSilenceOnce } from './silence.js';
import { lockHelperSafeMode, withoutRetiredKeys } from './helperLock.js';

/**
 * The stored `security` block, never laundered (the security layer fails closed). Missing → today's defaults.
 * An object → merged over the defaults. Present but not an object (`null`, a string, an array) → the CLI safe mode
 * stays on and the raw value goes into each of the four layer channels (typed `unknown`), so the reader sees every
 * channel present and unreadable and closes it. Kept per channel, not as a bare value, so the store's generic patch,
 * which re-spreads `security` on every save, cannot turn it back into `{}` (= defaults, open). Pinned by `load.test.ts`.
 */
function loadSecurity(defaults: NakamaSettings['security'], raw: unknown): NakamaSettings['security'] {
  if (raw === undefined) return lockHelperSafeMode(defaults);
  // The helper lock is applied last: a stored `chatCliSafeMode: false` is read as true (settings/helperLock.ts).
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) return lockHelperSafeMode({ ...defaults, ...raw });
  return lockHelperSafeMode({ ...defaults, chat: raw, command: raw, alert: raw, mic: raw });
}

function withoutPassword(sb: NakamaSettings['streamerBot'] & { password?: unknown }): NakamaSettings['streamerBot'] {
  const { password: _plain, ...rest } = sb;
  return rest;
}

export async function loadSettings(dataDirOverride?: string): Promise<NakamaSettings> {
  const defaults = defaultSettings();
  const dataDir = dataDirOverride ?? defaults.dataDir;
  const path = join(dataDir, 'settings.json');

  try {
    const raw = await readFile(path, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<NakamaSettings>;
    // Thinking out loud's old default-on is reset once; the marked file is written back so the reset never repeats.
    // The old 3000 ms silence default moves to 1500 once, the same way (settings/silence.ts).
    const reset = resetFillerAcksOnce(parsed.conversation);
    if (reset) parsed.conversation = reset as NakamaSettings['conversation'];
    const moved = migrateSilenceOnce(parsed.conversation);
    if (moved) parsed.conversation = moved as NakamaSettings['conversation'];
    if (reset || moved) {
      // Atomic and best effort: a failed write leaves the original whole and still loads off; the reset then runs again next load.
      await atomicWriteFile(path, JSON.stringify(parsed, null, 2)).catch(() => undefined);
    }
    return {
      ...defaults,
      ...withoutRetiredKeys(parsed),
      // The Streamer.bot password is never held in memory as a setting: a plain one still in the file is moved into the
      // key store at boot (settings/sbPassword.ts), which reads it from the file itself.
      streamerBot: withoutPassword({ ...defaults.streamerBot, ...(parsed.streamerBot ?? {}) }),
      defaultCooldowns: { ...defaults.defaultCooldowns, ...(parsed.defaultCooldowns ?? {}) },
      conversation: { ...defaults.conversation, ...(parsed.conversation ?? {}) },
      security: loadSecurity(defaults.security, parsed.security),
      chatOverlay: normalizeChatOverlay(parsed.chatOverlay),
      chatWindow: normalizeChatWindow(parsed.chatWindow),
      profile: normalizeProfile(parsed.profile),
      companion: normalizeCompanionPrefs(parsed.companion),
      dataDir,
    };
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    await mkdir(dataDir, { recursive: true });
    // A fresh install has no profile until onboarding asks (an explicit null, not a missing key).
    // ...and its first run is marked started, so choosing the profile alone never retires it.
    const seed: NakamaSettings = {
      ...defaults,
      // Born off and at the new silence default: nothing to reset or move.
      conversation: { ...defaults.conversation, fillerAcksResetAt: new Date().toISOString(), silenceMigratedAt: new Date().toISOString() },
      profile: null,
      onboarding: { startedAt: new Date().toISOString() },
      companion: normalizeCompanionPrefs(undefined),
      dataDir,
    };
    await writeFile(path, JSON.stringify(seed, null, 2), 'utf-8');
    return seed;
  }
}
