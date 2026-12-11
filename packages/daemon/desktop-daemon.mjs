// This parent pipe controls only this process, even if a replacement daemon
// takes the same port after a crash. EOF also handles an unexpected parent exit.
import './packages/daemon/dist/index.js';
import { createInterface } from 'node:readline';

const parent = createInterface({ input: process.stdin });
const STARTUP_SHUTDOWN_TIMEOUT_MS = 5000;
const SHUTDOWN_POLL_MS = 50;
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  const deadline = Date.now() + STARTUP_SHUTDOWN_TIMEOUT_MS;
  const signalWhenReady = () => {
    if (process.listenerCount('SIGTERM') > 0) process.emit('SIGTERM');
    else if (Date.now() >= deadline) process.exit(1);
    else setTimeout(signalWhenReady, SHUTDOWN_POLL_MS);
  };
  signalWhenReady();
}
parent.on('line', line => { if (line === 'shutdown') shutdown(); });
parent.on('close', shutdown);
