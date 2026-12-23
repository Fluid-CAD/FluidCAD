// Reproduces the prototype's results: `npm start` here, about a minute.
// ENGINES=chromium,firefox narrows it. Everything measured is also written
// to dist/results.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInBrowsers } from '../harness/browsers.mjs';
import { serve } from '../harness/serve.mjs';
import { openWorker } from './browser.mjs';
import { buildWeb, WEB } from './build.mjs';
import { MODULE_CASES, SYNTAX_CASES } from './cases/module-cases.ts';
import * as desktop from './desktop.mjs';
import { compareParsers } from './parsers.mjs';
import { FLUIDCAD, HERE } from './paths.mjs';
import { hasWebKitGtk, runInWebKitGtk } from './webkitgtk.mjs';

const ENTRIES = ['parts/model.part.js', 'parts/spacer.part.js', 'parts/washer.part.js', 'assemblies/stack.assembly.js'];
const POLICIES = {
  none: '',
  self: `script-src 'self'`,
  wasm: `script-src 'self' 'wasm-unsafe-eval'`,
  eval: `script-src 'self' 'unsafe-eval'`,
  blob: `script-src 'self' blob:`,
  'eval and blob': `script-src 'self' 'unsafe-eval' blob:`,
  'trusted types': `script-src 'self' 'unsafe-eval'; require-trusted-types-for 'script'; trusted-types fluidcad-modules`,
};
const asked = process.env.ENGINES?.split(',') ?? ['chromium', 'firefox', 'webkit', 'webkitgtk'];

/** `runInBrowsers`, and the installed WebKitGTK beside it. */
async function inEngines(task, { serial = false } = {}) {
  const run = () => runInBrowsers(task, { serial, engines: asked.filter((name) => name !== 'webkitgtk') });
  const runGtk = async () => (asked.includes('webkitgtk') && hasWebKitGtk() ? [await runInWebKitGtk(task)] : []);
  const results = serial ? [await run(), await runGtk()] : await Promise.all([run(), runGtk()]);
  return results.flat();
}

const slug = (name) => name.replaceAll(' ', '-');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

console.log('Building, and asking the desktop...');
await buildWeb();
const fixtures = desktop.textFiles(join(HERE, 'cases'));
const scripts = Object.keys(fixtures).filter((name) => name.endsWith('.part.js') && name !== 'model.part.js');
const root = desktop.conformanceProject();
const project = desktop.textFiles(root);
// Before the server's own code loads tree-sitter, which starts once per process.
const parsers = await compareParsers(project, SYNTAX_CASES, MODULE_CASES);
const wanted = {
  modules: await desktop.moduleAnswers(MODULE_CASES),
  sites: await desktop.siteAnswers(scripts),
  syntax: await desktop.syntaxAnswers(SYNTAX_CASES),
  renders: await desktop.renderAnswers(root, ENTRIES),
};

const server = await serve({
  mounts: {
    '/': WEB,
    '/ocjs/': join(FLUIDCAD, 'node_modules/ocjs-fluidcad/dist'),
    ...Object.fromEntries(Object.keys(POLICIES).map((name) => [`/csp/${slug(name)}/`, WEB])),
  },
  headers: (path) => {
    const name = Object.keys(POLICIES).find((policy) => path.startsWith(`/csp/${slug(policy)}/`));
    return name && POLICIES[name] ? { 'Content-Security-Policy': POLICIES[name] } : {};
  },
});

console.log('Asking the browsers...');
const checked = await inEngines(async ({ page }) => {
  await page.goto(server.origin);
  const call = await openWorker(page);
  const modules = await call('modules');
  const sites = await call('sites', { files: fixtures, scripts });
  const syntax = await call('syntax');
  const errors = await call('errors');
  const policies = {};
  for (const name of Object.keys(POLICIES)) {
    // A page that allows no eval at all, and the worker under its own policy.
    await page.goto(`${server.origin}/csp/self/`);
    policies[name] = await page.evaluate((url) => new Promise((done) => {
      const worker = new Worker(url, { type: 'module' });
      worker.onmessage = ({ data }) => done(data);
      worker.onerror = (event) => done({ failed: event.message || 'the worker did not start' });
      setTimeout(done, 4000, { failed: 'no answer' });
    }), `/csp/${slug(name)}/csp-worker.js`);
  }
  return { modules, sites, syntax, errors, policies };
});

const engines = await inEngines(async ({ page }) => {
  await page.goto(server.origin);
  const call = await openWorker(page, '/engine-worker.js');
  const renders = {};
  for (const entry of ENTRIES) {
    renders[entry] = await call('render', { project, entry });
  }
  return { renders };
}, { serial: true });

console.log('Timing, one browser at a time...');
const measured = await inEngines(async ({ page, name }) => {
  await page.goto(server.origin);
  const call = await openWorker(page);
  const cost = {};
  for (const times of [0, 10]) {
    cost[times ? 'its parts and features ten times' : 'the model'] = await call('cost', { files: project, entry: 'parts/model.part.js', times });
  }
  await page.goto(server.origin);
  await page.addScriptTag({ url: '/memory.js', type: 'module' });
  await page.waitForFunction(() => 'runnerLoop' in globalThis);
  const cdp = name === 'chromium' ? await page.context().newCDPSession(page) : null;
  const settle = async () => {
    for (let n = 0; n < 3; n++) {
      cdp ? await cdp.send('HeapProfiler.collectGarbage') : await page.requestGC();
      await page.waitForTimeout(50);
    }
    const heap = cdp ? (await cdp.send('Runtime.getHeapUsage')).usedSize : page.residentBytes?.() ?? null;
    return { heap, ...await page.evaluate(() => globalThis.survivors()) };
  };
  const files = { ...project };
  const loops = {
    'nothing changed': (count) => page.evaluate((input) => globalThis.runnerLoop(input), { files, entry: 'parts/model.part.js', count, edit: false }),
    'entry edited': (count) => page.evaluate((input) => globalThis.runnerLoop(input), { files, entry: 'parts/model.part.js', count, edit: true }),
    'entry edited, Blob loader': (count) => page.evaluate((input) => globalThis.runnerLoop(input), { files, entry: 'parts/model.part.js', count, edit: true, blob: true }),
    'native Blob modules': (count) => page.evaluate((input) => globalThis.blobLoop(input), { source: 'export const a = 1;', count }),
  };
  const memory = {};
  for (const [loop, run] of Object.entries(loops)) {
    await page.evaluate(() => globalThis.reset());
    await run(50);
    const after = [{ renders: 50, ...await settle() }];
    for (let renders = 200; renders <= 500; renders += 150) {
      await run(150);
      after.push({ renders, ...await settle() });
    }
    memory[loop] = after;
  }
  return { cost, memory };
}, { serial: true });
await server.close();

report();
writeFileSync(join(HERE, 'dist/results.json'), JSON.stringify({ wanted, parsers, checked, engines, measured }, null, 2));
process.exit(0);

function report() {
  const line = (label, detail) => console.log(`  ${label.padEnd(34)} ${detail}`);
  console.log('\nThe desktop against Node\'s own modules');
  for (const { name, expected } of MODULE_CASES) {
    const { native, desktop: vite } = wanted.modules[name];
    const differs = [native, vite].map((answer, n) => (same(answer.value, expected) ? null : `${['Node', 'desktop'][n]}: ${answer.error ?? 'another answer'}`)).filter(Boolean);
    if (differs.length > 0) {
      line(name, `runner differs from ${differs.join('; ')}`);
    }
  }
  console.log('\nParsers');
  for (const [name, { bytes, gzip, brotli }] of Object.entries(parsers.sizes)) {
    line(name, `${bytes} bytes, ${gzip} gzip, ${brotli} brotli`);
  }
  console.log(' ', JSON.stringify(parsers.milliseconds));
  line('faults placed by tree-sitter', `${parsers.faults.filter(({ expected, treeSitter }) => expected === treeSitter).length} of ${parsers.faults.length} (${parsers.faults.filter(({ treeSitter }) => treeSitter === 'none seen').length} not seen)`);
  line('valid files it refuses', parsers.validCodeRefused.join(', ') || 'none');

  for (const [index, { name, version, ok, error, value }] of checked.entries()) {
    console.log(`\n${name} ${version ?? ''}`);
    if (!ok) {
      line('failed', error.split('\n')[0]);
      continue;
    }
    const wrong = MODULE_CASES.filter((entry) => !same(value.modules[entry.name].value, entry.expected));
    line('module cases', `${MODULE_CASES.length - wrong.length} of ${MODULE_CASES.length}`);
    wrong.forEach((entry) => line(`  ${entry.name}`, JSON.stringify(value.modules[entry.name])));

    let places = 0;
    const lines = [];
    const columns = [];
    for (const script of scripts) {
      wanted.sites[script].forEach(([label, want], n) => {
        const [, got, raw] = value.sites[script][n] ?? [];
        places++;
        if (got?.file !== want.file || got.line !== want.line) {
          lines.push([label, want, got, raw]);
        } else if (got.column !== want.column) {
          columns.push([label, want.column, got.column, raw]);
        }
      });
    }
    line('call sites, file and line', `${places - lines.length} of ${places}`);
    lines.forEach((entry) => line('  differs', JSON.stringify(entry)));
    line('call sites, column too', `${places - lines.length - columns.length} of ${places}`);
    columns.forEach(([label, want, got, raw]) => line(`  ${label}`, `desktop ${want}, runner ${got} (${raw.trim()})`));

    const misplaced = SYNTAX_CASES.filter((entry) => value.syntax[entry.name].runner?.line !== entry.line || value.syntax[entry.name].runner?.column !== entry.column);
    line('syntax errors placed', `${SYNTAX_CASES.length - misplaced.length} of ${SYNTAX_CASES.length}`);
    for (const [fault, { message, at }] of Object.entries(value.errors)) {
      line(`  ${fault}`, `${JSON.stringify(message)} at ${at ? `${at.file ?? ''}:${at.line}:${at.column}` : 'nowhere'}`);
    }
    for (const [policy, answer] of Object.entries(value.policies)) {
      line(`policy: ${policy}`, JSON.stringify(answer));
    }

    const engine = engines[index];
    for (const entry of ENTRIES) {
      if (!engine.ok) {
        line('real engine', engine.error.split('\n')[0]);
        break;
      }
      const got = engine.value.renders[entry];
      const want = wanted.renders[entry];
      const equal = want.rows.filter((row, n) => same(row, got.rows[n])).length;
      line(`real engine, ${entry}`, `${equal} of ${want.rows.length} rows alike${got.rows.length === want.rows.length ? '' : ` (${got.rows.length} rows)`}, dependencies ${same([...got.dependencies].sort(), [...want.dependencies].sort()) ? 'alike' : 'differ'}${got.compileError ? `, ${got.compileError.message}` : ''}`);
      want.rows.forEach((row, n) => same(row, got.rows[n]) || line('  differs', `${JSON.stringify(row)} ${JSON.stringify(got.rows[n])}`));
    }
    const timing = measured[index];
    if (!timing.ok) {
      line('timing failed', timing.error.split('\n')[0]);
      continue;
    }
    for (const [size, cost] of Object.entries(timing.value.cost)) {
      line(`cost, ${size}`, Object.entries(cost).map(([key, number]) => `${key} ${Number(number.toFixed(3))}`).join(', '));
    }
    for (const [loop, after] of Object.entries(timing.value.memory)) {
      line(`memory, ${loop}`, after.map(({ renders, heap, alive, of }) => `${renders}: ${heap ? `${(heap / 1e6).toFixed(2)} MB, ` : ''}${alive}/${of} held`).join('; '));
    }
  }
}
