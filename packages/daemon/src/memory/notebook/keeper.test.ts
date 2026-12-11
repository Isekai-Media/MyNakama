/** The time note (§ D10, § D9), against a stub bus: fable's real bus is the seam. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atText, mintSpokenTurn, settledLine } from './door.js';
import { createNotebook, type Notebook, type ReminderReport } from './index.js';
import { localIso } from './time.js';

const NOW = new Date('2026-11-14T18:03:00');
const log = { info: () => undefined, warn: () => undefined };
const SAID = 'remember at seven pm to take the pizza out of the oven';
const PIZZA = 'take the pizza out of the oven';
let base: string;
let nb: Notebook;
let posted: ReminderReport[];
let answer: 'answered' | 'unanswered';

/** fable's bus, stubbed: it records each report and answers it (the gate gives it a turn after the streamer's sentence). */
const bus = { post: async (r: ReminderReport) => { posted.push(r); return answer; } };

async function make(): Promise<Notebook> {
  const n = createNotebook({ dataDir: () => base, log });
  await n.open();
  await n.owner.setAskBeforeKeeping(false);
  n.keeper.start(bus);
  await n.idle();
  return n;
}
const at = (ms: number) => vi.setSystemTime(NOW.getTime() + ms);
const MIN = 60_000;
const HOUR = 60 * MIN;

/** Keep a time note: it is always asked (D3.9), then a yes. */
async function keepTimeNote(words: string, said = SAID): Promise<string> {
  const r = await nb.remember(mintSpokenTurn(said), words);
  if (!r.ok || !('asked' in r)) throw new Error(`not asked: ${JSON.stringify(r)}`);
  expect(settledLine(mintSpokenTurn('yes'))).toBe(`kept: ${r.path} at ${atText((r as { remind?: string }).remind!)}`);
  await nb.idle();
  return r.path;
}
const file = (rel: string) => readFile(join(base, 'notebook', `${rel}.md`), 'utf8');

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  base = await mkdtemp(join(tmpdir(), 'nakama-nbkeeper-'));
  posted = [];
  answer = 'answered';
  nb = await make();
});
afterEach(async () => {
  // The clock first: a test that timed out must not leave Date mocked for the next beforeEach (part 3 captured that knock-on).
  vi.useRealTimers();
  await nb.dispose();
  await rm(base, { recursive: true, force: true });
});

describe('writing a time note', () => {
  it('at 19:00 asked at 18:03 is today, under reminders/, with remind: and its offset', async () => {
    const r = await nb.remember(mintSpokenTurn(SAID), `at 19:00 ${PIZZA}`);
    expect(r).toMatchObject({ ok: true, asked: PIZZA, path: 'reminders/2026-11-14 1803', remind: localIso(new Date('2026-11-14T19:00:00')) });
  });
  it('at 18:00 asked after 18:00 lands tomorrow', async () => {
    const r = await nb.remember(mintSpokenTurn(SAID), `at 18:00 ${PIZZA}`);
    expect(r).toMatchObject({ remind: localIso(new Date('2026-11-15T18:00:00')) });
  });
  it('a dated time, a time in the past and 31 days ahead', async () => {
    expect(await nb.remember(mintSpokenTurn(SAID), `at 2026-11-20 09:30 [work/standup] ${PIZZA}`)).toMatchObject({ ok: true, path: 'work/standup', remind: localIso(new Date('2026-11-20T09:30:00')) });
    expect(await nb.remember(mintSpokenTurn(SAID), `at 2026-11-13 09:30 ${PIZZA}`)).toEqual({ ok: false, why: 'bad_time' });
    expect(await nb.remember(mintSpokenTurn(SAID), `at 2026-12-15 18:04 ${PIZZA}`)).toEqual({ ok: false, why: 'bad_time' });
    expect(await nb.remember(mintSpokenTurn(SAID), `at 25:00 ${PIZZA}`)).toEqual({ ok: false, why: 'bad_time' });
  });
  it('no time word in the streamer\'s words is no_time_cue', async () => {
    expect(await nb.remember(mintSpokenTurn('remember to take the pizza out of the oven'), `at 19:00 ${PIZZA}`)).toEqual({ ok: false, why: 'no_time_cue' });
  });
  it('a time note is asked even with the switch OFF (D3.9), and kept with a yes', async () => {
    const path = await keepTimeNote(`at 19:00 ${PIZZA}`);
    expect(await file(path)).toContain(`remind: ${localIso(new Date('2026-11-14T19:00:00'))}`);
    expect((await nb.owner.tree()).reminders).toEqual([{ path, remind: localIso(new Date('2026-11-14T19:00:00')), state: 'pending' }]);
  });
  it('the 21st pending time note is full', async () => {
    for (let i = 0; i < 20; i++) { at(i * MIN); await keepTimeNote(`at 2026-11-20 09:${String(i).padStart(2, '0')} ${PIZZA}`); }
    expect(await nb.remember(mintSpokenTurn(SAID), `at 2026-11-20 10:00 ${PIZZA}`)).toEqual({ ok: false, why: 'full' });
  });
});

describe('bringing it up', () => {
  it('at the due minute one report goes to the bus, voice only, its words quoted; answered, it is marked and never again', async () => {
    const path = await keepTimeNote(`at 19:00 ${PIZZA}`);
    at(56 * MIN);
    await nb.keeper.tick();
    expect(posted).toEqual([]);
    at(57 * MIN);
    await nb.keeper.tick();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ from: 'notebook', kind: 'reminder', needs: 'reply', key: `reminder:${path}` });
    expect(posted[0]!.text).toContain(JSON.stringify(PIZZA));
    expect(posted[0]!.text).toContain('due 19:00');
    expect(await file(path)).toMatch(/\nreminded: /);
    at(70 * MIN);
    await nb.keeper.tick();
    expect(posted).toHaveLength(1);
  });
  it('no reply: it rides once more on the next tick, then it is missed', async () => {
    answer = 'unanswered';
    const path = await keepTimeNote(`at 19:00 ${PIZZA}`);
    at(57 * MIN); await nb.keeper.tick();
    at(63 * MIN); await nb.keeper.tick();
    expect(posted).toHaveLength(2);
    expect(await file(path)).toMatch(/\nmissed: /);
    at(70 * MIN); await nb.keeper.tick();
    expect(posted).toHaveLength(2);
  });
  it('two due in the same minute go out 5 minutes apart', async () => {
    await keepTimeNote(`at 19:00 [a] ${PIZZA}`);
    at(MIN);
    await keepTimeNote(`at 19:00 [b] ${PIZZA}`);
    at(57 * MIN); await nb.keeper.tick();
    at(58 * MIN); await nb.keeper.tick();
    expect(posted).toHaveLength(1);
    at(62 * MIN); await nb.keeper.tick();
    expect(posted).toHaveLength(2);
  });
  it('quiet hours never hold it: the keeper reads no quiet-hours setting (ruling)', () => {
    const src = readFileSync(fileURLToPath(new URL('./keeper.ts', import.meta.url)), 'utf8');
    expect(src).not.toMatch(/quietHours|quiet_hours/);
  });
  it('a reminder turn carries no token: the keeper never mints one', () => {
    const src = readFileSync(fileURLToPath(new URL('./keeper.ts', import.meta.url)), 'utf8');
    expect(src).not.toMatch(/mintSpokenTurn|token\.js/);
  });
  it('a reminder\'s reply holding SKILL remember … reaches no write (no token)', async () => {
    expect(await nb.remember(undefined as never, `SKILL remember ${PIZZA}`)).toEqual({ ok: false, why: 'not_spoken_turn' });
  });
});

describe('when Nakama was not there', () => {
  async function restartWithDue(lateMs: number): Promise<string> {
    const path = await keepTimeNote(`at 19:00 ${PIZZA}`);
    await nb.dispose();
    at(57 * MIN + lateMs);
    nb = await make();
    await nb.keeper.tick();
    return path;
  }
  it('2 h late at the next start is brought up as late', async () => {
    await restartWithDue(2 * HOUR);
    expect(posted).toHaveLength(1);
    expect(posted[0]!.text).toContain('this was for 19:00');
  });
  it('13 h late is marked missed and not spoken', async () => {
    const path = await restartWithDue(13 * HOUR);
    expect(posted).toEqual([]);
    expect(await file(path)).toMatch(/\nmissed: /);
    expect((await nb.owner.tree()).reminders[0]).toMatchObject({ path, state: 'missed' });
  });
});

describe('only the door sets a time', () => {
  it('a time typed into a note by the app schedules nothing, in the text or in its frontmatter', async () => {
    await nb.owner.write('typed', `---\ntype: notebook-note\nremind: ${localIso(new Date('2026-11-14T18:10:00'))}\n---\nremind: tomorrow at 18:10`);
    await writeFile(join(base, 'notebook', 'hand.md'), `---\nremind: ${localIso(new Date('2026-11-14T18:10:00'))}\n---\nx`);
    await nb.owner.rescan();
    at(10 * MIN); await nb.keeper.tick();
    expect(posted).toEqual([]);
    expect((await nb.owner.tree()).reminders).toEqual([]);
  });
  it('an owner edit keeps the door\'s time fields as they were', async () => {
    const path = await keepTimeNote(`at 19:00 ${PIZZA}`);
    await nb.owner.write(path, '---\ntype: notebook-note\n---\nedited by hand');
    expect(await file(path)).toContain(`remind: ${localIso(new Date('2026-11-14T19:00:00'))}`);
    expect(await file(path)).toContain('edited by hand');
  });
  it('Dismiss takes it off the list and it never fires', async () => {
    const path = await keepTimeNote(`at 19:00 ${PIZZA}`);
    await nb.owner.dismissReminder(path);
    expect((await nb.owner.tree()).reminders).toEqual([]);
    at(57 * MIN); await nb.keeper.tick();
    expect(posted).toEqual([]);
  });
});
