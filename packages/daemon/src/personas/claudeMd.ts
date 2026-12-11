import { readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { atomicWriteFile } from '../core/atomicWrite.js';
import type { PersonaConfig } from './types.js';

/**
 * Resolve the persona's CLAUDE.md path. Relative paths resolve against the
 * persona's cwd (`<personasDir>/<id>/` when persona.cli.cwd is null).
 */
function resolveClaudeMdPath(
  persona: PersonaConfig,
  personaDir: string,
): string {
  const cwd = persona.cli.cwd ?? personaDir;
  return isAbsolute(persona.claudeMdPath)
    ? persona.claudeMdPath
    : resolve(cwd, persona.claudeMdPath);
}

interface ClaudeMdReadResult {
  path: string;
  /** Empty string when the file doesn't exist yet — caller renders a blank editor. */
  content: string;
  exists: boolean;
}

export async function readClaudeMd(
  persona: PersonaConfig,
  personasDir: string,
): Promise<ClaudeMdReadResult> {
  const personaDir = join(personasDir, persona.id);
  const path = resolveClaudeMdPath(persona, personaDir);
  try {
    const content = await readFile(path, 'utf-8');
    return { path, content, exists: true };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { path, content: '', exists: false };
    }
    throw err;
  }
}

export async function writeClaudeMd(
  persona: PersonaConfig,
  personasDir: string,
  content: string,
): Promise<string> {
  const personaDir = join(personasDir, persona.id);
  const path = resolveClaudeMdPath(persona, personaDir);
  await atomicWriteFile(path, content);
  return path;
}

/**
 * Fields that, if changed, require the persona's CLI to be restarted for
 * the new value to take effect. claude doesn't re-read CLAUDE.md or its
 * own env without a fresh process.
 */
export function restartRequired(prev: PersonaConfig, next: PersonaConfig): boolean {
  if (prev.cli.command !== next.cli.command) return true;
  if (prev.cli.cwd !== next.cli.cwd) return true;
  if (prev.claudeMdPath !== next.claudeMdPath) return true;
  if (JSON.stringify(prev.cli.args) !== JSON.stringify(next.cli.args)) return true;
  if (JSON.stringify(prev.cli.env) !== JSON.stringify(next.cli.env)) return true;
  if (
    JSON.stringify(prev.responseFormat) !== JSON.stringify(next.responseFormat)
  )
    return true;
  return false;
}

/**
 * THE USER'S LINE in every persona's brief. Each persona's notes file (its CLAUDE.md, handed to every CLI of
 * the persona: the brain, the chat seat and the data seat) carries one block Nakama owns, between these two markers,
 * at the top. Its words come from one place (`settings/facts.ts` `userBriefLine`); edits inside the block are replaced
 * at the next refresh, and everything outside it is the persona author's, kept byte for byte. A CLI reads the file at
 * its start, so a change reaches a persona that is on at its next On.
 */
export const USER_BLOCK_OPEN = '<!-- nakama:user (written by Nakama from Settings; edits inside are replaced) -->';
export const USER_BLOCK_CLOSE = '<!-- /nakama:user -->';
const USER_BLOCK = new RegExp(`${escapeRegExp(USER_BLOCK_OPEN)}[\\s\\S]*?${escapeRegExp(USER_BLOCK_CLOSE)}\\n*`, 'g');

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The notes with the user's block (one, at the top) and the author's text after it, unchanged. */
export function withUserBlock(content: string, line: string): string {
  const rest = content.replace(USER_BLOCK, '');
  const block = `${USER_BLOCK_OPEN}\n${line.replace(/\r?\n/g, ' ')}\n${USER_BLOCK_CLOSE}\n`;
  return rest ? `${block}\n${rest}` : block;
}

/** Write the user's block into one persona's notes (made when missing); nothing is written when it already reads so.
 *  True = written. */
export async function refreshUserBlock(persona: PersonaConfig, personasDir: string, line: string): Promise<boolean> {
  if (!persona.claudeMdPath) return false; // a persona with no notes path has no notes file to carry the line
  const current = await readClaudeMd(persona, personasDir);
  const next = withUserBlock(current.content, line);
  if (current.exists && next === current.content) return false;
  await writeClaudeMd(persona, personasDir, next);
  return true;
}

/** Every persona's notes, each on its own: one that cannot be written is named and the others still get the line. */
export async function refreshUserBlocks(
  personas: readonly PersonaConfig[],
  personasDir: string,
  line: string,
  onError: (personaId: string, error: unknown) => void = () => undefined,
): Promise<string[]> {
  const written: string[] = [];
  for (const persona of personas) {
    try {
      if (await refreshUserBlock(persona, personasDir, line)) written.push(persona.id);
    } catch (error) {
      onError(persona.id, error);
    }
  }
  return written;
}
