/** The first meeting's answers become the companion's first memory: plain text in the data folder. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FIRST_MEETING_FILE, MAX_ANSWER_CHARS, ROOT_FIRST_MEETING_FILE, parseFirstMeeting, readFirstMeetingText, userNameReader, writeFirstMeeting } from './firstMeeting.js';
import { nameFromFirstMeeting } from '../brain/agents/day.js';
import { setKnowledgeRootSource } from '../memory/knowledge/current.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'nakama-first-meeting-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const answer = (id: string, text: string, spoken = false) => ({ id, question: `Question ${id}?`, answer: text, spoken });

describe('parseFirstMeeting', () => {
  it('reads the mic refusal: true only when the body says so', () => {
    const refused = parseFirstMeeting({ answers: [answer('name', 'Mo')], micRefused: true });
    const plain = parseFirstMeeting({ answers: [answer('name', 'Mo')] });
    expect(refused.ok && refused.micRefused).toBe(true);
    expect(plain.ok && plain.micRefused).toBe(false);
  });

  it('accepts up to the three answers, typed or spoken', () => {
    const parsed = parseFirstMeeting({ answers: [answer('name', 'Mo'), answer('loves', '', true), answer('company', 'quiet')] });
    expect(parsed.ok).toBe(true);
  });

  it.each([
    [{}, 'answers'],
    [{ answers: 'Mo' }, 'answers'],
    [{ answers: [{ id: 'name', question: 'Q?', answer: 7, spoken: false }] }, 'answer'],
    [{ answers: [{ id: '', question: 'Q?', answer: 'x', spoken: false }] }, 'id'],
    [{ answers: Array.from({ length: 11 }, (_, i) => answer(`q${i}`, 'x')) }, 'answers'],
    [{ answers: [], micRefused: 'yes' }, 'micRefused'],
  ])('refuses %j', (body, word) => {
    const parsed = parseFirstMeeting(body);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toContain(word);
  });

  it('caps the length and strips control characters, keeping the words', () => {
    const parsed = parseFirstMeeting({ answers: [answer('name', `Mo\u0000\u0007 ${'a'.repeat(MAX_ANSWER_CHARS + 50)}`)] });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.answers[0]!.answer.startsWith('Mo ')).toBe(true);
      expect(parsed.answers[0]!.answer.length).toBe(MAX_ANSWER_CHARS);
    }
  });
});

describe('writeFirstMeeting', () => {
  it('writes a plain dated note with each question and answer, and how it was given', async () => {
    const parsed = parseFirstMeeting({ answers: [answer('name', 'Mo'), answer('loves', '', true)] });
    if (!parsed.ok) throw new Error(parsed.reason);
    await writeFirstMeeting(dir, { profile: 'desktop', answers: parsed.answers, at: new Date('2026-10-16T01:00:00.000Z') });
    const note = await readFile(join(dir, FIRST_MEETING_FILE), 'utf8');
    expect(note).toContain('# The first meeting');
    expect(note).toContain('## 2026-10-16');
    expect(note).toContain('Lives: on your desktop');
    expect(note).toContain('Question name?');
    expect(note).toContain('> Mo');
    expect(note).toContain('(said out loud; the words were not kept)');
  });

  it('a second meeting (onboarding re-run) is added, never replacing the first', async () => {
    const first = parseFirstMeeting({ answers: [answer('name', 'Mo')] });
    const second = parseFirstMeeting({ answers: [answer('name', 'Momo')] });
    if (!first.ok || !second.ok) throw new Error('parse');
    await writeFirstMeeting(dir, { profile: 'streamer', answers: first.answers, at: new Date('2026-10-16T01:00:00.000Z') });
    await writeFirstMeeting(dir, { profile: 'streamer', answers: second.answers, at: new Date('2026-10-17T01:00:00.000Z') });
    const note = await readFile(join(dir, FIRST_MEETING_FILE), 'utf8');
    expect(note).toContain('> Mo\n');
    expect(note).toContain('> Momo');
    expect(note.indexOf('2026-10-16')).toBeLessThan(note.indexOf('2026-10-17'));
    expect(note.match(/# The first meeting/g)).toHaveLength(1);
    expect(note).toContain('\n\n## 2026-10-17'); // a blank line before each appended meeting
  });

  it('keeps a multi-line answer inside its quote, so it cannot forge a heading', async () => {
    const parsed = parseFirstMeeting({ answers: [answer('loves', 'games\n## Fake heading')] });
    if (!parsed.ok) throw new Error(parsed.reason);
    await writeFirstMeeting(dir, { profile: null, answers: parsed.answers, at: new Date('2026-10-16T01:00:00.000Z') });
    const note = await readFile(join(dir, FIRST_MEETING_FILE), 'utf8');
    expect(note).toContain('> games\n> ## Fake heading');
    expect(note).not.toMatch(/^## Fake heading/m);
  });
});

describe('the day reads the name where the first run wrote it', () => {
  const meeting = (name: string) => ({ profile: 'desktop' as const, answers: [{ id: 'name', question: 'What should I call you?', answer: name, spoken: false }], at: new Date('2026-12-07T01:00:00.000Z') });

  it('reads the app-private file when there is no knowledge root', async () => {
    await writeFirstMeeting(dir, meeting('Mo'));
    expect(nameFromFirstMeeting(await readFirstMeetingText(dir))).toBe('Mo');
  });

  it('reads the file under the knowledge root when the first run wrote it there (the defect: the old reader missed it)', async () => {
    const root = join(dir, 'root');
    await mkdir(root, { recursive: true });
    setKnowledgeRootSource(() => root);
    try {
      await writeFirstMeeting(dir, meeting('Ana'));
      expect(await readFile(join(root, ROOT_FIRST_MEETING_FILE), 'utf-8')).toContain('Ana');
      expect(nameFromFirstMeeting(await readFile(join(dir, FIRST_MEETING_FILE), 'utf-8').catch(() => ''))).toBeNull();
      expect(nameFromFirstMeeting(await readFirstMeetingText(dir))).toBe('Ana');
    } finally {
      setKnowledgeRootSource(null);
    }
  });

  it('is empty, and creates nothing, when neither file exists', async () => {
    expect(await readFirstMeetingText(join(dir, 'none'))).toBe('');
  });
});

describe('userNameReader', () => {
  it('reads the stored setting and never the file while one is stored', async () => {
    const readText = vi.fn(async () => '**What should I call you?**\n> Other');
    const read = userNameReader({ stored: () => 'Sam', readText, parse: nameFromFirstMeeting, keep: vi.fn() });
    expect(await read()).toBe('Sam');
    expect(readText).not.toHaveBeenCalled();
  });

  it('falls back once to the first meeting, keeps the name as the setting, and never reads the file again', async () => {
    let stored: string | null = null;
    const readText = vi.fn(async () => '**What should I call you?**\n> Mo');
    const keep = vi.fn(async (name: string) => { stored = name; return name; });
    const read = userNameReader({ stored: () => stored, readText, parse: nameFromFirstMeeting, keep });
    expect(await read()).toBe('Mo');
    expect(await read()).toBe('Mo');
    expect(readText).toHaveBeenCalledTimes(1);
    expect(keep).toHaveBeenCalledWith('Mo');
  });

  it('with no name anywhere, looks once and answers none', async () => {
    const readText = vi.fn(async () => '');
    const read = userNameReader({ stored: () => null, readText, parse: nameFromFirstMeeting, keep: vi.fn() });
    expect(await read()).toBeNull();
    expect(await read()).toBeNull();
    expect(readText).toHaveBeenCalledTimes(1);
  });

  it('a failed keep still answers the name found', async () => {
    const read = userNameReader({ stored: () => null, readText: async () => '**What should I call you?**\n> Mo', parse: nameFromFirstMeeting, keep: async () => { throw new Error('disk'); } });
    expect(await read()).toBe('Mo');
  });
});
