import { defineConfig } from 'vitest/config';

// The kit's own config, so no parent folder's config is picked up.
export default defineConfig({
  test: { include: ['test/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}'] },
});
