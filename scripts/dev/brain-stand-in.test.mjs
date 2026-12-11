// node --test scripts/dev/brain-stand-in.test.mjs
// The stand-in brain's driver: it posts each reply to the daemon's one stand-in door, in order, and says plainly
// what came of each. No daemon here: a fake fetch stands in for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describe, parseArgs, passed, run } from './brain-stand-in.mjs';

const settled = (state) => ({ ok: true, said: '', sent: 'sent', settled: true, answer: { field: 'place', name: 'x', outcome: 'accepted', reason: 'walks' }, state });

test('arguments: replies in order, the daemon url from the flag or the environment, numbers checked', () => {
  assert.deepEqual(parseArgs(['SKILL center', '--wait', '500', '--gap', '0', 'SKILL hide'], {}), { url: 'http://127.0.0.1:3737', wait: 500, gap: 0, book: false, replies: ['SKILL center', 'SKILL hide'] });
  assert.equal(parseArgs(['--url', 'http://127.0.0.1:9', 'x'], { NAKAMA_URL: 'http://127.0.0.1:1' }).url, 'http://127.0.0.1:9');
  assert.equal(parseArgs(['x'], { NAKAMA_URL: 'http://127.0.0.1:1' }).url, 'http://127.0.0.1:1');
  assert.throws(() => parseArgs(['--wait', 'soon'], {}));
});

test('each reply is one POST to the stand-in door; the run passes only when every one was sent, taken and settled', async () => {
  const calls = [], lines = [];
  const answers = [settled('left_edge, stand, holding until told, lively'), { ...settled('left_edge, stand, lively'), answer: { field: 'action', name: 'sit', outcome: 'refused', reason: 'over the cap' } }];
  const fetchImpl = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { json: async () => answers[calls.length - 1] }; };
  const ok = await run({ url: 'http://127.0.0.1:3737/', wait: 100, gap: 5, book: false, replies: ['SKILL go_edge left', 'SKILL play sit'] }, { fetchImpl, print: (l) => lines.push(l), sleep: async () => undefined });
  assert.equal(ok, false);
  assert.deepEqual(calls, [
    { url: 'http://127.0.0.1:3737/api/brain/stand-in', body: { reply: 'SKILL go_edge left', waitMs: 100 } },
    { url: 'http://127.0.0.1:3737/api/brain/stand-in', body: { reply: 'SKILL play sit', waitMs: 100 } },
  ]);
  assert.equal(lines[0], 'SKILL go_edge left  ->  sent; accepted (walks); ended: left_edge, stand, holding until told, lively');
  assert.equal(lines[1], 'SKILL play sit  ->  sent; refused (over the cap); ended: left_edge, stand, lively');
});

test('what counts as passed, and how a result reads', () => {
  assert.equal(passed(settled('centre')), true);
  assert.equal(passed({ ...settled('centre'), settled: false }), false);
  assert.equal(passed({ ...settled('centre'), sent: 'unknown place' }), false);
  assert.equal(passed({ ok: false, error: 'no body is wired' }), false);
  assert.equal(describe('hello', { ok: true, said: 'hello', sent: null, settled: true, answer: null, state: null }), 'hello  ->  no move in the reply; no answer; ended: no state');
  assert.equal(describe('x', { ok: false, error: 'no body is wired' }), 'x  ->  not run (no body is wired)');
});
