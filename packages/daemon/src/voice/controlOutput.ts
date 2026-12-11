import { isVoiceOutput, type VoiceOutput } from '@nakama/contracts/voice';
export { type AudioRecipient, isVoiceOutput, VOICE_OUTPUT_EVENTS, VOICE_OUTPUT_HELP, VOICE_OUTPUT_ROUTE, VOICE_OUTPUTS, type VoiceOutput, type VoiceOutputSnapshot } from '@nakama/contracts/voice';

export const normalizeVoiceOutput = (value: unknown): VoiceOutput => isVoiceOutput(value) ? value : 'here';

