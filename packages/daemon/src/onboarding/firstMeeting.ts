import { appendFile, mkdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { currentKnowledgeRoot } from '../memory/knowledge/current.js';
import { ensureWritable } from '../memory/knowledge/paths.js';
import type { NakamaProfile } from '../settings/profile.js';
import type { FirstMeetingAnswer } from '@nakama/contracts/onboarding';

/** The companion's first memory, relative to the data dir: plain Markdown the brain and the
 *  memory analyst read later. Never sent anywhere. */
export const FIRST_MEETING_FILE = join('memory', 'first-meeting.md');
/** Under the knowledge root: what the companion knows about its human (the Nakama Knowledge Root contract). */
export const ROOT_FIRST_MEETING_FILE = 'you/first-meeting.md';
export const MAX_ANSWER_CHARS = 500;
const MAX_QUESTION_CHARS = 200;
const MAX_ID_CHARS = 40;
const MAX_ANSWERS = 10;
const NOTE_TITLE = '# The first meeting';
const SPOKEN_NOTE = '(said out loud; the words were not kept)';
const UNANSWERED_NOTE = '(no answer)';
const MIC_REFUSED_NOTE = 'The mic was not allowed, so the answers were typed.';
const PROFILE_WORDS: Record<NakamaProfile, string> = { streamer: 'with your stream', desktop: 'on your desktop' };
// Control characters except tab and newline.
const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

type FirstMeetingParse = { ok: true; answers: FirstMeetingAnswer[]; micRefused: boolean } | { ok: false; reason: string };

function clean(value: string, max: number): string {
  return value.replace(CONTROL_CHARS, '').replace(/\r\n?/g, '\n').trim().slice(0, max);
}

/** Validate the panel's body (`FirstMeetingBody`). Untrusted shape; the words are the user's own. */
export function parseFirstMeeting(body: unknown): FirstMeetingParse {
  const raw = body && typeof body === 'object' ? (body as { answers?: unknown }).answers : undefined;
  const mic = body && typeof body === 'object' ? (body as { micRefused?: unknown }).micRefused : undefined;
  if (mic !== undefined && typeof mic !== 'boolean') return { ok: false, reason: 'micRefused must be true or false' };
  if (!Array.isArray(raw) || raw.length > MAX_ANSWERS) return { ok: false, reason: `answers must be a list of at most ${MAX_ANSWERS}` };
  const answers: FirstMeetingAnswer[] = [];
  for (const [i, item] of raw.entries()) {
    const a = item as Partial<Record<keyof FirstMeetingAnswer, unknown>>;
    if (!a || typeof a !== 'object') return { ok: false, reason: `answers[${i}] must be an object` };
    if (typeof a.id !== 'string' || !clean(a.id, MAX_ID_CHARS)) return { ok: false, reason: `answers[${i}].id must name the question` };
    if (typeof a.question !== 'string') return { ok: false, reason: `answers[${i}].question must be text` };
    if (typeof a.answer !== 'string') return { ok: false, reason: `answers[${i}].answer must be text` };
    if (typeof a.spoken !== 'boolean') return { ok: false, reason: `answers[${i}].spoken must be true or false` };
    answers.push({
      id: clean(a.id, MAX_ID_CHARS),
      question: clean(a.question, MAX_QUESTION_CHARS),
      answer: clean(a.answer, MAX_ANSWER_CHARS),
      spoken: a.spoken,
    });
  }
  return { ok: true, answers, micRefused: mic === true };
}

/** Every line inside the quote, so an answer can never forge a heading of the note. */
function quote(text: string): string {
  return text.split('\n').map((line) => `> ${line}`).join('\n');
}

function section(profile: NakamaProfile | null, answers: FirstMeetingAnswer[], at: Date, micRefused: boolean): string {
  const lines = [`## ${at.toISOString().slice(0, 10)}`, ''];
  if (profile) lines.push(`Lives: ${PROFILE_WORDS[profile]}`, '');
  if (micRefused) lines.push(MIC_REFUSED_NOTE, '');
  for (const a of answers) {
    lines.push(`**${a.question || a.id}**`);
    if (a.answer) lines.push(quote(a.answer));
    if (a.spoken) lines.push(SPOKEN_NOTE);
    if (!a.answer && !a.spoken) lines.push(UNANSWERED_NOTE);
    lines.push('');
  }
  return lines.join('\n');
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Append this meeting as a dated section; a re-run adds one and never replaces the first. */
export async function writeFirstMeeting(
  dataDir: string,
  meeting: { profile: NakamaProfile | null; answers: FirstMeetingAnswer[]; at: Date; micRefused?: boolean },
): Promise<void> {
  const root = currentKnowledgeRoot();
  // Under the knowledge root, the real folders are checked (memory/knowledge/paths.ts); without one, the app-private place.
  const path = root ? await ensureWritable(root, ROOT_FIRST_MEETING_FILE) : join(dataDir, FIRST_MEETING_FILE);
  if (!root) await mkdir(dirname(path), { recursive: true });
  // A new note starts with its title; a later meeting starts after a blank line.
  const head = (await exists(path)) ? '\n' : `${NOTE_TITLE}\n\nWhat you told your companion when you first met.\n\n`;
  await appendFile(path, head + section(meeting.profile, meeting.answers, meeting.at, meeting.micRefused === true), 'utf-8');
}

/**
 * The first meeting's text from where `writeFirstMeeting` puts it: under the knowledge root when there is one, else
 * the app-private file (also read when the root has none yet, as a root chosen later holds nothing until the migration
 * copies it). Empty when neither exists. Read only; nothing is created.
 */
export async function readFirstMeetingText(dataDir: string): Promise<string> {
  const root = currentKnowledgeRoot();
  const read = (path: string) => readFile(path, 'utf-8').catch(() => '');
  const underRoot = root ? await read(join(root, ROOT_FIRST_MEETING_FILE)) : '';
  return underRoot || read(join(dataDir, FIRST_MEETING_FILE));
}

/**
 * THE NAME THE DAY'S LINES USE (the morning hello, the good night): the stored setting (`userName`), else,
 * once per daemon run, the name from the first meeting's file, which is then kept as the setting (`keep`) so the briefs
 * and every later read find it there. A name already stored is never replaced by the file's.
 */
export function userNameReader(deps: {
  stored: () => string | null | undefined;
  readText: () => Promise<string>;
  parse: (text: string) => string | null;
  keep: (name: string) => Promise<string | null>;
}): () => Promise<string | null> {
  let looked = false;
  return async () => {
    const stored = deps.stored();
    if (stored) return stored;
    if (looked) return null;
    looked = true;
    const found = deps.parse(await deps.readText().catch(() => ''));
    if (!found) return null;
    return (await deps.keep(found).catch(() => null)) ?? found;
  };
}
