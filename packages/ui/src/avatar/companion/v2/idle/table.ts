/**
 * A companion's life on Idle as DATA (2026-12-06): the authoring pipeline's three layers, ported, not
 * redesigned. One JSON file per companion beside this one, the authoring pipeline's
 * stage.json `life` as `layer` and its `mind.life.idle` as `idle`, verbatim; `postures` names each posture's loop clip (the authoring
 * pipeline reads those from its cast config). A companion with no table keeps its energy's base-set tour on Idle.
 */
import dragon from './dragon-upgraded.json';

/** Layer 1 (life.js): always alive, no clip. Every field is the authoring pipeline's stage.json `life`. */
export interface LifeLayerData {
  seed: number;
  /** Seconds to come in and go out. */
  ease: number;
  breath: { joint: string; neck: string; seconds: [number, number]; chest: number; neckDeg: number };
  /** `holdLiftMm`: while it stands and leans, a paw counts as on the ground up to this far over its stand height (the foot lock's own tolerance otherwise). */
  shift: { joint: string; every: [number, number]; seconds: number; mm: number; sink: number; rollDeg: number; ease: number; holdLiftMm?: number };
  tail: { joints: string[]; swayDeg: number; seconds: number; lag: number; flickEvery: [number, number]; flickDeg: number; flickSeconds: number };
  gaze: { dwell: [number, number]; weights: Record<string, number>; window: { across: number; up: [number, number]; ahead: number }; followSeconds: [number, number] };
  speech: { hz: number; loud: [number, number] };
}

export type Posture = 'stand' | 'sit' | 'lie';

/** One act: a clip or a few in a row, done on the spot, starting from `hub`'s loop. `blink`: seconds into its first clip it blinks once. */
export interface IdleAct { id: string; hub: Posture; clips: string[]; w?: number; blink?: number[] }

/** Layers 2 and 3 (mind.js `lifeNext`): the authoring pipeline's stage.json `mind.life.idle`. */
export interface IdleDirectorData {
  seed: number;
  fidgetEvery: [number, number];
  gagEvery: [number, number];
  gagFirst?: [number, number];
  gap: [number, number];
  noRepeat: number;
  afterGag: number;
  afterPosture: number;
  attend: number;
  afterSpeech: [number, number];
  otherPosture: number;
  posture: { stay: [number, number]; weights: Record<Posture, number> };
  fidgets: IdleAct[];
  gags: IdleAct[];
}

export interface IdleTable { postures: Record<Posture, string>; layer: LifeLayerData; idle: IdleDirectorData }

const TABLES: Readonly<Record<string, IdleTable>> = {
  'dragon': dragon as unknown as IdleTable,
};

/** The Idle life table of the companion with this id; null for one that has none. */
export function idleTableFor(id: string): IdleTable | null { return TABLES[id] ?? null; }
