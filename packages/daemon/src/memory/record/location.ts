/**
 * Where the memory file is kept, and whether what is said is saved. The file is in the Nakama
 * folder the streamer chose unless they moved it to Nakama's private folder (one click in Settings, offered when the
 * chosen folder is cloud-synced). Both answers are read from the settings each time, never cached.
 */
import { join } from 'node:path';
import { resolveSaveHeard } from '@nakama/contracts/settings';
import { normalizeProfile } from '../../settings/profile.js';
import { normalizeUserName } from '../../settings/facts.js';
import { memoryDbPath } from '../knowledge/paths.js';
import { APP_PRIVATE_FOLDER } from '../knowledge/root.js';
import type { MemorySetting, NakamaSettings } from '../../settings/types.js';

type MemoryChoice = Pick<NakamaSettings, 'memory'>;

/** True unless the streamer turned the saving of what is said off. Hide marks are kept either way. */
export const memorySaving = (settings: MemoryChoice): boolean => settings.memory?.save !== false;

type HeardChoice = MemoryChoice & { conversation?: { saveHeard?: unknown }; profile?: unknown };
/**
 * Whether lines the mic heard but nobody said to the companion are saved (desktop mode's "Save everything heard"): only while
 * saving is on at all, and "Save everything heard" is on (unset: the profile decides, on on a stream, off at a desk).
 * It sets the session transcript's scope and lets the recorder keep `heard` mic rows.
 */
export const heardSaving = (settings: HeardChoice): boolean =>
  memorySaving(settings) && resolveSaveHeard(settings.conversation?.saveHeard, normalizeProfile(settings.profile));

/** Nakama's private folder for the memory file: the data folder's own knowledge folder, never a cloud-synced one. */
export const privateMemoryDir = (dataDir: string): string => join(dataDir, APP_PRIVATE_FOLDER);

/** The memory file's path this session: under the private folder when the streamer moved it there, else under `root`. */
export const memoryFilePath = (settings: MemoryChoice, dataDir: string, root: string): string =>
  memoryDbPath(settings.memory?.private === true ? privateMemoryDir(dataDir) : root);

/** What Settings reads and does about the store (the record routes): the switch, where the file is, the one-click move. */
export interface RecordStoreDeps {
  saving(): boolean;
  setSaving(on: boolean): Promise<void>;
  location(): 'folder' | 'private';
  /** True when the file is in the chosen folder and that folder is cloud-synced (the knowledge root's own flag). */
  cloud(): boolean;
  /** Where the file is, or would be, in Nakama's private folder. */
  privatePath: string;
  /** Move the file to the private folder. It takes no path: the target is `privatePath` and nothing else. */
  move(): Promise<string>;
  /** The name the user asked to be called (Settings › General), cleaned, or null. Read each time, never cached: the
   *  record routes name the user's own lines with it. Absent = their lines say `STREAMER_NAME`. */
  userName?(): string | null;
}

const refusal = (code: string, message: string): Error => Object.assign(new Error(message), { code });

export function recordStore(o: {
  settings: { get(): MemoryChoice & Partial<Pick<NakamaSettings, 'userName'>>; setMemory(patch: Partial<MemorySetting>): Promise<unknown> };
  dataDir: string;
  /** The chosen Nakama folder is cloud-synced: the existing detection (memory/knowledge/root.ts), never a second one. */
  cloud: () => boolean;
  recording: () => { moveTo(path: string, commit?: () => Promise<void>): Promise<void> } | null;
}): RecordStoreDeps {
  const privatePath = memoryDbPath(privateMemoryDir(o.dataDir));
  const isPrivate = (): boolean => o.settings.get().memory?.private === true;
  return {
    saving: () => memorySaving(o.settings.get()),
    setSaving: async (on) => { await o.settings.setMemory({ save: on }); },
    location: () => (isPrivate() ? 'private' : 'folder'),
    cloud: () => !isPrivate() && o.cloud(),
    privatePath,
    move: async () => {
      const rec = o.recording();
      if (!rec) throw refusal('memory_off', 'The memory store is not running.');
      if (isPrivate()) throw refusal('already_private', "The memory file is already in Nakama's private folder.");
      await rec.moveTo(privatePath, async () => { await o.settings.setMemory({ private: true }); });
      return privatePath;
    },
    userName: () => normalizeUserName(o.settings.get().userName),
  };
}
