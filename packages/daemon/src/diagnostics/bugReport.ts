/**
 * The bug report file (the daemon half): ONE text file the user attaches to a GitHub issue, written
 * into `<dataDir>/bug-reports` and never sent anywhere. It holds today's daemon log parts, the shell's crash text if any,
 * the app's version and commit, the OS, and the load timeline if there is one. Nothing secret goes in: every log line is
 * redacted again by the logger's own `LOG_REDACT_PATHS` (at any depth, so an older or nested line is caught too) and every
 * secret setting value the caller names is cut from the text wherever it appears. Nothing names the user or the PC: the
 * home folder is written as `~` in any slash form or case, and the Windows user name and PC name are cut. No setting, memory or persona file is
 * read. The file is capped at `BUG_REPORT_MAX_BYTES`; an oversized log is cut from its oldest end and the file says so.
 */
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { arch, homedir, hostname, platform, release, userInfo } from 'node:os';
import { join } from 'node:path';
import { BUG_REPORT_MAX_BYTES, type BugReportShare } from '@nakama/contracts/logs';
import { LOG_REDACT_PATHS } from '../core/logger.js';
import { STDERR_LOG_FILE, dayKey, parseLogFileName } from '../core/logFileName.js';

const CENSOR = '[Redacted]';
/** The shell's crash text is the tail that matters; the logs get the rest of the cap. */
const STDERR_TAIL_BYTES = 64 * 1024;
/** A timeline bigger than this is not the daemon's own (it keeps 20 runs of 64 steps); it is left out with a line. */
const TIMELINE_MAX_BYTES = 256 * 1024;
/** How many reports the folder keeps; the oldest goes first, so the folder never grows without end. */
export const BUG_REPORT_KEEP = 5;
const REPORT_NAME = /^nakama-bug-report-.*\.txt$/;

/**
 * The user-facing words. DRAFTS: the final wording of public text is not settled yet; the answer
 * carries `wordingDraft: true` until it is.
 */
export const BUG_REPORT_WORDS = {
  conversation: 'This file may hold conversation text: what you said to your companion and what it said back. Read it before you share it.',
  publicIssue: 'Attach this file to a new issue on Nakama\'s GitHub page. Nakama has not sent it anywhere.',
  privateSecurity: 'This is a security problem, so please do not post it in public issues. Follow the private route in the repo\'s SECURITY.md instead. Nakama has not sent it anywhere.',
  failed: 'The bug report could not be written. Your logs are still in the logs folder.',
} as const;

export interface AppFacts {
  version: string;
  commit: string;
  os: string;
}

export interface BugReportInput {
  /** The logger's own `logDir()`; never a second copy of the path. */
  logsDir: string;
  reportsDir: string;
  app: AppFacts;
  /** The live load timeline snapshot, or null when there is none. */
  timeline: unknown;
  /** Every secret setting's current value (the Streamer.bot password, …); empty values are ignored. */
  secretValues: readonly string[];
  security: boolean;
  /** Who the file must not name; this machine's `machineFacts()` when omitted. */
  privacy?: PrivacyFacts;
  now?: Date;
  maxBytes?: number;
}

interface BugReportFile {
  path: string;
  bytes: number;
  contents: string[];
  cut: boolean;
  share: BugReportShare;
}

/** The key names the logger censors, taken from its own paths (`*.token` → `token`): one list, never a copy. */
const REDACTED_KEYS = new Set(LOG_REDACT_PATHS.map((p) => p.slice(p.lastIndexOf('.') + 1).toLowerCase()));

function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, REDACTED_KEYS.has(k.toLowerCase()) ? CENSOR : redactValue(v)]),
    );
  }
  return value;
}

/** pino stamps every line with the PC's name; a file meant for a public issue leaves it out. */
function withoutHost(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const { hostname: _hostname, ...rest } = value as Record<string, unknown>;
  return rest;
}

/** Who and where the report must not name: the home folder, the Windows user name, the PC's name. */
interface PrivacyFacts {
  home: string;
  userName: string;
  hostName: string;
}

/** This machine's facts, read when the report is written. A fact the OS will not give is an empty string (skipped). */
function machineFacts(): PrivacyFacts {
  let userName = '';
  try { userName = userInfo().username; } catch { /* no user record: nothing to cut */ }
  return { home: homedir(), userName, hostName: hostname() };
}

/** A name shorter than this would cut ordinary words ("a", "jo"); it is not used. */
const MIN_NAME_LENGTH = 3;
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Any run of slashes of either kind: covers `\`, `/`, mixed, and JSON's escaped `\\`. */
const SEP = '[\\\\/]+';
const NOT_WORD_AFTER = '(?![A-Za-z0-9])';
const NOT_WORD_BEFORE = '(?<![A-Za-z0-9])';

/**
 * The home folder as one case-blind pattern that any slash form matches: `C:\Users\x`, `C:/Users/x`, mixed, the
 * JSON-escaped `C:\\Users\\x`, and Git Bash's `/c/Users/x`. Null for an empty home.
 */
function homePattern(home: string): RegExp | null {
  const parts = home.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return null;
  const drive = /^([A-Za-z]):$/.exec(parts[0]!);
  const rest = (drive ? parts.slice(1) : parts).map(escapeRe);
  const head = drive ? `(?:${drive[1]}:|${SEP}${drive[1]})` : '';
  return new RegExp(`${head}${rest.map((p) => `${SEP}${p}`).join('')}${NOT_WORD_AFTER}`, 'gi');
}

function namePattern(name: string): RegExp | null {
  return name.length >= MIN_NAME_LENGTH ? new RegExp(`${NOT_WORD_BEFORE}${escapeRe(name)}${NOT_WORD_AFTER}`, 'gi') : null;
}

/** The text pass every line goes through: secret values cut, the home folder written as `~`, then the names cut. */
function textScrubber(secretValues: readonly string[], privacy: PrivacyFacts): (text: string) => string {
  const home = homePattern(privacy.home);
  const user = namePattern(privacy.userName);
  const host = namePattern(privacy.hostName);
  return (text) => {
    let out = text;
    for (const secret of secretValues) if (secret) out = out.split(secret).join(CENSOR);
    if (home) out = out.replace(home, '~');
    if (user) out = out.replace(user, '[user]');
    if (host) out = out.replace(host, '[pc]');
    return out;
  };
}

/** One log line made safe; the scrubber is built once per report. */
function lineScrubber(secretValues: readonly string[], privacy: PrivacyFacts): (line: string) => string {
  const text = textScrubber(secretValues, privacy);
  return (line) => {
    let out = line;
    if (line.trimStart().startsWith('{')) {
      try { out = JSON.stringify(redactValue(withoutHost(JSON.parse(line)))); } catch { /* not JSON: text scrub only */ }
    }
    return text(out);
  };
}

const NO_ONE: PrivacyFacts = { home: '', userName: '', hostName: '' };

/**
 * One log line made safe: the PC's name field dropped, JSON lines censored by key at any depth, every secret value cut,
 * the home folder written as `~`, and the user and PC names cut where they stand alone.
 */
export function redactLine(line: string, secretValues: readonly string[], privacy: PrivacyFacts = NO_ONE): string {
  return lineScrubber(secretValues, privacy)(line);
}

/** The OS line: platform, release and architecture, and the runtime. No user name, host name or path. */
export function osFacts(): string {
  return `${platform()} ${release()} ${arch()}, node ${process.version}`;
}

/** Keeps the newest lines that fit `budget` bytes; returns them and how many older lines were cut. */
function tailLines(lines: string[], budget: number): { kept: string[]; cutLines: number } {
  const kept: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const bytes = Buffer.byteLength(lines[i]!) + 1;
    if (used + bytes > budget) return { kept: kept.reverse(), cutLines: i + 1 };
    kept.push(lines[i]!);
    used += bytes;
  }
  return { kept: kept.reverse(), cutLines: 0 };
}

async function readText(path: string): Promise<string | null> {
  try { return await readFile(path, 'utf8'); } catch { return null; }
}

function splitLines(text: string): string[] {
  return text.split(/\r?\n/).filter((l) => l.length > 0);
}

function stamp(at: Date): string {
  return at.toISOString().replace(/[:.]/g, '-');
}

export async function writeBugReport(input: BugReportInput): Promise<BugReportFile> {
  const now = input.now ?? new Date();
  const maxBytes = input.maxBytes ?? BUG_REPORT_MAX_BYTES;
  const day = dayKey(now);
  const scrub = lineScrubber(input.secretValues, input.privacy ?? machineFacts());
  const contents: string[] = [];

  const head = [
    'Nakama bug report',
    `Written: ${now.toISOString()}`,
    BUG_REPORT_WORDS.conversation,
    '',
    '== About ==',
    `Nakama version: ${input.app.version}`,
    `Commit: ${input.app.commit}`,
    `OS: ${input.app.os}`,
  ];
  contents.push('The app\'s version and commit, and your operating system');

  const timelineJson = input.timeline == null ? null : JSON.stringify(input.timeline);
  head.push('', '== Load timeline ==');
  if (timelineJson === null) head.push('(none recorded)');
  else if (Buffer.byteLength(timelineJson) > TIMELINE_MAX_BYTES) head.push('(left out: larger than the report allows)');
  else { head.push(scrub(timelineJson)); contents.push('How long the app took to start (the load timeline)'); }

  const stderr = await readText(join(input.logsDir, STDERR_LOG_FILE));
  const crash = stderr === null ? null : tailLines(splitLines(stderr).map(scrub), STDERR_TAIL_BYTES);
  const crashBlock = crash === null ? [] : [
    '', '== Crash text from the desktop shell ==',
    ...(crash.cutLines ? [`(${crash.cutLines} older lines cut to fit the report)`] : []),
    ...crash.kept,
  ];
  if (crash !== null) contents.push('The latest crash text the desktop shell saved');

  const parts = (await readdir(input.logsDir).catch(() => [] as string[]))
    .flatMap((name) => { const p = parseLogFileName(name); return p && p.day === day ? [{ name, part: p.part }] : []; })
    .sort((a, b) => a.part - b.part);
  const logLines: string[] = [];
  for (const p of parts) logLines.push(...splitLines((await readText(join(input.logsDir, p.name))) ?? '').map(scrub));
  contents.push(`Today's daemon logs (${day}), with passwords, tokens and keys removed`);
  contents.push('Your home folder is written as ~, and your Windows user name and PC name are taken out');
  contents.push(BUG_REPORT_WORDS.conversation);

  const logHeader = ['', `== Daemon logs, ${day} ==`];
  const fixed = Buffer.byteLength([...head, ...crashBlock, ...logHeader, ''].join('\n')) + 128; // 128: the cut line
  const logs = tailLines(logLines, Math.max(0, maxBytes - fixed));
  const cut = logs.cutLines > 0 || Boolean(crash?.cutLines);
  const body = [
    ...head, ...crashBlock, ...logHeader,
    ...(logs.cutLines ? [`(${logs.cutLines} older lines cut: the report is capped at ${maxBytes} bytes)`] : []),
    ...(logLines.length ? logs.kept : ['(no log lines today)']),
    '',
  ].join('\n');

  await mkdir(input.reportsDir, { recursive: true });
  const path = join(input.reportsDir, `nakama-bug-report-${stamp(now)}.txt`);
  const tmp = `${path}.tmp`;
  await writeFile(tmp, body, 'utf8');
  await rename(tmp, path);
  await pruneReports(input.reportsDir);

  const share: BugReportShare = input.security
    ? { kind: 'private-security', text: BUG_REPORT_WORDS.privateSecurity }
    : { kind: 'public-issue', text: BUG_REPORT_WORDS.publicIssue };
  return { path, bytes: Buffer.byteLength(body), contents, cut, share };
}

/** The oldest reports beyond `BUG_REPORT_KEEP` go; nothing that is not a report is touched. */
async function pruneReports(dir: string): Promise<void> {
  const names = (await readdir(dir)).filter((n) => REPORT_NAME.test(n)).sort();
  for (const name of names.slice(0, Math.max(0, names.length - BUG_REPORT_KEEP))) {
    await unlink(join(dir, name)).catch(() => undefined);
  }
}
