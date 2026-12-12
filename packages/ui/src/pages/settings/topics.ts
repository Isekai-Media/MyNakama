import type { ComponentType } from 'react';
import type { IconName } from '@nakama/kit';
import { AgentUpdatesRow } from './rows/AgentUpdatesRow.tsx';
import { CompanionBasics } from './rows/CompanionBasics.tsx';
import { StartWithWindowsRow } from './rows/StartWithWindowsRow.tsx';
import { DataCliTimersRow } from './rows/DataCliTimersRow.tsx';
import { panelById, type SettingsPanelDef } from './panels/registry.ts';

/** One part of a topic: its heading (shown when the topic has more than one part) and what it renders. */
interface TopicPart {
  id: string;
  title: string;
  Part: ComponentType;
}

/** One main topic of a Settings tab: a plain title, one sentence, and the parts that open in place. */
export interface SettingsTopic {
  id: string;
  title: string;
  sentence: string;
  icon: IconName;
  parts: readonly TopicPart[];
}

export { CompanionBasics };

/** A registry panel as a topic part, under its own title unless the topic names it otherwise. */
function panel(id: string, title?: string): TopicPart {
  const def = panelById(id) as SettingsPanelDef;
  return { id, title: title ?? def.title, Part: def.Panel };
}

/**
 * General's main topics, in order: About and privacy together, Memory with the notes folder,
 * Voice with the mic and speakers; the rest the way a mainstream desktop app groups them. Every old More panel sits in
 * exactly one (topics.test.ts walks the inventory). A new setting is one part in its topic.
 */
export const GENERAL_TOPICS: readonly SettingsTopic[] = [
  {
    id: 'companion', icon: 'paw', title: 'Companion', sentence: 'Its size, its quiet hours, how it looks and how it behaves.',
    parts: [{ id: 'basics', title: 'Size and quiet hours', Part: CompanionBasics }, panel('companion', 'Look and behaviour')],
  },
  { id: 'brain', icon: 'sparkle', title: 'Brain', sentence: 'The AI that helps your companion think, and what it spends.', parts: [panel('brain'), { id: 'dataCliTimers', title: 'Helper timers', Part: DataCliTimersRow }] },
  {
    id: 'voice', icon: 'volume', title: 'Voice', sentence: 'Its voice, your microphone and speakers, and how it listens and answers.',
    parts: [panel('voice'), panel('audio'), panel('conversation'), { id: 'agentUpdates', title: 'Agent updates', Part: AgentUpdatesRow }],
  },
  {
    id: 'memory', icon: 'layers', title: 'Memory', sentence: 'What your companion remembers, and the folders where it keeps its notes and screenshots.',
    parts: [panel('memories'), panel('knowledge'), panel('screenshots')],
  },
  { id: 'safety', icon: 'flag', title: 'Safety', sentence: 'Who may talk to your companion, and what waits for you to check first.', parts: [panel('security')] },
  { id: 'appearance', icon: 'moon', title: 'Appearance', sentence: 'Dark, light or purple, kept on this computer.', parts: [panel('appearance', 'Theme')] },
  {
    id: 'about', icon: 'info', title: 'About and privacy', sentence: 'The version, what stays on this device, the logs, and how Nakama starts.',
    parts: [panel('privacy'), panel('about'), { id: 'startWithWindows', title: 'Start with Windows', Part: StartWithWindowsRow }, panel('loadTimes'), panel('firstRun')],
  },
];

/** The General topic that holds an old More panel (by its id), or undefined. */
export function topicForPanel(panelId: string | undefined): string | undefined {
  const def = panelById(panelId);
  if (!def) return undefined;
  return GENERAL_TOPICS.find((t) => t.parts.some((p) => p.Part === def.Panel))?.id;
}

/** Where an old `/settings/more/<id>` address now goes: General with that topic open; General alone otherwise. */
export function oldSettingsAddress(panelId: string | undefined): string {
  const topic = topicForPanel(panelId);
  return topic ? `/settings?topic=${topic}` : '/settings';
}
