// Which fs and hash call sites run on each interaction, observed in the whole
// server running in a Chromium worker. Writes evidence/hot-sites.json, which
// scan/injection-list.mjs reads for its "hot" column.
//   node trace-hot.mjs
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { serve } from '../harness/serve.mjs';
import { runInBrowsers } from '../harness/browsers.mjs';
import { DIST, HERE, REPO } from './paths.mjs';
import { buildAll, buildFull } from './build.mjs';
import { FILES, MODEL } from './src/project.ts';

const { SourceMapConsumer } = createRequire(resolve(REPO, 'package.json'))('source-map-js');
await buildAll();
await buildFull();
writeFileSync(resolve(DIST, 'model.txt'), FILES[MODEL]);
const server = await serve({ mounts: { '/': DIST, '/ocjs/': resolve(REPO, 'node_modules/ocjs-fluidcad/dist'), '/server/vendor/': resolve(REPO, 'server/vendor') } });
const [result] = await runInBrowsers(async ({ page }) => {
  await page.context().route((url) => url.origin !== server.origin, (route) => route.abort());
  await page.goto(`${server.origin}/index.html`);
  return page.evaluate(() => globalThis.traceScenario());
}, { engines: ['chromium'] });
await server.close();
if (!result.ok) {
  console.log(result.error, result.log.slice(-10));
  process.exit(1);
}
const map = new SourceMapConsumer(JSON.parse(readFileSync(resolve(DIST, 'full-worker.js.map'), 'utf8')));
const siteOf = (stack) => {
  for (const [, line, column] of stack.matchAll(/full-worker\.js:(\d+):(\d+)/g)) {
    const at = map.originalPositionFor({ line: Number(line), column: Number(column) - 1 });
    const file = at.source && relative(REPO, resolve(DIST, at.source));
    if (file && !file.startsWith('prototypes/')) {
      return `${file}:${at.line}`;
    }
  }
  return '(prototype)';
};
if (result.value.failed.length > 0) {
  console.log('refused:', result.value.failed);
  process.exitCode = 1;
}
const sites = {};
for (const [phase, trace] of Object.entries(result.value.phases)) {
  const counts = {};
  for (const { operation, stack } of trace) {
    const key = `${siteOf(stack)} ${operation}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  sites[phase] = counts;
  console.log(`${phase}: ${trace.length} operations`);
  for (const [site, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(3)} ${site}`);
  }
}
writeFileSync(resolve(HERE, 'evidence/hot-sites.json'), JSON.stringify(sites, null, 1) + '\n');
