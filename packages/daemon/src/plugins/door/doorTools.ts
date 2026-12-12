/**
 * THE SIX TOOLS BEHIND THE DOOR (the R2 route list's D5). The wire (`mcp.ts`) hands each
 * `tools/call` here with the grant its bearer token resolved to; `decideDoorCall` decides it, and nothing it refuses
 * is acted on.
 *
 * What acts now, on what the daemon already holds:
 * - `companion_skills`: the book in force's open rows that move the body or set its mood (`actOfSkillTarget`).
 * - `companion_do`: one of those rows, resolved by the book's own resolver, sent through the body's one door
 *   (`CompanionBody.move`) stamped `agent` (`PLUGIN_BODY_SOURCE`). A seat row is never an agent's. `sent` means a
 *   companion page took it (the engine's own answer, `CompanionBody.answerOf`); a refusal, or no page answering, is
 *   `refused` with the reason.
 * - `companion_show`: R7's status-to-move cue (`avatar/agentCues.ts`), through the same door.
 * - `companion_state`: the body's own line and mood, whether the floor is free, the level, the user's spoken-beats choice, and the agent's own lines.
 *
 * What is wired and not voiced: `companion_say` and `companion_tell` pass the decision (every refusal real: muted,
 * over budget, a level) and are then handed to ONE seam, `DoorMouth`. Until R6 (the mouth) and R4 (the Brain turn)
 * replace it, the seam is `NOT_SAID_MOUTH`: it speaks nothing, reaches no Brain and keeps no line.
 *
 * Every reading here is the daemon's own, handed in at the composition root; none is read out of a request.
 */
import {
  PLUGIN_BODY_SOURCE, actOfSkillTarget, decideAct, decideDoorCall, mouthFloor, ownLine, readAgentUpdates,
  tellAnswer, type DoAnswer, type DoorCall, type DoorDecision, type DoorRefusal, type DoorState, type FullTellAnswer,
  type LineAnswer, type MouthFloorState, type PluginGrant, type PluginLine, type SkillAnswerRow, type StateAnswer,
} from '@nakama/contracts/plugin';
import { SKILL_BOOK, openRows, resolveSkill, type OpenRow, type SkillBook, type SkillWorld } from '@nakama/contracts/skillBook';
import type { MoveRequest } from '@nakama/contracts/body';
import type { CompanionBody } from '../../avatar/body.js';
import { showStatus } from '../../avatar/agentCues.js';

/** What the tools read of the body: its live registry, its one door, its own line and its mood. */
export type DoorBody = Pick<CompanionBody, 'moves' | 'move' | 'state' | 'energy' | 'answerOf'>;

/** A decision the door allowed, as the seam receives it. */
type AllowedCall = Extract<DoorDecision, { ok: true }>;

/** How long `companion_do` waits for a companion page to answer a move it sent. */
export const DO_ANSWER_MS = 2_000;
const NO_PAGE_ANSWERED = 'no companion on screen answered: open Nakama so the companion is showing, then send it again';

/**
 * THE SEAM to the mouth and the Brain: the ONE place `companion_say` and `companion_tell` leave the door. R6 replaces
 * `say` and `lines` (the say lane, the grant's slot, the line log); R4 replaces `tell` (the Brain turn). The door has
 * already decided the call; the seam answers what came of it.
 */
export interface DoorMouth {
  say(grant: PluginGrant, call: AllowedCall): Promise<LineAnswer>;
  tell(grant: PluginGrant, call: AllowedCall): Promise<LineAnswer | FullTellAnswer>;
  /** The grant's own lines, newest last, whole: `companion_state` passes each through `ownLine` for the level. */
  lines(grantId: string): readonly PluginLine[];
  /** A disconnected grant's lines go with it. */
  forget?(grantId: string): void;
}

/** A door with no mouth wired (a server built in a test): nothing is spoken, no Brain is asked, no line is kept. */
const NO_MOUTH = 'this companion has no voice connected to the door';
export const NOT_SAID_MOUTH: DoorMouth = Object.freeze({
  say: async (): Promise<LineAnswer> => ({ status: 'not_said', why: NO_MOUTH }),
  tell: async (_grant: PluginGrant, call: AllowedCall): Promise<LineAnswer | FullTellAnswer> => ({ ...tellAnswer(call.level, 'not_said'), why: NO_MOUTH }),
  lines: (): readonly PluginLine[] => [],
});

/** The daemon's own readings, each a closure read at the call. An absent one is read closed where it guards. */
export interface DoorReadings {
  /** The companion's body; absent or null: no body. */
  body?: DoorBody | null;
  /** The skill book in force (the shipped book and each joined seat's chapter). Absent: the shipped book. */
  book?: () => SkillBook;
  /** OBS and Streamer.bot connected. Absent: on stream (`isStreaming` reads anything but `false` as on). */
  streaming?: () => Pick<DoorState, 'obsConnected' | 'streamerBotConnected'>;
  /** The mouth's floor as the daemon reads it now. Absent: not free. */
  floor?: () => Omit<MouthFloorState, 'heldUntil' | 'now'>;
  /**
   * The grant by its id as the store holds it NOW: every call is decided on it,
   * so a grant revoked or changed after the wire resolved the token is never acted on. Absent: the grant as handed in.
   */
  grant?: (id: string) => PluginGrant | null;
  /** The tray's "Pause all agents" (R8). Absent: there is no such switch yet, so it is off. */
  pausedAll?: () => boolean;
  /** The user's spoken-beats choice, read now. Absent or unknown: three beats. */
  updates?: () => unknown;
  now?: () => number;
}

type ToolOutcome =
  | { ok: true; answer: SkillAnswerRow[] | DoAnswer | LineAnswer | FullTellAnswer | StateAnswer }
  | { ok: false; why: DoorRefusal };

/** What `companion_state` says when no body is connected, and when one is but has not said where it is. */
const NO_BODY_STATE = 'no body is connected';
const UNSAID_STATE = 'the body has not said where it is';
const NOT_CONNECTED = 'not connected';
const NOT_A_BODY_SKILL = 'not one of the body\'s skills';
/** `CompanionBody.run` plays only a brain's run whole: an agent's line is one move. */
const ONE_MOVE = 'one move at a time: send each step as its own companion_do, without a mood word';
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

const isBodyAct = (row: OpenRow): boolean => {
  const act = actOfSkillTarget(row.row.target);
  return (act === 'move' || act === 'mood') && !('steps' in row.row.target);
};

export class DoorTools {
  /** When each grant's allowed tells were taken, newest last; pruned past an hour. */
  private readonly tells = new Map<string, number[]>();

  constructor(private readonly readings: DoorReadings, private readonly mouth: DoorMouth = NOT_SAID_MOUTH) {}

  /** One call at the door. The grant is the one its token resolved to (null: none), re-read as it stands now. */
  async call(resolved: PluginGrant | null, call: DoorCall): Promise<ToolOutcome> {
    const grant = resolved && this.readings.grant ? this.readings.grant(resolved.id) : resolved;
    const state = this.state(grant);
    const decision = decideDoorCall(grant, call, state);
    if (!decision.ok) return decision;
    const held = grant!;
    switch (decision.tool) {
      case 'companion_skills': return { ok: true, answer: this.agentRows().map(({ row, choices }) => ({ name: row.name, does: row.does, ...(choices ? { choices } : {}) })) };
      case 'companion_do': return { ok: true, answer: await this.doSkill(held, decision, state) };
      case 'companion_show': return { ok: true, answer: this.show(decision.args.status!) };
      case 'companion_state': return { ok: true, answer: this.bodyState(held, decision) };
      case 'companion_say': return { ok: true, answer: await this.mouth.say(held, decision) };
      case 'companion_tell':
        this.takeTell(held.id);
        return { ok: true, answer: await this.mouth.tell(held, decision) };
    }
  }

  /** A disconnected grant's counters go with it. */
  forget(grantId: string): void {
    this.tells.delete(grantId);
    this.mouth.forget?.(grantId);
  }

  /** The door's state at this moment: the daemon's readings and the door's own tell counters. */
  private state(grant: PluginGrant | null): DoorState {
    const streaming = this.readings.streaming?.();
    const at = this.now();
    const mine = grant ? this.recent(grant.id) : [];
    let allMinute = 0;
    for (const id of this.tells.keys()) allMinute += this.recent(id).filter((t) => at - t < MINUTE_MS).length;
    return {
      obsConnected: streaming?.obsConnected ?? true,
      streamerBotConnected: streaming?.streamerBotConnected ?? true,
      pausedAll: this.readings.pausedAll?.() ?? false,
      tells: { grantMinute: mine.filter((t) => at - t < MINUTE_MS).length, grantHour: mine.length, allMinute },
    };
  }

  private now(): number { return (this.readings.now ?? Date.now)(); }

  /** A grant's tells within the hour (older ones dropped). */
  private recent(id: string): number[] {
    const at = this.now();
    const kept = (this.tells.get(id) ?? []).filter((t) => at - t < HOUR_MS);
    if (kept.length) this.tells.set(id, kept); else this.tells.delete(id);
    return kept;
  }

  private takeTell(id: string): void {
    this.tells.set(id, [...this.recent(id), this.now()]);
  }

  private world(): SkillWorld {
    // An agent never calls a seat, so no seat is offered: the rows it may use are the body's alone.
    return { registry: this.readings.body?.moves() ?? null, seats: {}, locks: {} };
  }

  private book(): SkillBook { return this.readings.book?.() ?? SKILL_BOOK; }

  /** The open rows an agent may use: they move the body or set its mood, one move each. */
  private agentRows(): OpenRow[] {
    return openRows(this.book(), this.world()).filter((o) => o.open && isBodyAct(o));
  }

  private async doSkill(grant: PluginGrant, decision: AllowedCall, state: DoorState): Promise<DoAnswer> {
    const skills = this.agentRows().map((o) => o.row.name);
    const refused = (why: string): DoAnswer => ({ status: 'refused', why, skills });
    const book = this.book();
    const name = decision.args.skill!;
    const row = book.rows.find((r) => r.name === name);
    const act = row ? actOfSkillTarget(row.target) : null;
    if (!row || (act !== 'move' && act !== 'mood')) return refused(NOT_A_BODY_SKILL);
    // Rule 2: the act is decided again, as the grant stands now.
    if (!decideAct(grant, act, state).ok) return refused(NOT_A_BODY_SKILL);
    const resolved = resolveSkill(book, this.world(), { row: name, arg: decision.args.argument ?? '' });
    if (!resolved.ok) return refused(resolved.why);
    let request: MoveRequest;
    if (resolved.act.kind === 'move') request = resolved.act.request;
    else if (resolved.act.kind === 'steps' && !resolved.act.seat && resolved.act.steps.length === 1) request = resolved.act.steps[0]!;
    else return refused(resolved.act.kind === 'seat' || (resolved.act.kind === 'steps' && resolved.act.seat) ? NOT_A_BODY_SKILL : ONE_MOVE);
    const body = this.readings.body;
    if (!body) return refused(NOT_CONNECTED);
    // Asked before the move goes, so an answer that comes at once is not missed.
    const answer = body.answerOf(request.field ?? 'action', request.name, DO_ANSWER_MS);
    const out = body.move(request, PLUGIN_BODY_SOURCE);
    if (out !== 'sent') return refused(out);
    const seen = await answer;
    if (!seen) return refused(NO_PAGE_ANSWERED);
    return seen.outcome === 'refused' ? refused(seen.reason || 'the companion refused it') : { status: 'sent' };
  }

  private show(status: string): DoAnswer {
    const body = this.readings.body;
    if (!body) return { status: 'refused', why: NOT_CONNECTED };
    const out = showStatus(body, status);
    return out === 'sent' ? { status: 'sent' } : { status: 'refused', why: out };
  }

  private bodyState(grant: PluginGrant, decision: AllowedCall): StateAnswer {
    const body = this.readings.body;
    const floor = this.readings.floor?.();
    const mood = body?.energy() ?? null;
    const lines = this.mouth.lines(grant.id).map((line) => ownLine(decision.level, line)).filter((line): line is PluginLine => line !== null);
    return {
      state: body ? body.state() ?? UNSAID_STATE : NO_BODY_STATE,
      ...(mood ? { mood } : {}),
      floorFree: floor ? mouthFloor({ ...floor, heldUntil: 0, now: this.now() }) === 'speak' : false,
      level: decision.level,
      updates: readAgentUpdates(this.readings.updates?.()),
      lines,
    };
  }
}
