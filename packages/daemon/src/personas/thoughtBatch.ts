/**
 * Idle thoughts written by the AI, a batch of about fifty thought cues. One ask, sent through the persona's EXISTING data seat (`cliPool.submit('data', …)`, the path the hourly
 * digest already uses): never `-p`, an API key, an SDK or a new spawn path. The answer comes back to the editor as a
 * QUEUE the user keeps, edits or clears; nothing is saved here.
 */
import { THOUGHT_BATCH_DEFAULT, THOUGHT_BATCH_MAX, THOUGHT_MAX_CHARS } from '@nakama/contracts/personas';

export { THOUGHT_BATCH_DEFAULT, THOUGHT_BATCH_MAX, THOUGHT_MAX_CHARS };

/** The asked count, made whole and kept between 1 and the cap; anything else is the default. */
export function thoughtCount(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : THOUGHT_BATCH_DEFAULT;
  return Math.min(THOUGHT_BATCH_MAX, Math.max(1, n));
}

/** The persona's name and its own cues, as the ask quotes them (one line each, cut to a thought's length). */
interface ThoughtBatchSource {
  name: string;
  seeds: readonly string[];
}

/** Cues quoted back to the seat as the style to follow; more than this adds tokens and no style. */
const STYLE_SEEDS_MAX = 8;

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, THOUGHT_MAX_CHARS);

/** The one ask: a plain list, one thought per line, nothing else. */
export function buildThoughtPrompt(source: ThoughtBatchSource, count: number): string {
  const name = oneLine(source.name) || 'the companion';
  const seeds = source.seeds.map(oneLine).filter(Boolean).slice(0, STYLE_SEEDS_MAX);
  const style = seeds.length > 0
    ? `Match the style of these cues the streamer wrote:\n${seeds.map((s) => `- ${s}`).join('\n')}\n\n`
    : '';
  return (
    `[idle thoughts — Nakama asks for a batch of idle thought cues for ${name}]\n\n` +
    style +
    `Write ${count} short idle thoughts ${name} might think while the stream is quiet. ` +
    `Each is one or two sentences, in ${name}'s own voice, friendly, never about a real viewer by name. ` +
    `Answer with the list only: one thought per line, no numbering, no heading, nothing else.`
  );
}

/** A list marker at the start of a line (`- `, `* `, `• `, `1. `, `1) `). */
const LIST_MARK = /^\s*(?:[-*•]|\d{1,3}[.)])\s+/;

/**
 * The answer as cues: one per line, list marks and wrapping quotes taken off, cut to a thought's length, the same
 * line once, at most `count`. Lines that are not thoughts (empty, a heading ending in a colon) are dropped.
 */
export function parseThoughtBatch(reply: string, count: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of reply.split(/\r?\n/)) {
    const line = oneLine(raw.replace(LIST_MARK, '').replace(/^["“](.*)["”]$/, '$1'));
    if (!line || line.endsWith(':')) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
    if (out.length >= count) break;
  }
  return out;
}
