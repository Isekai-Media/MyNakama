// Kill orphaned Nakama dev-server processes left behind by an unclean window
// close. On Windows, `tauri dev`'s teardown doesn't always kill the dev servers
// it spawned via the beforeDevCommand, so they pile up and a stale one keeps
// holding a port: the DAEMON (`tsx watch src/index.ts`) on 3737 (serves STALE
// code) AND the UI dev server (`vite`) on 1421 (the new `pnpm dev` then fails
// with "Port 1421 is already in use"). Run this when Nakama is closed, before
// `pnpm dev`, if `pnpm dev` won't start or you suspect stale behaviour.
//
// Scoped tightly by command-line match to THIS repo's tsx/vite processes — it
// never touches unrelated node processes (MCP servers, other projects, this
// script).
import { execSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') {
  console.log(`dev:clean is a Windows-only helper — nothing to do on ${process.platform}.`);
  process.exit(0);
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const myPid = process.pid;

// node.exe processes whose command line references this repo AND (tsx OR vite) —
// i.e. the daemon's `tsx watch src/index.ts` wrapper + its child (port 3737) and
// the UI's `vite` dev server (port 1421) — excluding ourselves.
const filter =
  `$_.Name -eq 'node.exe' -and $_.ProcessId -ne ${myPid} -and $_.CommandLine -and ` +
  `$_.CommandLine -like '*${repoRoot}*' -and ` +
  `($_.CommandLine -like '*tsx*' -or $_.CommandLine -like '*vite*')`;
const ps =
  `Get-CimInstance Win32_Process | Where-Object { ${filter} } | ` +
  `ForEach-Object { Write-Output $_.ProcessId; Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;

try {
  const out = execSync(`powershell -NoProfile -Command "${ps}"`, { encoding: 'utf8' }).trim();
  const pids = out.split(/\s+/).filter(Boolean);
  console.log(
    pids.length
      ? `dev:clean — stopped ${pids.length} stale Nakama dev-server process(es) [daemon:3737 / ui:1421]: ${pids.join(', ')}`
      : 'dev:clean — no stale Nakama dev-server processes found.',
  );
} catch {
  console.log('dev:clean — process query failed (nothing stopped).');
}
