// One entry point for running a page in Chromium, Firefox and WebKit.
//
//   const results = await runInBrowsers(async ({ page, name }) => { ...; return value; });
//
// Engines run side by side. Pass { serial: true } for anything that is timed,
// so engines do not compete for the CPU.
import { chromium, firefox, webkit } from 'playwright';

export const WEBKIT_PORT = Number(process.env.WEBKIT_PORT ?? 9339);
export const ENGINES = ['chromium', 'firefox', 'webkit'];

async function launch(name) {
  if (name === 'webkit') {
    return webkit.connect(`ws://127.0.0.1:${WEBKIT_PORT}/`, { timeout: 15_000 });
  }
  return name === 'firefox' ? firefox.launch() : chromium.launch();
}

/** Runs `task` once per engine. A failing engine yields { ok: false, error }, never a rejection. */
export async function runInBrowsers(task, { engines = process.env.ENGINES?.split(',') ?? ENGINES, serial = false } = {}) {
  const runOne = async (name) => {
    const log = [];
    let browser;
    try {
      browser = await launch(name);
      const version = browser.version();
      const page = await browser.newPage();
      page.on('console', (message) => log.push(`${message.type()}: ${message.text()}`));
      page.on('pageerror', (error) => log.push(`pageerror: ${error.message}`));
      return { name, version, ok: true, value: await task({ page, browser, name }), log };
    } catch (error) {
      return { name, ok: false, error: String(error?.message ?? error), log };
    } finally {
      await browser?.close().catch(() => {});
    }
  };
  if (!serial) {
    return Promise.all(engines.map(runOne));
  }
  const results = [];
  for (const name of engines) {
    results.push(await runOne(name));
  }
  return results;
}
