import fs from 'node:fs';
import path from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, afterEach, beforeAll, expect, inject } from 'vitest';
import { Workbench, openBrowser, type DeviceName, type WorkbenchOptions } from './workbench.ts';

/** Where a failed test leaves a picture of the page it failed on (git-ignored). */
const FAILURES = path.join(import.meta.dirname, 'out');

/** Opens the workspace in a device with a model loaded; the page is closed when the test ends. */
export type OpenWorkbench = (device: DeviceName, model: string, options?: WorkbenchOptions) => Promise<Workbench>;

/**
 * One browser for a test file and a fresh page for every test, so each
 * starts from the default view, an empty selection and default preferences.
 * Call it once at the top of a `describe`.
 */
export function useWorkbenches(): OpenWorkbench {
  let browser: Browser;
  const benches: Workbench[] = [];

  beforeAll(async () => {
    browser = await openBrowser();
  });

  afterEach(async ({ task }) => {
    for (const bench of benches.splice(0)) {
      if (task.result?.state === 'fail') {
        // What the page looked like says more than the assertion does.
        fs.mkdirSync(FAILURES, { recursive: true });
        const name = task.name.replace(/[^\w]+/g, '-').slice(0, 100);
        await bench.page.screenshot({ path: path.join(FAILURES, `${name}.png`), scale: 'css' }).catch(() => {});
      }
      await bench.close();
    }
  });

  afterAll(async () => {
    await browser?.close();
  });

  return async (device, model, options) => {
    const bench = await Workbench.open(browser, inject('appServer'), device, model, options);
    benches.push(bench);
    return bench;
  };
}

/**
 * An assertion on a reading the page reaches a moment after the input:
 * polled until it holds, for as long as a slow machine may take. What the
 * app shows is waited for, never slept for.
 */
export function eventually<T>(read: () => T | Promise<T>) {
  return expect.poll(read, { timeout: 6_000, interval: 50 });
}

/** The time a hand takes between two separate actions; the app is not being waited for. */
export const A_BEAT = 300;
