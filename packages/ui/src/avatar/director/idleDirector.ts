/** Idle's stage adapter: the cycle owns the schedule; the navigator and actor still own every safe transition. */
import type { CompanionActor } from '../companion/actor.ts';
import type { LifeTempo } from '../companion/machine.ts';
import type { StageScene } from './stageDirector.ts';
import { IdleCycle, type IdlePreferences, type IdleSpec } from './idleCycle.ts';

export type IdleReadoutPhase = 'sleep' | 'stir' | 'sit' | 'lap' | 'rest' | 'wake';

export class IdleDirector {
  readonly cycle: IdleCycle;
  private lapStarted = false;
  private wasLap = false;
  private event = false;
  constructor(private readonly actor: CompanionActor, private readonly scene: StageScene, spec: IdleSpec, private readonly tempo: LifeTempo | null) {
    this.cycle = new IdleCycle(spec);
    actor.avoidPosture(null);
    actor.setLife(false);
    actor.direct(null);
    if (actor.state.flying) actor.headHome(true);
  }
  setPreferences(prefs: IdlePreferences): void { this.cycle.setPreferences(prefs); }
  idlePhase(): IdleReadoutPhase | null {
    const state = this.actor.state;
    if (this.event) return state.mode === 'interrupt' ? null : 'wake';
    if (this.cycle.phase === 'lap') return 'lap';
    if (state.posture === this.cycle.spec.sleepPosture && state.mode === 'rest') return 'sleep';
    if (state.posture === this.cycle.spec.sleepPosture && state.mode === 'fidget') return 'stir';
    if (state.posture === this.cycle.spec.sitPosture && state.mode === 'rest') return 'sit';
    return this.cycle.phase === 'sit' ? 'wake' : 'rest';
  }
  reaction(active: boolean): void {
    if (active && !this.event) { this.actor.direct(null); this.cycle.update(0, true); }
    this.event = active;
  }
  dispose(): void { this.actor.direct(null); this.actor.setLife(true); }
  update(dt: number): void {
    const a = this.actor, v = this.scene.view();
    // Count the brief sit from its arrival, and the lap from flight itself. Entry/exit clips always play whole.
    const phase = this.cycle.phase;
    const settled = a.idle && !v?.navigating && a.state.posture === (phase === 'sit' ? this.cycle.spec.sitPosture : this.cycle.spec.sleepPosture);
    const elapsed = phase === 'event' || (phase === 'lap' ? this.lapStarted && a.state.flying : settled) ? dt : 0;
    const next = this.cycle.update(elapsed, this.event);
    if (next === 'event') return;
    a.setLife(false);
    if (next === 'lap') {
      if (!this.wasLap) { this.wasLap = true; this.lapStarted = false; a.direct(null); }
      if (v?.navigating) return;
      if (v && v.standingOn !== 'ground') {
        if (a.idle) v.goTo({ surface: 'ground' });
        return;
      }
      if (!this.lapStarted && a.idle) {
        if (a.flightUnavailable) { this.cycle.finishLap(); this.wasLap = false; return; }
        a.setTempo({ ...(this.tempo ?? {}), airSeconds: [this.cycle.lapSeconds, this.cycle.lapSeconds] });
        a.direct({ kind: 'fly' }); this.lapStarted = true;
      }
      // A directed flight may be refused by the surface/solids after admission. Never strand Idle standing forever.
      if (this.lapStarted && a.idle && !a.state.flying) { this.cycle.finishLap(); this.wasLap = false; }
      return;
    }
    if (this.wasLap) { this.wasLap = false; a.headHome(true); a.setTempo(this.tempo); }
    if (v?.navigating) return;
    if (a.state.flying) { a.headHome(true); return; }
    if (!a.idle) return;
    const posture = next === 'sit' ? this.cycle.spec.sitPosture : this.cycle.spec.sleepPosture;
    // Prefer the world's declared spawn perch; no companion name or stage-specific surface id in the engine.
    const world = this.scene.world(), spawn = world?.spawn;
    const perch = spawn && world?.perches?.find((p) => Math.abs(p.y - spawn.pos[1]) < 1e-6 && spawn.pos[0] >= p.x[0] && spawn.pos[0] <= p.x[1] && spawn.pos[2] >= p.z[0] && spawn.pos[2] <= p.z[1]);
    // Navigator settle is only for contact postures (perch/edge-sit). Sleep starts through the posture chain AFTER arrival.
    if (v && perch && v.standingOn !== perch.id && v.goTo({ surface: perch.id }).ok) return;
    if (a.state.posture !== posture) a.direct({ kind: 'posture', to: posture });
  }
}
