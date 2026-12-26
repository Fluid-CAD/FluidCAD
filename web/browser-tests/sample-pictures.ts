// Takes the pictures of the samples on the start page, from the site as it was
// built last. For after a sample has changed, or how models are drawn:
//
//   npm run build:web && npm run pictures:samples
//   npm run pictures:samples -- --only=lantern
//
// They are cut as those of the user's projects are, with nothing behind them.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { SAMPLES } from '../samples/catalog.ts';
import { SampleFiles } from '../samples/sample-files.ts';
import { serveSite } from './browser.ts';
import { PLATE } from './plate.ts';
import { WebPage } from './web-page.ts';

const SIZE = 480;
/** From the front, right and above, and so far away that it is that of the largest model too. */
const EYE = [5000, -5000, 4000];

const { values } = parseArgs({ options: { only: { type: 'string' } } });
const [site, browser] = await Promise.all([serveSite(), chromium.launch()]);
try {
  fs.mkdirSync(SampleFiles.PICTURES, { recursive: true });
  for (const { id, title, main } of SAMPLES.filter((sample) => !values.only || sample.id === values.only)) {
    const files = { 'init.js': PLATE['init.js'], 'fluidcad.json': '{}', ...SampleFiles.of(id) };
    const context = await browser.newContext(WebPage.CONTEXT);
    // What this script is compiled with names its functions by a helper the page has not.
    await context.addInitScript('globalThis.__name = (it) => it;');
    await WebPage.give(context, { name: title, files });
    const web = await (await WebPage.visit(context, site.editor)).ready();
    const scene = await web.render(main);
    const failed = scene.compileError?.message ?? scene.result.find((row: any) => row.hasError)?.errorMessage;
    if (failed) {
      throw new Error(`${title}: ${failed}`);
    }
    const { status, body } = await web.ask('POST', 'api/screenshot', {
      width: SIZE, height: SIZE, transparent: true, showGrid: false, showAxes: false, autoCrop: true, fitToModel: true, margin: 0, solidsOnly: true, pixelRatio: 1,
      view: { kind: 'look-from', eye: EYE },
    });
    const picture = Buffer.from(body, 'latin1');
    if (status !== 200) {
      throw new Error(`${title}: ${picture.toString()}`);
    }
    fs.writeFileSync(path.join(SampleFiles.PICTURES, `${id}.png`), picture);
    console.log(`${title}: ${(picture.length / 1e3).toFixed(0)} kB`);
    await web.close();
  }
} finally {
  await browser.close();
  await site.close();
}
