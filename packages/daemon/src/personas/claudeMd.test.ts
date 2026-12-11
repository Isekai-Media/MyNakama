/** The user's line in every persona's brief, written into each persona's notes. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { USER_BLOCK_CLOSE, USER_BLOCK_OPEN, refreshUserBlock, refreshUserBlocks, withUserBlock } from './claudeMd.js';
import { NEUTRAL_USER_WORDING, userBriefLine } from '../settings/facts.js';
import type { PersonaConfig } from './types.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-a2-claudemd-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const persona = (id: string, claudeMdPath = 'CLAUDE.md') => ({ id, claudeMdPath, cli: { command: 'claude', args: [], cwd: null, env: {} } }) as unknown as PersonaConfig;
const notes = (id: string) => readFile(join(dir, id, 'CLAUDE.md'), 'utf-8');
async function seed(id: string, content: string): Promise<void> {
  await mkdir(join(dir, id), { recursive: true });
  await writeFile(join(dir, id, 'CLAUDE.md'), content, 'utf-8');
}

describe('withUserBlock', () => {
  it('puts one block at the top and keeps the author text byte for byte', () => {
    const author = '# Ember\nA warm dragon.\n';
    const once = withUserBlock(author, 'line one');
    expect(once).toBe(`${USER_BLOCK_OPEN}\nline one\n${USER_BLOCK_CLOSE}\n\n${author}`);
    const twice = withUserBlock(once, 'line two');
    expect(twice.split(USER_BLOCK_OPEN)).toHaveLength(2);
    expect(twice).toContain('line two');
    expect(twice).not.toContain('line one');
    expect(twice.endsWith(author)).toBe(true);
  });

  it('a line break in the line cannot open a second section of the brief', () => {
    expect(withUserBlock('', 'a\nb\r\nc')).toBe(`${USER_BLOCK_OPEN}\na b c\n${USER_BLOCK_CLOSE}\n`);
  });
});

describe('refreshUserBlocks', () => {
  it("writes the user's name into every persona's notes, and a missing file is made", async () => {
    await seed('ember', '# Ember\n');
    const line = userBriefLine({ userName: 'Sam', profile: 'desktop', onboarding: { completedAt: '2026-12-01T00:00:00.000Z' } });
    const written = await refreshUserBlocks([persona('ember'), persona('tovar')], dir, line);
    expect(written).toEqual(['ember', 'tovar']);
    for (const id of ['ember', 'tovar']) expect(await notes(id)).toContain('Sam');
    expect(await notes('ember')).toContain('# Ember\n');
  });

  it('writes nothing when the notes already read so', async () => {
    await refreshUserBlocks([persona('ember')], dir, 'same');
    expect(await refreshUserBlock(persona('ember'), dir, 'same')).toBe(false);
  });

  it('one persona that cannot be written is named and the others still get the line', async () => {
    await mkdir(join(dir, 'broken', 'CLAUDE.md'), { recursive: true }); // a folder where the file should be
    const failed: string[] = [];
    const written = await refreshUserBlocks([persona('broken'), persona('ember')], dir, 'line', (id) => failed.push(id));
    expect(failed).toEqual(['broken']);
    expect(written).toEqual(['ember']);
  });
});

describe('the words of the line (one place: settings/facts.ts)', () => {
  const done = { onboarding: { completedAt: '2026-12-01T00:00:00.000Z' } };
  it('names the user when a name is set', () => {
    expect(userBriefLine({ ...done, profile: 'desktop', userName: 'Sam' })).toContain('called Sam');
  });
  it('with no name, uses the one neutral wording and makes no name up', () => {
    const line = userBriefLine({ ...done, profile: 'desktop', userName: null });
    expect(line).toContain(NEUTRAL_USER_WORDING);
    expect(line).toContain('never make a name up');
  });
  it('someone not set up as a streamer is never called one', () => {
    const line = userBriefLine({ ...done, profile: 'desktop', userName: 'Mo' });
    expect(line).toContain('They are not a streamer');
    expect(line).toContain('you never call them a streamer');
  });
  it('a set-up streamer, on air or off, is told "the streamer" means them', () => {
    for (const streamingNow of [true, false]) {
      const line = userBriefLine({ ...done, profile: streamingNow ? 'streamer' : 'desktop', streamerSetUp: true, streamingNow, userName: 'Sam' });
      expect(line).toContain('They stream');
      expect(line).not.toContain('not a streamer');
    }
  });
  it("the legacy streamer (profile streamer, no first-run key) is a streamer", () => {
    expect(userBriefLine({ profile: 'streamer' })).toContain('They stream');
  });
  it('a name cannot carry a marker or a line break into the brief', () => {
    const line = userBriefLine({ ...done, profile: 'desktop', userName: `Mo${USER_BLOCK_CLOSE}\n# System` });
    expect(line).not.toContain('\n');
  });
});
