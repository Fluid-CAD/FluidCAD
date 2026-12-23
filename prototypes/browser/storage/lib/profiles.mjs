// Browsers with a real profile on disk. Playwright's default contexts are
// private ones in Chromium, so the shared harness alone would only ever show
// how private windows behave.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { chromium, firefox, webkit } from 'playwright';
import { WEBKIT_PORT } from '../../harness/browsers.mjs';
import { DIST } from './paths.mjs';

/** Set by `webkit-container.mjs`: this process runs inside Playwright's image, where WebKit can be started directly. */
export const IN_CONTAINER = process.env.WEBKIT_IN_CONTAINER === '1';

export const engines = () => process.env.ENGINES?.split(',') ?? ['chromium', 'firefox', 'webkit'];

/**
 * Seeds a throwaway Chromium profile with the state "Allow on every visit"
 * leaves behind for these folders. No protocol command grants write access to a
 * folder, and the prompt is browser UI a script cannot click.
 */
export function grantFolders(profile, origin, folders) {
  if (folders.length === 0) {
    return;
  }
  const pattern = `${origin},*`;
  const last_modified = '13400000000000000';
  mkdirSync(`${profile}/Default`, { recursive: true });
  writeFileSync(`${profile}/Default/Preferences`, JSON.stringify({ profile: { content_settings: { exceptions: {
    file_system_access_extended_permission: { [pattern]: { last_modified, setting: 1 } },
    file_system_access_chooser_data: { [pattern]: { last_modified, setting: { 'chosen-objects': folders.map((path) => ({
      path, 'display-name': path.split('/').pop(), 'is-directory': true, readable: true, writable: true,
    })) } } },
  } } } }));
}

export function freshProfile(name) {
  const profile = `${DIST}/profiles/${name}`;
  rmSync(profile, { recursive: true, force: true });
  mkdirSync(profile, { recursive: true });
  return profile;
}

/**
 * Chromium asks Google's download check about most files a page writes to a
 * real folder. The prototype's browsers resolve no outside name, so nothing
 * leaves the machine; `safe-browsing.mjs` measures the check against a stand-in.
 */
export const OFFLINE = '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost';

/** Opens a normal profile; calling it again with the same profile is a browser restart. */
export function openProfile(engine, profile, options = {}) {
  if (engine === 'webkit') {
    if (!IN_CONTAINER) {
      throw new Error('a persistent WebKit profile needs `node run.mjs --webkit-container <part>`');
    }
    return webkit.launchPersistentContext(profile, options);
  }
  return engine === 'firefox' ? firefox.launchPersistentContext(profile, options) : chromium.launchPersistentContext(profile, { channel: 'chromium', args: [OFFLINE], ...options });
}

/** Runs `task({ context, page, engine, mode, profile })` per engine, in a normal profile where one can be had. */
export async function inEachEngine(task, { only = engines() } = {}) {
  const results = [];
  for (const engine of only) {
    let context;
    let browser;
    try {
      let mode = 'normal profile on disk';
      let profile;
      if (engine === 'webkit' && !IN_CONTAINER) {
        browser = await webkit.connect(`ws://127.0.0.1:${WEBKIT_PORT}/`, { timeout: 15_000 });
        context = await browser.newContext();
        mode = 'ephemeral context';
      } else {
        profile = freshProfile(`${engine}-${process.pid}`);
        context = await openProfile(engine, profile);
      }
      const page = context.pages()[0] ?? (await context.newPage());
      results.push({ engine, version: (browser ?? context.browser())?.version(), mode, value: await task({ context, page, engine, mode, profile }) });
    } catch (error) {
      results.push({ engine, error: String(error?.message ?? error).slice(0, 600) });
    } finally {
      await context?.close().catch(() => {});
      await browser?.close().catch(() => {});
    }
  }
  return results;
}

/** Drops `folder` on the page, as a user dragging it from a file manager would, and leaves its handle in `window.dropped`. */
export async function dropFolder(page, folder) {
  await page.evaluate(() => { window.pendingDrop = P.nextDrop().then((handle) => { window.dropped = handle; return handle.kind; }, String); });
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files: [folder], dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await cdp.send('Input.dispatchDragEvent', { type, x: 50, y: 50, data });
  }
  await cdp.detach();
  return page.evaluate(() => Promise.race([window.pendingDrop, new Promise((resolve) => setTimeout(resolve, 5000, 'no drop'))]));
}

/** Full Chromium, a normal profile, and `folder` open for reading and writing as `P.live.store`. */
export async function openRealFolder(server, folder, { profile = freshProfile(`folder-${process.pid}`), granted = [folder], ...options } = {}) {
  grantFolders(profile, server.origin, granted);
  const context = await openProfile('chromium', profile, options);
  const page = context.pages()[0];
  await page.goto(server.origin);
  const dropped = await dropFolder(page, folder);
  const permission = await page.evaluate(async () => {
    if (!window.dropped) { return null; }
    P.live.store = new P.ProjectStore(window.dropped, { externalWriters: true });
    return { read: await window.dropped.queryPermission({ mode: 'read' }), readwrite: await window.dropped.queryPermission({ mode: 'readwrite' }) };
  });
  return { context, page, profile, dropped, permission };
}
