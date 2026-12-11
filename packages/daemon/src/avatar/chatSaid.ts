/**
 * WHAT THE CHAT HELPER SAID ALOUD, kept for the Brain (found in a live test).
 *
 * The chat helper speaks in the companion's own voice (an alert's line, a mention's reply), and the Brain never saw
 * it: asked "what was the last response you just said", it repeated its own last answer. Each line said is kept here
 * and rides the Brain's next streamer turn as one short `You said this aloud to chat: "…"` line, the Brain's own words, inside the turn's inbox fence.
 *
 * Data only. The words came from a CLI that reads viewers' text, so they are fenced and respelled like any report
 * (`ConversationService.streamerBlocks`), and nothing here reads them for a skill, a move or a memory line.
 */
import { collapseWhitespace } from '@nakama/contracts/chatText';
import { cutWhole } from '../stream/chat/promptGuard.js';

/** How each line reads to the Brain: its own words, whichever seat drafted them (one
 *  character speaks; asked what it said, it answers "I said …" and never names a helper on stream). */
export const CHAT_SAID_PREFIX = 'You said this aloud to chat:';
/** The newest lines kept; older ones fall off (a busy chat must not fill the Brain's turn). */
export const CHAT_SAID_MAX_LINES = 3;
/** One line's words at most, cut whole. */
export const CHAT_SAID_MAX_CHARS = 240;

export class ChatSaid {
  private said: string[] = [];

  /** A line the chat helper said aloud. Blank: nothing is kept. */
  add(text: string): void {
    const words = collapseWhitespace(text ?? '').trim();
    if (!words) return;
    this.said.push(cutWhole(words, CHAT_SAID_MAX_CHARS));
    this.said.splice(0, Math.max(0, this.said.length - CHAT_SAID_MAX_LINES));
  }

  /** The lines for one turn. `commit` when the turn was answered: only the lines picked go, a later one waits. */
  pick(): { lines: string[]; commit: () => void } {
    const picked = [...this.said];
    return {
      lines: picked.map((words) => `${CHAT_SAID_PREFIX} "${words}"`),
      commit: () => { this.said = this.said.filter((line) => !picked.includes(line)); },
    };
  }
}
