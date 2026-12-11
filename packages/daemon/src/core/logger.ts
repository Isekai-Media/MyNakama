import { pino, multistream, type Level } from 'pino';
import pinoPretty from 'pino-pretty';
import { RotatingLogFile, logDir } from './logFile.js';

/**
 * The daemon's one logger. Every line goes to the console (pretty in development, JSON in the packaged app) AND,
 * for a real daemon, to the rotating file under `<dataDir>/logs` (logFile.ts), so a boot line
 * such as `knowledge migrated` or `persona voice migrated` can be read after a window-launched start. The secret fields
 * are redacted before either destination sees them, so no secret reaches the file. Nothing else changed: the
 * same lines, the same levels.
 */
export const LOG_REDACT_PATHS = ['password', 'token', 'authorization', 'secret', '*.password', '*.token', '*.authorization', '*.secret', 'streamerBot.password'];

interface Destination { write(chunk: string): unknown }

/** A real daemon writes its file; the test runner and an explicit `NAKAMA_LOG_FILE=off` do not. */
export function logFileEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !env.VITEST && env.NAKAMA_LOG_FILE !== 'off';
}

export function createLogger(opts: { level: string; console: Destination; file?: Destination }) {
  const level = opts.level as Level;
  const streams = [{ level, stream: opts.console }, ...(opts.file ? [{ level, stream: opts.file }] : [])];
  return pino({ level, redact: { paths: LOG_REDACT_PATHS, censor: '[Redacted]' } }, multistream(streams));
}

function consoleDestination(): Destination {
  return process.env.NODE_ENV === 'production'
    ? process.stdout
    : pinoPretty({ colorize: true, translateTime: 'SYS:HH:MM:ss.l', ignore: 'pid,hostname' });
}

export const logger = createLogger({
  level: process.env.NAKAMA_LOG_LEVEL ?? 'info',
  console: consoleDestination(),
  ...(logFileEnabled() ? { file: new RotatingLogFile({ dir: logDir() }) } : {}),
});
