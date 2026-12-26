import path from 'node:path';
import { defineConfig } from 'vitest/config';

// The built page in a real browser, named by the mode: `npm run
// test:web:chromium`, `:firefox` and `:webkit`.
export default defineConfig(({ mode }) => ({
  root: import.meta.dirname,
  test: {
    include: ['*.test.ts'],
    env: { BROWSER: mode === 'test' ? 'chromium' : mode },
    globalSetup: path.join(import.meta.dirname, 'global-setup.ts'),
    // One browser at a time, and one engine beside it.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
}));
