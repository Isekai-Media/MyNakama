import { expect, it } from 'vitest';
import { SETTINGS_PANELS, panelById } from './registry.ts';

const TECHNICAL = /\b(cli|tts|api|websocket|daemon|model|llm|sb|obs)\b/i;

it('every panel has a plain title and exactly one sentence', () => {
  for (const panel of SETTINGS_PANELS) {
    expect(panel.title).not.toMatch(TECHNICAL);
    const sentences = panel.sentence.trim().split(/[.!?](\s|$)/).filter((s) => s && s.trim());
    expect(sentences, panel.id).toHaveLength(1);
    expect(panel.sentence.trim().endsWith('.')).toBe(true);
  }
});

it('ids are unique and the reference rows are there, plus the first run', () => {
  const ids = SETTINGS_PANELS.map((p) => p.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ['companion', 'memories', 'brain', 'privacy', 'firstRun', 'appearance']) expect(ids).toContain(id);
});

it('finds a panel by id', () => {
  expect(panelById('brain')?.title).toBe('Brain');
  expect(panelById('nope')).toBeUndefined();
});

it('no More row is streamer-only (the streamer parts live in the Streamer tab)', () => {
  expect(SETTINGS_PANELS.every((p) => !('streamerOnly' in p))).toBe(true);
});

it('"How you use Nakama" is gone, and no row reaches a profile panel', () => {
  expect(panelById('profile')).toBeUndefined();
  expect(SETTINGS_PANELS.some((p) => /how you use nakama/i.test(p.title))).toBe(false);
});

it('the Voice row shows the Voice Library line and voice install, with tier offers hidden', async () => {
  const { VoiceLibraryNotice } = await import('../../../components/VoiceLibraryNotice.tsx');
  const { VoiceTierPanel } = await import('../../../components/VoiceTierPanel.tsx');
  const Panel = panelById('voice')!.Panel as () => any;
  const kids = [Panel().props.children].flat().filter(Boolean);
  const { Card } = await import('@nakama/kit');
  const { VoiceInstallPanel } = await import('../../../voice/install/VoiceInstallPanel.tsx');
  expect(kids.map((k: any) => k.type)).toEqual([VoiceLibraryNotice, Card]);
  expect(kids.some((k: any) => k.type === VoiceTierPanel)).toBe(false);
  expect(kids[1].props.children.type).toBe(VoiceInstallPanel);
});
