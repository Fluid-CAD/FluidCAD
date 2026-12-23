// The whole of server/src/index.ts in a worker: which routes answer.
//   node run-full.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serve } from '../harness/serve.mjs';
import { runInBrowsers } from '../harness/browsers.mjs';
import { DIST, HERE, REPO } from './paths.mjs';
import { buildAll, buildFull } from './build.mjs';
import { FILES, MODEL } from './src/project.ts';

await buildAll();
await buildFull();
writeFileSync(resolve(DIST, 'model.txt'), FILES[MODEL]);
const routes = JSON.parse(readFileSync(resolve(HERE, 'evidence/routes.json'), 'utf8'));
const gets = routes.filter((r) => r.method === 'GET' && /^\/[\w/-]+$/.test(r.path) && r.path !== '/hub/search').map((r) => r.path);
const server = await serve({ mounts: { '/': DIST, '/ocjs/': resolve(REPO, 'node_modules/ocjs-fluidcad/dist'), '/server/vendor/': resolve(REPO, 'server/vendor') } });
const [result] = await runInBrowsers(async ({ page }) => {
  // Nothing here may reach the hub or any other host.
  await page.context().route((url) => url.origin !== server.origin, (route) => route.abort());
  await page.goto(`${server.origin}/index.html`);
  return page.evaluate((list) => globalThis.fullScenario(list), gets);
}, { engines: ['chromium'] });
await server.close();
if (!result.ok) {
  console.log(result.error, result.log.slice(-15));
  process.exit(1);
}
const { results, init, files, started, fsCalls } = result.value;
writeFileSync(resolve(HERE, 'evidence/full-server-results.json'), JSON.stringify(result.value, null, 1) + '\n');
console.log(`start ${started.ms} ms, init ${init.success ? 'ok' : init.error}`);
console.log(`${results.filter((r) => r.status < 400).length} of ${results.length} calls answered below 400; ${results.filter((r) => r.status >= 500).length} answered 5xx`);
for (const r of results.filter((x) => x.status >= 400)) {
  console.log(`  ${r.status} ${r.route}  ${r.answer}`);
}
console.log('fs calls', fsCalls, 'files', files);
