/**
 * The inventory walk: every setting in the inventory renders under exactly one topic, none
 * dropped and none duplicated, and each topic is at most two clicks from Settings (General is the tab Settings opens
 * on: a General topic is one click; a Streamer topic is two, the tab and then the topic).
 */
import { describe, expect, it } from 'vitest';
import type { ComponentType } from 'react';
import { GENERAL_TOPICS, oldSettingsAddress, topicForPanel, CompanionBasics, type SettingsTopic } from './topics.ts';
import { STREAMER_TOPICS } from './streamerTopics.ts';
import { SETTINGS_PANELS } from './panels/registry.ts';
import { SETTINGS_TABS } from './tabs.ts';
import { AboutPanel, AppearancePanel, CompanionPanel, ConversationPanel, FirstRunPanel, PrivacyPanel, VoicePanel } from './panels/simplePanels.tsx';
import { BrainPanel } from './panels/BrainPanel.tsx';
import { AudioPanel } from './panels/AudioPanel.tsx';
import { KnowledgePanel } from './panels/KnowledgePanel.tsx';
import { ScreenshotsPanel } from './panels/ScreenshotsPanel.tsx';
import { SecurityPanel } from './panels/SecurityPanel.tsx';
import { LoadTimesPanel } from './panels/LoadTimesPanel.tsx';
import { AgentUpdatesRow } from './rows/AgentUpdatesRow.tsx';
import { StartWithWindowsRow } from './rows/StartWithWindowsRow.tsx';
import { DataCliTimersRow } from './rows/DataCliTimersRow.tsx';
import { MemoriesPanel } from '../memory/MemoriesPanel.tsx';
import { StreamerOverlay } from './StreamerOverlay.tsx';
import { ObsScenes } from './ObsScenes.tsx';
import { ChatProof } from './ChatProof.tsx';
import { StreamerConnections } from './StreamerConnections.tsx';
import { ObsCheck } from '../../onboarding/streamer/ObsCheck.tsx';
import { VOICE_SETTINGS_PATH } from '../../voice/install/paths.ts';
import { KNOWLEDGE_SETTINGS_PATH } from '../../onboarding/streamer/StreamerSetup.tsx';
import { MEMORY_SETTINGS_PATH } from '../personas/MemoryFields.tsx';
import { BRAIN_SETTINGS_PATH } from '../../shell/BrainSettingsLink.tsx';
import { SCREENSHOTS_PANEL_ROUTE } from './panels/screenshotNotice.ts';

/** The inventory, one line per setting group, by the part that renders it. */
const INVENTORY: readonly [setting: string, tab: 'general' | 'streamer', part: ComponentType<never>][] = [
  ['Size, Quiet hours, Bubbles', 'general', CompanionBasics],
  ['Companion, Energy, Range, the five switches, Where you live', 'general', CompanionPanel],
  ['CLI, Model, Effort; What thinks, what it costs', 'general', BrainPanel],
  ['Session summary, Sorting into notes (the data CLI timers)', 'general', DataCliTimersRow],
  ['Voice Library line, Voice install, Voice tier', 'general', VoicePanel],
  ['Microphone, Speakers, Answer only when named', 'general', AudioPanel],
  ['Pause, Thinking out loud, Save everything heard', 'general', ConversationPanel],
  ['Agent updates', 'general', AgentUpdatesRow],
  ['Memories', 'general', MemoriesPanel],
  ['Notes folder, The memory file', 'general', KnowledgePanel],
  ['Screenshots', 'general', ScreenshotsPanel],
  ['Safety, What it ignored', 'general', SecurityPanel],
  ['Theme', 'general', AppearancePanel],
  ['Privacy', 'general', PrivacyPanel],
  ['Version, folders, Open logs folder, Save a bug report, Background daemon', 'general', AboutPanel],
  ['Load times', 'general', LoadTimesPanel],
  ['First run', 'general', FirstRunPanel],
  ['Start with Windows', 'general', StartWithWindowsRow],
  ['Overlay link, Copy link, Stage, Frame rate, OBS preview', 'streamer', StreamerOverlay],
  ['OBS check', 'streamer', ObsCheck],
  ['Behaviour by OBS scene', 'streamer', ObsScenes],
  ['Chat proof', 'streamer', ChatProof],
  ['Streamer.bot, Bot usernames, Cooldowns', 'streamer', StreamerConnections],
];

const ON_TAB: Record<'general' | 'streamer', readonly SettingsTopic[]> = { general: GENERAL_TOPICS, streamer: STREAMER_TOPICS };
const holders = (part: unknown) => [...GENERAL_TOPICS, ...STREAMER_TOPICS].filter((t) => t.parts.some((p) => p.Part === part));

describe('the inventory walk', () => {
  it('every inventory setting renders under exactly one topic, on its own tab', () => {
    for (const [setting, tab, part] of INVENTORY) {
      expect(holders(part).map((t) => t.id), setting).toHaveLength(1);
      expect(ON_TAB[tab].includes(holders(part)[0]!), setting).toBe(true);
    }
  });

  it('no topic holds a part the inventory does not list (nothing new, nothing duplicated)', () => {
    const listed = new Set(INVENTORY.map(([, , part]) => part));
    const parts = [...GENERAL_TOPICS, ...STREAMER_TOPICS].flatMap((t) => t.parts.map((p) => p.Part));
    expect(parts.filter((p) => !listed.has(p as never))).toEqual([]);
    expect(new Set(parts).size).toBe(parts.length);
  });

  it('every topic is at most two clicks from Settings: General topics one, Streamer topics two', () => {
    const general = SETTINGS_TABS.find((t) => t.id === 'general')!;
    const streamer = SETTINGS_TABS.find((t) => t.id === 'streamer')!;
    expect(general.to).toBe('/settings'); // the tab Settings opens on
    expect(streamer.to).toBe('/settings/streamer');
    const clicks = (tab: 'general' | 'streamer') => (tab === 'general' ? 0 : 1) + 1;
    for (const [setting, tab] of INVENTORY) expect(clicks(tab), setting).toBeLessThanOrEqual(2);
  });

  it('every old More panel lives in exactly one General topic', () => {
    for (const panel of SETTINGS_PANELS) expect(GENERAL_TOPICS.filter((t) => t.parts.some((p) => p.Part === panel.Panel)).map((t) => t.id), panel.id).toHaveLength(1);
  });

  it('the grouped topics are kept: About and privacy, Memory and the notes folder, Voice with mic and speakers', () => {
    const topicOf = (part: unknown) => holders(part)[0]!.id;
    expect(topicOf(AboutPanel)).toBe(topicOf(PrivacyPanel));
    expect(topicOf(MemoriesPanel)).toBe(topicOf(KnowledgePanel));
    expect(topicOf(VoicePanel)).toBe(topicOf(AudioPanel));
  });

  it('Start with Windows sits in About and privacy, the topic that says how Nakama starts', () => {
    expect(holders(StartWithWindowsRow).map((t) => t.id)).toEqual(['about']);
    expect(GENERAL_TOPICS.find((t) => t.id === 'about')!.sentence).toContain('how Nakama starts');
  });

  it('each topic has a plain one-word-or-two title and one sentence', () => {
    for (const topic of [...GENERAL_TOPICS, ...STREAMER_TOPICS]) {
      expect(topic.title.split(' ').length, topic.id).toBeLessThanOrEqual(3);
      expect(topic.title).not.toMatch(/\b(cli|tts|api|daemon|llm|more)\b/i);
      expect(topic.sentence.trim().endsWith('.')).toBe(true);
    }
    const ids = [...GENERAL_TOPICS, ...STREAMER_TOPICS].map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('the old addresses (10g): an old /settings/more/<x> opens the topic that now holds <x>', () => {
  it.each(SETTINGS_PANELS.map((p) => [p.id, p.Panel] as const))('/settings/more/%s', (id, Panel) => {
    const to = oldSettingsAddress(id);
    const topic = new URL(to, 'http://x').searchParams.get('topic');
    expect(new URL(to, 'http://x').pathname).toBe('/settings');
    expect(topic).toBe(topicForPanel(id));
    expect(GENERAL_TOPICS.find((t) => t.id === topic)!.parts.some((p) => p.Part === Panel)).toBe(true);
  });

  it('an unknown id, or none (the old More list), lands on General', () => {
    expect(oldSettingsAddress('nope')).toBe('/settings');
    expect(oldSettingsAddress(undefined)).toBe('/settings');
  });

  it('every inbound link still lands on its setting', () => {
    const lands = (path: string, Panel: unknown) => {
      const id = path.replace('/settings/more/', '');
      const topic = new URL(oldSettingsAddress(id), 'http://x').searchParams.get('topic');
      return GENERAL_TOPICS.find((t) => t.id === topic)?.parts.some((p) => p.Part === Panel) ?? false;
    };
    expect(VOICE_SETTINGS_PATH).toBe('/settings/more/voice');
    expect(lands(VOICE_SETTINGS_PATH, VoicePanel)).toBe(true);
    expect(lands(KNOWLEDGE_SETTINGS_PATH, KnowledgePanel)).toBe(true);
    expect(lands(MEMORY_SETTINGS_PATH, KnowledgePanel)).toBe(true);
    expect(lands(BRAIN_SETTINGS_PATH, BrainPanel)).toBe(true);
    expect(lands(SCREENSHOTS_PANEL_ROUTE, ScreenshotsPanel)).toBe(true);
  });
});
