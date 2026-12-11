// The scratch daemon's process: the daemon from source (run under `node --import tsx`), stopped by a 'shutdown'
// line or EOF on stdin, the way packages/daemon/desktop-daemon.mjs stops the shipped one. It never names a port or a data
// dir itself: the recipe gives it NAKAMA_DATA_DIR (a scratch folder whose settings.json holds a free port).
import { createInterface } from 'node:readline';

const entry = process.env.FILM_DAEMON_ENTRY;
if (!entry) throw new Error('FILM_DAEMON_ENTRY (the daemon entry as a file URL) is required');
if (!process.env.NAKAMA_DATA_DIR) throw new Error('NAKAMA_DATA_DIR is required: the recipe never runs on the user\'s data');
await import(entry);

const parent = createInterface({ input: process.stdin });
const STOP_TIMEOUT_MS = 5000;
const POLL_MS = 50;
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  const signalWhenReady = () => {
    if (process.listenerCount('SIGTERM') > 0) process.emit('SIGTERM');
    else if (Date.now() >= deadline) process.exit(1);
    else setTimeout(signalWhenReady, POLL_MS);
  };
  signalWhenReady();
}
parent.on('line', (line) => { if (line === 'shutdown') shutdown(); });
parent.on('close', shutdown);
