import fs from 'node:fs';
import path from 'node:path';

/** What the tests run on is built before them, not by them. */
export default function checkBuilt(): void {
  if (!fs.existsSync(path.join(import.meta.dirname, '../dist/index.html'))) {
    throw new Error('web/dist is not there: run `npm run build:web` first.');
  }
  if (!fs.existsSync(path.join(import.meta.dirname, 'node_modules/playwright'))) {
    throw new Error('Playwright is not there: run `npm ci` in web/browser-tests, and `npx playwright install <browser>` for a browser of its own.');
  }
}
