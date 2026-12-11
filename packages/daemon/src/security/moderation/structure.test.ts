/** How the module is arranged, where the review asked for it (B2, B4, B5, B6). Read from the source. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as gate from './gate.js';
import * as proof from './proof.js';
import { MODERATION_ACTIONS } from './actions.js';
import { YOUTUBE_ID_SHAPE } from '../../stream/streamerBot/parser.js';
import { YOUTUBE_ID_SHAPE as CONTRACT_YOUTUBE_ID_SHAPE } from '@nakama/contracts/chat';

const SRC = join(__dirname, '..', '..');
const read = (file: string) => readFileSync(join(SRC, file), 'utf8');
/** A module of the contracts package, where the types and constants both sides share are declared. */
const readContract = (file: string) => readFileSync(join(SRC, '..', '..', 'contracts', 'src', file), 'utf8');

describe('B2: the log types sit outside the module', () => {
  it('moderationLog.ts holds types only, and imports nothing but the contracts package, where the event is declared', () => {
    const text = read('stream/chat/moderationLog.ts');
    expect((text.match(/^\s*import\b.*$/gm) ?? []).map((line) => line.trim())).toEqual(["import type { ModerationRefusal } from '@nakama/contracts/chat';"]);
    expect(text).not.toMatch(/^\s*export\s+(?:const|function|class|let|var|default)\b/m);
    expect(text).toMatch(/export type \{[^}]*ModerationActionEvent[^}]*\} from '@nakama\/contracts\/chat'/);
    expect(readContract('chat.ts')).toMatch(/export interface ModerationActionEvent/);
  });

  it('the wiring lines for both event unions stay outside what reach.test.ts refuses', () => {
    const GATE_IMPORT = /from\s+['"][^'"]*(?:security\/moderation\/|moderation\/(?:gate|actions|secret)|routes\/moderation|\.\/moderation)[^'"]*['"]/;
    expect("import type { ModerationActionEvent } from './stream/chat/moderationLog.js';").not.toMatch(GATE_IMPORT);
    expect("import type { ModerationActionEvent } from '../../../daemon/src/stream/chat/moderationLog.ts';").not.toMatch(GATE_IMPORT);
  });
});

describe('B4: the proof has its own module', () => {
  it('the signer the security pin imports from gate.ts is the one in proof.ts', () => {
    expect(gate.signModeration).toBe(proof.signModeration);
  });

  it('gate.ts holds no crypto', () => {
    expect(read('security/moderation/gate.ts')).not.toMatch(/node:crypto|createHmac|timingSafeEqual/);
  });
});

describe('B5: per-action knowledge lives in one table', () => {
  it('gate.ts names no action and no platform, and casts neither', () => {
    const text = read('security/moderation/gate.ts');
    expect(text).not.toMatch(/'(?:timeout|ban|delete-message|twitch|youtube|kick)'/);
    expect(text).not.toMatch(/\bas (?:string|ModerationAction|ModerationPlatform)\b/);
  });

  it('every row in the table has a name and at least one target', () => {
    const rows = Object.values(MODERATION_ACTIONS).flatMap((actions) => Object.values(actions));
    expect(rows).toHaveLength(8);
    for (const row of rows) {
      expect(row.name).toMatch(/^Nakama /);
      expect(row.targets.length).toBeGreaterThan(0);
    }
  });
});

describe('B6: one constant for a YouTube id', () => {
  it('the parser and the executor share it', () => {
    // The executor's table is declared in the contracts package, beside the one constant it and the parser share.
    expect(readContract('security.ts')).toMatch(/import \{[^}]*YOUTUBE_ID_SHAPE[^}]*\} from '.\/chat\.js'/);
    expect(YOUTUBE_ID_SHAPE).toBe(CONTRACT_YOUTUBE_ID_SHAPE);
    expect(read('stream/streamerBot/parser.ts').match(/YOUTUBE_ID_SHAPE/g)?.length).toBeGreaterThanOrEqual(2);
    expect(read('stream/streamerBot/parser.ts')).not.toMatch(/BROADCAST_ID_SHAPE/);
  });

  it('it takes a real channel id and a real video id, and nothing rewritten', () => {
    expect(YOUTUBE_ID_SHAPE.test('UC0000000000000000000001')).toBe(true);
    expect(YOUTUBE_ID_SHAPE.test('placeholder_video')).toBe(true);
    expect(YOUTUBE_ID_SHAPE.test('UCabc\n')).toBe(false);
    expect(YOUTUBE_ID_SHAPE.test('ＵＣ')).toBe(false);
  });
});
