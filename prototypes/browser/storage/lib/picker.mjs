// The real folder picker and Chromium's own permission prompts, clicked on a
// hidden display. The clicks go to fixed positions that hold for this Chromium
// at this window size; `dist/picker-*.png` shows what they hit.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { makeFolder, wait } from './folder.mjs';
import { DIST } from './paths.mjs';
import { freshProfile, OFFLINE, openProfile } from './profiles.mjs';
import { report } from './results.mjs';
import { serveSite } from './server.mjs';
import { virtualDisplay } from './virtual-display.mjs';

const OPEN_BUTTON = [1074, 798];
const ALLOW_EDITING = [748, 193];
const ALLOW_ON_EVERY_VISIT = [278, 344];

export async function picker() {
  const server = await serveSite();
  const display = await virtualDisplay();
  const home = `${DIST}/fake-home`;
  rmSync(home, { recursive: true, force: true });
  mkdirSync(`${home}/.config`, { recursive: true });
  mkdirSync(`${home}/Documents/inside`, { recursive: true });
  writeFileSync(`${home}/.config/user-dirs.dirs`, 'XDG_DOCUMENTS_DIR="$HOME/Documents"\n');
  const env = { ...display.env, HOME: home, XDG_CONFIG_HOME: `${home}/.config` };
  const folder = makeFolder('picked');
  const profile = freshProfile('picker');
  const results = {};

  const xdotool = (...args) => execFileSync('xdotool', args.map(String), { env, encoding: 'utf8' });
  const click = async ([x, y]) => { xdotool('mousemove', x, y, 'click', 1); await wait(700); };
  const shot = (name) => execFileSync('import', ['-window', 'root', `${DIST}/picker-${name}.png`], { env });
  const start = async () => {
    const context = await openProfile('chromium', profile, { headless: false, env, viewport: null, args: [OFFLINE, '--ozone-platform=x11', '--window-size=1200,800', '--window-position=0,0'] });
    const page = context.pages()[0];
    await page.goto(server.origin);
    return { context, page };
  };
  /** Runs `ask` in a real click, since every one of these calls wants a user gesture. */
  const onClick = async (page, ask) => {
    await page.evaluate((source) => { document.body.onclick = () => { document.body.onclick = null; window.answer = new Function(`return (${source})()`)().catch((error) => `${error.name}: ${error.message}`); }; }, ask.toString());
    await page.mouse.click(200, 200);
    await wait(1500);
  };
  const answer = (page) => Promise.race([page.evaluate(() => window.answer), wait(1000).then(() => 'still waiting')]);
  const pick = async (page, path) => {
    await onClick(page, async () => {
      const handle = await showDirectoryPicker({ mode: 'readwrite' });
      await P.idbPut('project', handle);
      return `${handle.name}, ${await handle.queryPermission({ mode: 'readwrite' })}`;
    });
    xdotool('key', 'ctrl+l'); await wait(300);
    xdotool('type', '--delay', 5, path); await wait(600);
    await click(OPEN_BUTTON);
  };
  const stored = (page) => page.evaluate(async () => (await P.idbGet('project')).queryPermission({ mode: 'readwrite' }));

  let { context, page } = await start();
  await onClick(page, () => showDirectoryPicker({ mode: 'readwrite' }));
  xdotool('key', 'Escape'); await wait(500);
  results.cancelled = await answer(page);
  await pick(page, `${home}/Documents`);
  shot('blocked');
  results.blockedFolder = await answer(page);
  await page.reload();
  xdotool('key', 'Escape'); await wait(500);
  await context.close();

  ({ context, page } = await start());
  await pick(page, folder);
  shot('allow-editing');
  await click(ALLOW_EDITING);
  results.picked = await answer(page);
  results.write = await page.evaluate(async () => { const store = new P.ProjectStore(await P.idbGet('project'), { externalWriters: true }); await store.write('init.js', 'picked\n'); return 'written'; }).catch((error) => error.message.split('\n')[0]);
  await page.reload();
  results.afterReload = await stored(page);
  await context.close();

  ({ context, page } = await start());
  results.afterRestart = await stored(page);
  await onClick(page, async () => (await P.idbGet('project')).requestPermission({ mode: 'readwrite' }));
  shot('every-visit');
  await click(ALLOW_ON_EVERY_VISIT);
  results.allowOnEveryVisit = await answer(page);
  await context.close();

  ({ context, page } = await start());
  results.afterSecondRestart = await stored(page);
  await context.close();
  display.close();
  await server.close();
  report('picker', results);
}
