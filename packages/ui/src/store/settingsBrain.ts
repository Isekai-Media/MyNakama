import { create } from 'zustand';
import { getCompanionCli, type CompanionCliChoice } from '../api/cli.ts';

/** How long the Personas page waits for the Settings brain before it says it could not be read. */
export const SETTINGS_BRAIN_READ_TIMEOUT_MS = 8_000;

/**
 * What the Personas page knows about the brain saved in Settings › Brain. Three states that never
 * stand in for each other: still reading, read (`choice: null` = nothing is saved there), and a read
 * that failed or ran past its deadline. Only `read` lets a card on "Use Settings brain" name a CLI.
 */
export type SettingsBrainRead =
  | { status: 'reading' }
  | { status: 'read'; choice: CompanionCliChoice | null }
  | { status: 'unavailable' };

const READING_SETTINGS_BRAIN: SettingsBrainRead = { status: 'reading' };

interface SettingsBrainStore {
  state: SettingsBrainRead;
  /** Read it (again): the Agent tab's source, `/api/cli/companion`. Only the latest read lands. */
  read: () => Promise<void>;
  /** The page was left: nothing in flight lands, and the next visit starts from "reading". */
  forget: () => void;
}

/** One bounded read. A refusal, a network failure and a missed deadline are all `unavailable`. */
async function readOnce(timeoutMs: number): Promise<SettingsBrainRead> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(new Error('settings brain read timed out')); }, timeoutMs);
  });
  try {
    const snapshot = await Promise.race([getCompanionCli(controller.signal), deadline]);
    return { status: 'read', choice: snapshot.choice ?? null };
  } catch {
    return { status: 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

export const useSettingsBrain = create<SettingsBrainStore>((set) => {
  let latest = 0;
  return {
    state: READING_SETTINGS_BRAIN,
    read: async () => {
      const mine = ++latest;
      set({ state: READING_SETTINGS_BRAIN });
      const next = await readOnce(SETTINGS_BRAIN_READ_TIMEOUT_MS);
      if (mine === latest) set({ state: next });
    },
    forget: () => {
      latest++;
      set({ state: READING_SETTINGS_BRAIN });
    },
  };
});
