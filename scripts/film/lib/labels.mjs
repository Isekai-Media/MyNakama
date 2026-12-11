/**
 * The animation list a video ships with (2026-10-28): every clip D3 played, from its start to the next change, in
 * the video's own clock and frames, with why it played and its fade, plus the engine's pivots, flight legs and gaze as
 * notes. A reviewer then names movements by their real clips. Read from the sidecar (`<name>.timeline.json`);
 * written beside the video as `<name>.animations.txt`. Pure but for `writeLabels`.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const NOTE = [
  [/^companion turn: (.*) \(bank\)$/, (m) => `banked curve ${m[1]} (it turns as it travels)`],
  [/^companion turn: (.*)$/, (m) => `pivot ${m[1]}`],
  // A full authored cruise (hover_to_fly, the cruise, fly_to_hover) is told apart from a crossfaded one.
  [/^companion leg: cruise (.*) \(edges whole\)$/, (m) => `flight leg: a FULL AUTHORED CRUISE ${m[1]} (hover_to_fly, fly_forward, fly_to_hover, each whole)`],
  [/^companion leg: cruise (.*) \(edges crossfaded\)$/, (m) => `flight leg: a CROSSFADED cruise ${m[1]} (hover crossfades into fly_forward and back: no edge clip)`],
  [/^companion leg: (.*)$/, (m) => `flight leg: ${m[1]}`],
  [/^(gaze: .*)$/, (m) => m[1]],
  [/^navigator: (.*)$/, (m) => `navigator: ${m[1]}`],
];

const round3 = (t) => Math.round(t * 1000) / 1000;

/** The clips in order (each to the next change, the last to the video's end) and the notes, from a sidecar. */
export function animationLog(tl) {
  const fps = tl.fps ?? 30, seconds = tl.seconds ?? 0;
  const frame = (t) => Math.round(t * fps);
  const changes = (tl.events ?? []).filter((e) => e.kind === 'clip' && e.clip && e.t >= 0 && e.t < seconds);
  const starts = [];
  if (tl.atStart?.clip && !(changes[0] && changes[0].t <= 0)) starts.push({ ...tl.atStart, t: 0, already: true });
  starts.push(...changes);
  const clips = starts.map((e, i) => {
    const to = i + 1 < starts.length ? starts[i + 1].t : seconds;
    return {
      clip: e.clip, from: round3(e.t), to: round3(to), fromFrame: frame(e.t), toFrame: frame(to),
      why: `${e.reason ?? 'clip'}${e.already ? ' (already playing at 0:00)' : ''}`, fade: e.fade ?? null,
    };
  });
  const notes = [];
  for (const e of tl.events ?? []) {
    if (e.kind === 'clip' || e.t < 0 || e.t >= seconds) continue;
    for (const [re, say] of NOTE) { const m = re.exec(e.msg ?? ''); if (m) { notes.push({ t: round3(e.t), frame: frame(e.t), text: say(m) }); break; } }
  }
  return { video: tl.clip ?? null, fps, seconds, clips, notes };
}

const stamp = (t) => { const m = Math.floor(t / 60), s = t - m * 60; return `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`; };

/** The list as plain text: a header, the clips (time span, frames, clip, why, fade, length), then the notes. */
export function labelsText(log) {
  const lines = [`${log.video ?? 'video'} · ${log.seconds} s at ${log.fps} fps · the animations D3 played, in the video's own clock`, '', 'CLIPS (start – end, frames, clip, why it played, crossfade in, length)'];
  for (const c of log.clips) {
    lines.push(`${stamp(c.from)} – ${stamp(c.to)}  f${c.fromFrame}–f${c.toFrame}  ${c.clip}  ${c.why}${c.fade !== null ? `, fade ${c.fade} s` : ''}, ${(c.to - c.from).toFixed(1)} s`);
  }
  if (!log.clips.length) lines.push('(no clip change inside the video)');
  lines.push('', 'ENGINE NOTES (pivots, flight legs, gaze: movement the engine adds on top of the clip)');
  for (const n of log.notes) lines.push(`${stamp(n.t)}  f${n.frame}  ${n.text}`);
  if (!log.notes.length) lines.push('(none)');
  lines.push('', 'Why: fidget = a small action drawn by the life (looks included); return = back to the stand loop; walk = a walk;',
    'takeoff / hover / fly / flyIn / flyOut / land = flight; edge = a posture change (sit, lie, sleep and back); rest = a rest loop;',
    'interrupt / queued = a reaction that cut in; touchdown = a fall landing.');
  return `${lines.join('\n')}\n`;
}

/** The sidecar's animation list, written beside it as `<name>.animations.txt`; returns its path. */
export function writeLabels(timelinePath) {
  const out = timelinePath.replace(/\.timeline\.json$/, '.animations.txt');
  writeFileSync(out, labelsText(animationLog(JSON.parse(readFileSync(timelinePath, 'utf8')))));
  return out;
}
