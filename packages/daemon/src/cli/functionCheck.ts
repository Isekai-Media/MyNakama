/**
 * The function check: does this installed CLI work as a companion's backend? One short turn, run
 * with the very guard args a companion turn uses, in a private empty folder. It passes on any
 * non-empty answer. No version is compared and no viewer is impersonated: a CLI that rejects a
 * guard flag fails here with its own error, which is the property a version floor used to stand for.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ResponseFormat } from '../personas/types.js';
import { buildPersonaEnv } from './personaEnv.js';
import { providerFor } from './providers/registry.js';
import { killPersonaProcess, TURN_TIMEOUT_MS } from './providers/turnSession.js';
import type { PtyProvider, TurnProvider } from './providers/types.js';
import { resolveSpawn } from './resolve.js';

export const CHECK_PROMPT = 'Nakama connection check. Reply with the single word: ready';
/** The check reads no markers: any non-empty answer passes. The frame still needs a format. */
const CHECK_FORMAT: ResponseFormat = { openMarker: '<Reply>', closeMarker: '</Reply>', skipMarker: '<Skip>' };
const CHECK_FOLDER_PREFIX = 'nakama-cli-check-';
const MESSAGE_LIMIT = 600;
const OUTPUT_LIMIT = 64 * 1024;
/** After the answer deadline and the kill, how long the process gets to close before the check
 *  ends anyway. A check never waits on a process that will not die. */
const CLOSE_GRACE_MS = 5_000;

export interface FunctionCheckOutcome {
  ok: boolean;
  /** The CLI's answer, when it gave one. */
  reply?: string;
  /** Why it failed, in plain words, with the CLI's own error when it printed one. */
  reason?: string;
}

interface FunctionCheckDeps {
  /** Where the private check folder is made (the system temp folder by default). */
  workRoot?: string;
  /** How long the CLI has to answer. */
  timeoutMs?: number;
  /** How long a timed-out process has to close after the kill. */
  closeGraceMs?: number;
}

interface Deadlines { timeoutMs: number; closeGraceMs: number }

/** A timed-out check whose process is still there: say so, with the PID, so it is never silent. */
function survivor(name: string, pid: number | undefined, why?: string): string {
  const which = pid ? `its process (PID ${pid})` : 'its process';
  return `${name} did not answer in time, and ${which} could not be stopped${why ? ` (${why})` : ''}. End it in Task Manager, then check again.`;
}

/** The CLI's own words, without terminal colour codes, bounded for a status line. */
function ownWords(text: string): string {
  const plain = text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
  return plain.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join(' ').slice(0, MESSAGE_LIMIT);
}

const failed = (name: string, message: string, diagnostic?: string): FunctionCheckOutcome => {
  const said = diagnostic && ownWords(diagnostic);
  return { ok: false, reason: said ? `${message} ${name} said: ${said}` : message };
};

function turnCheck(provider: TurnProvider, command: string, args: readonly string[], cwd: string, { timeoutMs, closeGraceMs }: Deadlines): Promise<FunctionCheckOutcome> {
  const name = provider.adapter.label;
  return new Promise((resolve) => {
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const settle = (outcome: FunctionCheckOutcome) => { clearTimeout(deadline); resolve(outcome); };
    const session = provider.createSession({
      command, args, cwd, instructionFile: 'none', format: CHECK_FORMAT,
      onReply: (reply) => settle(reply.trim() ? { ok: true, reply: reply.trim() } : failed(name, `${name} returned an empty answer.`)),
      onError: (message, diagnostic) => settle(failed(name, message, diagnostic)),
    });
    // The session has its own turn deadline and reports through onError. This one is the bound
    // behind it: a process that neither answers nor closes still ends the check.
    deadline = setTimeout(() => {
      const pid = session.pid;
      // Stop it and wait for the real close, bounded: closed means a plain timeout, still there
      // means a named survivor.
      session.stopAndWait(closeGraceMs).then(
        () => settle({ ok: false, reason: `${name} did not answer in time.` }),
        (error: unknown) => settle({ ok: false, reason: survivor(name, pid, error instanceof Error ? error.message : String(error)) }),
      );
    }, timeoutMs + closeGraceMs);
    session.submit(CHECK_PROMPT).catch((error: unknown) => settle(failed(name, error instanceof Error ? error.message : String(error))));
  });
}

async function printCheck(provider: PtyProvider, command: string, args: readonly string[], safeOn: boolean, cwd: string, { timeoutMs, closeGraceMs }: Deadlines): Promise<FunctionCheckOutcome> {
  const name = provider.adapter.label;
  const lock = await provider.prepare(cwd, safeOn);
  if (safeOn && !lock.locked) return failed(name, `${name} could not be locked down for the check (${lock.reason ?? 'unknown reason'}).`);
  const resolved = await resolveSpawn(command, provider.checkArgs(args, safeOn));
  return new Promise((settle) => {
    const child = spawn(resolved.command, resolved.args, {
      cwd, env: buildPersonaEnv(process.env, {}), shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '', err = '', timedOut = false, done = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    const resolve = (outcome: FunctionCheckOutcome) => {
      if (done) return;
      done = true;
      clearTimeout(timer); clearTimeout(grace);
      settle(outcome);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      // A kill that fails ends the check at once, by name; one that is ignored (no close) ends it
      // after the grace, after a last forced kill where the platform has one.
      try { killPersonaProcess(child.pid, () => child.kill()); }
      catch (error) { resolve({ ok: false, reason: survivor(name, child.pid, error instanceof Error ? error.message : String(error)) }); return; }
      grace = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* reported below either way */ }
        resolve({ ok: false, reason: survivor(name, child.pid) });
      }, closeGraceMs);
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { out = (out + chunk).slice(-OUTPUT_LIMIT); });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { err = (err + chunk).slice(-OUTPUT_LIMIT); });
    child.stdin.on('error', () => { /* close owns the outcome */ });
    child.once('error', () => resolve(failed(name, `${name} could not start. Check its installation.`)));
    child.once('close', (code) => {
      if (timedOut) return resolve(failed(name, `${name} did not answer in time.`, err));
      if (code !== 0) return resolve(failed(name, `${name} did not answer (exit code ${code}).`, err || out));
      const reply = out.trim();
      resolve(reply ? { ok: true, reply } : failed(name, `${name} returned an empty answer.`, err));
    });
    child.stdin.end(CHECK_PROMPT);
  });
}

/** Run one guarded turn on the CLI a persona would launch (`command`, with its model and effort
 *  in `args`). Never throws: every failure is an outcome with a reason. */
export async function checkCliAnswers(command: string, args: readonly string[], safeOn: boolean,
  { workRoot = tmpdir(), timeoutMs = TURN_TIMEOUT_MS, closeGraceMs = CLOSE_GRACE_MS }: FunctionCheckDeps = {}): Promise<FunctionCheckOutcome> {
  const provider = providerFor(command);
  if (!provider) return { ok: false, reason: `'${command}' has no supported companion adapter. Choose an installed brain in Settings.` };
  const name = provider.adapter.label;
  let cwd: string | null = null;
  try {
    const executable = await provider.resolve(command);
    if (!executable) return { ok: false, reason: `${name} was not found on your PATH, or its launcher points at nothing. Install it, then check again.` };
    cwd = await mkdtemp(join(workRoot, CHECK_FOLDER_PREFIX));
    return provider.transport === 'turn'
      ? await turnCheck(provider, executable, args, cwd, { timeoutMs, closeGraceMs })
      : await printCheck(provider, executable, args, safeOn, cwd, { timeoutMs, closeGraceMs });
  } catch (error) {
    return failed(name, `${name} could not be checked: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    if (cwd) await rm(cwd, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => undefined);
  }
}
