// Reproduces the browser results: builds, then runs the scenario in each engine.
//   node run.mjs                    ENGINES=chromium,firefox narrows it
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '../harness/serve.mjs';
import { runInBrowsers } from '../harness/browsers.mjs';
import { DIST, HERE, REPO } from './paths.mjs';
import { buildAll } from './build.mjs';

await buildAll();
const { FILES, MODEL } = await import('./src/project.ts');
writeFileSync(resolve(DIST, 'model.txt'), FILES[MODEL]);
const server = await serve({ mounts: { '/': DIST, '/ocjs/': resolve(REPO, 'node_modules/ocjs-fluidcad/dist'), '/server/vendor/': resolve(REPO, 'server/vendor') } });
const results = await runInBrowsers(async ({ page }) => {
  page.setDefaultTimeout(45_000);
  await page.goto(`${server.origin}/index.html`);
  return page.evaluate(() => globalThis.scenario());
}, { serial: true });
await server.close();
writeFileSync(resolve(HERE, 'evidence/browser-results.json'), JSON.stringify(results, null, 1) + '\n');

let failed = false;
for (const { name, version, ok, value: v, error, log } of results) {
  if (!ok) {
    failed = true;
    console.log(`${name}: FAILED ${error}\n  ${log.slice(-8).join('\n  ')}`);
    continue;
  }
  const checks = {
    'render rendered': v.first.body.state === 'rendered',
    'rows carry their own lines': JSON.stringify(v.rows.map((r) => r.line)) === JSON.stringify(v.rows.map((r) => r.line).filter(Boolean)) && v.rows.some((r) => r.line === 9),
    'code transform wrote .name()': /\.name\('Base'\)/.test(v.transform.statement ?? ''),
    'apply-feature answered success': v.apply.status === 200 && v.apply.body.success === true,
    'the edit is in the buffer': /fillet\(/.test(v.buffer),
    'the edited model rendered': v.afterEdit.length === 1 && v.afterEdit[0].state === 'rendered',
    'STL and STEP are bytes': v.stl.status === 200 && v.stl.bytes > 84 && v.step.head.startsWith('ISO-10303-21'),
    'screenshot came back as PNG': v.png.status === 200 && v.png.head.slice(1, 4) === 'PNG',
    'refusals keep their status': v.bad.status === 400 && v.missing === 404 && v.broken.state === 'compile-error',
    'a burst is superseded as on the desktop': v.burst.filter((s) => s === 'superseded').length === 9 && v.burst.at(-1) === 'rendered',
    'messages arrive in order': v.versionsInOrder,
  };
  const wrong = Object.entries(checks).filter(([, good]) => !good).map(([what]) => what);
  failed ||= wrong.length > 0;
  console.log(`${name} ${version}: ${wrong.length === 0 ? `all ${Object.keys(checks).length} checks pass` : `WRONG: ${wrong.join('; ')}`}`);
  console.log(`  ten renders at once, host that never yields: ${v.burstEager.filter((s) => s === 'rendered').length} rendered; host that yields before a load: ${v.burst.filter((s) => s === 'rendered').length} rendered`);
  console.log(`  start ${v.started.ms} ms, first render ${v.first.ms} ms, same code again ${v.again} ms, transform ${v.transform.ms} ms, apply-feature ${v.apply.ms} ms, small call median ${v.callMedianMs} ms`);
}
process.exitCode = failed ? 1 : 0;
