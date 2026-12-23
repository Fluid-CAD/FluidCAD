// Checks the harness itself: each engine loads an isolated page and shares memory.
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { runInBrowsers } from './browsers.mjs';

const server = await serve({ mounts: { '/': fileURLToPath(new URL('./smoke', import.meta.url)) } });
const results = await runInBrowsers(async ({ page }) => {
  await page.goto(server.origin);
  return page.evaluate(() => ({ isolated: crossOriginIsolated, sab: typeof SharedArrayBuffer, picker: 'showDirectoryPicker' in window }));
});
await server.close();
console.log(JSON.stringify(results, null, 2));
process.exit(results.every((result) => result.ok && result.value.isolated) ? 0 : 1);
