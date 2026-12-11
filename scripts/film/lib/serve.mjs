/**
 * The held-open scratch stack for a live review session: the stack a take films, kept up for a person to drive.
 * The energy is daemon-wide, so a live session in Hyper on the user's own daemon would change their OBS source; this
 * one runs on a scratch daemon (its own %TEMP% data dir and free ports) and is torn down whole when the session ends.
 * Pure: the hold (what ends a session), the teardown order and the links it prints; energy-clip.mjs `--serve` wires
 * them to the stack.
 */
import { createInterface } from 'node:readline';
import { overlayUrl } from './stack.mjs';

/**
 * The links a session needs: the Companion Studio and the overlay a streamer would paste (no preview hooks), on the take's
 * world; with `daemonOrigin`, the same overlay as the scratch daemon serves it (the parity check's second port).
 */
export function serveUrls(origin, fps, { world, daemonOrigin } = {}) {
  return {
    studio: `${origin}/companions`,
    overlay: overlayUrl(origin, fps, world ? { world } : {}),
    ...(daemonOrigin ? { overlayDaemon: overlayUrl(daemonOrigin, fps, world ? { world } : {}) } : {}),
  };
}

/** The bundle a page loads: the hashed names under /assets/ its scripts and styles name (parity evidence). */
export function assetNames(html) {
  const out = [];
  for (const m of String(html).matchAll(/(?:src|href)="\/assets\/([^"]+)"/g)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/** One line of evidence: the same bundle on both ports (the same names, in any order), or which differ. */
export function parityLine(a, b) {
  const x = [...a.names].sort(), y = [...b.names].sort();
  const same = x.length > 0 && x.length === y.length && x.every((n, i) => n === y[i]);
  if (same) return `one bundle on both ports (:${a.port} and :${b.port}): ${x.join(', ')}`;
  return `NOT ONE BUNDLE: :${a.port} serves ${x.join(', ') || 'nothing readable'}; :${b.port} serves ${y.join(', ') || 'nothing readable'}`;
}

/**
 * Hold until the session ends: a `stop` line on `input`, `input` closing, or SIGINT on `signals` (the process).
 * Resolves with the reason, every listener removed.
 */
export function holdUntilStop({ input, signals }) {
  return new Promise((done) => {
    const lines = createInterface({ input, crlfDelay: Infinity });
    let over = false;
    const end = (reason) => {
      if (over) return;
      over = true;
      signals.removeListener('SIGINT', onSigint);
      lines.removeListener('line', onLine);
      lines.removeListener('close', onClose);
      lines.close();
      done(reason);
    };
    const onLine = (l) => { if (l.trim().toLowerCase() === 'stop') end('stop'); };
    const onClose = () => end('stdin closed');
    const onSigint = () => end('SIGINT');
    lines.on('line', onLine);
    lines.once('close', onClose);
    signals.once('SIGINT', onSigint);
  });
}

/**
 * What a stack started, stopped in the reverse order (the last started first); a stop that fails is said and the rest
 * still run. `run()` returns the names in the order they ran.
 */
export class Stops {
  constructor(log = () => {}) { this.log = log; this.list = []; }
  push(name, stop) { this.list.push({ name, stop }); }
  async run() {
    const ran = [];
    while (this.list.length) {
      const { name, stop } = this.list.pop();
      try { await stop(); ran.push(name); } catch (e) { this.log(`stop ${name} failed: ${e.message}`); ran.push(`${name} (failed)`); }
    }
    return ran;
  }
}
