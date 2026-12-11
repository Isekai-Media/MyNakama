/**
 * Coverage (contracts C2/C3): which transition kinds a mode can produce, read from the species' own card for that
 * energy and range, and the coverage-led window: the earliest stretch of a longer real take that holds every one of
 * them. Nothing is staged: the window is cut from one continuous take, unedited, and the timeline says where. Pure.
 */

/** The clip kinds the hunt looks for (a fidget too, so the take can say whether one fired anywhere). */
export const KINDS = ['idle', 'walk', 'turn', 'rest', 'flight', 'fidget'];
const LOOK_AT_NO_DIRECTOR = 'no director: the OBS route looks only on an event (being spoken to, a lookAt command from an alert); none unprompted';

/**
 * { expected: kinds the mode can produce, notExpected: { kind: why not } } from the card, the energy, the range and the
 * stage's own flight line (`flight on this stage: legs of … | hover only: <why> | off: <why>`, null when the build has none).
 */
export function producible(card, energy, range, stageFlight = null) {
  const b = card?.behaviour ?? {};
  const entry = b.director?.energy?.[energy] ?? {};
  const names = [...(card?.clips ?? []).map((c) => c?.name), ...(b.fidgets ?? []).map((f) => f?.clip)].filter((n) => typeof n === 'string');
  const expected = ['idle'];
  const notExpected = {};
  const rule = (kind, why) => { if (why) notExpected[kind] = why; else expected.push(kind); };
  rule('walk', !b.walk ? 'the card has no walk' : range === 'air' ? 'range air: flight cycles only' : null);
  rule('turn', !names.some((n) => /turn/.test(n)) ? 'the card has no turn clip' : range === 'air' ? 'range air: flight cycles only' : null);
  rule('rest', !b.postures ? 'the card has no postures' : entry.rests === false ? `${energy}: rests: false in the cadence table` : range === 'air' ? 'range air: no rests' : null);
  const off = typeof stageFlight === 'string' && stageFlight.startsWith('off: ') ? `not available on this stage: ${stageFlight.slice(5)}` : null;
  const noFlight = !b.flight ? 'the card has no flight' : range === 'ground' ? 'range ground: no flight' : off;
  rule('flight', noFlight);
  // A flight leg: a cruise where one fits, else a drift in the hover; only no flight at all takes it away.
  rule('leg', noFlight);
  if (!noFlight && typeof stageFlight === 'string' && stageFlight.startsWith('hover only: ')) {
    notExpected.cruise = `cruise legs not available on this stage: ${stageFlight.slice(12)} (it drifts in the hover instead)`;
  }
  rule('fidget', !(b.fidgets ?? []).length ? 'the card has no fidgets' : range === 'air' ? 'range air: flight cycles only' : null);
  // The idle gaze (energy film E3) looks at things on its own wherever the stage has a director; it rests in flight.
  rule('lookAt', !b.director ? LOOK_AT_NO_DIRECTOR : range === 'air' ? 'range air: the idle gaze rests while it flies' : null);
  return { expected, notExpected };
}

const round3 = (n) => Math.round(n * 1000) / 1000;

/**
 * The day script's spans in take seconds, from the stage's `director phase: <phase>` lines: a span opens on `script` and
 * closes on the next other phase; one still open at the end runs to `take`. A daemon script owns its posture holds, so
 * the hunt films outside them (the first minute of every take is the day script).
 */
export function scriptSpans(raw, startWall, take) {
  const spans = [];
  let open = null;
  for (const r of raw) {
    const m = /^director phase: (\w+)/.exec(r.msg);
    if (!m) continue;
    const t = round3(r.wall - startWall);
    if (m[1] === 'script') { if (open === null) open = t; }
    else if (open !== null) { spans.push({ from: open, to: t }); open = null; }
  }
  if (open !== null) spans.push({ from: open, to: take });
  return spans;
}

/** What flight the stage allows, by the actor's last `flight on this stage:` line; null before one. */
export function stageFlightOf(raw) {
  let found = null;
  for (const r of raw) {
    const m = /^companion '[^']+': flight on this stage: (.*)$/.exec(r.msg);
    if (m) found = m[1];
  }
  return found;
}

/** The companion on stage, by the actor's own line (`companion '<id>' alive on …`); null before it. */
export function companionOf(raw) {
  for (const r of raw) {
    const m = /^companion '([^']+)' alive on /.exec(r.msg);
    if (m) return m[1];
  }
  return null;
}

const inside = (ts, a, b) => (ts ?? []).some((t) => t >= a && t <= b);

/** Why a kind is not in the window: never in the take, or the nearest time it came (and whether that was the script's). */
function missWhy(ts, start, seconds, take, exclude) {
  if (!ts?.length) return `never in the ${take} s take`;
  const end = start + seconds;
  const gap = (t) => (t < start ? start - t : t > end ? t - end : 0);
  const t = ts.reduce((a, b) => (gap(b) < gap(a) ? b : a));
  const where = gap(t) === 0 ? 'inside the window\'s margin' : `${gap(t).toFixed(1)} s ${t < start ? 'before' : 'after'} the window`;
  const scripted = exclude.some((e) => t >= e.from && t <= e.to) ? ', inside the day script' : '';
  return `${ts.length === 1 || t === ts[0] ? 'first' : 'nearest'} at ${t.toFixed(1)} s, ${where}${scripted}`;
}

/**
 * The window to film: `seconds` long inside a take of `take` seconds, on the 1/fps grid, holding every expected kind with
 * `margin` seconds of lead-in and settle around each event; when none holds them all, the one holding the MOST. The
 * earliest wins a tie. A window never overlaps an `exclude` span (the day script) while one outside them
 * exists; when none does, the best one inside is kept and `note` says so. Each missing kind has its reason in `why`.
 * times: { kind: [t…] } in take seconds.
 */
export function bestWindow(times, expected, { seconds, take, fps, margin, exclude = [] }) {
  const last = Math.max(0, take - seconds);
  const covered = (s) => expected.filter((k) => inside(times[k], s + margin, s + seconds - margin));
  const snap = (s, up) => Math.min(last, Math.max(0, (up ? Math.ceil(s * fps - 1e-6) : Math.floor(s * fps + 1e-6)) / fps));
  const clear = (s) => exclude.every((e) => s >= e.to - 1e-9 || s + seconds <= e.from + 1e-9);
  const candidates = new Set([0]);
  if (last > 0) {
    for (const k of expected) for (const t of times[k] ?? []) {
      candidates.add(snap(t - margin, false));
      candidates.add(snap(t + margin - seconds, true));
    }
    for (const e of exclude) if (e.to <= last) candidates.add(snap(e.to, true));
  }
  const pick = (pool) => {
    let best = null;
    for (const s of pool) {
      const c = covered(s);
      if (!best || c.length > best.covered.length) best = { start: s, covered: c };
    }
    return best;
  };
  const sorted = [...candidates].sort((a, b) => a - b);
  const outside = pick(sorted.filter(clear));
  const best = outside ?? pick(sorted);
  const missing = expected.filter((k) => !best.covered.includes(k));
  const why = Object.fromEntries(missing.map((k) => [k, missWhy(times[k], best.start, seconds, take, exclude)]));
  const out = { ...best, missing, why, held: best.covered.length, of: expected.length, outsideScript: exclude.length ? !!outside : null };
  if (exclude.length && !outside) out.note = `no window outside the script fits in the ${take} s take: the best one inside it`;
  return out;
}

/** The hunt's own line: what it kept, never silently. */
export function windowLine(w, seconds) {
  const where = w.outsideScript === true ? ', outside the day script' : w.outsideScript === false ? ', INSIDE the day script (no window outside it fits)' : '';
  if (!w.missing.length) return `the window at ${w.start.toFixed(3)} s holds every expected kind (${w.of})${where}`;
  return `no ${seconds} s window held every kind: kept ${w.held} of ${w.of} at ${w.start.toFixed(3)} s${where}; missing ${w.missing.map((k) => `${k} (${w.why[k]})`).join(', ')}`;
}
