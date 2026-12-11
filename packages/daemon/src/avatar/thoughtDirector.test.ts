import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { ThoughtDirector } from './thoughtDirector.js';
import { EventBus } from '../core/eventBus.js';
import type { AvatarCommand } from './types.js';
import { AvatarHub } from './hub.js';

function fakeHub(connected = true) {
  const sent: AvatarCommand[] = [];
  return { sent, get connected() { return connected; }, get watched() { return connected; }, send: (c: AvatarCommand) => sent.push(c) };
}
const thinks = (hub: { sent: AvatarCommand[] }) => hub.sent.filter((c) => c.cmd === 'think');

describe('ThoughtDirector', () => {
  let bus: EventBus;
  beforeEach(() => { bus = new EventBus(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('shows a one-sentence thought ~per minute while enabled + idle, then hides it', () => {
    const hub = fakeHub(true);
    const d = new ThoughtDirector({ bus, hub: hub as never });
    d.setEnabled(true);
    vi.advanceTimersByTime(60_000);
    const onCmd = thinks(hub).find((c) => 'on' in c && c.on === true) as { text?: string } | undefined;
    expect(onCmd?.text && onCmd.text.length).toBeGreaterThan(0); // a real sentence
    vi.advanceTimersByTime(7_000);
    expect(thinks(hub).some((c) => 'on' in c && c.on === false)).toBe(true); // hidden after the show window
    d.stop();
  });

  it('enqueued AI thoughts play before the templates (front of queue)', () => {
    const hub = fakeHub(true);
    const d = new ThoughtDirector({ bus, hub: hub as never });
    d.enqueue(['  a unique   AI thought.  ']);
    d.setEnabled(true);
    vi.advanceTimersByTime(60_000);
    const onCmd = thinks(hub).find((c) => 'on' in c && c.on === true) as { text?: string };
    expect(onCmd.text).toBe('a unique AI thought.'); // sanitized (collapsed whitespace) + first out
    d.stop();
  });

  it('stays silent while a real reply is generating (yields the bubble)', () => {
    const hub = fakeHub(true);
    const d = new ThoughtDirector({ bus, hub: hub as never });
    d.setEnabled(true);
    bus.publish({ type: 'reply.working', personaId: 'tovar', chatId: 'c1', trigger: 'mention', ts: Date.now() } as never);
    vi.advanceTimersByTime(60_000);
    expect(thinks(hub).some((c) => 'on' in c && c.on === true)).toBe(false);
    d.stop();
  });

  it('speaks the thought with face:false (a musing must NOT turn the body to camera) when tts.thoughts is on', () => {
    const hub = fakeHub(true);
    const manager = {
      list: () => [{ persona: { id: 'tovar', avatar: { enabled: true, tts: { enabled: true, thoughts: true } } } }],
    };
    const d = new ThoughtDirector({ bus, hub: hub as never, manager: manager as never });
    d.setEnabled(true);
    vi.advanceTimersByTime(60_000);
    const say = hub.sent.find((c) => c.cmd === 'say') as { face?: boolean } | undefined;
    expect(say).toBeTruthy();
    expect(say?.face).toBe(false);
    d.stop();
  });

  it("uses the active persona's thoughtSeeds when present (per-bot style)", () => {
    const hub = fakeHub(true);
    const manager = {
      list: () => [{ persona: { id: 'tovar', avatar: { enabled: true, thoughtSeeds: ['Only my custom thought.'] } } }],
    };
    const d = new ThoughtDirector({ bus, hub: hub as never, manager: manager as never });
    d.setEnabled(true);
    vi.advanceTimersByTime(60_000);
    const onCmd = thinks(hub).find((c) => 'on' in c && c.on === true) as { text?: string };
    expect(onCmd.text).toBe('Only my custom thought.');
    d.stop();
  });

  it('does nothing when no renderer is connected', () => {
    const hub = fakeHub(false);
    const d = new ThoughtDirector({ bus, hub: hub as never });
    d.setEnabled(true);
    vi.advanceTimersByTime(120_000);
    expect(thinks(hub)).toHaveLength(0);
    d.stop();
  });
  it('keeps unseen queued thoughts until a drawing renderer connects, without a model call', () => {
    const hub = new AvatarHub({ bus }), messages: any[] = [];
    hub.addClient(line => messages.push(JSON.parse(line)), 'listen');
    const submit = vi.fn();
    const manager = { list: () => [{ state: 'running', submit, persona: { id: 'voice-proof', avatar: { enabled: true, tts: { enabled: true, thoughts: false } } } }] };
    const d = new ThoughtDirector({ bus, hub, manager: manager as never });
    try {
      d.enqueue(['Keep this thought.']); d.setEnabled(true);
      vi.advanceTimersByTime(180_000);
      expect(messages.filter(m => m.cmd === 'think' || m.cmd === 'say')).toEqual([]);
      hub.addClient(() => {}, 'overlay');
      vi.advanceTimersByTime(60_000);
      expect(messages.find(m => m.cmd === 'think' && m.on)?.text).toBe('Keep this thought.');
      expect(submit).not.toHaveBeenCalled();
    } finally { d.stop(); }
  });
  it('speaks queued thoughts to listen alone only when the thought category and read-aloud are on', () => {
    const hub = new AvatarHub({ bus }), messages: any[] = [];
    hub.addClient(line => messages.push(JSON.parse(line)), 'listen');
    const tts = { enabled: false, thoughts: true };
    const manager = { list: () => [{ state: 'running', persona: { id: 'voice-proof', avatar: { enabled: true, tts } } }] };
    const d = new ThoughtDirector({ bus, hub, manager: manager as never });
    try {
      d.enqueue(['An audible thought.']); d.setEnabled(true);
      vi.advanceTimersByTime(60_000);
      expect(messages.filter(m => m.cmd === 'think' || m.cmd === 'say')).toEqual([]);
      tts.enabled = true; vi.advanceTimersByTime(60_000);
      expect(messages.find(m => m.cmd === 'say')).toMatchObject({ text: 'An audible thought.', audioOwner: true });
      expect(messages.filter(m => m.cmd === 'think')).toEqual([]);
    } finally { d.stop(); }
    expect(messages.filter(m => m.cmd === 'think')).toEqual([]);
  });
});
