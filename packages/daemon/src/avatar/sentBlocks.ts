/**
 * What one conversation session already holds of the turn's long blocks (the self brief with its body_moves block, the
 * OBS scene, the memory line), so a session form carries a block only when it changed.
 *
 * A block is known by a content hash, never by a guess about what changed it: settings, a companion switch, the OBS
 * scene or memory all show up as different words. A block the session holds unchanged is left out; a block that
 * replaces one it holds goes once, behind the `BLOCK_UPDATE` flag; a block that went empty (OBS no longer connected)
 * is a flag alone, saying the earlier one no longer holds. It is held only once a turn that carried it was answered
 * (`commit`), and `reset` forgets everything at On, when a new session starts.
 *
 * The full form of a turn (a new or respawned session, a turn brain) never asks here: it always carries every block.
 */
import { createHash } from 'node:crypto';

/** The flag word in front of a block that replaces one sent earlier in this session. Nakama's own words. */
export const BLOCK_UPDATE = 'BLOCK UPDATE';

const hash = (text: string): string => createHash('sha256').update(text).digest('hex');

export class SentBlocks {
  private readonly held = new Map<string, string>();

  /**
   * The session form of one block. `key` names the block, `block` is its words now ('' = none), `name` is how the flag
   * names it. `commit` records that the session holds it, once the turn that carried it was answered.
   */
  pick(key: string, block: string, name: string): { brief: string; commit: () => void } {
    const before = this.held.get(key), now = block ? hash(block) : '';
    const commit = () => { if (now) this.held.set(key, now); else this.held.delete(key); };
    if (before === now || (before === undefined && !now)) return { brief: '', commit };
    if (before === undefined) return { brief: block, commit };
    if (!now) return { brief: `${BLOCK_UPDATE}: the ${name} sent earlier in this session no longer holds, and nothing replaces it yet.`, commit };
    return { brief: `${BLOCK_UPDATE}: the ${name} below replaces the one sent earlier in this session; the earlier one no longer holds.\n${block}`, commit };
  }

  /** A new session holds nothing (On, a brain switch). */
  reset(): void { this.held.clear(); }
}
