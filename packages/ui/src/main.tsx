import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { BootHandOver } from './boot/BootHandOver.tsx';
import { bootSay } from './boot/bootScreen.ts';
import { askShell } from './boot/shellAsk.ts';
import { waitForShell } from './boot/startGate.ts';
import { initDaemonUrl } from './lib/daemon.ts';
import { applyTheme, loadTheme, themeStore } from './lib/theme.ts';
import './styles/globals.css';

const container = document.getElementById('root');
if (!container) throw new Error('#root not found');

// The viewer's theme, dark by default (lib/theme.ts); the values are the kit's.
applyTheme(loadTheme(themeStore()));

void (async () => {
  // index.html's logo is up already; the app mounts once the shell's daemon answers (src/boot/startGate.ts).
  const start = await waitForShell(askShell, { onStall: () => bootSay(document, 'stall') });
  if (start.state === 'failed') {
    bootSay(document, 'failed', start.reason);
    return;
  }
  // Resolve the daemon URL before rendering — see packages/ui/src/lib/daemon.ts
  // for why this can't be same-origin in production.
  await initDaemonUrl();
  createRoot(container).render(
    <StrictMode>
      <App />
      <BootHandOver />
    </StrictMode>,
  );
})();
