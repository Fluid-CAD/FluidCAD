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

/** The built site, served as it must be, under a path as a released version is. */
export function serveSite(): ReturnType<typeof SiteServer.start> {
  return SiteServer.start({ site: path.join(import.meta.dirname, '../dist'), base: '/v1/' });
}
