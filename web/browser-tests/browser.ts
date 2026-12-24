import path from 'node:path';
import { chromium, firefox, webkit, type Browser } from 'playwright';
import { EngineBuild } from '../engine-build.ts';
import { SiteServer } from '../serve.ts';
import { EngineVersions } from '../start/engine-versions.ts';

export type BrowserName = 'chromium' | 'firefox' | 'webkit';
export const BROWSER = process.env.BROWSER as BrowserName;

/** The browser under test. One Playwright serves elsewhere (`webkit-container.mjs`) is at `BROWSER_SERVER`. */
export function openBrowser(): Promise<Browser> {
  const type = { chromium, firefox, webkit }[BROWSER];
  return process.env.BROWSER_SERVER ? type.connect(process.env.BROWSER_SERVER) : type.launch();
}

/** Where nothing answers: no test asks the real hub. */
export const NO_HUB = 'http://127.0.0.1:9';

/** The built site as it is served, and where in it the editor is. */
export interface Site {
  /** The start page. */
  url: string;
  /** The editor of the version just built. */
  editor: string;
  /** The origin of the hub it asks. */
  hub: string;
  close(): Promise<void>;
}

export async function serveSite(hub = NO_HUB): Promise<Site> {
  const { url, close } = await SiteServer.start({ site: path.join(import.meta.dirname, '../dist'), hub });
  return { url, editor: `${url}${EngineVersions.folderOf(EngineBuild.version)}/`, hub, close };
}
