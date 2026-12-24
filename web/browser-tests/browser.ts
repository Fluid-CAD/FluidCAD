import path from 'node:path';
import { chromium, firefox, webkit, type Browser } from 'playwright';
import { SiteServer } from '../serve.ts';

export type BrowserName = 'chromium' | 'firefox' | 'webkit';
export const BROWSER = process.env.BROWSER as BrowserName;

/** The browser under test. One Playwright serves elsewhere (`webkit-container.mjs`) is at `BROWSER_SERVER`. */
export function openBrowser(): Promise<Browser> {
  const type = { chromium, firefox, webkit }[BROWSER];
  return process.env.BROWSER_SERVER ? type.connect(process.env.BROWSER_SERVER) : type.launch();
}

/** Where nothing answers: no test asks the real hub. */
export const NO_HUB = 'http://127.0.0.1:9';

/** The built site, served as it must be, under a path as a released version is; `hub` is the origin of the hub it asks. */
export function serveSite(hub = NO_HUB): ReturnType<typeof SiteServer.start> {
  return SiteServer.start({ site: path.join(import.meta.dirname, '../dist'), base: '/v1/', hub });
}
