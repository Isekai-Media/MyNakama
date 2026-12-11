import type { ComponentType } from 'react';
import { VoiceModuleControl, type VoiceControlProps } from './VoiceModuleControl.tsx';
import { TalkControl } from './TalkControl.tsx';
export const VOICE_CONTROLS: readonly { id: string; Component: ComponentType<VoiceControlProps> }[] = [
  { id: 'voice.module', Component: VoiceModuleControl },
  { id: 'voice.talk', Component: TalkControl },
];
