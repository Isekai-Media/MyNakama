/**
 * A role seat's notes file on a terminal brain (Claude): the trusted channel a terminal CLI has is the instruction file
 * it is handed by flag, so the role's preface (rolePreface) is written into a file of its own, on the pattern of the
 * conversation sessions' notes files (codex/conversation/session.ts, claude/conversation/session.ts). Written by the
 * daemon, in a private folder inside the persona's folder (the one the user already trusted), never by a tool.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DEFAULT_RESPONSE_FORMAT } from '@nakama/contracts/personas';
import type { ResponseFormat } from '../../personas/types.js';
import type { BrainRole } from './roleTransport.js';
import { markerRules, PRIVACY_NOTE } from './turnPrompt.js';

export const ROLE_NOTES_DIR = '.nakama-role-notes';

/**
 * Write the role's notes file and return its path. `withPersonaNotes`: the persona's own notes first, then the
 * preface (none for the chat CLI, which is the persona itself), then the privacy note from its one source (no user
 * name on stream: what the CLI knows about the machine is private). The file replaces the persona's notes on the
 * launch line. Without: the preface and the note alone (safe mode off, where the CLI loads the persona's notes itself).
 *
 * Every role is told the reply markers here, from the one `markerRules` the conversation sessions use, just before the
 * privacy note: a persona's notes carry only its personality, and a persona the user made answers chat (Nakama ships no
 * starter persona). Notes that also spell the format (an older persona) get it twice, which is harmless. `format` is the
 * persona's own markers; absent, the default every persona starts with.
 */
export async function writeRoleNotes(opts: { cwd: string; instructionFile: string; role: BrainRole; preface: string | null; withPersonaNotes: boolean; format?: ResponseFormat }): Promise<string> {
  // A persona with no notes path has no notes to copy (the chat CLI now writes this file too).
  const notes = opts.withPersonaNotes && opts.instructionFile
    ? await readFile(resolve(opts.cwd, opts.instructionFile), 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return ''; throw error; })
    : '';
  const folder = join(opts.cwd, ROLE_NOTES_DIR);
  await mkdir(folder, { recursive: true });
  const file = join(folder, `${opts.role}-instructions.md`);
  const parts = [notes.trimEnd(), opts.preface ?? '', markerRules(opts.format ?? DEFAULT_RESPONSE_FORMAT), PRIVACY_NOTE].filter(Boolean);
  await writeFile(file, `${parts.join('\n\n')}\n`, 'utf8');
  return file;
}
