// Reproduces every result in FINDINGS.md: node run.mjs
//   ENGINES=chromium,firefox   only those engines
//   PARTS=page,threads,...     only those parts (see PARTS below), and no stock browsers
//   STOCK=stock WebKitGTK      only the stock browsers whose name starts so
// Prints a summary and writes the raw answers to out/results.json.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { ENGINES, runInBrowsers } from '../harness/browsers.mjs';
import { buildPage } from './build.mjs';
import { startApp, startOther } from './servers.mjs';
import { webProcesses, workerThreads, workerThreadsUnder } from './threads.mjs';

const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const WITH_ORIGIN = 'allow-scripts allow-forms allow-same-origin';

// The viewer's policy (app/public/_headers) plus the product page's frame-src.
const PAGE_CSP = "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; base-uri 'none'";
const ENGINE_CSP = "default-src 'self'; script-src 'self' blob: 'unsafe-eval' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'";
const isEngineFile = (path) => path.startsWith('/engine') || path === '/count-pthreads.js';
const split = (engine) => (path) => (isEngineFile(path) ? engine : PAGE_CSP);
// Every row has the strict page policy: script-src 'self', worker-src 'self', frame-src 'self'.
const POLICIES = {
  "engine files: script-src 'self' blob: 'unsafe-eval' 'wasm-unsafe-eval'": split(ENGINE_CSP),
  "engine files: script-src 'self' blob: 'wasm-unsafe-eval'": split(ENGINE_CSP.replace(" 'unsafe-eval'", '')),
  "engine files: script-src 'self' blob: 'unsafe-eval'": split(ENGINE_CSP.replace(" 'wasm-unsafe-eval'", '')),
  "engine files: script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'": split(ENGINE_CSP.replace(' blob:', '')),
};

const other = await startOther();
const apps = { coep: await startApp({ isolation: 'coep' }), dip: await startApp({ isolation: 'dip' }), none: await startApp({ isolation: 'none' }) };
const strict = {};
for (const [name, csp] of Object.entries(POLICIES)) {
  strict[name] = await startApp({ isolation: 'coep', csp });
}

/** `window.proto[name](...args)` in the page. */
const call = (page, name, ...args) => page.evaluate(([name, args]) => window.proto[name](...args), [name, args]);

async function open(page, app) {
  await page.goto(app.origin);
  await page.waitForFunction(() => window.proto);
}

/** Questions 1 to 3 at once: Monaco, the frames and the engine on one page, at the same time. */
async function together(page, app) {
  await open(page, app);
  const environment = await call(page, 'environment');
  const serviceWorker = await call(page, 'serviceWorker');
  const [monaco, swFrame, shellFrame, engine] = await Promise.all([
    call(page, 'monacoTest'),
    call(page, 'frameTest', '/views/coep=require-corp~corp=cross-origin~doc=inline/doc.html', { sandbox: WITH_ORIGIN, keep: true, ms: 20_000 }),
    call(page, 'shellTest', 'cross-origin', { keep: true }),
    call(page, 'engineTest', 'engine'),
  ]);
  const violations = await page.evaluate(() => window.proto.violations);
  await call(page, 'terminate', 'engine');
  return { environment, serviceWorker, monaco, swFrame, shellFrame, engine, violations };
}

async function frames(page, app) {
  await open(page, app);
  await call(page, 'serviceWorker');
  return call(page, 'frameMatrix', `${other.origin}/`, app === apps.dip ? 'dip' : 'coep');
}

/** Whether the nested pthreads run in parallel, and end with the engine worker. */
async function threads(page, engine, app, brief = false) {
  await open(page, app);
  const known = new Set(webkitBefore);
  const web = () => webProcesses().filter((pid) => !known.has(pid));
  const live = () => workerThreads(engine, { container: web(), except: stockPids });
  const snapshot = async () => ({ osThreads: live().length, locks: await call(page, 'heldLocks') });
  const baseline = await snapshot();
  /** Terminates the worker and says how long its nested workers outlive it. */
  const end = async () => {
    const before = await snapshot();
    const t0 = performance.now();
    await call(page, 'terminate', 'kernel');
    let now = await snapshot();
    let locksGoneMs = null;
    while (performance.now() - t0 < 6000) {
      if (now.locks === 0) {
        locksGoneMs ??= Math.round(performance.now() - t0);
      }
      if (now.locks === 0 && now.osThreads <= Math.max(baseline.osThreads, 1)) {
        break;
      }
      await sleep(50);
      now = await snapshot();
    }
    return { before, after: now, locksGoneMs, allGoneMs: Math.round(performance.now() - t0) };
  };
  const primitives = brief ? {} : { nestedWorkers: await call(page, 'nestedTest'), blockedWorkers: await call(page, 'blockedWorkers') };
  const start = await call(page, 'kernelStart', 'kernel', '?locks');
  const idle = await end();

  const restart = await call(page, 'kernelStart', 'kernel', '?locks');
  const one = await call(page, 'kernelMesh', 'kernel', 1);
  const before = live();
  const eight = await call(page, 'kernelMesh', 'kernel', 8);
  // CPU each worker thread burned during the eight-thread mesh.
  const cpuMs = live().map((thread) => thread.cpu - (before.find((t) => t.tid === thread.tid)?.cpu ?? 0)).sort((a, b) => b - a);
  const probe = await call(page, 'askProbe', 'kernel');
  const used = await end();

  // The same after the kernel was asked to end its pool's threads.
  await call(page, 'kernelStart', 'kernel', '?locks');
  await call(page, 'kernelMesh', 'kernel', 8);
  await call(page, 'kernelClosePool', 'kernel');
  await sleep(200);
  const closed = await end();

  await call(page, 'kernelStart', 'kernel', '?locks');
  await call(page, 'kernelSpin', 'kernel');
  await sleep(700);
  const busy = await end();

  const answers = { ...primitives, baseline, start, restart, mesh: { one, eight, cpuMs, probe }, terminate: { idle, used, closed, busy } };
  if (brief) {
    return answers;
  }

  // A stuck kernel replaced at once, while the browser is still ending the old one.
  await call(page, 'kernelStart', 'kernel', '?locks');
  await call(page, 'kernelSpin', 'kernel');
  await sleep(700);
  await call(page, 'terminate', 'kernel');
  const replaced = await call(page, 'kernelStart', 'next', '?locks');
  const replacement = { ...replaced, locks: await call(page, 'heldLocks'), mesh: await call(page, 'kernelMesh', 'next', 8) };
  await call(page, 'terminate', 'next');
  const cancelLongCall = await call(page, 'cancelLongCall');
  return { ...answers, replacedWhileStuck: replacement, cancelLongCall };
}

/** The strict page policy, and what the engine's files must be allowed. */
async function policies(browser) {
  const results = {};
  for (const [name, app] of Object.entries(strict)) {
    const page = await browser.newPage();
    await open(page, app);
    const first = name === Object.keys(strict)[0];
    const [monaco, frame, engine] = await Promise.all([
      first ? call(page, 'monacoTest') : null,
      first ? call(page, 'shellTest', 'cross-origin') : null,
      call(page, 'engineTest', 'engine', { model: 'small.fluid.js', ms: first ? 30_000 : 8000 }),
    ]);
    results[name] = {
      ...(first ? { monaco: Boolean(monaco.diagnostic && monaco.suggestRow), shellFrame: frame.ran } : {}),
      engine: engine.answer, message: engine.message ?? engine.compileError, triangles: engine.triangles,
      violations: await page.evaluate(() => window.proto.violations),
    };
    await page.close();
  }
  return results;
}

/** What a page keeps of the windows it opens, and cross-origin pictures. */
async function outside(page, app) {
  await open(page, app);
  const popups = {};
  for (const [name, url] of Object.entries({
    'same origin, same headers': '/popup.html',
    'same origin, no isolation headers': '/popup-plain.html',
    'another site': `${other.origin}/popup.html`,
  })) {
    popups[name] = await call(page, 'popupTest', url);
  }
  popups['about:blank'] = await page.evaluate(() => {
    const popup = window.open('', '_blank');
    popup?.document.write('written');
    return { written: popup?.document.body.textContent };
  });
  const named = async (url) => {
    const before = page.context().pages().length;
    for (let i = 0; i < 2; i++) {
      await page.evaluate((url) => { window.open(url, `tab-${url}`); }, url);
      await sleep(400);
    }
    return page.context().pages().length - before;
  };
  return {
    isolated: (await call(page, 'environment')).isolated,
    popups,
    tabsOpenedByOneNameTwice: { 'same origin': await named('/popup.html'), 'another site': await named(`${other.origin}/popup.html`) },
    images: { plain: await call(page, 'imageLoads', `${other.origin}/image.svg`), 'crossorigin + CORS': await call(page, 'imageLoads', `${other.origin}/image.svg?cors`, 'anonymous') },
  };
}

const PARTS = {
  page: ({ page }) => together(page, apps.coep),
  frames: ({ page }) => frames(page, apps.coep),
  threads: ({ page, name }) => threads(page, name, apps.coep),
  policies: ({ browser }) => policies(browser),
  outside: async ({ page }) => ({ coep: await outside(page, apps.coep), none: await outside(page, apps.none) }),
  dip: async ({ page, name }) => {
    if (name !== 'chromium') {
      await open(page, apps.dip);
      return { environment: await call(page, 'environment') };
    }
    // The harness's headless shell runs without site isolation, which the policy needs: the full browser has it.
    const browser = await chromium.launch({ channel: 'chromium' });
    try {
      const part = async (run) => {
        const context = await browser.newContext();
        const value = await run(await context.newPage());
        await context.close();
        return value;
      };
      return {
        page: await part((page) => together(page, apps.dip)),
        frames: await part((page) => frames(page, apps.dip)),
        threads: await part((page) => threads(page, name, apps.dip, true)),
        outside: await part((page) => outside(page, apps.dip)),
      };
    } finally {
      await browser.close();
    }
  },
};

const stockPids = new Set();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    for (const pid of stockPids) {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch { /* gone already */ }
    }
    process.exit(1);
  });
}
const FIREFOX = process.env.FIREFOX ?? '/usr/bin/firefox';
const FIREFOX_PREFS = {
  'app.update.enabled': false, 'browser.shell.checkDefaultBrowser': false, 'browser.aboutwelcome.enabled': false, 'browser.newtabpage.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false, 'datareporting.healthreport.uploadEnabled': false, 'toolkit.telemetry.enabled': false,
  'app.normandy.enabled': false, 'browser.safebrowsing.malware.enabled': false, 'browser.safebrowsing.phishing.enabled': false,
  'network.captive-portal-service.enabled': false, 'network.connectivity-service.enabled': false, 'browser.region.update.enabled': false,
  'extensions.getAddons.cache.enabled': false, 'extensions.update.enabled': false, 'services.settings.server': 'http://127.0.0.1:1/',
};

// The machine's own browsers, newer than Playwright's and with no driver
// attached. Each gets a throwaway profile; the page tests itself and reports.
const STOCK_WEBKIT = (url, profile) => ['sh', [at('./stock-webkit.sh'), url, profile]];
const STOCK = {
  'stock Firefox': { engine: 'firefox', installed: () => existsSync(FIREFOX), command: (url, profile) => firefoxCommand(url, profile, false) },
  'stock Firefox, private window': { engine: 'firefox', installed: () => existsSync(FIREFOX), command: (url, profile) => firefoxCommand(url, profile, true) },
  'stock WebKitGTK': {
    engine: 'webkit', installed: () => ['epiphany', 'mutter', 'dbus-run-session'].every((name) => existsSync(`/usr/bin/${name}`)),
    command: STOCK_WEBKIT,
  },
  // On its own: what this one leaves behind starves the kernels after it.
  'stock WebKitGTK, pool sizes': {
    engine: 'webkit', installed: () => STOCK['stock WebKitGTK'].installed(), command: STOCK_WEBKIT, only: 'pools',
  },
};

function firefoxCommand(url, profile, privateWindow) {
  const prefs = { ...FIREFOX_PREFS, 'browser.privatebrowsing.autostart': privateWindow };
  writeFileSync(join(profile, 'user.js'), Object.entries(prefs).map(([key, value]) => `user_pref(${JSON.stringify(key)}, ${JSON.stringify(value)});`).join('\n'));
  return [FIREFOX, ['--headless', '--no-remote', '--profile', profile, url]];
}

/** Sends one stock browser through a chain of self-testing pages, each on servers of its own. */
async function runStock({ command, engine, only = null }) {
  const profile = mkdtempSync(join(tmpdir(), 'isolation-browser-'));
  const app = await startApp({ isolation: 'coep' });
  const chain = only ? [[only, app, only]] : [['all', app, `all,${other.origin}/`], ['reloaded', app, 'leftover']];
  if (!only) {
    for (const [name, csp] of Object.entries(POLICIES)) {
      chain.push([name, await startApp({ isolation: 'coep', csp }), 'policy']);
    }
    chain.push(['Document-Isolation-Policy', await startApp({ isolation: 'dip' }), 'environment']);
  }
  const answers = {};
  const osThreads = {};
  const url = (i) => (chain[i] ? `${chain[i][1].origin}/?${i}#auto=${chain[i][2]}` : null);
  let child;
  try {
    const finished = new Promise((done) => {
      let i = 0;
      const onReport = (answer) => {
        const [name] = chain[i];
        answers[name] = answer;
        if (/terminate|ended|after|done/.test(answer.at)) {
          const threads = workerThreadsUnder(engine, child.pid);
          osThreads[`${name === 'all' ? '' : `${name}: `}${answer.at}`] = { workerThreads: threads.length, cpuMs: threads.reduce((sum, thread) => sum + thread.cpu, 0) };
        }
        if (answer.at !== 'done') {
          return null;
        }
        i++;
        if (!url(i)) {
          done(true);
        }
        return url(i);
      };
      for (const [, app] of chain) {
        app.onReport = onReport;
      }
      const [file, args] = command(url(0), profile);
      child = spawn(file, args, { stdio: 'ignore', detached: true });
      stockPids.add(child.pid);
      child.on('error', () => done(false));
    });
    const ok = await Promise.race([finished, sleep(120_000).then(() => false)]);
    return { ok, answers: { ...answers, osThreads } };
  } finally {
    // Its own process group, so its display and helpers go with it.
    for (const signal of ['SIGTERM', 'SIGKILL']) {
      try {
        process.kill(-child.pid, signal);
      } catch {
        break;
      }
      await sleep(1000);
    }
    await Promise.all([...new Set(chain.map(([, app]) => app))].map((app) => app.close()));
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

await buildPage();
const parts = process.env.PARTS?.split(',') ?? Object.keys(PARTS);
const engines = process.env.ENGINES?.split(',') ?? ENGINES;
const started = performance.now();
const webkitBefore = webProcesses();
const stock = Promise.all(Object.entries(STOCK)
  .filter(([name, browser]) => name.startsWith(process.env.STOCK ?? '') && !process.env.PARTS && engines.includes(browser.engine) && browser.installed())
  .map(async ([name, browser]) => ({ name, error: 'did not finish: see where it stopped', ...(await runStock(browser)) })));
const results = await runInBrowsers(async ({ browser, name }) => {
  const answers = {};
  for (const part of parts) {
    const t0 = performance.now();
    const context = await browser.newContext();
    const page = await context.newPage();
    const log = [];
    page.on('console', (message) => /error|warning/.test(message.type()) && log.push(message.text().slice(0, 400)));
    try {
      answers[part] = await PARTS[part]({ page, browser: context, name });
    } catch (error) {
      answers[part] = { failed: String(error?.message ?? error) };
    }
    answers[part].log = [...new Set(log)].slice(0, 12);
    answers[part].seconds = Math.round((performance.now() - t0) / 100) / 10;
    await context.close();
  }
  return answers;
}, { engines: process.env.STOCK ? [] : engines });
for (const { answers, ...result } of await stock) {
  results.push({ ...result, value: answers });
}

for (const app of [...Object.values(apps), ...Object.values(strict), other]) {
  await app.close();
}
const out = at('./out');
mkdirSync(out, { recursive: true });
writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 2));

const show = (value, depth = 1) => {
  for (const [key, item] of Object.entries(value ?? {})) {
    if (key === 'log') {
      continue;
    }
    const flat = JSON.stringify(item);
    if (item && typeof item === 'object' && flat.length > 170) {
      console.log(`${'  '.repeat(depth)}${key}:`);
      show(item, depth + 1);
    } else {
      console.log(`${'  '.repeat(depth)}${key}: ${flat}`);
    }
  }
};
for (const result of results) {
  console.log(`\n=== ${result.name} ${result.version ?? ''} ${result.ok ? '' : `FAILED ${result.error.split('\n')[0]}`}`);
  show(result.value);
}
console.log(`\n${Math.round((performance.now() - started) / 1000)} s`);
process.exit(results.every((result) => result.ok) ? 0 : 1);
