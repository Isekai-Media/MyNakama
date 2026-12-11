/**
 * The measured range of a directed flight (round 9, review r8 FINAL: the high/low contrast and the near/far range as
 * numbers, not impressions). From the moment the stage takes a `flyTo` to the landing, every update adds where the body
 * is: the anchor's height above the floor and its depth z (units, as `flyTo` takes them), the body's centre on screen
 * (stage px from the top: smaller is higher) and its drawn height (px: larger is nearer). One line says the min and max
 * of each, for the film's sidecar. Pure: the host feeds it samples.
 */
interface FlightSample {
  /** The anchor's height above the floor, units (flyTo's `height`). */
  height: number;
  /** The depth, world z units (far is negative). */
  z: number;
  /** The body's centre on screen, stage px from the top. */
  screenY: number;
  /** The body's drawn height on screen, px. */
  bodyPx: number;
}

type Span = [number, number];
const widen = (s: Span | null, v: number): Span => (s ? [Math.min(s[0], v), Math.max(s[1], v)] : [v, v]);

export class FlightRange {
  private height: Span | null = null;
  private z: Span | null = null;
  private screenY: Span | null = null;
  private bodyPx: Span | null = null;
  private flew = false;
  /** Measuring: from the moment the machine takes the directed flight (the life's own flight before it is not counted). */
  private armed = false;

  /** The machine has taken the directed flight: samples count from now. */
  arm(): void { this.armed = true; }

  /** A sample while the flight is under way (`airborne`: the body is in the air; only airborne samples count). */
  add(s: FlightSample, airborne: boolean): void {
    if (!this.armed || !airborne) return;
    this.flew = true;
    this.height = widen(this.height, s.height);
    this.z = widen(this.z, s.z);
    this.screenY = widen(this.screenY, s.screenY);
    this.bodyPx = widen(this.bodyPx, s.bodyPx);
  }

  /** It has been in the air (a range to report). */
  get flown(): boolean { return this.flew; }

  /** The range, one line: `height a to b u (screen y c to d px), depth z e to f u (body g to h px tall)`; null before it flew. */
  line(): string | null {
    if (!this.height || !this.z || !this.screenY || !this.bodyPx) return null;
    const u = (s: Span) => `${s[0].toFixed(2)} to ${s[1].toFixed(2)}`, px = (s: Span) => `${Math.round(s[0])} to ${Math.round(s[1])}`;
    return `height ${u(this.height)} u (screen y ${px(this.screenY)} px), depth z ${u(this.z)} u (body ${px(this.bodyPx)} px tall)`;
  }
}
