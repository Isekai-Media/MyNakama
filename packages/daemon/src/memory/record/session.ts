import { randomUUID } from 'node:crypto';
import type { EventBus } from '../../core/eventBus.js';
import type { PersonaRuntimeState, StreamSession, StreamSessionSource } from '../../core/events.js';
import type { StreamSignal } from '../../stream/streamerBot/parser.js';
import { logger } from '../../core/logger.js';

/**
 * How long a persona-on session waits after the last Off before it stops. A brain switch is an Off followed by
 * an On, and it must stay one session. Chosen, not measured. The stop is stamped at the Off, not at the timer.
 */
export const PERSONA_OFF_GRACE_MS = 30_000;

interface StreamSessionsDeps {
  bus: EventBus;
  newId?: () => string;
}

const isOn = (state: PersonaRuntimeState): boolean => state === 'running' || state === 'spawning';

/**
 * One session per stream. Streamer.bot's stream start and stop set the span; with no such
 * event, a persona's first On to its last Off does. It keeps nothing on disk: it publishes
 * `stream.session.started` and `stream.session.stopped`, and the recorder writes and resumes the rows.
 *
 * Ids are random, never a date, so a stream across midnight is one session and two on a day are two.
 */
export class StreamSessions {
  private session: StreamSession | null = null;
  /** Platforms live right now (a stream on two platforms is one session). */
  private readonly live = new Set<StreamSignal['platform']>();
  private readonly personasOn = new Set<string>();
  private grace: { timer: ReturnType<typeof setTimeout>; offAt: number } | null = null;
  private readonly unsubscribe: () => void;

  constructor(private readonly deps: StreamSessionsDeps) {
    this.unsubscribe = deps.bus.subscribe((event) => {
      if (event.type === 'persona.state') this.personaState(event.personaId, event.state);
    });
  }

  /** The session a line said now belongs to, or null between streams with every persona Off. */
  current(): StreamSession | null {
    return this.session ? { ...this.session, platforms: [...this.session.platforms] } : null;
  }

  /** A stream going live or ending on one platform, from the Streamer.bot connector. */
  streamSignal(signal: StreamSignal): void {
    if (signal.kind === 'online') {
      // A start on a platform already live means its stop was missed; a persona-on session ends where the stream begins.
      if (this.session && (this.session.source === 'persona-on' || this.live.has(signal.platform))) this.stop(signal.ts);
      this.live.add(signal.platform);
      if (this.session) {
        if (!this.session.platforms.includes(signal.platform)) this.session.platforms.push(signal.platform);
        this.updated();
      } else this.start('streamerbot', signal.ts, [signal.platform]);
      return;
    }
    if (this.session?.source !== 'streamerbot' || !this.live.delete(signal.platform)) return;
    if (this.live.size > 0) { this.updated(); return; }
    this.stop(signal.ts);
    // A persona still On keeps talking after the stream: those lines get a session of their own.
    if (this.personasOn.size > 0) this.start('persona-on', signal.ts, []);
  }

  /**
   * Carry on a session the last daemon left open (the recorder reads it from the store at start). No start is
   * published: its row exists. A persona-on session waits the grace for a persona to come back On, and otherwise
   * stops, stamped at its last saved row.
   */
  resume(session: StreamSession, lastActivity: number, live: readonly string[] = session.platforms): void {
    if (this.session) return;
    this.session = { ...session, platforms: [...session.platforms] };
    this.live.clear();
    // What was live when the daemon stopped, not everything that took part: a platform that had gone offline stays off.
    if (session.source === 'streamerbot') for (const p of live) if (p === 'twitch' || p === 'youtube' || p === 'kick') this.live.add(p);
    logger.info({ sessionId: session.id, source: session.source }, 'stream session resumed');
    if (session.source === 'persona-on' && this.personasOn.size === 0) this.holdStop(lastActivity);
  }

  /** Shutdown: publishes no stop, because a restart mid-stream resumes the session (the recorder does). */
  dispose(): void {
    this.unsubscribe();
    this.clearGrace();
  }

  private personaState(personaId: string, state: PersonaRuntimeState): void {
    if (isOn(state)) {
      this.personasOn.add(personaId);
      this.clearGrace();
      if (!this.session) this.start('persona-on', Date.now(), []);
      return;
    }
    if (!this.personasOn.delete(personaId) || this.personasOn.size > 0) return;
    if (this.session?.source !== 'persona-on') return;
    this.holdStop(Date.now());
  }

  /** Stop the persona-on session after the grace, stamped at `offAt`, unless a persona comes On first. */
  private holdStop(offAt: number): void {
    this.clearGrace();
    this.grace = {
      offAt,
      timer: setTimeout(() => {
        this.grace = null;
        if (this.session?.source === 'persona-on' && this.personasOn.size === 0) this.stop(offAt);
      }, PERSONA_OFF_GRACE_MS),
    };
  }

  private clearGrace(): void {
    if (this.grace) clearTimeout(this.grace.timer);
    this.grace = null;
  }

  /** A platform joined or left without ending the session: the recorder saves what is live now. */
  private updated(): void {
    this.deps.bus.publish({ type: 'stream.session.updated', session: this.current()!, live: [...this.live] });
  }

  private start(source: StreamSessionSource, startedAt: number, platforms: StreamSession['platforms']): void {
    this.session = { id: (this.deps.newId ?? randomUUID)(), startedAt, source, platforms };
    logger.info({ sessionId: this.session.id, source }, 'stream session started');
    this.deps.bus.publish({ type: 'stream.session.started', session: this.current()! });
  }

  private stop(stoppedAt: number): void {
    const session = this.current();
    if (!session) return;
    this.clearGrace();
    this.session = null;
    this.live.clear();
    logger.info({ sessionId: session.id, source: session.source }, 'stream session stopped');
    this.deps.bus.publish({ type: 'stream.session.stopped', session, stoppedAt });
  }
}
