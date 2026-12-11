#!/usr/bin/env node
/**
 * The stand-in brain's driver (Nakama's one brain): sends a script of replies to a running daemon's
 * `POST /api/brain/stand-in`, the same door a real brain's reply goes through, and prints where the body ended up
 * after each one. No model is called and nothing is spoken. It reads the body's own state line, never the screen.
 *
 *   node scripts/dev/brain-stand-in.mjs "SKILL go_edge left" "SKILL center"
 *   node scripts/dev/brain-stand-in.mjs --file moves.txt            one reply per line; blank lines and # lines are skipped
 *   node scripts/dev/brain-stand-in.mjs --book                      print the skill book as it stands for the body in use
 *
 *   --url http://127.0.0.1:3737   the daemon (default: NAKAMA_URL, else this)
 *   --wait 15000                  how long to wait for the body after each reply, milliseconds
 *   --gap 8000                    the pause between replies, milliseconds (the engine takes 4 moves in 30 seconds)
 *
 * Exit code 0 when every reply settled and none was refused or dropped; 1 otherwise; 2 when the daemon cannot be reached.
 */
import { readFileSync } from 'node:fs';

const DEFAULT_URL = 'http://127.0.0.1:3737';

export function parseArgs(argv, env = process.env) {
  const out = { url: env.NAKAMA_URL || DEFAULT_URL, wait: 15_000, gap: 8_000, book: false, replies: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') out.url = argv[++i];
    else if (a === '--wait') out.wait = Number(argv[++i]);
    else if (a === '--gap') out.gap = Number(argv[++i]);
    else if (a === '--book') out.book = true;
    else if (a === '--file') out.replies.push(...readFileSync(argv[++i], 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
    else out.replies.push(a);
  }
  if (!out.url || !Number.isFinite(out.wait) || !Number.isFinite(out.gap)) throw new Error('usage: brain-stand-in.mjs [--url <daemon>] [--wait <ms>] [--gap <ms>] [--book] [--file <path>] ["SKILL <row> [argument]" …]');
  return out;
}

/** One line per result: what was asked, what the body's check and the renderer made of it, and the state line. */
export function describe(reply, r) {
  if (!r.ok) return `${reply}  ->  not run (${r.error})`;
  const check = r.sent === null ? 'no move in the reply' : r.sent;
  const answer = r.answer ? `${r.answer.outcome}${r.answer.reason ? ` (${r.answer.reason})` : ''}` : 'no answer';
  return `${reply}  ->  ${check}; ${answer}; ${r.settled ? 'ended' : 'still moving when the wait ran out'}: ${r.state ?? 'no state'}`;
}

/** Did this reply do what it asked: sent, taken by the renderer, and settled? */
export const passed = (r) => r.ok === true && r.sent === 'sent' && r.settled === true && r.answer?.outcome !== 'refused';

export async function run(args, { fetchImpl = fetch, print = console.log, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const base = args.url.replace(/\/+$/, '');
  if (args.book) {
    const book = await (await fetchImpl(`${base}/api/brain/skill-book`)).json();
    print(`skill book v${book.v}${book.connected ? '' : ' (no body connected)'}`);
    for (const c of book.chapters) {
      print(`\n${c.title}${c.rules ? `: ${c.rules}` : ''}`);
      for (const row of c.rows) print(`  ${row.open ? 'open  ' : 'closed'} ${row.name}${row.choices ? ` [${row.choices.join(', ')}]` : ''}: ${row.does}${row.open ? '' : ` (${row.why})`}`);
    }
  }
  let ok = true;
  for (const [i, reply] of args.replies.entries()) {
    if (i > 0 && args.gap > 0) await sleep(args.gap);
    const res = await fetchImpl(`${base}/api/brain/stand-in`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reply, waitMs: args.wait }) });
    const r = await res.json();
    print(describe(reply, r));
    ok &&= passed(r);
  }
  return ok;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  try {
    const ok = await run(parseArgs(process.argv.slice(2)));
    process.exit(ok ? 0 : 1);
  } catch (error) {
    console.error(`brain-stand-in: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}
