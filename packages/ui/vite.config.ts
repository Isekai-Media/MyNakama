import { defaultClientConditions, defaultServerConditions, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { avatarHttpBypass, devProxyLogger } from './devProxy.ts';

const DAEMON_PORT = Number(process.env.NAKAMA_DAEMON_PORT ?? 3737);
/** Asset files that run as script (an AudioWorklet module imported with `?url`). */
const SCRIPT_ASSET = /\.m?js$/i;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The contracts package is read from its source, so the UI never builds or tests against a stale build of it.
  resolve: { conditions: ['nakama-source', ...defaultClientConditions] },
  ssr: { resolve: { conditions: ['nakama-source', ...defaultServerConditions] } },
  clearScreen: false,
  customLogger: devProxyLogger(),
  server: {
    port: 1421,
    strictPort: true,
    host: '127.0.0.1',
    proxy: {
      '/api/voice/session': {
        target: `ws://127.0.0.1:${DAEMON_PORT}`,
        ws: true,
        changeOrigin: true,
      },
      // PTY route is a WebSocket — must be matched BEFORE the generic /api
      // rule and MUST have ws:true so http-proxy-middleware forwards the
      // Upgrade handshake. Without it the WS closes silently and xterm
      // never receives data.
      '/api/pty': {
        target: `ws://127.0.0.1:${DAEMON_PORT}`,
        ws: true,
        changeOrigin: true,
      },
      '/api': {
        target: `http://127.0.0.1:${DAEMON_PORT}`,
        changeOrigin: true,
      },
      // The plugin door (an agent's connect text and its calls), served by the daemon like /api.
      '/plugin': {
        target: `http://127.0.0.1:${DAEMON_PORT}`,
        changeOrigin: true,
      },
      '/ws': {
        target: `ws://127.0.0.1:${DAEMON_PORT}`,
        ws: true,
      },
      // Avatar control channel — WebSocket, same ws:true requirement as /ws.
      '/avatar': {
        target: `ws://127.0.0.1:${DAEMON_PORT}`,
        ws: true,
        // Page navigation is served here; the bypass passes WebSocket upgrades on to the avatar WS.
        bypass: avatarHttpBypass,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'esnext',
    sourcemap: true,
    // A script asset is always emitted as a file: the window's CSP allows `script-src 'self'` and never `data:`,
    // and the mic's capture worklet (305 bytes) would otherwise be inlined as a data URL under the 4 KiB default.
    assetsInlineLimit: (file) => (SCRIPT_ASSET.test(file) ? false : undefined),
  },
});
