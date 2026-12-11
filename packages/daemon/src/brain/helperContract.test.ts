/**
 * The helper message contract (`@nakama/contracts/brain`, frozen when the brain topology was set): the one shape the
 * Brain and its two helpers talk in, who may send what to whom, the source fences and the two caps. Contract tests
 * live in the daemon package, which has the runner (as `avatar/skillBook.test.ts` does).
 */
import { describe, expect, it } from 'vitest';
import { AGENT_ROLE_IDS, HELPER_ROLE_IDS } from '@nakama/contracts/agents';
import {
  BRAIN_INBOUND_FENCE_TAGS, BRAIN_REQUEST_TAG, CHAT_ANSWER_TAG, CHAT_BRIEF_TAG, CHAT_BRIEFS_PER_MINUTE_MAX, DATA_ANSWER_TAG, DATA_BRIEF_TAG,
  HELPER_BODY_MAX_CHARS, HELPER_FENCE_TAGS, HELPER_KINDS, HELPER_REQUEST_TIMEOUT_MS, HELPER_ROUTES, HELPER_SOURCE, INBOX_PER_SEAT_MAX, INBOX_TAG,
  PUBLIC_SOURCES, SEAT_ANSWER_MAX_CHARS, helperFenceTag, isHelperDraft, isHelperMessage, type HelperMessage,
} from '@nakama/contracts/brain';

const brief: HelperMessage = { id: 'm1', kind: 'brief', from: 'chat', to: 'brain', body: 'kai asked about the boss', at: 1_000 };
const request: HelperMessage = { id: 'm2', kind: 'request', from: 'brain', to: 'data', body: 'kai: how long has he watched', at: 2_000 };
const answer: HelperMessage = { id: 'm3', kind: 'answer', from: 'data', to: 'brain', replyTo: 'm2', body: 'since March', at: 3_000 };

describe('the helper message', () => {
  it('one of each kind is a helper message', () => {
    for (const message of [brief, request, answer]) expect(isHelperMessage(message)).toBe(true);
  });

  it('every pair of agents and every kind: only the listed routes pass, and a rule seat is on none', () => {
    const passed: string[] = [];
    for (const kind of HELPER_KINDS) for (const from of AGENT_ROLE_IDS) for (const to of AGENT_ROLE_IDS) {
      const message = { id: 'm9', kind, from, to, body: 'x', at: 1, ...(kind === 'answer' ? { replyTo: 'm1' } : {}) };
      if (isHelperMessage(message)) passed.push(`${kind} ${from}>${to}`);
    }
    expect(passed).toEqual([
      'brief chat>brain', 'brief chat>data', 'brief data>brain',
      'request brain>chat', 'request brain>data',
      'answer chat>brain', 'answer data>brain',
    ]);
  });

  it('a helper never asks the Brain, the Brain never answers or briefs, and nothing goes to itself', () => {
    for (const kind of HELPER_KINDS) for (const [from, to] of HELPER_ROUTES[kind]) {
      expect(from).not.toBe(to);
      if (kind === 'request') expect(from).toBe('brain');
      else expect(from).not.toBe('brain');
    }
  });

  it('replyTo is on an answer, always, and on nothing else', () => {
    const { replyTo: _gone, ...bare } = answer;
    expect(isHelperMessage(bare)).toBe(false);
    expect(isHelperMessage({ ...answer, replyTo: '' })).toBe(false);
    expect(isHelperMessage({ ...answer, replyTo: 'not an id' })).toBe(false);
    expect(isHelperMessage({ ...brief, replyTo: 'm2' })).toBe(false);
    expect(isHelperMessage({ ...request, replyTo: 'm1' })).toBe(false);
  });

  it('a wrong field of any kind is refused', () => {
    const wrong: unknown[] = [
      null, undefined, 'brief', 7, [],
      { ...brief, id: '' }, { ...brief, id: 'a b' }, { ...brief, id: 'x'.repeat(65) }, { ...brief, id: 5 },
      { ...brief, kind: 'order' }, { ...brief, kind: 'toString' }, { ...brief, kind: undefined },
      { ...brief, from: 'viewer' }, { ...brief, from: 'analyst' }, { ...brief, to: 'streamer' }, { ...brief, to: undefined },
      { ...brief, body: '' }, { ...brief, body: '   ' }, { ...brief, body: 9 }, { ...brief, body: 'x'.repeat(HELPER_BODY_MAX_CHARS + 1) },
      { ...brief, at: Number.NaN }, { ...brief, at: Number.POSITIVE_INFINITY }, { ...brief, at: -1 }, { ...brief, at: '1000' },
    ];
    for (const value of wrong) expect(isHelperMessage(value), JSON.stringify(value)?.slice(0, 80)).toBe(false);
    expect(isHelperMessage({ ...brief, body: 'x'.repeat(HELPER_BODY_MAX_CHARS) })).toBe(true);
  });

  it('a draft is the message before the bus mints its id and time', () => {
    const { id: _id, at: _at, ...draft } = answer;
    expect(isHelperDraft(draft)).toBe(true);
    expect(isHelperMessage(draft)).toBe(false);
    expect(isHelperDraft({ ...draft, from: 'brain', to: 'chat' })).toBe(false);
  });

  it('a whole seat answer fits one body', () => {
    expect(HELPER_BODY_MAX_CHARS).toBe(SEAT_ANSWER_MAX_CHARS);
  });
});

describe('the source fences', () => {
  it('the names are pinned, beside untrusted_reports', () => {
    expect([INBOX_TAG, CHAT_BRIEF_TAG, CHAT_ANSWER_TAG, DATA_BRIEF_TAG, DATA_ANSWER_TAG, BRAIN_REQUEST_TAG])
      .toEqual(['untrusted_reports', 'chat_brief', 'chat_answer', 'data_brief', 'data_answer', 'brain_request']);
    expect(new Set([INBOX_TAG, ...HELPER_FENCE_TAGS]).size).toBe(HELPER_FENCE_TAGS.length + 1);
  });

  it('every route has a fence, named for its sender and kind', () => {
    const tags = new Set<string>();
    for (const kind of HELPER_KINDS) for (const [from] of HELPER_ROUTES[kind]) {
      const tag = helperFenceTag({ from, kind });
      expect(tag).toBe(`${from}_${kind}`);
      tags.add(tag!);
    }
    expect([...tags].sort()).toEqual([...HELPER_FENCE_TAGS].sort());
    expect(helperFenceTag({ from: 'brain', kind: 'answer' })).toBeNull();
    expect(helperFenceTag({ from: 'chat', kind: 'request' })).toBeNull();
  });

  it('a Brain prompt may hold exactly the fences of the routes that end at the Brain', () => {
    const inbound = HELPER_KINDS.flatMap((kind) => HELPER_ROUTES[kind].filter(([, to]) => to === 'brain').map(([from]) => helperFenceTag({ from, kind })));
    expect([...inbound].sort()).toEqual([...BRAIN_INBOUND_FENCE_TAGS].sort());
    expect(BRAIN_INBOUND_FENCE_TAGS).not.toContain(BRAIN_REQUEST_TAG);
  });

  it('a helper`s source: chat is public, data rides only the streamer`s turn', () => {
    expect(Object.keys(HELPER_SOURCE).sort()).toEqual([...HELPER_ROLE_IDS].sort());
    expect(HELPER_SOURCE).toEqual({ chat: 'chat', data: 'data' });
    expect(PUBLIC_SOURCES).toContain(HELPER_SOURCE.chat);
    expect(PUBLIC_SOURCES).not.toContain(HELPER_SOURCE.data);
  });
});

describe('the new caps', () => {
  it('Chat`s briefs per minute leave the inbox room for more than one minute', () => {
    expect(CHAT_BRIEFS_PER_MINUTE_MAX).toBe(4);
    expect(INBOX_PER_SEAT_MAX / CHAT_BRIEFS_PER_MINUTE_MAX).toBeGreaterThanOrEqual(2);
  });

  it('the request timeout is pinned', () => {
    expect(HELPER_REQUEST_TIMEOUT_MS).toBe(20_000);
  });
});
