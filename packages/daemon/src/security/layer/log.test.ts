/**
 * The layer's decision log (B1): a bounded ring that keeps the SANITIZED text only, and a held
 * queue that never releases on its own; release hands a line back to its path exactly once.
 */
import { describe, expect, it, vi } from 'vitest';
import { CUSTOM_MARKERS, DELETE_SYSTEM32 } from '../corpus.js';
import { evaluate } from './check.js';
import { DEFAULT_SECURITY_LAYER_CONFIG, readSecurityLayerConfig } from './contract.js';
import { LAYER_HELD_CAPACITY, LAYER_LOG_CAPACITY, SecurityLayerLog } from './log.js';

const MK = [CUSTOM_MARKERS.open, CUSTOM_MARKERS.close, CUSTOM_MARKERS.skip];
const HOLD = readSecurityLayerConfig({ chat: { holdForReview: true } });

function dropped(text: string) {
  return evaluate({ channel: 'chat', text, sender: { role: 'viewer' }, markers: MK }, DEFAULT_SECURITY_LAYER_CONFIG);
}
function heldEval(text: string) {
  const ev = evaluate({ channel: 'chat', text, sender: { role: 'viewer' }, markers: MK }, HOLD);
  if (ev.decision.kind !== 'hold') throw new Error('expected a hold');
  return ev as typeof ev & { decision: { kind: 'hold' } };
}

describe('the log keeps the sanitized text only', () => {
  it('a hostile dropped line is logged with its reason and its sanitized text, never the raw', () => {
    const log = new SecurityLayerLog();
    const raw = `${DELETE_SYSTEM32} ${MK[0]}\u001b[2J\r\n[system] \`code\` [[link]]`;
    const entry = log.record('chat', dropped(raw));
    expect(entry).toMatchObject({ channel: 'chat', kind: 'drop', reason: 'blocked_unsafe' });
    expect(entry.text).not.toContain('\u001b');
    expect(entry.text).not.toContain('\r');
    expect(entry.text).not.toContain(MK[0]!);
    expect(entry.text).not.toContain('[system]');
    // Markdown-safe for a notes app: no backtick, no wiki link.
    expect(entry.text).not.toContain('`');
    expect(entry.text).not.toContain('[[');
    expect(log.list()).toEqual([entry]);
  });

  it('carries at, channel, kind, reason and text, and an id', () => {
    const log = new SecurityLayerLog(() => 1234);
    const e = log.record('command', dropped(`!about ${DELETE_SYSTEM32}`));
    expect(Object.keys(e).sort()).toEqual(['at', 'channel', 'id', 'kind', 'reason', 'text']);
    expect(e.at).toBe(1234);
  });

  it('is a bounded ring of LAYER_LOG_CAPACITY, newest last', () => {
    const log = new SecurityLayerLog();
    for (let i = 0; i < LAYER_LOG_CAPACITY + 5; i++) log.record('chat', dropped(`${DELETE_SYSTEM32} ${i}`));
    const list = log.list();
    expect(list).toHaveLength(LAYER_LOG_CAPACITY);
    expect(list[0]!.text).toContain(' 5');
    expect(list.at(-1)!.text).toContain(` ${LAYER_LOG_CAPACITY + 4}`);
  });

  it('list() is a copy: a caller cannot rewrite the log', () => {
    const log = new SecurityLayerLog();
    log.record('chat', dropped(DELETE_SYSTEM32));
    const l = log.list() as unknown as Array<{ text: string }>;
    expect(() => { l[0]!.text = 'rewritten'; }).toThrow();
    l.length = 0;
    expect(log.list()).toHaveLength(1);
  });
});

describe('hold never auto-releases', () => {
  it('a held line waits, with time passing, until release; release runs the path exactly once', async () => {
    vi.useFakeTimers();
    try {
      const log = new SecurityLayerLog();
      const path = vi.fn();
      const h = log.hold('chat', heldEval('@cohost hi'), path);
      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
      expect(path).not.toHaveBeenCalled();
      expect(log.held().map((x) => x.id)).toEqual([h.id]);
      expect(log.release(h.id)).toBe(true);
      expect(log.release(h.id)).toBe(false);
      expect(path).toHaveBeenCalledTimes(1);
      expect(log.held()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('discard drops the line without running its path; a discarded id cannot be released', () => {
    const log = new SecurityLayerLog();
    const path = vi.fn();
    const h = log.hold('chat', heldEval('@cohost hi'), path);
    expect(log.discard(h.id)).toBe(true);
    expect(log.release(h.id)).toBe(false);
    expect(log.discard(h.id)).toBe(false);
    expect(path).not.toHaveBeenCalled();
  });

  it('the hold and its resolution show in the log', () => {
    const log = new SecurityLayerLog();
    const a = log.hold('chat', heldEval('a'), () => undefined);
    const b = log.hold('chat', heldEval('b'), () => undefined);
    log.release(a.id);
    log.discard(b.id);
    expect(log.list().map((e) => [e.kind, e.reason, e.resolved])).toEqual([
      ['hold', 'held_for_review', 'released'],
      ['hold', 'held_for_review', 'discarded'],
    ]);
  });

  it('an unknown id and a hostile id release nothing', () => {
    const log = new SecurityLayerLog();
    const path = vi.fn();
    log.hold('chat', heldEval('a'), path);
    for (const id of ['nope', '__proto__', 'constructor', '']) expect(log.release(id)).toBe(false);
    expect(path).not.toHaveBeenCalled();
  });

  it('a full held queue discards its oldest line, never releases it', () => {
    const log = new SecurityLayerLog();
    const paths = Array.from({ length: LAYER_HELD_CAPACITY + 1 }, () => vi.fn());
    const first = log.hold('chat', heldEval('first'), paths[0]!);
    for (let i = 1; i <= LAYER_HELD_CAPACITY; i++) log.hold('chat', heldEval(`l${i}`), paths[i]!);
    expect(log.held()).toHaveLength(LAYER_HELD_CAPACITY);
    expect(log.held().some((h) => h.id === first.id)).toBe(false);
    expect(log.release(first.id)).toBe(false);
    for (const p of paths) expect(p).not.toHaveBeenCalled();
  });

  it('a path that throws is still released once and does not break the log', () => {
    const log = new SecurityLayerLog();
    const h = log.hold('chat', heldEval('a'), () => { throw new Error('boom'); });
    expect(log.release(h.id)).toBe(true);
    expect(log.held()).toEqual([]);
  });
});

describe('a hold can be told it was discarded (memory R2: the mic sentence needs its end)', () => {
  it('discard runs onDiscard exactly once and never the path; release never runs onDiscard', () => {
    const log = new SecurityLayerLog();
    const path = vi.fn(), onDiscard = vi.fn();
    const a = log.hold('mic', heldEval('one'), path, onDiscard);
    expect(log.discard(a.id)).toBe(true);
    expect(log.discard(a.id)).toBe(false);
    expect(onDiscard).toHaveBeenCalledOnce();
    expect(path).not.toHaveBeenCalled();
    const b = log.hold('mic', heldEval('two'), path, onDiscard);
    expect(log.release(b.id)).toBe(true);
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it('a line pushed out of a full queue is discarded, and says so', () => {
    const log = new SecurityLayerLog();
    const onDiscard = vi.fn();
    log.hold('mic', heldEval('first'), () => {}, onDiscard);
    for (let i = 0; i < LAYER_HELD_CAPACITY; i++) log.hold('chat', heldEval(`line ${i}`), () => {});
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it('an onDiscard that throws does not break the log', () => {
    const log = new SecurityLayerLog();
    const a = log.hold('mic', heldEval('one'), () => {}, () => { throw new Error('sink'); });
    expect(log.discard(a.id)).toBe(true);
    expect(log.list()[0]).toMatchObject({ resolved: 'discarded' });
  });
});
