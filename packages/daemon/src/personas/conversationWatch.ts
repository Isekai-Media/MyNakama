/**
 * What follows from a persona's, or its conversation CLI's, change of state. One subscription, wired once by the
 * composition root:
 *  - Off ends the conversation. Off is read as the persona's own CLI going to `stopped` (a manual Off, a restart,
 *    a brain change); an `error` is not an Off and leaves the conversation as it is.
 *  - A safety refusal of the active persona's conversation CLI goes on that persona's page in the CLI's own plain
 *    words. Refused at start, the persona is turned Off as well: it does not start. Stopped in the middle of a
 *    conversation, the persona stays On and the next thing said starts a new conversation.
 */
import type { EventBus } from '../core/eventBus.js';
import { safetyRefusal } from '../cli/providers/conversation/refusal.js';

/** The pool's role name for the conversation CLI; its module id is `<persona>.<role>`. */
const CONVERSATION_ROLE = 'conversation';

interface ConversationWatchDeps {
  bus: EventBus;
  /** The persona whose role CLIs the pool runs now. */
  activePersonaId: () => string | undefined;
  /** Close and await this persona's running conversation sessions (CliPool.endConversations). */
  endConversations: (personaId: string) => Promise<void>;
  /** Put a safety line on the persona's page (PersonaWarmup.safetyStop). */
  safetyStop: (personaId: string, detail: string, kind: 'start' | 'turn') => void;
  /** Turn the persona Off, as its own Off switch does. */
  turnOff: (personaId: string) => Promise<unknown>;
  warn: (fields: Record<string, unknown>, message: string) => void;
}

export function watchConversation(deps: ConversationWatchDeps): () => void {
  return deps.bus.subscribe((event) => {
    if (event.type !== 'persona.state') return;
    const { personaId } = event;
    if (event.state === 'stopped') {
      // A role CLI's own id matches no persona in the pool, so its stop ends nothing.
      void deps.endConversations(personaId).catch((err) => deps.warn({ personaId, err: String(err) }, 'ending the conversation at Off failed'));
      return;
    }
    if (event.state !== 'error') return;
    const active = deps.activePersonaId();
    if (!active || personaId !== `${active}.${CONVERSATION_ROLE}`) return;
    const kind = safetyRefusal(event.detail);
    if (!kind || !event.detail) return;
    // The line first: turning the persona Off clears every line but a refusal's.
    deps.safetyStop(active, event.detail, kind);
    if (kind === 'start') {
      void deps.turnOff(active).catch((err) => deps.warn({ personaId: active, err: String(err) }, 'turning the persona Off after a safety refusal failed'));
    }
  });
}
