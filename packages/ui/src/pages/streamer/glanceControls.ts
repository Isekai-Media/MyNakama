import type { ComponentType } from 'react';
import { ListenControl } from './ListenControl.tsx';

export const GLANCE_CONTROLS: readonly { id: string; Component: ComponentType }[] = [
  { id: 'voice.listen', Component: ListenControl },
];
