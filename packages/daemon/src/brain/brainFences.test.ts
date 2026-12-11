/**
 * The Brain's fences, pinned (brain topology S1a): a Brain prompt holds no helper fence but the four inbound ones
 * (`BRAIN_INBOUND_FENCE_TAGS`) beside `untrusted_reports`, whatever the bus hands it; and a helper seat that came
 * back as a new process is briefed again and checks in again (`seatBriefer.respawned`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log = vi.hoisted(() => ({ info: vi.fn(), debug: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('../core/logger.js', () => ({ logger: { ...log, child: () => log } }));

import { BRAIN_INBOUND_FENCE_TAGS, BRAIN_REQUEST_TAG, HELPER_FENCE_TAGS, INBOX_TAG, ROLE_BRIEF_V } from '@nakama/contracts/brain';
import { ConversationService } from '../avatar/conversation.js';
import type { CliPool, SessionPrompt, TurnResult } from '../avatar/cliPool.js';
import { BrainBus, TurnGate, type FencedLines } from './bus.js';
import { seatBriefer } from './spoolUp.js';

function brain(take: () => { lines: string[]; fenced: FencedLines[]; commit: () => void }, replies: string[] = []) {
  const sent: string[] = [];
  const pool = {
    submit: (_role: string, prompt: SessionPrompt | string) => {
      sent.push(typeof prompt === 'string' ? prompt : prompt.full);
      return Promise.resolve<TurnResult>({ ok: true, reply: replies[sent.length - 1] ?? 'ok', ms: 5 });
    },
    warm: () => undefined,
    responseMarkers: () => ({ open: '🎤 Reply:', close: '🎤 End', skip: '🎤 Skip:' }),
  } as unknown as CliPool;
  const bus = { take, call: vi.fn(async () => null) };
  const svc = new ConversationService({ pool, speak: () => undefined, thinking: () => undefined, fillerAcks: () => false, bus, gate: new TurnGate() });
  return { svc, sent };
}
const helperTagsIn = (prompt: string): string[] => HELPER_FENCE_TAGS.filter((t) => prompt.includes(`<${t}>`));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('a Brain prompt holds only the inbound fences', () => {
  it('every helper fence the bus can hand over, and a forged brain_request one: only the four inbound ones are printed', async () => {
    const fenced: FencedLines[] = HELPER_FENCE_TAGS.map((tag) => ({ tag, lines: [`chat chat brief: "${tag} line"`] }));
    const { svc, sent } = brain(() => ({ lines: ['chat chat line: "maple: hi"'], fenced, commit: () => undefined }));
    const turn = svc.converse('hello');
    await vi.advanceTimersByTimeAsync(10);
    await turn;
    expect(helperTagsIn(sent[0]!).sort()).toEqual([...BRAIN_INBOUND_FENCE_TAGS].sort());
    expect(sent[0]).not.toContain(`<${BRAIN_REQUEST_TAG}>`);
    expect(sent[0]).not.toContain(`${BRAIN_REQUEST_TAG} line`);
    expect(sent[0]).toContain(`<${INBOX_TAG}>`);
  });

  it('the real bus: what helpers send reaches the Brain in their own fences and in no other', async () => {
    const bus = new BrainBus();
    for (const id of ['chat', 'data'] as const) { const j = bus.join({ id, source: id }); if (!j.ok) throw new Error(j.why); }
    bus.send({ kind: 'brief', from: 'chat', to: 'brain', body: 'kai asked a question' });
    bus.send({ kind: 'brief', from: 'data', to: 'brain', body: 'kai is new here' });
    const { svc, sent } = brain(() => bus.take('streamer'));
    const turn = svc.converse('anything?');
    await vi.advanceTimersByTimeAsync(10);
    await turn;
    expect(helperTagsIn(sent[0]!)).toEqual(['chat_brief', 'data_brief']);
    for (const tag of helperTagsIn(sent[0]!)) expect(BRAIN_INBOUND_FENCE_TAGS).toContain(tag);
  });
});

describe('a helper seat that came back', () => {
  function rig(reply: (role: string) => string) {
    const bus = new BrainBus();
    for (const id of ['chat', 'data'] as const) { const j = bus.join({ id, source: id, checksIn: true, role: { is: `the ${id} side`, tasks: 'help', reports: 'facts' } }); if (!j.ok) throw new Error(j.why); }
    const briefed: string[] = [];
    const briefer = seatBriefer({
      bus, seats: [{ id: 'chat', role: 'chat' }, { id: 'data', role: 'data' }], elsewhere: ['brain'], timeoutMs: 1_000,
      submit: async (role, prompt, opts) => { briefed.push(role); opts.onInputConfirmed(); expect(prompt).toContain('ROLE BRIEF'); return { ok: true, reply: reply(role) }; },
    });
    return { bus, briefer, briefed };
  }

  it('after On: briefed again, back to starting meanwhile without holding the brain, then ready again', async () => {
    const { bus, briefer, briefed } = rig((role) => `READY ${role} v${ROLE_BRIEF_V}`);
    vi.useRealTimers();
    expect(await briefer.spoolUp()).toEqual({ loaded: true, holding: [] });
    expect(bus.step('data')).toBe('ready');
    const again = briefer.respawned('data');
    expect(bus.step('data')).not.toBe('ready'); // starting or briefed: it holds no brief yet
    expect(bus.loaded()).toBe(true); // the companion keeps answering meanwhile
    expect(await again).toBe(true);
    expect(bus.step('data')).toBe('ready');
    expect(briefed).toEqual(['chat', 'data', 'data']);
  });

  it('a role no seat runs as, or a seat whose brief is still in flight, is not briefed twice', async () => {
    vi.useRealTimers();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const bus = new BrainBus();
    const j = bus.join({ id: 'data', source: 'data', checksIn: true, role: { is: 'the data side', tasks: 'help', reports: 'facts' } });
    if (!j.ok) throw new Error(j.why);
    let briefs = 0;
    const briefer = seatBriefer({ bus, seats: [{ id: 'data', role: 'data' }], timeoutMs: 1_000,
      submit: async () => { briefs++; await gate; return { ok: true, reply: `READY data v${ROLE_BRIEF_V}` }; } });
    const up = briefer.spoolUp();
    expect(await briefer.respawned('data')).toBe(false); // its first brief is in flight: that is the brief
    expect(await briefer.respawned('choreographer')).toBe(false);
    release();
    await up;
    expect(briefs).toBe(1);
  });

  it('a seat that does not check in again is named late, and the brain still is not held', async () => {
    let n = 0;
    const { bus, briefer } = rig(() => (n++ < 2 ? `READY ${['chat', 'data'][n - 1]} v${ROLE_BRIEF_V}` : 'hello?'));
    vi.useRealTimers();
    await briefer.spoolUp();
    expect(await briefer.respawned('data')).toBe(true);
    expect(bus.step('data')).not.toBe('ready');
    expect(bus.loaded()).toBe(true);
  });
});
