/**
 * record/session - one session per stream.
 *
 * A session starts on Streamer.bot's stream-start and stops on its stream-stop. With no such event, a
 * persona's first On to its last Off marks the span. The tracker only publishes; the recorder writes the rows.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../../core/eventBus.js';
import type { DaemonEvent, PersonaRuntimeState, StreamSessionStartedEvent, StreamSessionStoppedEvent } from '../../core/events.js';
import { PERSONA_OFF_GRACE_MS, StreamSessions } from './session.js';

vi.mock('../../core/logger.js', () => ({ logger: { info: () => {}, warn: () => {}, debug: () => {}, error: () => {} } }));

const at = (iso: string) => Date.parse(iso);

function setup() {
  const bus = new EventBus();
  const seen: DaemonEvent[] = [];
  bus.subscribe((e) => { if (e.type === 'stream.session.started' || e.type === 'stream.session.stopped') seen.push(e); });
  let n = 0;
  const sessions = new StreamSessions({ bus, newId: () => `s${++n}` });
  const persona = (personaId: string, state: PersonaRuntimeState) => bus.publish({ type: 'persona.state', personaId, state });
  const started = () => seen.filter((e): e is StreamSessionStartedEvent => e.type === 'stream.session.started');
  const stopped = () => seen.filter((e): e is StreamSessionStoppedEvent => e.type === 'stream.session.stopped');
  return { bus, seen, sessions, persona, started, stopped };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(at('2026-11-12T20:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });

describe('a stream reported by Streamer.bot', () => {
  it('starts one session on stream-start and stops it on stream-stop, with the source recorded', () => {
    const f = setup();
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: at('2026-11-12T20:00:05Z') });
    expect(f.started()).toHaveLength(1);
    expect(f.started()[0]!.session).toEqual({ id: 's1', startedAt: at('2026-11-12T20:00:05Z'), source: 'streamerbot', platforms: ['twitch'] });
    expect(f.sessions.current()).toEqual(f.started()[0]!.session);

    f.sessions.streamSignal({ kind: 'offline', platform: 'twitch', ts: at('2026-11-12T23:10:00Z') });
    expect(f.stopped()).toHaveLength(1);
    expect(f.stopped()[0]!.session.id).toBe('s1');
    expect(f.stopped()[0]!.stoppedAt).toBe(at('2026-11-12T23:10:00Z'));
    expect(f.sessions.current()).toBeNull();
  });

  it('a stream that crosses midnight is one session', () => {
    const f = setup();
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: at('2026-11-12T22:00:00Z') });
    vi.setSystemTime(at('2026-11-13T01:30:00Z'));
    expect(f.sessions.current()?.id).toBe('s1');
    f.sessions.streamSignal({ kind: 'offline', platform: 'twitch', ts: at('2026-11-13T02:00:00Z') });
    expect(f.started()).toHaveLength(1);
    expect(f.stopped()).toHaveLength(1);
    expect(f.stopped()[0]!.session.startedAt).toBe(at('2026-11-12T22:00:00Z'));
  });

  it('two streams on one day are two sessions', () => {
    const f = setup();
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: at('2026-11-12T09:00:00Z') });
    f.sessions.streamSignal({ kind: 'offline', platform: 'twitch', ts: at('2026-11-12T11:00:00Z') });
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: at('2026-11-12T19:00:00Z') });
    f.sessions.streamSignal({ kind: 'offline', platform: 'twitch', ts: at('2026-11-12T21:00:00Z') });
    expect(f.started().map((e) => e.session.id)).toEqual(['s1', 's2']);
    expect(f.stopped().map((e) => e.session.id)).toEqual(['s1', 's2']);
  });

  it('a stream on two platforms is one session, stopped when the last platform goes offline', () => {
    const f = setup();
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 1000 });
    f.sessions.streamSignal({ kind: 'online', platform: 'youtube', ts: 2000 });
    expect(f.started()).toHaveLength(1);
    expect(f.sessions.current()?.platforms).toEqual(['twitch', 'youtube']);
    f.sessions.streamSignal({ kind: 'offline', platform: 'twitch', ts: 3000 });
    expect(f.stopped()).toHaveLength(0);
    f.sessions.streamSignal({ kind: 'offline', platform: 'youtube', ts: 4000 });
    expect(f.stopped()).toHaveLength(1);
    expect(f.stopped()[0]!.stoppedAt).toBe(4000);
  });

  it('a second stream-start on a platform already live means the stop was missed: the old session closes and a new one opens', () => {
    const f = setup();
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 1000 });
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 9000 });
    expect(f.stopped().map((e) => [e.session.id, e.stoppedAt])).toEqual([['s1', 9000]]);
    expect(f.sessions.current()?.id).toBe('s2');
  });

  it('a stream-stop with no stream running is ignored', () => {
    const f = setup();
    f.sessions.streamSignal({ kind: 'offline', platform: 'kick', ts: 1000 });
    expect(f.seen).toHaveLength(0);
    expect(f.sessions.current()).toBeNull();
  });

  it('a persona going Off does not stop a Streamer.bot session', () => {
    const f = setup();
    f.persona('yuna', 'running');
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: at('2026-11-12T20:01:00Z') });
    f.persona('yuna', 'stopped');
    vi.advanceTimersByTime(PERSONA_OFF_GRACE_MS * 2);
    expect(f.sessions.current()?.source).toBe('streamerbot');
  });
});

describe('without Streamer.bot: the persona being On marks the span', () => {
  it("the first On starts a session and the last Off stops it, stamped at the Off", () => {
    const f = setup();
    f.persona('yuna', 'spawning');
    expect(f.started()).toHaveLength(1);
    expect(f.started()[0]!.session).toEqual({ id: 's1', startedAt: at('2026-11-12T20:00:00Z'), source: 'persona-on', platforms: [] });
    f.persona('yuna', 'running');
    expect(f.started()).toHaveLength(1);

    vi.setSystemTime(at('2026-11-12T20:30:00Z'));
    f.persona('yuna', 'stopped');
    expect(f.stopped()).toHaveLength(0); // held for the grace: a brain switch is an Off and an On
    vi.advanceTimersByTime(PERSONA_OFF_GRACE_MS);
    expect(f.stopped()).toHaveLength(1);
    expect(f.stopped()[0]!.stoppedAt).toBe(at('2026-11-12T20:30:00Z'));
    expect(f.sessions.current()).toBeNull();
  });

  it('a brain switch (Off, then On inside the grace) keeps the same session', () => {
    const f = setup();
    f.persona('yuna', 'running');
    f.persona('yuna', 'stopped');
    vi.advanceTimersByTime(PERSONA_OFF_GRACE_MS - 1);
    f.persona('yuna', 'spawning');
    vi.advanceTimersByTime(PERSONA_OFF_GRACE_MS * 2);
    expect(f.started()).toHaveLength(1);
    expect(f.stopped()).toHaveLength(0);
    expect(f.sessions.current()?.id).toBe('s1');
  });

  it('an On after the grace is a new session', () => {
    const f = setup();
    f.persona('yuna', 'running');
    f.persona('yuna', 'error');
    vi.advanceTimersByTime(PERSONA_OFF_GRACE_MS);
    f.persona('yuna', 'running');
    expect(f.started().map((e) => e.session.id)).toEqual(['s1', 's2']);
  });

  it('with two personas On, only the last Off stops the session', () => {
    const f = setup();
    f.persona('yuna', 'running');
    f.persona('kai', 'running');
    f.persona('yuna', 'stopped');
    vi.advanceTimersByTime(PERSONA_OFF_GRACE_MS * 2);
    expect(f.stopped()).toHaveLength(0);
    f.persona('kai', 'stopped');
    vi.advanceTimersByTime(PERSONA_OFF_GRACE_MS);
    expect(f.stopped()).toHaveLength(1);
  });

  it('a persona that was never On going Off publishes nothing', () => {
    const f = setup();
    f.persona('yuna', 'stopped');
    vi.advanceTimersByTime(PERSONA_OFF_GRACE_MS * 2);
    expect(f.seen).toHaveLength(0);
  });
});

describe('where the two sources meet', () => {
  it('a stream-start during a persona-on session closes it and opens the stream session', () => {
    const f = setup();
    f.persona('yuna', 'running');
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: at('2026-11-12T20:10:00Z') });
    expect(f.stopped().map((e) => [e.session.id, e.session.source, e.stoppedAt])).toEqual([['s1', 'persona-on', at('2026-11-12T20:10:00Z')]]);
    expect(f.sessions.current()).toMatchObject({ id: 's2', source: 'streamerbot' });
  });

  it('a stream-stop with a persona still On opens a persona-on session, so no later line is without one', () => {
    const f = setup();
    f.persona('yuna', 'running');
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 1000 });
    f.sessions.streamSignal({ kind: 'offline', platform: 'twitch', ts: 5000 });
    expect(f.sessions.current()).toMatchObject({ id: 's3', source: 'persona-on', startedAt: 5000 });
  });

  it('a stream-stop with every persona Off leaves no session', () => {
    const f = setup();
    f.sessions.streamSignal({ kind: 'online', platform: 'twitch', ts: 1000 });
    f.sessions.streamSignal({ kind: 'offline', platform: 'twitch', ts: 5000 });
    expect(f.sessions.current()).toBeNull();
  });
});

describe('shutdown', () => {
  it('dispose publishes no stop (the recorder resumes the session after a restart) and cancels the grace', () => {
    const f = setup();
    f.persona('yuna', 'running');
    f.persona('yuna', 'stopped');
    f.sessions.dispose();
    vi.advanceTimersByTime(PERSONA_OFF_GRACE_MS * 2);
    expect(f.stopped()).toHaveLength(0);
    f.persona('yuna', 'running');
    expect(f.started()).toHaveLength(1);
  });
});
