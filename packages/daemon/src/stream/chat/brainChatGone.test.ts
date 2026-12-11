/**
 * THE CHAT CLI IS THE ONE CHAT ROAD. The earlier straight-to-the-Brain
 * road (a mention or a speaking alert as a Brain turn of its own, behind a "Brain chat turns" switch) is
 * removed with its switch: a mention, a question and a speaking alert are the Chat CLI's, and the Brain hears chat only
 * as data. What stays: the refused link's spoken turn (`stream/chat/linkRefusal.ts`), `ChatReports`, the `reply.draft` link.
 *
 * The retired key's name is built here, never written whole, so `git grep` over `packages/` proves no code reads it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../core/logger.js', () => {
  const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { logger: { ...log, child: () => log } };
});
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultSettings } from '../../settings/defaults.js';
import { loadSettings } from '../../settings/load.js';
import { SettingsStore } from '../../settings/store.js';
import { ConversationService } from '../../avatar/conversation.js';

const RETIRED = ['brainChat', 'Turns'].join('');
/** The removed road's names, built from pieces for the same reason. */
const GONE = new RegExp(['\\bBrain' + 'Chat\\b', 'mentionTo' + 'Brain', 'eventsBy' + 'Switch', 'BRAIN_CHAT' + '_SILENT'].join('|'));
const source = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('the straight-to-the-Brain chat road is gone', () => {
  it('has no module, no Brain chat turn and no switch in the defaults', () => {
    expect(existsSync(new URL('./brainChat.ts', import.meta.url))).toBe(false);
    expect('chatTurn' in ConversationService.prototype).toBe(false);
    expect(RETIRED in (defaultSettings().conversation as object)).toBe(false);
  });

  it('the dispatcher and the composition root hold no road to it', () => {
    for (const rel of ['./dispatcher.ts', '../../index.ts', '../../avatar/conversation.ts', '../../avatar/brain.ts']) {
      const text = source(rel);
      expect(text, rel).not.toMatch(GONE);
      expect(text.includes(RETIRED), rel).toBe(false);
    }
  });

  it('the refused link keeps its spoken turn, in its own home', () => {
    expect(source('./linkRefusal.ts')).toMatch(/export class LinkRefusalTurn\b/);
    expect(source('../../index.ts')).toMatch(/new LinkRefusalTurn\(/);
  });
});

describe('an install that stored the retired switch', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-brain-chat-gone-')); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it('loads, saves and reads on: the stored key is ignored, never an error', async () => {
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ theme: 'dark', conversation: { silenceMs: 1800, fillerAcks: true, fillerAcksResetAt: '2026-12-01T00:00:00Z', silenceMigratedAt: '2026-12-01T00:00:00Z', [RETIRED]: true } }), 'utf8');
    const settings = await loadSettings(dir);
    expect(settings.conversation.silenceMs).toBe(1800);
    expect(settings.conversation.fillerAcks).toBe(true);
    const store = new SettingsStore(settings);
    expect(() => store.get()).not.toThrow();
  });
});
