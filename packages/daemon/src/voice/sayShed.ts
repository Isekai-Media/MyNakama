/**
 * The say lane's shed rule (Nakama never speaks with two voices). The mouth's queue is bounded, and on
 * overflow it sheds; this names WHAT may go.
 *
 * - **Never shed: a line someone is waiting for.** A say that carries its reply's own id: `c-…`, one phrase of the
 *   streamer's mic-turn answer (ConversationService), and `r-…`, a chat reply spoken aloud (a mention or command
 *   reply, the one-brain path's included; ChatDispatcher). Those ids are minted by the caller and kept by the hub.
 * - **May be shed, oldest first: everything else.** The hub mints `s-…` for an id-less say: the filler acks and
 *   closers, the warm-up greeting, alert lines, spoken thoughts and Studio samples. A late one is stale.
 *
 * Pure, no imports: the channel reads it, and so may any other module.
 */
const WAITED_FOR_SAY_PREFIXES = ['c-', 'r-'] as const;
/**
 * A flood guard, not a policy: kept lines past this many waiting are shed oldest first. No real turn reaches it (a
 * spoken answer is capped at 300 characters, and mentions answer one at a time), so a reply is never shed in use.
 *
 * Why 30: the hub remembers each line's speaker (persona and source) for 32 lines, `SAY_BIRTH_MAX = 32` at
 * `avatar/hub.ts` line 55, oldest forgotten first. A line whose speaker is forgotten plays without publishing its
 * `spoken.utterance` (`speakPhrase` answers 'no-persona'). The hub remembers a newcomer's speaker BEFORE the lane sheds,
 * so at the bound it holds the line on the lane + 30 kept + the newcomer = 32. Kept here as a number, not an import:
 * this module stays pure. The relationship is pinned by behaviour in `avatar/avatarChannelOneVoice.test.ts`.
 */
export const SAY_KEPT_MAX = 30;

/** Is this say a line someone is waiting for (never shed in favour of a filler or a stale line)? */
export function isWaitedForSay(cmd: { cmd: string; sayId?: string }): boolean {
  return cmd.cmd === 'say' && typeof cmd.sayId === 'string' && WAITED_FOR_SAY_PREFIXES.some(p => cmd.sayId!.startsWith(p));
}

/**
 * Which queued line to shed when `queue` is over `max`, or -1 for none: the oldest sheddable line; past
 * SAY_KEPT_MAX, the oldest line of any kind.
 */
export function sayToShed(queue: readonly { cmd: { cmd: string; sayId?: string } }[], max: number): number {
  if (queue.length <= max) return -1;
  const stale = queue.findIndex(item => !isWaitedForSay(item.cmd));
  if (stale !== -1) return stale;
  return queue.length > Math.max(max, SAY_KEPT_MAX) ? 0 : -1;
}
