import { isVoiceMode, type VoiceMode } from '@nakama/contracts/voice';
export { isVoiceMode, SILENT_REPLIES_MAX, SILENT_REPLY_MAX_CHARS, type SilentReply, VOICE_CONTROL_EVENTS, VOICE_CONTROL_ROUTE, VOICE_MODES, type VoiceControlSnapshot, type VoiceMode } from '@nakama/contracts/voice';

export const normalizeVoiceMode = (raw: unknown): VoiceMode => isVoiceMode(raw) ? raw : 'on';

