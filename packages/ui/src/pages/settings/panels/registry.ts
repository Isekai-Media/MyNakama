import type { ComponentType } from 'react';
import type { IconName } from '@nakama/kit';
import { BrainPanel } from './BrainPanel.tsx';
import { MemoriesPanel } from '../../memory/MemoriesPanel.tsx';
import { LoadTimesPanel } from './LoadTimesPanel.tsx';
import { KnowledgePanel } from './KnowledgePanel.tsx';
import { SecurityPanel } from './SecurityPanel.tsx';
import { ScreenshotsPanel, SCREENSHOTS_TITLE } from './ScreenshotsPanel.tsx';
import { AudioPanel, AUDIO_PANEL_TITLE } from './AudioPanel.tsx';
import { AboutPanel, AppearancePanel, CompanionPanel, ConversationPanel, FirstRunPanel, PrivacyPanel, VoicePanel } from './simplePanels.tsx';

/** One row of Settings → More (reference sheet 04, state B): a plain title, one sentence, the panel. */
export interface SettingsPanelDef {
  id: string;
  title: string;
  sentence: string;
  /** The row's icon in the More list. */
  icon: IconName;
  Panel: ComponentType;
}

/** The More rows, in order. A new panel is one entry. (Streamer-only parts live in the Streamer tab.) "How you use
 *  Nakama" is gone: the first run asks it, and the Streamer tab's "Set up streamer mode" does it
 *  later; the stored `profile` key is untouched. */
export const SETTINGS_PANELS: readonly SettingsPanelDef[] = [
  { id: 'companion', icon: 'paw', title: 'Companion', sentence: 'Choose how your companion looks and behaves.', Panel: CompanionPanel },
  { id: 'memories', icon: 'layers', title: 'Memories', sentence: 'Look back through the things your companion remembers.', Panel: MemoriesPanel },
  { id: 'knowledge', icon: 'edit', title: 'Notes folder', sentence: 'Choose the folder on your computer where your companion writes its notes.', Panel: KnowledgePanel },
  { id: 'brain', icon: 'sparkle', title: 'Brain', sentence: 'Choose the AI that helps your companion think, and see what it spends.', Panel: BrainPanel },
  { id: 'conversation', icon: 'chat', title: 'Talking together', sentence: 'How long it waits while you speak, whether it thinks out loud, and whether it saves everything it hears.', Panel: ConversationPanel },
  { id: 'voice', icon: 'volume', title: 'Voice', sentence: 'The voice your companion speaks with, and what your plan includes.', Panel: VoicePanel },
  { id: 'audio', icon: 'mic', title: AUDIO_PANEL_TITLE, sentence: 'Choose your microphone and speakers, and the words and names that wake your companion.', Panel: AudioPanel },
  { id: 'security', icon: 'flag', title: 'Safety', sentence: 'Choose who may talk to your companion, how long a message may be, and what waits for you to check first.', Panel: SecurityPanel },
  { id: 'screenshots', icon: 'video', title: SCREENSHOTS_TITLE, sentence: 'See and clear the folder where every OBS screenshot your companion takes is saved, a folder per day.', Panel: ScreenshotsPanel },
  { id: 'privacy', icon: 'eye', title: 'Privacy', sentence: 'Decide what stays on this device.', Panel: PrivacyPanel },
  { id: 'appearance', icon: 'moon', title: 'Appearance', sentence: 'Dark, light or purple, kept on this computer.', Panel: AppearancePanel },
  { id: 'firstRun', icon: 'refresh', title: 'First run', sentence: 'Meet your companion again from the start; its memories are kept.', Panel: FirstRunPanel },
  { id: 'loadTimes', icon: 'clock', title: 'Load times', sentence: 'See how long Nakama and your companion took to start, part by part.', Panel: LoadTimesPanel },
  { id: 'about', icon: 'info', title: 'About', sentence: 'The version, and where your companion keeps its things.', Panel: AboutPanel },
];

export function panelById(id: string | undefined): SettingsPanelDef | undefined {
  return SETTINGS_PANELS.find((p) => p.id === id);
}
