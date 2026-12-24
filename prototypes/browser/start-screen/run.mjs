// Runs the web app's start page, as `npm run build:web-start` built it, in
// real browsers: over their own storage in Chromium and Firefox, and over a
// real folder in Chromium. The editor it goes to is a page that only says
// which project it was given. Ends with a non-zero code when something is not
// as it should be. `npm start`; ENGINES=chromium narrows it, and SHOTS
// names a folder for pictures of the page. WebKit shows the notice and the
// layout only: the engines that run on Linux lack what the storage needs.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import JSZip from 'jszip';
import { webkit } from 'playwright';
import { WEBKIT_PORT } from '../harness/browsers.mjs';
import { serve } from '../harness/serve.mjs';
import { listFiles } from '../storage/lib/fixtures.mjs';
import { freshProfile, grantFolders, openProfile } from '../storage/lib/profiles.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../../..');
const SITE = resolve(REPO_ROOT, 'web/start/dist');
const SHOTS = process.env.SHOTS;
const { version: VERSION } = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
const engines = process.env.ENGINES?.split(',') ?? ['chromium', 'firefox', 'webkit'];
const SCAFFOLD = ['.gitignore', 'fluidcad.json', 'init.js', 'jsconfig.json', 'part1.part.js'];
const PICTURE = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919) % 256));

let isWrong = false;
function check(what, got, wanted = true) {
  const isRight = isDeepStrictEqual(got, wanted);
  isWrong ||= !isRight;
  console.log(`  ${isRight ? 'ok   ' : 'WRONG'} ${what}${isRight ? '' : `\n        got    ${JSON.stringify(got)?.slice(0, 900)}\n        wanted ${JSON.stringify(wanted)?.slice(0, 900)}`}`);
}
const digest = (bytes) => `${bytes.length} ${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`;

const POLICY = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
const server = await serve({
  mounts: { '/': SITE },
  headers: (path) => (path.startsWith('/v') ? {} : { 'Content-Security-Policy': POLICY }),
  // The editor, which has the project for as long as it is open.
  handler: (_req, res, url) => {
    if (!url.pathname.startsWith('/v')) {
      return false;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<!doctype html><title>Editor</title><link rel="icon" href="data:,"><p>${url.pathname}</p><script>
      const id = new URLSearchParams(location.search).get('project');
      navigator.locks.request('fluidcad-project:' + id, () => { window.hasProject = true; return new Promise(() => {}); });
    </script>`);
    return true;
  },
});

/** A tab with the start page. What it asks of any other site is wrong. */
async function openStart(context, { init, theme } = {}) {
  const page = await context.newPage();
  page.on('request', (request) => !/^(blob|data):/.test(request.url()) && new URL(request.url()).origin !== server.origin && check('asks no other site', request.url(), null));
  page.on('pageerror', (error) => check('has no error', error.message, null));
  page.on('console', (message) => message.type() === 'error' && check('logs no error', message.text(), null));
  if (init) {
    await page.addInitScript(init);
  }
  await page.goto(server.origin);
  if (theme) {
    await setPreference(page, 'theme', theme);
    await page.reload();
  }
  await page.getByRole('region', { name: /projects/i }).waitFor();
  return page;
}

const setPreference = (page, id, value) => page.evaluate(([id, value]) => new Promise((done, fail) => {
  const open = indexedDB.open('fluidcad-preferences', 1);
  open.onerror = () => fail(open.error);
  open.onupgradeneeded = () => open.result.createObjectStore('preferences', { keyPath: 'id' });
  open.onsuccess = () => {
    const transaction = open.result.transaction('preferences', 'readwrite');
    transaction.objectStore('preferences').put({ id, value });
    transaction.oncomplete = () => { open.result.close(); done(); };
  };
}), [id, value]);

/** Changes the record of the project called `name`, as time and the editor do. */
const setRecord = (page, name, change) => page.evaluate(([name, change]) => new Promise((done, fail) => {
  const open = indexedDB.open('fluidcad-projects', 1);
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const transaction = open.result.transaction('projects', 'readwrite');
    const table = transaction.objectStore('projects');
    table.getAll().onsuccess = ({ target }) => table.put({ ...target.result.find((record) => record.name === name), ...change });
    transaction.oncomplete = () => { open.result.close(); done(); };
  };
}), [name, change]);

/** What the browser's storage has of the project, by path. */
const stored = async (page, id) => Object.fromEntries((await page.evaluate(async (id) => {
  const found = [];
  const walk = async (directory, prefix) => {
    for await (const [name, handle] of directory.entries()) {
      if (handle.kind === 'directory') {
        await walk(handle, `${prefix}${name}/`);
      } else {
        found.push([prefix + name, [...new Uint8Array(await (await handle.getFile()).arrayBuffer())]]);
      }
    }
  };
  await walk(await (await (await navigator.storage.getDirectory()).getDirectoryHandle('projects')).getDirectoryHandle(id), '');
  return found;
}, id)).map(([path, bytes]) => [path, digest(Buffer.from(bytes))]).sort());

const unzipped = async (file) => {
  const zip = await JSZip.loadAsync(readFileSync(file));
  return Object.fromEntries((await Promise.all(Object.values(zip.files).filter((entry) => !entry.dir)
    .map(async (entry) => [entry.name, digest(await entry.async('nodebuffer'))]))).sort());
};

const card = (page, name) => page.locator('[data-project-path]').filter({ has: page.getByText(name, { exact: true }) });
const cards = (page) => page.locator('[data-project-path] .font-semibold').allTextContents();
async function menu(page, name, item) {
  await card(page, name).hover();
  await page.getByRole('button', { name: `More actions for ${name}`, exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
}
async function editorOf(page) {
  await page.waitForURL(/\/v.*project=/);
  const url = new URL(page.url());
  return { path: url.pathname, id: url.searchParams.get('project') };
}
async function openFile(page, file) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Open Project File' }).click()]);
  await chooser.setFiles(file);
}
/** Back on the page with the projects, which a browser may show as it left it. */
async function back(page) {
  await page.goBack();
  await page.locator('[data-project-path]').first().waitFor();
  await page.getByRole('dialog', { name: /Opening/ }).waitFor({ state: 'hidden' });
}
async function shot(page, name, { phone = true } = {}) {
  if (!SHOTS) {
    return;
  }
  mkdirSync(SHOTS, { recursive: true });
  for (const [size, viewport] of Object.entries({ desktop: { width: 1200, height: 800 }, ...(phone ? { phone: { width: 390, height: 780 } } : {}) })) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${SHOTS}/${name}-${size}.png` });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check(`${name} fits a ${size}`, wide <= 0);
  }
  await page.setViewportSize({ width: 1200, height: 800 });
}

/** A project file with what a project can hold: a picture, a folder, a name with accents. */
async function makeProjectFile(path, extra = {}) {
  const zip = new JSZip();
  for (const [name, content] of Object.entries({ 'init.js': "import { init } from 'fluidcad'\n", 'désk.part.js': '\uFEFFpart\r\n', 'assets/a.png': PICTURE, 'empty.txt': '', 'fluidcad.json': `{ "engine": "${VERSION}" }`, ...extra })) {
    zip.file(name, content);
  }
  writeFileSync(path, await zip.generateAsync({ type: 'nodebuffer' }));
  return path;
}

async function ownStorage(engine) {
  const profile = freshProfile(`start-${engine}-${process.pid}`);
  // A browser without the folder picker, whichever it is.
  const init = 'delete window.showDirectoryPicker';
  // Firefox asks the user whether the page may keep data for good, which no script can answer.
  const options = { acceptDownloads: true, ...(engine === 'firefox' ? { firefoxUserPrefs: { 'dom.storageManager.prompt.testing': true, 'dom.storageManager.prompt.testing.allow': false } } : {}) };
  const context = await openProfile(engine, profile, options);
  console.log(`\n${engine} ${context.browser()?.version() ?? ''}, its own storage`);
  try {
    const page = await openStart(context, { init });
    check('offers what it has', await page.locator('header button').allTextContents(), ['Open Project File', 'New Project']);
    await page.getByText('No projects yet').waitFor();
    await shot(page, `${engine}-empty`);

    // By the keyboard alone.
    await page.getByRole('button', { name: 'New Project' }).focus();
    await page.keyboard.press('Enter');
    check('has the keyboard in the name', await page.getByLabel('Project name').evaluate((field) => field === document.activeElement));
    await page.keyboard.type('Lamp');
    await shot(page, `${engine}-new`, { phone: false });
    await page.keyboard.press('Enter');
    const { path, id } = await editorOf(page);
    check('goes to the editor of its version', path, `/v${VERSION}/`);
    check('writes the scaffold', Object.keys(await stored(page, id)), SCAFFOLD);
    await back(page);
    check('lists it', await cards(page), ['Lamp']);
    check('says where it is', /Stored in this browser.*Not downloaded yet/s.test(await card(page, 'Lamp').textContent()));

    const file = await makeProjectFile(`${profile}/Desk.fluidproj`);
    const wanted = await unzipped(file);
    await openFile(page, file);
    const desk = await editorOf(page);
    await back(page);
    check('lists the project of a file', (await cards(page)).sort(), ['Desk', 'Lamp']);

    // Another tab has it, and a file of it is not stored yet; the download has all of it.
    const other = await context.newPage();
    await other.goto(`${server.origin}/v${VERSION}/?project=${desk.id}`);
    await other.waitForFunction(() => window.hasProject);
    await page.bringToFront();
    await page.reload();
    await card(page, 'Desk').getByText('open', { exact: true }).waitFor();
    const [download] = await Promise.all([page.waitForEvent('download'), menu(page, 'Desk', 'Download')]);
    check('names the file after the project', download.suggestedFilename(), 'Desk.fluidproj');
    await download.saveAs(`${profile}/downloaded/Desk (1).fluidproj`);
    check('downloads every byte of it, open in another tab', await unzipped(`${profile}/downloaded/Desk (1).fluidproj`), wanted);
    await menu(page, 'Desk', 'Delete');
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('alert').getByText('open in another tab').waitFor();
    check('deletes nothing that is open elsewhere', await cards(page).then((names) => names.includes('Desk')));
    await shot(page, `${engine}-error`);
    await other.close();

    await menu(page, 'Desk', 'Rename');
    await page.getByLabel('Project name').fill('Desk with a name that is much too long for any card to show in full');
    await page.keyboard.press('Enter');
    const longName = 'Desk with a name that is much too long for any card to show in full';
    await card(page, longName).waitFor();
    await menu(page, longName, 'Delete');
    await page.getByText('is then the only copy').waitFor();
    await shot(page, `${engine}-delete`);
    await page.keyboard.press('Escape');
    check('keeps it when the user does not agree', (await cards(page)).includes(longName));

    // The other project gets work no file has.
    const hour = 3_600_000;
    await setRecord(page, 'Lamp', { changedAt: Date.now() - hour, downloadedAt: Date.now() - 75 * hour });
    await page.reload();
    await card(page, 'Lamp').getByText('Changes not downloaded').waitFor();
    await shot(page, `${engine}-several`);
    await setPreference(page, 'theme', 'fluidcad-light');
    await page.reload();
    await card(page, 'Lamp').waitFor();
    await shot(page, `${engine}-several-light`);
    if (SHOTS) {
      await menu(page, 'Lamp', 'Rename');
      await shot(page, `${engine}-rename-light`);
      await page.keyboard.press('Escape');
      await card(page, 'Lamp').hover();
      await page.getByRole('button', { name: 'More actions for Lamp', exact: true }).click();
      await shot(page, `${engine}-menu-light`, { phone: false });
      await page.keyboard.press('Escape');
    }

    await menu(page, longName, 'Delete');
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await card(page, longName).waitFor({ state: 'detached' });
    check('deletes its files', await page.evaluate(async (id) => {
      const projects = await (await navigator.storage.getDirectory()).getDirectoryHandle('projects');
      return projects.getDirectoryHandle(id).then(() => 'there', (error) => error.name);
    }, desk.id), 'NotFoundError');

    // The file it was downloaded to, dropped on the page.
    const bytes = [...readFileSync(`${profile}/downloaded/Desk (1).fluidproj`)];
    const transfer = await page.evaluateHandle(([bytes]) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], 'Desk (1).fluidproj'));
      return data;
    }, [bytes]);
    await page.dispatchEvent('main', 'dragover', { dataTransfer: transfer });
    check('says that it takes the file', await page.getByText('Drop a project file to open it').isVisible());
    await shot(page, `${engine}-drop-light`, { phone: false });
    await page.dispatchEvent('main', 'drop', { dataTransfer: transfer });
    const again = await editorOf(page);
    check('is another project', again.id !== desk.id);
    await back(page);
    await card(page, 'Desk').waitFor();
    const [redownload] = await Promise.all([page.waitForEvent('download'), menu(page, 'Desk', 'Download')]);
    await redownload.saveAs(`${profile}/downloaded/again.fluidproj`);
    check('has the same bytes after a download, a deletion and an import', await unzipped(`${profile}/downloaded/again.fluidproj`), wanted);

    await openFile(page, { name: 'photo.png', mimeType: 'image/png', buffer: PICTURE });
    await page.getByRole('alert').getByText('“photo.png” is not a project file.').waitFor();
    check('is as it was after a file that is none', (await cards(page)).sort(), ['Desk', 'Lamp']);

    await page.waitForTimeout(300);
    await page.reload();
    if (await page.evaluate(() => navigator.storage.persisted())) {
      check('has no notice where the browser keeps it all', await page.locator('[data-notice-id]').count(), 0);
    } else {
      await page.getByText('Your browser may remove the projects').waitFor();
      await shot(page, `${engine}-notice-light`);
      await page.getByRole('button', { name: 'Dismiss notification' }).click();
      await page.waitForTimeout(200);
      await page.reload();
      await card(page, 'Lamp').waitFor();
      await page.waitForTimeout(200);
      check('says once that the browser may clear it', await page.locator('[data-notice-id]').count(), 0);
    }
  } finally {
    await context.close();
  }

  const again = await openProfile(engine, profile, options);
  try {
    const page = await openStart(again, { init });
    await card(page, 'Desk').waitFor();
    check('has them after the browser was restarted', (await cards(page)).sort(), ['Desk', 'Lamp']);
  } finally {
    await again.close();
  }
}

/** Drops `folder` on the page as a file manager does, and makes its handle what the folder picker answers next: no script can click that. */
async function pickNext(page, folder) {
  await page.evaluate(() => {
    window.picked = null;
    window.isPicking = true;
  });
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files: [folder], dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await cdp.send('Input.dispatchDragEvent', { type, x: 50, y: 300, data });
  }
  // Not `waitForFunction`, which the page's policy keeps from running.
  for (const end = Date.now() + 5_000; !await page.evaluate(() => Boolean(window.picked)); await page.waitForTimeout(20)) {
    if (Date.now() > end) {
      throw new Error(`The page was not given ${folder}.`);
    }
  }
  await cdp.detach();
}

const PICKER = `
  window.showDirectoryPicker = async () => {
    window.pickerOptions = 1;
    if (!window.picked) { throw new DOMException('dismissed', 'AbortError'); }
    const handle = window.picked;
    window.picked = null;
    return handle;
  };
  for (const type of ['dragenter', 'dragover', 'drop']) {
    window.addEventListener(type, (event) => {
      if (!window.isPicking) { return; }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (type === 'drop') {
        window.isPicking = false;
        event.dataTransfer.items[0].getAsFileSystemHandle().then((handle) => { window.picked = handle; }, (error) => console.error(String(error)));
      }
    }, { capture: true });
  }`;

async function pickedFolder() {
  const profile = freshProfile(`start-folder-${process.pid}`);
  // Not in the profile: Chromium lets no page into that.
  const computer = resolve(HERE, 'dist/computer');
  rmSync(computer, { recursive: true, force: true });
  const at = (name) => `${computer}/${name}`;
  ['new', 'unpacked', 'photos', 'lapsed'].forEach((name) => mkdirSync(at(name), { recursive: true }));
  writeFileSync(`${at('photos')}/a.png`, PICTURE);
  writeFileSync(`${at('lapsed')}/a.part.js`, '');
  grantFolders(profile, server.origin, [at('new'), at('unpacked'), at('photos')]);
  const context = await openProfile('chromium', profile);
  console.log(`\nchromium ${context.browser()?.version() ?? ''}, a folder the user picks`);
  const onDisk = (folder) => Object.fromEntries(listFiles(folder).map((path) => [path, digest(readFileSync(`${folder}/${path}`))]).sort());
  try {
    const page = await openStart(context, { init: PICKER });
    check('offers what it has', await page.locator('header button').allTextContents(), ['Open Project', 'Open Project File', 'New Project']);
    await shot(page, 'folders-empty');

    await page.getByRole('button', { name: 'New Project' }).click();
    check('does nothing when no folder is picked', await cards(page), []);
    await pickNext(page, at('photos'));
    await page.getByRole('button', { name: 'New Project' }).click();
    await page.getByRole('alert').getByText('“photos” is not empty').waitFor();
    await pickNext(page, at('photos'));
    await page.getByRole('button', { name: 'Open Project', exact: true }).click();
    await page.getByRole('alert').getByText('“photos” is not a FluidCAD project').waitFor();
    await shot(page, 'folders-refusal');
    check('writes nothing in it', Object.keys(onDisk(at('photos'))), ['a.png']);

    await pickNext(page, at('new'));
    await page.getByRole('button', { name: 'New Project' }).click();
    const made = await editorOf(page);
    check('sets a project up in the folder', Object.keys(onDisk(at('new'))), SCAFFOLD);
    await back(page);
    await pickNext(page, at('new'));
    await page.getByRole('button', { name: 'New Project' }).click();
    await page.getByRole('button', { name: 'Open project', exact: true }).click();
    check('opens the project that is there, known by the same id', await editorOf(page), made);
    await back(page);

    const file = await makeProjectFile(`${profile}/Desk.fluidproj`);
    await openFile(page, file);
    await page.getByText('Where should “Desk” go?').waitFor();
    await shot(page, 'folders-where');
    await pickNext(page, at('unpacked'));
    await page.getByRole('button', { name: 'Choose folder' }).click();
    await editorOf(page);
    check('unpacks every byte into the folder', onDisk(at('unpacked')), await unzipped(file));
    await back(page);

    renameSync(at('new'), at('moved'));
    await pickNext(page, at('lapsed'));
    await page.evaluate(() => new Promise((done) => {
      const open = indexedDB.open('fluidcad-projects', 1);
      open.onsuccess = () => {
        const transaction = open.result.transaction('folders', 'readwrite');
        transaction.objectStore('folders').put({ id: crypto.randomUUID(), name: 'lapsed', openedAt: Date.now() - 90_000_000, handle: window.picked });
        transaction.oncomplete = () => { open.result.close(); done(); };
      };
    }));
    await page.reload();
    await card(page, 'lapsed').getByText('asks first').waitFor();
    await card(page, 'new').getByText('not found').waitFor();
    await shot(page, 'folders-several');
    await setPreference(page, 'theme', 'fluidcad-light');
    await page.reload();
    await card(page, 'new').waitFor();
    await shot(page, 'folders-several-light');
    await card(page, 'new').click();
    await page.getByText('“new” was not found').waitFor();
    await shot(page, 'folders-gone-light');
    await page.getByRole('button', { name: 'Remove from recent' }).click();
    await card(page, 'new').waitFor({ state: 'detached' });
    check('forgets a folder that is gone, and only that', { cards: (await cards(page)).sort(), moved: existsSync(`${at('moved')}/init.js`) }, { cards: ['lapsed', 'unpacked'], moved: true });
  } finally {
    await context.close();
  }
}

/** Nothing here keeps a project: WebKit on Linux, and Firefox in a private window. */
async function notice(engine) {
  const browser = engine === 'webkit'
    ? await webkit.connect(`ws://127.0.0.1:${WEBKIT_PORT}/`, { timeout: 15_000 })
    : null;
  const context = browser
    ? await browser.newContext()
    : await openProfile('firefox', freshProfile(`start-private-${process.pid}`), { firefoxUserPrefs: { 'browser.privatebrowsing.autostart': true } });
  console.log(`\n${engine} ${(browser ?? context.browser())?.version() ?? ''}, without storage`);
  try {
    const page = await openStart(context);
    const text = await page.locator('[data-empty]').textContent();
    check('says why there are no projects, and what to do', (engine === 'webkit' ? /cannot keep projects.*Update your browser/ : /window cannot keep projects.*normal window/).test(text));
    check('offers nothing that would not work', await page.locator('header button:visible').count(), 0);
    await shot(page, `${engine}-unavailable`);
  } finally {
    await context.close();
    await browser?.close();
  }
}

try {
  for (const engine of engines) {
    if (engine !== 'webkit' && process.env.ONLY !== 'folder') {
      await ownStorage(engine);
    }
    await (engine === 'chromium' ? pickedFolder() : notice(engine));
  }
} catch (error) {
  isWrong = true;
  console.error(error);
} finally {
  await server.close();
}
console.log(isWrong ? '\nSomething is wrong.' : '\nAll as it should be.');
process.exit(isWrong ? 1 : 0);
