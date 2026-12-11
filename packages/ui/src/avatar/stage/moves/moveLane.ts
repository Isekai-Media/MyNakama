/**
 * The companion goes where it is told: the move lane. The
 * conversation brain asks by NAME, one action, one place or one energy, on the /avatar channel; the lane parses the
 * shape, refuses anything that is not a plain name, looks the name up in the registry the stage generates from what it
 * really has (MoveHost.options: the body's declaration and the scene), caps how often a request is accepted, and waits
 * behind the reaction queue: an alert is never blocked or dropped by a move. Every move ends in ONE hold where it leaves
 * the companion (on something, or hovering in the air). A place the streamer names holds until told (every place here
 * was asked by the brain's turn; the director's own spots never pass through the lane): a new move, the studio, or the
 * place no longer being there ends it; an alert is not the streamer's command, so the reaction plays inside the hold and
 * the lane goes back to the place after it. An action is a moment: an alert ends it, and it also lets go by time
 * (HOLD_RELEASE_S at the energy in force, read live), never with `stay` (TOLD_HOLD) and never a rest order's. Energy is a mood that stays
 * until changed, set through the stage's one setter; a rest order (`MoveOption.rests`) lowers a livelier one first. The lane reports a one-line state and the registry on the log. Pure: no three.js, no stage; time is the dt it is given.
 */
import {
  BODY_STATE_KIND, MOVE_ANSWER_KIND, MOVE_FIELDS, MOVE_NAME, MOVE_REGISTRY_KIND, type BodyAbilities, type MoveAnswerOutcome, type MoveField,
  type MoveRegistry as WireMoveRegistry, type PLACE_HOLDS, type SceneThing, type STATE_HOLDS,
} from '@nakama/contracts/body';
import type { EnergyWords } from '@nakama/contracts/companion';
import { readPictureSpot, type PictureSpot } from '@nakama/contracts/places';
import type { DistanceLevel } from '@nakama/contracts/skillBook';
import { ENERGIES } from '../../director/directorSpec.ts';
import { ANY_ENERGY, ANY_ENERGY_WORDS } from './anyEnergy.ts';

/** Accepted requests (queued ones count) in a rolling window. */
export const MOVE_RATE_CAP = { accepted: 4, perSeconds: 30 } as const;
/**
 * The one tuning table: a timed hold (TOLD_HOLD: an action's) lets go this long after it arrives, seconds, at the
 * energy in force (read every frame: a calmer energy during a hold lengthens it). Never with `stay`.
 */
export const HOLD_RELEASE_S: Readonly<Record<(typeof ENERGIES)[number], number>> = { idle: 180, calm: 90, lively: 20, hyper: 6 };
/**
 * How an ask without `stay` holds (a place the streamer names is a place it stays). `stay` makes any
 * ask hold until told; on a place it is the same rule as the default.
 */
const TOLD_HOLD: Readonly<Record<'action' | 'place', HoldWhy>> = { action: 'a while', place: 'until told' };
/** The state line (and a changed registry) is sent at most once per this many seconds. */
export const STATE_LINE_MIN_S = 1;
/** How much of a refused name the log carries. */
const LOGGED_NAME_MAX = 40;

/** The words a request may carry beside its name. */
const MOVE_WORDS = [{ name: 'stay', is: 'holds where it was sent until another command' }] as const;

type HoldWhy = (typeof STATE_HOLDS)[number];
export interface MoveAnswer { field: MoveField | null; name: string; outcome: MoveAnswerOutcome; reason: string; state: string }
/**
 * The registry this lane sends: the wire's registry with every part present but the energies, and its version. The
 * energies are the body's own words (MoveHost.energyWords); a body with none sends no `energies` at all (never `[]`:
 * the daemon then keeps the energy in force, and never a shared default: a fox is never told it flies).
 */
export interface MoveRegistry extends Required<Omit<WireMoveRegistry, 'energies'>>, Pick<WireMoveRegistry, 'energies'> {
  v: 1;
  places: Array<{ name: string; is: string; holds: (typeof PLACE_HOLDS)[number] }>;
}
/** The distance level's words on the state line (its own last part). */
const DISTANCE_WORDS: Readonly<Record<DistanceLevel, string>> = { default: 'default distance', close_up: 'close up', far: 'far away' };
/** `distance`: the level of the distance axis it is at (absent between two stops): the field the daemon reads off `bodyState`. */
/** `energy`: the streamer's choice in force (`any`, or a level); `plays`: under `any`, the level it plays now. */
export interface MoveStateLine { zone: string; activity: string; hold: HoldWhy | null; energy: string; plays?: string; screen?: string; distance?: DistanceLevel; line: string }
export type MoveStart = { ok: boolean; reason: string };
/**
 * One name the stage knows now, and how it starts (the stage's own call). `holds`: a place's hold, on something or in
 * the air. `refuse`: the body or the stage cannot do it (by name, with the reason); such a name is never exported.
 */
export interface MoveOption {
  field: 'action' | 'place'; name: string; text: string; holds?: 'lands' | 'hovers'; refuse?: string;
  /** An action that holds until told, `stay` or not (port S6a: a v2 body's `hide` stays out until called back). */
  untilTold?: true;
  /**
   * A rest order (card B2: "a sleep order holds and lowers the energy"): asked while the energy in force is livelier
   * than this one, the energy is lowered to it first, through the one setter, so the hold is the calmer energy's and
   * the life it hands back to rests too. Never raised: at this energy or a calmer one nothing changes. A rest order holds
   * until told, `stay` or not: only a new order gets it up.
   */
  rests?: (typeof ENERGIES)[number];
  /** `at`: the spot of the picture a place request carried (the free place `spot`); absent on every other ask. */
  start(at?: PictureSpot): MoveStart;
}
type Level = 'debug' | 'info' | 'warn';

/** What the lane needs from the stage (StageHost adapts itself). */
export interface MoveHost {
  /** Every name the engine knows on this stage now, generated from the body's declaration, its spots, routes and clips. */
  options(): MoveOption[];
  /** The body's declaration and the scene's things, for the registry. */
  body(): BodyAbilities;
  scene(): SceneThing[];
  /**
   * What each energy is for on this body, its own words (the v2 manifest's `energy`, the v1 card's `behaviour.energy`);
   * null or absent: it has none, and the registry lists no energies. Optional until both hosts read it (E1, E2).
   */
  energyWords?(): EnergyWords | null;
  /** The energy in force now (a scene may hold it over the streamer's). */
  energy(): string;
  /**
   * The streamer's energy choice in force: `any` while the body picks its own (anyEnergy.ts), else absent or the level
   * `energy()` names. Absent: the host has no `any`, and the registry does not list it.
   */
  energyChoice?(): string;
  /** Set the streamer's energy through the stage's one setter (the Settings control's); the reason says what is in force. */
  setEnergy(name: string): MoveStart;
  /** The reaction queue has a reaction playing or waiting (an alert): moves wait, and one under way ends. */
  alertBusy(): boolean;
  /** A started move is still under way (a route, a directive waiting for its seam, a behaviour playing; not a hold). */
  moving(): boolean;
  /** Give the life back: the lane's hold ends (only the lane's own; the stage checks it is still its), a hover with it. */
  release(): void;
  /** An alert took over: the move's route ends here (a step not yet taken is dropped); the life comes back by release(). */
  abandon(): void;
  /** A route (the alert's own landing, or one the alert could not break off) still plays. */
  routing(): boolean;
  /**
   * Where it is by name, and what it is doing (no coordinates); `screen`: its region of the screen in words
   * (screenRegion.ts), absent where the stage has none.
   */
  where(): { zone: string; activity: string; screen?: string; distance?: DistanceLevel | null };
  log(level: Level, msg: string, ctx?: Record<string, unknown>): void;
}

type ParsedMove = { ok: true; field: MoveField; name: string; stay: boolean; at?: PictureSpot } | { ok: false; reason: 'malformed' | 'not a name'; field: MoveField | null; name: string };
const KEYS = new Set(['v', 'cmd', 'action', 'place', 'energy', 'stay', 'at']);
const FIELDS: readonly MoveField[] = MOVE_FIELDS;

/**
 * Exactly one of `action` / `place` / `energy`, a plain name; `stay: true` on a move only; `at` (a spot of the picture,
 * @nakama/contracts/places) on a place only; `v` absent or 1; no other key.
 */
export function parseMoveRequest(raw: unknown): ParsedMove {
  const bad = (field: MoveField | null = null, name = ''): ParsedMove => ({ ok: false, reason: 'malformed', field, name });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad();
  const r = raw as Record<string, unknown>;
  if (r.cmd !== 'move' || (r.v !== undefined && r.v !== 1) || Object.keys(r).some((k) => !KEYS.has(k))) return bad();
  const present = FIELDS.filter((k) => Object.prototype.hasOwnProperty.call(r, k));
  if (present.length !== 1) return bad();
  const field = present[0]!, name = r[field], hasStay = Object.prototype.hasOwnProperty.call(r, 'stay');
  if (hasStay && (r.stay !== true || field === 'energy')) return bad(field);
  if (typeof name !== 'string') return bad(field);
  if (!MOVE_NAME.test(name)) return { ok: false, reason: 'not a name', field, name };
  if (!Object.prototype.hasOwnProperty.call(r, 'at')) return { ok: true, field, name, stay: hasStay };
  const at = field === 'place' ? readPictureSpot(r.at) : undefined;
  return at ? { ok: true, field, name, stay: hasStay, at } : bad(field, name);
}

/** A refused name as the log may carry it: cut, escaped, one line, never quoting itself out. */
const safeName = (name: string): string => JSON.stringify(name.slice(0, LOGGED_NAME_MAX)).slice(1, -1).replace(/'/g, '\\u0027');

interface Ask { field: 'action' | 'place'; name: string; stay: boolean; at?: PictureSpot }
/** `alert`: a place an alert interrupted (on its way or held); the lane goes back to it once the alert is done. */
interface Active extends Ask { phase: 'moving' | 'holding' | 'alert'; held: number }
/** The hold rule in force for an ask: the word it carried, else its field's default. */
const holdOf = (a: Ask): HoldWhy => (a.stay ? 'until told' : TOLD_HOLD[a.field]);
/** The same target: field, name and (a spot) the same spot of the picture. */
const same = (a: Ask | null, b: Ask) => !!a && a.field === b.field && a.name === b.name && a.at?.across === b.at?.across && a.at?.up === b.at?.up;
const label = (a: { field: MoveField; name: string }) => `${a.field} '${a.name}'`;
const releaseAfter = (energy: string): number => HOLD_RELEASE_S[energy as keyof typeof HOLD_RELEASE_S] ?? HOLD_RELEASE_S.calm;

export class MoveLane {
  private now = 0;
  private readonly accepted: number[] = [];
  private overStreak = 0;
  private active: Active | null = null;
  private pending: Ask | null = null;
  private lineSent: string | null = null;
  /** When the lane last looked for a changed line or registry: at most once per STATE_LINE_MIN_S, quiet frames between do no work. */
  private checkedAt = -Infinity;
  /** A move an alert ended: its life comes back once the alert and any route are done. */
  private ending = false;
  private registrySent: string | null = null;

  constructor(private readonly host: MoveHost) {}

  /** The names (valid request names only, never a refused one) and what each is for, generated now. */
  registry(): MoveRegistry {
    const opts = this.host.options().filter((o) => MOVE_NAME.test(o.name) && !o.refuse);
    const said = this.host.energyWords?.() ?? null;
    return {
      v: 1,
      actions: opts.filter((o) => o.field === 'action').map((o) => ({ name: o.name, does: o.text })),
      places: opts.filter((o) => o.field === 'place').map((o) => ({ name: o.name, is: o.text, holds: o.holds ?? 'lands' })),
      ...(said ? { energies: [...ENERGIES.map((e) => ({ name: e, is: said[e] })), ...(this.host.energyChoice ? [{ name: ANY_ENERGY, is: ANY_ENERGY_WORDS }] : [])] } : {}),
      words: MOVE_WORDS.map((w) => ({ ...w })),
      body: this.host.body(),
      scene: this.host.scene(),
    };
  }

  /** A move of the lane's is under way or holding now (the live move, never a hold the stage may still remember). */
  get engaged(): boolean { return this.active !== null; }
  /** The lane carries a told place (on its way, held, or waiting out an alert): an alert keeps the stage's hold. */
  get holdsPlace(): boolean { return this.active?.field === 'place'; }

  /** `<zone>, <activity>[, holding <why>], <energy>[, <screen region>][, <distance level>]`; a move under way names itself. */
  stateLine(): MoveStateLine {
    const { zone, activity: own, screen, distance } = this.host.where(), a = this.active, level = this.host.energy();
    const energy = this.host.energyChoice?.() === ANY_ENERGY ? ANY_ENERGY : level, plays = energy === ANY_ENERGY ? level : null;
    const activity = a?.phase === 'moving' ? (a.field === 'place' ? `going to ${a.name}` : `doing ${a.name}`) : own;
    const hold: HoldWhy | null = a && a.phase !== 'moving' ? holdOf(a) : null;
    const line = `${zone}, ${activity}${hold ? `, holding ${hold}` : ''}, ${plays ? `${energy} (${plays} now)` : energy}${screen ? `, ${screen}` : ''}${distance ? `, ${DISTANCE_WORDS[distance]}` : ''}`;
    return { zone, activity, hold, energy, ...(plays ? { plays } : {}), ...(screen ? { screen } : {}), ...(distance ? { distance } : {}), line };
  }

  snapshot(): { active: { field: MoveField; name: string; hold: HoldWhy } | null; pending: { field: MoveField; name: string; hold: HoldWhy } | null } {
    const strip = (x: Ask | null) => (x ? { field: x.field, name: x.name, hold: holdOf(x) } : null);
    return { active: strip(this.active), pending: strip(this.pending) };
  }

  request(raw: unknown): MoveAnswer {
    const p = parseMoveRequest(raw);
    if (!p.ok) return this.answer(p.field, p.name, 'refused', p.reason, true);
    if (p.field === 'energy') return this.energyRequest(p.name);
    const ask: Ask = { field: p.field, name: p.name, stay: p.stay, ...(p.at ? { at: p.at } : {}) };
    const o = this.find(ask);
    if (!o) return this.answer(ask.field, ask.name, 'refused', `unknown ${ask.field}`);
    if (o.refuse) return this.answer(ask.field, ask.name, 'refused', o.refuse);
    // A rest order holds until told too (a rest must hold): timed, a lie at calm got up
    // by itself at t+95 s ("sit to stand") when its hold let go to life.
    if (o.untilTold || o.rests) ask.stay = true;
    const rule = this.reRule(ask);
    if (rule) return rule;
    // A place already asked holds until told whatever word it carries: met, nothing else happens (never counted). A repeat
    // of an action under way or queued is refused; a repeat of a held action is a new act.
    if (ask.field === 'place' && (same(this.active, ask) || same(this.pending, ask))) return this.answer(ask.field, ask.name, same(this.active, ask) ? 'accepted' : 'queued', 'already holds until told');
    if ((this.active?.phase === 'moving' && same(this.active, ask)) || same(this.pending, ask)) return this.answer(ask.field, ask.name, 'refused', 'already doing it');
    if (this.overCap()) return this.answer(ask.field, ask.name, 'refused', 'over the cap', false, this.overStreak > 1);
    // Only an alert makes a move wait (its reaction, then any route it could not break off): the one slot, the newest wins.
    if (this.host.alertBusy() || this.ending) {
      if (this.pending) this.host.log('info', `move: ${label(this.pending)} dropped (a newer request replaced it)`);
      this.pending = ask;
      this.take();
      return this.answer(ask.field, ask.name, 'queued', 'waits for the reaction');
    }
    this.takeOver(ask);
    const r = this.start(ask);
    if (!r.ok) return this.answer(ask.field, ask.name, 'refused', r.reason);
    this.take();
    return this.answer(ask.field, ask.name, 'accepted', r.reason);
  }

  /**
   * The same target with a changed hold rule (timed ↔ `stay`, by holdOf) changes the rule only, never replaying the
   * journey: an action queued or under way (a repeat of a held action is a new act; its time counts from arrival). A
   * place has one rule, with or without `stay`, so it never re-rules. Counted toward the cap like any accepted request.
   */
  private reRule(ask: Ask): MoveAnswer | null {
    const a = this.active;
    const slot = same(this.pending, ask) ? this.pending : a && same(a, ask) && a.phase === 'moving' ? a : null;
    if (!slot || holdOf(slot) === holdOf(ask)) return null;
    if (this.overCap()) return this.answer(ask.field, ask.name, 'refused', 'over the cap', false, this.overStreak > 1);
    slot.stay = ask.stay;
    this.take();
    return this.answer(ask.field, ask.name, slot === a ? 'accepted' : 'queued', `holds ${holdOf(ask)}`);
  }

  /** An energy applies at once through the one setter, never queued behind an alert, never ending a move. */
  private energyRequest(name: string): MoveAnswer {
    const any = name === ANY_ENERGY && !!this.host.energyChoice;
    if (!any && !(ENERGIES as readonly string[]).includes(name)) return this.answer('energy', name, 'refused', 'unknown energy');
    if (this.overCap()) return this.answer('energy', name, 'refused', 'over the cap', false, this.overStreak > 1);
    const r = this.host.setEnergy(name);
    if (!r.ok) return this.answer('energy', name, 'refused', r.reason);
    this.take();
    return this.answer('energy', name, 'accepted', r.reason);
  }

  /** The studio took the companion over (a pick, its own spot or flight): the lane lets go, holding nothing. */
  yieldToStudio(): void {
    if (this.active) this.host.log('info', `move: ${label(this.active)} ended (the studio took over)`);
    if (this.pending) this.host.log('info', `move: ${label(this.pending)} dropped (the studio took over)`);
    this.active = null;
    this.pending = null;
    this.ending = false;
  }

  update(dt: number): void {
    if (Number.isFinite(dt) && dt > 0) this.now += dt;
    const a = this.active, alert = this.host.alertBusy();
    if (a?.field === 'place' && alert && a.phase !== 'alert') {
      // An alert is not the streamer's command: StageHost.interrupt kept the hold; a flight stops here, and the lane goes
      // back to the place once the alert is done.
      if (a.phase === 'moving') this.host.abandon();
      a.phase = 'alert';
      this.host.log('info', `move: ${label(a)} waits for the alert (it holds until told)`);
    } else if (a && alert && a.phase !== 'alert') {
      // StageHost.interrupt released the hold as it admitted the alert; the action ends here, its route with it.
      this.host.log('info', `move: ${label(a)} ended (an alert took over)`);
      this.active = null;
      this.host.abandon();
      this.ending = true;
    } else if (a?.phase === 'alert' && !alert && !this.host.routing() && !this.pending) this.resume(a);
    else if (a?.phase === 'moving' && !this.host.moving()) {
      a.phase = 'holding'; // every move ends in the one hold, an action's too
      a.held = 0;
    } else if (a?.phase === 'holding' && holdOf(a) === 'a while' && (a.held += dt) >= releaseAfter(this.host.energy())) this.finish('held its time there');
    if (this.ending && !alert && !this.host.routing()) { this.ending = false; this.host.release(); }
    if (this.pending && !alert && !this.ending && !(this.active?.phase === 'alert' && this.host.routing())) {
      const ask = this.pending;
      this.pending = null;
      const o = this.find(ask);
      if (!o || o.refuse) this.answer(ask.field, ask.name, 'refused', o?.refuse ?? `unknown ${ask.field}`);
      else {
        this.takeOver(ask);
        const r = this.start(ask);
        this.host.log(r.ok ? 'info' : 'warn', `move: ${label(ask)} ${r.ok ? 'started' : 'refused'} (${r.reason})`, { kind: MOVE_ANSWER_KIND, field: ask.field, name: ask.name, outcome: r.ok ? 'accepted' : 'refused', reason: r.reason, state: this.stateLine().line });
      }
    }
    if (this.now - this.checkedAt >= STATE_LINE_MIN_S) {
      this.checkedAt = this.now;
      const h = this.active, o = h?.phase === 'holding' && h.field === 'place' ? this.find(h) : undefined;
      if (h?.phase === 'holding' && h.field === 'place' && (!o || o.refuse)) this.finish('it can no longer be held');
      this.report();
    }
  }

  /** After an alert: held again where it still is, else the same place again (the flight back, or the journey finished). */
  private resume(a: Active): void {
    if (this.host.where().zone === a.name) {
      a.phase = 'holding';
      this.host.log('info', `move: ${label(a)} held again after the alert`);
      return;
    }
    const r = this.start(a);
    if (r.ok) this.host.log('info', `move: ${label(a)} resumed after the alert (${r.reason})`);
    else this.finish(`it could not get back there: ${r.reason}`);
  }

  /** The state line on change, and the registry when it changed: at most once per STATE_LINE_MIN_S. */
  private report(): void {
    const reg = this.registry(), key = JSON.stringify(reg);
    if (key !== this.registrySent) {
      this.registrySent = key;
      this.host.log('info', `move: registry ${reg.actions.length} actions (${reg.actions.map((x) => x.name).join(', ')}), ${reg.places.length} places (${reg.places.map((x) => x.name).join(', ')})`, { kind: MOVE_REGISTRY_KIND, registry: reg });
    }
    const s = this.stateLine();
    if (s.line === this.lineSent) return;
    this.lineSent = s.line;
    this.host.log('info', `move: state ${s.line}`, { kind: BODY_STATE_KIND, ...s });
  }

  private find(ask: Ask): MoveOption | undefined {
    return this.host.options().find((o) => o.field === ask.field && o.name === ask.name && MOVE_NAME.test(o.name));
  }

  /**
   * A new move takes over at once (a "center" must never sit queued behind a "come closer" that never ends): the move under way stops where it is (its route ends there; a flight is never
   * dropped mid-air, the next move starts from where it is in the air) and the new one starts from there. Never queued.
   */
  private takeOver(ask: Ask): void {
    const a = this.active;
    if (a?.phase !== 'moving') return;
    this.host.log('info', `move: ${label(a)} stopped where it is (${label(ask)} takes over)`);
    this.host.abandon();
  }

  /** A new move replaces whatever hold is in force (it starts from wherever the companion is). */
  private start(ask: Ask): MoveStart {
    const o = this.find(ask);
    if (!o) return { ok: false, reason: `unknown ${ask.field}` };
    if (o.refuse) return { ok: false, reason: o.refuse };
    this.restFirst(o);
    const r = o.start(ask.at);
    if (r.ok) this.active = { ...ask, phase: 'moving', held: 0 };
    return r;
  }

  /**
   * A rest order lowers a livelier energy before it starts (the energy's new day must not clear the road the order
   * asks). The energy stays until changed, as any energy does; the state line carries it.
   */
  private restFirst(o: MoveOption): void {
    const to = o.rests, now = this.host.energy();
    if (!to || !(ENERGIES as readonly string[]).includes(now) || ENERGIES.indexOf(now as (typeof ENERGIES)[number]) <= ENERGIES.indexOf(to)) return;
    const r = this.host.setEnergy(to);
    this.host.log('info', `move: action '${o.name}' rests: the energy ${r.ok ? `goes down from ${now} to ${to}` : `stays ${now} (${r.reason})`}`);
  }

  private finish(why: string): void {
    const a = this.active!;
    this.active = null;
    this.host.release();
    this.host.log('info', `move: ${label(a)} ended (${why})`);
  }

  /** Over the rate cap now (the streak counted). */
  private overCap(): boolean {
    while (this.accepted.length && this.now - this.accepted[0]! >= MOVE_RATE_CAP.perSeconds) this.accepted.shift();
    if (this.accepted.length < MOVE_RATE_CAP.accepted) return false;
    this.overStreak++;
    return true;
  }

  private take(): void {
    this.accepted.push(this.now);
    if (this.overStreak > 1) this.host.log('info', `move: ${this.overStreak - 1} more requests over the cap were refused`);
    this.overStreak = 0;
  }

  private answer(field: MoveField | null, name: string, outcome: MoveAnswerOutcome, reason: string, unsafe = false, quiet = false): MoveAnswer {
    const s = this.stateLine(), shown = unsafe ? safeName(name) : name;
    const a: MoveAnswer = { field, name: shown, outcome, reason, state: s.line };
    if (!quiet) {
      const what = field ? `${field} '${shown}'` : 'request';
      this.host.log(outcome === 'refused' ? 'warn' : 'info', `move: ${what} ${outcome} (${reason})`, { kind: MOVE_ANSWER_KIND, field, name: shown, outcome, reason, state: s.line });
    }
    return a;
  }
}
