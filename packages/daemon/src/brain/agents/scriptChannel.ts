/**
 * The choreographer's scripts reach the overlay live: every save also goes out on `/avatar` as
 * `{ v: 1, cmd: 'behaviourScript', script }`, which the engine's director plays. The folder stays the
 * record. A renderer that connects later is greeted with the latest script, but only while it is
 * still playing (now < createdAt + its length), so a stale stretch never plays on a fresh overlay.
 */
import type { CmdBehaviourScript } from '../../avatar/types.js';
import type { BehaviourScript, ScriptStore } from './choreography.js';

/** A script lasts until its last step ends. */
export function scriptDurationMs(script: BehaviourScript): number {
  return Math.max(0, ...script.steps.map((s) => s.atSeconds + (s.holdSeconds ?? 0))) * 1000;
}

interface ScriptChannelDeps {
  store: Pick<ScriptStore, 'save'>;
  /** The hub's raw broadcast: scripts are delivered in quiet hours too (bedtime is one). */
  send: (cmd: CmdBehaviourScript) => void;
  now?: () => number;
}

export class ScriptChannel implements Pick<ScriptStore, 'save'> {
  private latest: BehaviourScript | null = null;

  constructor(private readonly deps: ScriptChannelDeps) {}

  async save(script: BehaviourScript): Promise<void> {
    await this.deps.store.save(script);
    this.latest = script;
    this.deps.send({ v: 1, cmd: 'behaviourScript', script });
  }

  /** The greeting for a newly connected renderer: the latest script while it still plays, else null. */
  greeting(): CmdBehaviourScript | null {
    const script = this.latest;
    if (!script) return null;
    const ends = Date.parse(script.createdAt) + scriptDurationMs(script);
    return (this.deps.now?.() ?? Date.now()) < ends ? { v: 1, cmd: 'behaviourScript', script } : null;
  }
}
