/**
 * A REFUSED LINK, ANSWERED ALOUD. The dispatcher
 * refuses a viewer's link and hands its `LinkRefusal` here; this asks ONE Brain turn for it
 * (`ConversationService.linkRefusalTurn`: code's fact and the name code chose, never the line) and says the reply through
 * the avatar brain's `sayBrainReply`, where the spoken-reply check runs. The reply opens with the viewer's spoken name,
 * once (`nameFirst`). Nothing is posted to chat. It runs whenever the companion is On: the Chat CLI is the one chat
 * road, and this is the only turn a viewer's act begins on the Brain.
 * Docs: docs/stream/README.md.
 */
import { nameFirst } from '@nakama/contracts/chatRecord';
import { logger } from '../../core/logger.js';
import type { ChatTurnResult } from '../../avatar/conversation.js';
import type { LinkRefusal } from './dispatcher.js';

const log = logger.child({ component: 'link-refusal' });

/** Where the reply is said: the avatar brain's `sayBrainReply`. Returns what was said, or null. */
type LinkRefusalSay = (text: string, opts: { personaId: string; turn: 'event'; recordId: string }) => string | null;

interface LinkRefusalTurnDeps {
  /** The refused link's Brain turn (`ConversationService.linkRefusalTurn`). Absent: nothing is said. */
  linkTurn?: (refusal: { sayAs: string; platform: string; at: number; fact: string }) => Promise<ChatTurnResult>;
  say: LinkRefusalSay;
}

export class LinkRefusalTurn {
  constructor(private readonly deps: LinkRefusalTurnDeps) {}

  /** One refused link as one spoken turn. Returns what was said, or null (no turn, a silent turn, nothing said). */
  async linkRefused(personaId: string, refusal: LinkRefusal): Promise<string | null> {
    if (!this.deps.linkTurn) return null;
    const r = await this.deps.linkTurn({ sayAs: refusal.who.sayAs, platform: refusal.platform, at: refusal.at, fact: refusal.fact });
    if (!r.ok) {
      log.info({ evt: 'chat.link_refusal_silent', chatId: refusal.chatId, step: refusal.step, why: r.error }, 'A link refusal turn said nothing.');
      return null;
    }
    const said = this.deps.say(nameFirst(r.reply, refusal.who), { personaId, turn: 'event', recordId: refusal.chatId });
    log.info({ evt: 'chat.link_refusal_said', chatId: refusal.chatId, step: refusal.step, count: refusal.count, said: !!said }, 'A link refusal was answered aloud.');
    return said;
  }
}
