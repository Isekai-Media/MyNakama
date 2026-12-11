/**
 * A synthetic streamer session replayed through the gate (a wake after 'hey' and on a near spelling of the name;
 * the session is written for the test and keeps a real session's shapes). The persona is
 * Brindle with the heard-as name "Toddy". Every line goes through ONE gate in order, as the mic delivers them. The
 * two missed calls wake; every other asleep line stays asleep; every answered line that holds the name still wakes.
 */
import { describe, expect, it } from 'vitest';
import { WakeGate, type WakeResult } from './wakeGate.ts';
import { SESSION_NEUTRAL } from './wakeSession.neutral.fixture.ts';

const BRINDLE = { name: 'Brindle', heardAs: ['Toddy'] };
/** The asleep lines that called the companion: the ears fused "hi"/"hey" into the name and wrote toddi for Toddy. */
const MISSED_CALLS = ['17:54:06', '18:10:19'];
/** Asleep lines that hold no call the gate can hear: "Hinakama" (not a wake name, by ruling) and the two
 *  "go to sleep" lines whose name the ears dropped (no name in the text at all; one holds "toady", a near-miss). */
const NOT_THIS_CARD = ['18:06:38', '18:12:00', '18:12:24'];

const seconds = (hms: string) => hms.split(':').reduce((t, part) => t * 60 + Number(part), 0);

function replay(): { at: string; state: string; text: string; result: WakeResult }[] {
  const gate = new WakeGate(BRINDLE);
  return SESSION_NEUTRAL.map(([at, state, text], id) => ({ at, state, text, result: gate.update({ id, text, at: seconds(at) * 1000, final: true }) }));
}

describe('the synthetic session, every streamer line', () => {
  const rows = replay();
  const awake = (r: { result: WakeResult }) => r.result.kind !== 'none';

  it('holds the whole session: 194 streamer lines, 158 asleep and 36 answered', () => {
    expect(rows).toHaveLength(194);
    expect(rows.filter((r) => r.state === 'asleep')).toHaveLength(158);
  });

  it('the two missed calls wake: "Um Hitoddi in my notebook…" and "Um Hetoddi, I want you to walk on the perch…"', () => {
    for (const at of MISSED_CALLS) {
      const row = rows.find((r) => r.at === at)!;
      expect(row.result, `${at} ${row.text}`).toMatchObject({ kind: 'wake', ask: row.text, name: 'toddy', near: true });
    }
  });

  it('every other asleep line stays asleep, the three the gate does not hear included', () => {
    const woken = rows.filter((r) => r.state === 'asleep' && !MISSED_CALLS.includes(r.at) && awake(r));
    expect(woken.map((r) => `${r.at} ${r.text}`)).toEqual([]);
    for (const at of NOT_THIS_CARD) expect(rows.find((r) => r.at === at)!.result.kind, at).toBe('none');
  });

  it('every answered line that says the name still wakes; the answered lines with no name were follow-ups', () => {
    const named = rows.filter((r) => r.state === 'answered' && /\btoddy\b/i.test(r.text));
    expect(named.length).toBe(33);
    expect(named.filter((r) => !awake(r)).map((r) => r.at)).toEqual([]);
    const followUps = rows.filter((r) => r.state === 'answered' && !/\btoddy\b/i.test(r.text));
    expect(followUps.map((r) => r.result.kind)).toEqual(['none', 'none', 'none']);
  });

  it('counts: asleep and awake over the whole session', () => {
    const count = { awake: rows.filter(awake).length, asleep: rows.filter((r) => !awake(r)).length };
    console.log(`[wakeSession] 194 lines: awake ${count.awake}, asleep ${count.asleep}`);
    expect(count).toEqual({ awake: 35, asleep: 159 });
  });
});
