import { DevEventHub } from './hub.js';
import { VoiceInTraces } from './voiceInTraces.js';
import { SayTraces, sayObserver, type SayObserver } from './voiceOut.js';
import { devEventsOrigin, devEventsPort, startDevEventServer, type DevEventServer, type ReplyTrigger, type VoiceTurnTrigger } from './server.js';
import { logger } from '../../core/logger.js';

/** The dev events as the composition root holds them: present only when the flag names a port. */
interface DevEvents {
  port: number;
  hub: DevEventHub;
  /** What the voice-chat path is handed: the sink, the voice-in trace join, and the reply lines' traces. */
  voiceIn: { sink: DevEventHub; traces: VoiceInTraces; says: SayTraces };
  /** The hub's say observer (`AvatarHub.observeSay`): the voice-out events, by say id. */
  sayObserver: SayObserver;
  /** The one page origin the port answers (the Dev Suite's, or `NAKAMA_DEV_EVENTS_ORIGIN`). */
  origin: string;
  /**
   * Open the port, with the voice-turn trigger. A port that cannot be opened (taken) never stops the boot: one warning,
   * null, and the sink still writes to the ring and the log.
   */
  open(trigger: VoiceTurnTrigger, reply?: ReplyTrigger): Promise<DevEventServer | null>;
}

/** Off (null) unless `NAKAMA_DEV_EVENTS_PORT` names a port: then nothing is built, nothing listens, nothing is emitted. */
export function devEventsFromEnv(env: NodeJS.ProcessEnv = process.env): DevEvents | null {
  const port = devEventsPort(env);
  if (port === null) return null;
  const hub = new DevEventHub();
  const origin = devEventsOrigin(env);
  const says = new SayTraces();
  return {
    port, hub, origin,
    voiceIn: { sink: hub, traces: new VoiceInTraces(), says },
    sayObserver: sayObserver(hub, says),
    async open(trigger, reply) {
      try {
        const server = await startDevEventServer({ port, hub, trigger, ...(reply ? { reply } : {}), allowedOrigin: origin });
        logger.warn({ port: server.port, origin }, 'dev events are on: the dev-event port is open on 127.0.0.1 (never for a stream)');
        return server;
      } catch (error) {
        logger.warn({ port, err: String(error) }, `dev events off: port ${port} unavailable`);
        return null;
      }
    },
  };
}
