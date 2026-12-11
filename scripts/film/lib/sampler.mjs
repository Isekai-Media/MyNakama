/**
 * Presented frames → the CFR grid, by sample and hold: at each tick (t0 + k/fps) the film shows the frame the overlay
 * presented last, exactly as a viewer's screen would. A frame is written once, the first time a tick shows it; a frame
 * that came and went between two ticks was never on the grid and is never written (so a long take stays bounded on
 * disk at fps files a second, whatever the page presents). Pure apart from the `write` it is given.
 */

export class TickSampler {
  /** write(data) stores one frame and returns its file name. */
  constructor(t0, fps, write) {
    this.t0 = t0;
    this.fps = fps;
    this.write = write;
    this.held = null;
    /** The file each tick shows, by tick index. */
    this.ticks = [];
    /** Every frame presented from t0 on (seconds, wall clock), for the capture stats. */
    this.walls = [];
  }

  tickAt(k) { return this.t0 + k / this.fps; }

  /** Ticks before `wall` show the frame held until now. */
  fillUntil(wall) {
    if (!this.held) return;
    while (this.tickAt(this.ticks.length) < wall) {
      this.held.file ??= this.write(this.held.data);
      this.ticks.push(this.held.file);
    }
  }

  /** A frame the page presented at `wall` (seconds). */
  push(wall, data) {
    this.fillUntil(wall);
    this.held = { data, file: null };
    if (wall >= this.t0) this.walls.push(wall);
  }

  /** The take ends at `wall`: the held frame fills the ticks up to it. */
  finish(wall) { this.fillUntil(wall); }
}

/** The ffconcat list for ticks [from, from + count): runs of one file become one entry of their summed duration. */
export function tickPlan(ticks, fps, from, count) {
  const slice = ticks.slice(from, from + count);
  if (!slice.length) throw new Error('no frame was presented in the window');
  const runs = [];
  for (const file of slice) {
    const last = runs[runs.length - 1];
    if (last && last.file === file) last.n++;
    else runs.push({ file, n: 1 });
  }
  // Each image is opened at the film's rate: the image demuxer's default 1/25 s time base snapped 1/30 s entries onto a
  // 25 Hz grid, so the fps filter repeated every 6th frame (H-F10, a Hyper review).
  const rate = `option framerate ${fps}`;
  const lines = ['ffconcat version 1.0'];
  for (const r of runs) lines.push(`file '${r.file}'`, rate, `duration ${(r.n / fps).toFixed(6)}`);
  lines.push(`file '${runs[runs.length - 1].file}'`, rate); // the demuxer drops the last duration unless the last file comes again
  // Files only ever advance, so each run is a distinct frame: what the film shows (a repeat is a run longer than a tick).
  return { text: `${lines.join('\n')}\n`, ticks: slice.length, distinct: runs.length };
}
