/**
 * The OBS connection from Settings (Settings → Streamer, the setup's OBS step): the port lives in
 * settings.json, the password only in the secure key store (encrypted, never in settings, never sent
 * back to the panel). A check looks at OBS on that port, read only (stream/obs/obsReader.ts).
 */
import type { SettingsStore } from '../../settings/store.js';
import type { SecureKeyStore } from '../../core/secureKeyStore.js';
import { checkObs, type ObsCheck } from './obsReader.js';

/** obs-websocket's own default port. */
export const OBS_DEFAULT_PORT = 4455;
export const OBS_PASSWORD_KEY = 'obs-websocket';

export interface ObsSetupDeps {
  port: () => number;
  savePort: (port: number) => Promise<void>;
  passwordSet: () => boolean;
  /** null removes it. */
  savePassword: (password: string | null) => Promise<void>;
  check: () => Promise<ObsCheck>;
}

export function obsSetup(deps: {
  settings: SettingsStore;
  keys: SecureKeyStore;
  overlayUrl: string;
  check?: typeof checkObs;
  connectionChanged?: () => void;
}): ObsSetupDeps {
  const port = () => deps.settings.get().obs?.port ?? OBS_DEFAULT_PORT;
  const check = deps.check ?? checkObs;
  return {
    port,
    savePort: async (p) => {
      await deps.settings.saveObsPort(p);
      deps.connectionChanged?.();
    },
    passwordSet: () => deps.keys.has(OBS_PASSWORD_KEY),
    savePassword: async (password) => {
      if (password) await deps.keys.set(OBS_PASSWORD_KEY, password);
      else await deps.keys.delete(OBS_PASSWORD_KEY);
      deps.connectionChanged?.();
    },
    check: () => check({ url: `ws://127.0.0.1:${port()}`, password: deps.keys.get(OBS_PASSWORD_KEY), overlayUrl: deps.overlayUrl }),
  };
}
