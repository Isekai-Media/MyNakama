/**
 * A REFUSED LINK as one Brain turn (road (a)): it runs
 * whenever the companion is On (the only Brain turn a viewer's act begins), it carries only the name code chose and code's fact (outside the fence),
 * never a word of the line, it can neither act nor ask, and it never goes ahead of the streamer's own turn.
 */
import { describe, expect, it, vi } from 'vitest';
import { CHAT_TURN_RULE, ConversationService, STANDING_RULES } from './conversation.js';
import { EVENT_TAG, LINK_REFUSAL_EVENT, LINK_REFUSAL_REPLY_MAX_CHARS, formatLinkRefusalPrompt } from './brainTurns.js';
import { TurnGate } from '../brain/bus.js';
import { linkRefusalFact } from '../stream/chat/linkStrikes.js';

type Reply = { ok: boolean; reply?: string; ms: number; form?: 'full' | 'brief' | 'resend' };
function world(opts: { replies?: Reply[]; gate?: TurnGate; order?: string[] } = {}) {
  const replies = [...(opts.replies ?? [{ ok: true, reply: 'Sam, I do not read links.', ms: 5, form: 'full' as const }])];
  const sent: Array<{ full: string; brief?: string; resend?: string }> = [];
  const pool = {
    submit: vi.fn(async (_role: string, p: { full: string; brief?: string; resend?: string }) => { opts.order?.push('link'); sent.push(p); return replies.shift() ?? { ok: true, reply: 'ok', ms: 1, form: 'full' }; }),
    responseMarkers: () => undefined, warm: vi.fn(),
  };
  const body = {
    page: () => 'PAGE', stateBlock: vi.fn(() => 'STATE'), move: vi.fn(() => 'sent'), run: vi.fn(() => 'sent'),
    takeAct: (reply: string) => {
      const lines = reply.split('\n'); const last = lines.at(-1)!.trim();
      return last.startsWith('SKILL ') ? { text: lines.slice(0, -1).join('\n'), act: { kind: 'move', request: { field: 'action', name: last.slice(6) } } } : { text: reply, act: null };
    },
    refused: vi.fn(), unvoiced: vi.fn(), unasked: vi.fn(),
  };
  const memory = vi.fn(async () => ['secret record']);
  const svc = new ConversationService({ pool: pool as never, speak: vi.fn(), thinking: vi.fn(), body: body as never, memory,
    ...(opts.gate ? { gate: opts.gate } : {}) });
  return { svc, pool, sent, body, memory };
}
const refusal = { sayAs: 'Sam', platform: 'twitch', at: Date.now() - 1000, fact: linkRefusalFact('no') };

describe('the prompt', () => {
  it('fences only who, where and when; code\'s fact stands outside the fence', () => {
    const p = formatLinkRefusalPrompt(refusal);
    const open = p.indexOf(`<${EVENT_TAG}`), close = p.indexOf(`</${EVENT_TAG}>`);
    expect(open).toBeGreaterThan(-1);
    const fence = p.slice(open, close);
    expect(fence).toContain(`event: ${LINK_REFUSAL_EVENT}`);
    expect(fence).toContain('viewer: Sam');
    expect(fence).not.toContain(linkRefusalFact('no'));
    expect(p.slice(close)).toContain(linkRefusalFact('no'));
  });
  it('the warning\'s fact rides the warning\'s turn', () => {
    expect(formatLinkRefusalPrompt({ ...refusal, fact: linkRefusalFact('warning') })).toContain('may be banned');
  });
});

describe('the turn', () => {
  it('one Brain turn, the reply returned; the service has no other chat turn', async () => {
    const w = world();
    expect('chatTurn' in w.svc).toBe(false); // the straight-to-the-Brain road is gone
    const r = await w.svc.linkRefusalTurn(refusal);
    expect(r).toEqual({ ok: true, reply: 'Sam, I do not read links.', trigger: 'event' });
    expect(w.pool.submit).toHaveBeenCalledTimes(1);
    expect(w.sent[0]!.full).toContain(linkRefusalFact('no'));
  });
  it('can neither act nor ask: a skill line and an ask line are refused, nothing is read', async () => {
    const w = world({ replies: [{ ok: true, reply: 'ASK-MEMORY state\nNo links here, Sam.\nSKILL fly', ms: 1, form: 'full' }] });
    const r = await w.svc.linkRefusalTurn(refusal);
    expect(r).toEqual({ ok: true, reply: 'No links here, Sam.', trigger: 'event' });
    expect(w.body.move).not.toHaveBeenCalled();
    expect(w.body.run).not.toHaveBeenCalled();
    expect(w.memory).not.toHaveBeenCalled();
  });
  it('a reply is held to one short line', async () => {
    const w = world({ replies: [{ ok: true, reply: 'No links. '.repeat(60), ms: 1, form: 'full' }] });
    const r = await w.svc.linkRefusalTurn(refusal);
    expect(r.ok && r.reply.length).toBeLessThanOrEqual(LINK_REFUSAL_REPLY_MAX_CHARS);
  });
});

describe('its rule', () => {
  it('leaves the session brief unchanged: the chat rule is not a standing rule of the warm-up', () => {
    expect(STANDING_RULES.join('\n')).not.toContain(CHAT_TURN_RULE);
  });
  it('the session form carries the chat rule once, until the session holds it', async () => {
    const w = world({ replies: [{ ok: true, reply: 'Sam, no links.', ms: 1, form: 'brief' }, { ok: true, reply: 'Sam, no links.', ms: 1, form: 'brief' }] });
    await w.svc.linkRefusalTurn(refusal);
    await w.svc.linkRefusalTurn(refusal);
    expect(w.sent[0]!.brief).toContain(CHAT_TURN_RULE);
    expect(w.sent[1]!.brief).not.toContain(CHAT_TURN_RULE);
    expect(CHAT_TURN_RULE.length).toBeLessThanOrEqual(400);
  });
});

describe('the streamer goes first', () => {
  it('never interrupts the streamer\'s turn in flight, and a streamer turn queued after it still goes ahead of it', async () => {
    const gate = new TurnGate();
    const order: string[] = [];
    const w = world({ gate, order });
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const voice1 = gate.run('streamer', async () => { order.push('voice-1'); await held; });
    const link = w.svc.linkRefusalTurn(refusal);
    const voice2 = gate.run('streamer', async () => { order.push('voice-2'); });
    await new Promise((r) => setTimeout(r, 10));
    expect(w.pool.submit).not.toHaveBeenCalled(); // waiting at the gate while the streamer speaks
    release();
    await Promise.all([voice1, link, voice2]);
    expect(order).toEqual(['voice-1', 'voice-2', 'link']);
  });
  it('takes its place at the gate as the chat seat', async () => {
    const gate = { run: vi.fn((_who: string, turn: () => Promise<unknown>) => turn()) };
    const w = world({ gate: gate as never });
    await w.svc.linkRefusalTurn(refusal);
    expect(gate.run).toHaveBeenCalledWith('chat', expect.any(Function));
  });
});
