import type { NakamaSettings } from './types.js';
import type { PublicSettings, StreamerBotPasswordNotice, StreamerBotPasswordState, StreamerBotSettingsPatch } from '@nakama/contracts/settings';

/** What a read may say about the Streamer.bot password: never the value. */
export interface SbPasswordView {
  state(): StreamerBotPasswordState;
  notice(): StreamerBotPasswordNotice | null;
}

const NO_PASSWORD: SbPasswordView = { state: () => 'none', notice: () => null };

/** API responses expose presence, never a credential or a round-trippable mask. */
export function publicSettings(settings: NakamaSettings, password: SbPasswordView = NO_PASSWORD): PublicSettings {
  // A stray `password` (an object built by hand, an old shape) is dropped here too: a read never carries it.
  const { password: _stray, ...streamerBot } = settings.streamerBot as NakamaSettings['streamerBot'] & { password?: unknown };
  const state = password.state();
  const notice = password.notice();
  return {
    ...settings,
    streamerBot: { ...streamerBot, passwordSet: state === 'set' || state === 'env', authState: state, ...(notice ? { authNotice: notice } : {}) },
  };
}

/** The password action of a patch, checked: a new value, a removal, or nothing. */
export type PasswordAction = { kind: 'save'; value: string } | { kind: 'clear' } | null;

export function passwordAction(patch: StreamerBotSettingsPatch = {}): PasswordAction {
  const invalid = (message: string) => Object.assign(new Error(message), { statusCode: 400 });
  if (patch.password !== undefined && typeof patch.password !== 'string') throw invalid('password must be a string');
  if (patch.clearPassword !== undefined && typeof patch.clearPassword !== 'boolean') throw invalid('clearPassword must be a boolean');
  if (patch.clearPassword && patch.password) throw invalid('choose password replacement or removal');
  if (patch.clearPassword) return { kind: 'clear' };
  return patch.password ? { kind: 'save', value: patch.password } : null;
}

/** The writable connection fields. The password is never one of them: it goes to the key store (`passwordAction`). */
export function patchStreamerBot(current: NakamaSettings['streamerBot'], patch: StreamerBotSettingsPatch = {}): NakamaSettings['streamerBot'] {
  passwordAction(patch);
  // Whitelist writable fields: response metadata, action flags and the password never persist here.
  return {
    url: patch.url ?? current.url,
    reconnectIntervalMs: patch.reconnectIntervalMs ?? current.reconnectIntervalMs,
    botUsernames: patch.botUsernames ?? current.botUsernames,
    sendAsBot: patch.sendAsBot ?? current.sendAsBot,
  };
}
