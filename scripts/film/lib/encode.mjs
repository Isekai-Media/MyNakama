/**
 * The CFR grid (lib/sampler.mjs: each tick the frame presented last) to an H.264 file, and the probe that proves it.
 * Nothing is interpolated: the fps filter only re-times a list that is already on the grid. The encode also counts what
 * it fed the encoder (a checksum per frame after the fps filter), so the timeline's `distinctOnFilm` is the film's own
 * count, not the list's (a Hyper review: the list said 833, the file held 720).
 */
import { spawnSync } from 'node:child_process';
import { basename } from 'node:path';

function run(bin, args, cwd, { stderr = false } = {}) {
  const r = spawnSync(bin, args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${basename(bin)} failed (${r.status}): ${(r.stderr || '').trim().split('\n').slice(-6).join('\n')}`);
  return stderr ? r.stderr : r.stdout;
}

/**
 * The frames the encoder was fed, from showinfo's per-frame lines (the first `limit`): how many, and how many differ
 * from the frame before. Pure.
 */
export function fedFrames(log, limit = Infinity) {
  const sums = [];
  for (const line of String(log).split(/\r?\n/)) {
    const m = /Parsed_showinfo_\d+ .* n:\s*\d+ .*\bchecksum:([0-9A-Fa-f]+)/.exec(line);
    if (m && sums.length < limit) sums.push(m[1]);
  }
  const distinct = sums.filter((s, i) => i === 0 || s !== sums[i - 1]).length;
  return { frames: sums.length, distinct, duplicates: sums.length - distinct };
}

/**
 * listFile sits beside the frames (its entries are bare names). Returns what the encoder was fed: { frames, distinct,
 * duplicates } (a duplicate is a frame identical to the one before it, as a held pose is).
 */
export function encodeClip({ ffmpeg, listFile, framesDir, out, fps, seconds, width, height }) {
  const log = run(ffmpeg, [
    // showinfo logs at info; the rest of ffmpeg's chatter is ignored by fedFrames.
    '-hide_banner', '-nostats', '-loglevel', 'info', '-y',
    '-f', 'concat', '-safe', '0', '-i', listFile,
    // The screencast's JPEGs are full range: convert to the TV range a player expects, tagged as BT.709.
    '-vf', `fps=${fps},showinfo,scale=${width}:${height}:flags=lanczos:out_range=tv:out_color_matrix=bt709,format=yuv420p`,
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-pix_fmt', 'yuv420p',
    '-fps_mode', 'cfr', '-r', String(fps), '-t', String(seconds),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-profile:v', 'high',
    '-movflags', '+faststart', '-an', out,
  ], framesDir, { stderr: true });
  // -t cuts the stream at `seconds`: a frame past it reaches showinfo but never the file.
  return fedFrames(log, Math.round(seconds * fps));
}

/**
 * The 0.5x export of a capture, every frame shown once at half the rate (its timestamps
 * doubled; passthrough, so no frame is dropped, doubled or blended: no interpolation; no -r, which ffmpeg refuses beside
 * passthrough, and the doubled timestamps already make the rate half). Pure: the ffmpeg arguments.
 */
export function halfSpeedArgs({ input, out, fps }) {
  return ['-hide_banner', '-nostats', '-loglevel', 'error', '-y', '-i', input, '-vf', 'setpts=2*PTS', '-fps_mode', 'passthrough',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', out];
}

/** Write the 0.5x export of `input` beside it (`<name>-half.mp4`); returns its path. */
export function encodeHalfSpeed({ ffmpeg, input, fps }) {
  const out = input.replace(/\.mp4$/, '-half.mp4');
  run(ffmpeg, halfSpeedArgs({ input, out, fps }), undefined);
  return out;
}

/** The ffprobe line a report quotes: codec, size, frame rates and duration of the first video stream. */
export function probe(ffprobe, file) {
  const out = run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-count_frames',
    '-show_entries', 'stream=codec_name,profile,width,height,r_frame_rate,avg_frame_rate,nb_read_frames,pix_fmt:format=duration',
    '-of', 'json', file]);
  const j = JSON.parse(out);
  const s = j.streams[0];
  return { codec: s.codec_name, profile: s.profile, width: s.width, height: s.height, rFrameRate: s.r_frame_rate, avgFrameRate: s.avg_frame_rate, frames: Number(s.nb_read_frames), pixFmt: s.pix_fmt, duration: Number(j.format.duration) };
}
