// Question 3: quota, persistence, private windows, and handles that outlive a page.
import { chromium, firefox, webkit } from 'playwright';
import { WEBKIT_PORT } from '../../harness/browsers.mjs';
import { engines, freshProfile, IN_CONTAINER, openProfile } from './profiles.mjs';
import { report } from './results.mjs';
import { serveSite } from './server.mjs';

const facts = (page) => page.evaluate(() => P.storageFacts());

/** The stored handle after a reload, and after the browser was closed and opened again. */
const useStoredHandle = (page) => page.evaluate(async () => {
  try {
    const handle = await P.idbGet('probe');
    if (!handle) { return 'no handle stored'; }
    return `${handle.name}/a.txt holds "${await (await (await handle.getFileHandle('a.txt')).getFile()).text()}"`;
  } catch (error) {
    return `${error.name}: ${error.message}`;
  }
});

async function normalProfile(engine, origin) {
  const profile = freshProfile(`facts-${engine}`);
  const visit = async (look) => {
    const context = await openProfile(engine, profile);
    try {
      const page = context.pages()[0] ?? (await context.newPage());
      await page.goto(origin);
      return await look(page);
    } finally {
      await context.close();
    }
  };
  const first = await visit(async (page) => {
    const found = await facts(page);
    await page.reload();
    return { ...found, handleAfterReload: await useStoredHandle(page) };
  });
  const second = await visit(async (page) => ({
    handleAfterRestart: await useStoredHandle(page),
    persistedAfterRestart: await page.evaluate(() => navigator.storage.persisted()).catch(() => 'no such call'),
  }));
  return { mode: 'normal profile', ...first, ...second };
}

/** One persistence answer that a headless profile cannot reach by itself: the user said yes. */
async function permissionGranted(engine, origin) {
  const context = engine === 'firefox'
    ? await openProfile('firefox', freshProfile('granted-firefox'), { firefoxUserPrefs: { 'permissions.default.persistent-storage': 1 } })
    : await openProfile('chromium', freshProfile('granted-chromium'));
  let granted;
  try {
    if (engine === 'chromium') {
      await context.grantPermissions(['notifications'], { origin }); // Chromium grants durable storage to origins it already trusts.
    }
    const page = context.pages()[0];
    await page.goto(origin);
    granted = await page.evaluate(async () => ({ persist: await Promise.race([navigator.storage.persist(), new Promise((r) => setTimeout(r, 3000, 'no answer in 3 s'))]), quota: (await navigator.storage.estimate()).quota / 2 ** 30 }));
  } finally {
    await context.close();
  }
  return { mode: engine === 'firefox' ? 'normal profile, persistent-storage allowed by preference' : 'normal profile, notifications granted', ...granted };
}

/** Firefox's private windows are in `installed-firefox.mjs`: Playwright's build does not open a real one. */
async function incognitoWindow(engine, origin) {
  const browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage();
  await page.goto(origin);
  const value = { mode: 'off-the-record context, as an incognito window', ...(await facts(page)) };
  await page.reload();
  value.handleAfterReload = await useStoredHandle(page);
  await browser.close();
  return value;
}

/** What `runInBrowsers` gives: worth naming, since the other prototypes ran in it. */
async function defaultContext(engine, origin) {
  const browser = engine === 'firefox' ? await firefox.launch()
    : IN_CONTAINER ? await webkit.launch() : await webkit.connect(`ws://127.0.0.1:${WEBKIT_PORT}/`, { timeout: 15_000 });
  const page = await browser.newPage();
  await page.goto(origin);
  const value = { mode: 'Playwright default context', version: browser.version(), ...(await facts(page)) };
  await page.reload();
  value.handleAfterReload = await useStoredHandle(page);
  await browser.close();
  return value;
}

export async function storageFacts() {
  const server = await serveSite();
  const results = {};
  for (const engine of engines()) {
    const runs = engine === 'webkit' ? (IN_CONTAINER ? [normalProfile, defaultContext] : [defaultContext])
      : engine === 'firefox' ? [normalProfile, permissionGranted, defaultContext]
        : [normalProfile, permissionGranted, incognitoWindow];
    results[engine] = [];
    for (const run of runs) {
      results[engine].push(await run(engine, server.origin).catch((error) => ({ run: run.name, error: String(error.message).slice(0, 500) })));
    }
  }
  await server.close();
  report('facts', results);
}
