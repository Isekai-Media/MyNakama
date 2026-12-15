import { defineConfig } from 'vitest/config';

// The package's own config, so no parent folder's config is picked up.
export default defineConfig({
  test: { include: ['src/**/*.test.ts'] },
});
