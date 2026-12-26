import path from 'node:path';
import { defineConfig } from 'vitest/config';

// The built UI behind a built server, in Chromium with an emulated finger,
// an emulated hovering pen and a mouse: `npm run test:touch`. Chromium only:
// the finger and the pen are sent through the DevTools protocol, which the
// other engines do not speak.
export default defineConfig({
  root: import.meta.dirname,
  test: {
    include: ['*.test.ts'],
    globalSetup: path.join(import.meta.dirname, 'global-setup.ts'),
    // One server, one workspace file, one browser with one page: the files
    // take turns, as the tests in a file do. `global-setup.ts` confines
    // all of it to a few cores (`TOUCH_TEST_CPUS`).
    fileParallelism: false,
    maxWorkers: 1,
    testTimeout: 60_000,
    hookTimeout: 90_000,
  },
});
