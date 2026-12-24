import path from 'node:path';
import { chromium, firefox, webkit, type Browser } from 'playwright';
import { EngineBuild } from '../engine-build.ts';
import { SiteServer } from '../serve.ts';
import { EngineVersions } from '../start/engine-versions.ts';
import { HostedSite } from './hosted-site.ts';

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

/** A folder with a built site, served. What `add` and `refresh` do, a server that reads the folder does without being told. */
export interface ServedSite {
  url: string;
  /** Has a version served that is new in the folder. */
  add?(version: string): Promise<void>;
  /** Has the start page served as it is in the folder now. */
  refresh?(): void;
  close(): Promise<void>;
}

/** Served by `web/serve.ts`, or with `SITE_HOST=cloudflare` by what would serve it there (`web/hosting`). */
export function startSite(folder: string, hub: string, usage?: string): Promise<ServedSite> {
  return process.env.SITE_HOST === 'cloudflare' ? HostedSite.start(folder, hub) : SiteServer.start({ site: folder, hub, usage });
}

/** @param usage Another collector of what the app is used for; the real one hears nothing from this machine. */
export async function serveSite(hub = NO_HUB, usage?: string): Promise<Site> {
  const { url, close } = await startSite(path.join(import.meta.dirname, '../dist'), hub, usage);
  return { url, editor: `${url}${EngineVersions.folderOf(EngineBuild.version)}/`, hub, close };
}
