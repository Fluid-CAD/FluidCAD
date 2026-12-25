import fs from 'node:fs';
import path from 'node:path';
import type { TestProject } from 'vitest/node';
import { SERVER_ENTRY, UI_ENTRY, startAppServer, stopAppServer, type AppServer } from './app-server.ts';
import { capCpu } from './cpu-cap.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The server every test file drives, started once for the run. */
    appServer: AppServer;
  }
}

/**
 * What the tests run on is built before them, not by them: the suite says
 * what the built page does, so a stale build gives a stale answer. Then one
 * server for the whole run, on a workspace and a port of its own, with the
 * run's share of the machine capped first.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error('server/dist is not there: run `npm run build:lib && npm run build:server` first.');
  }
  if (!fs.existsSync(UI_ENTRY)) {
    throw new Error('ui/dist is not there: run `npm run build:ui` first.');
  }
  if (!fs.existsSync(path.join(import.meta.dirname, 'node_modules/playwright'))) {
    throw new Error('Playwright is not there: run `npm ci` in ui/touch-tests, and `npx playwright install chromium` there for the browser.');
  }
  // Before anything is started: the server, the workers and the browser
  // are this process's children and take its limits with them.
  console.log(`touch tests: ${capCpu()}`);
  const { server, child } = await startAppServer();
  project.provide('appServer', server);
  return () => stopAppServer(server, child);
}
