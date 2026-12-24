// The repository's route tests with `express` replaced by the neutral router;
// `REPLAY=1` declares the routes on it and serves them with real Express.
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../..', import.meta.url));

export default defineConfig({
  root: repo,
  cacheDir: fileURLToPath(new URL('./dist/vitest-cache', import.meta.url)),
  resolve: {
    alias: process.env.WITH_EXPRESS === '1' ? {} : { express: fileURLToPath(new URL(process.env.REPLAY === '1' ? './src/transport/express-replay.ts' : './src/transport/express-node.ts', import.meta.url)) },
  },
  test: {
    server: { deps: { external: [/ocjs-fluidcad/, /ocjsv8[\\/]opencascade\.js/] } },
    include: ['server/tests/**/*.test.ts'],
    testTimeout: 30_000, hookTimeout: 30_000,
    maxWorkers: 4, isolate: false,
    setupFiles: ['lib/tests/global-setup.ts'],
  },
});
