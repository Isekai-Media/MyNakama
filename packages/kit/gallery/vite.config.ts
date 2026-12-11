import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The gallery: `pnpm --filter @nakama/kit gallery` (README). Its own port, loopback only; never the app's.
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: Number(process.env.NAKAMA_KIT_PORT ?? 6106),
    strictPort: true,
    host: '127.0.0.1',
  },
  build: {
    outDir: fileURLToPath(new URL('../dist-gallery', import.meta.url)),
    emptyOutDir: true,
  },
});
