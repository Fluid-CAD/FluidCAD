// Runs the product's project store (server/src/project-store) in a worker of
// real browsers: over their own storage in Chromium and Firefox, and over a
// real folder in Chromium, with Node as the other program that edits it. Ends
// with a non-zero code when something is not as it should be. `npm start`;
// ENGINES=chromium narrows it. lib/dist must be built. WebKit is not among
// them: the engines that run on Linux lack what the store needs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { serve } from '../harness/serve.mjs';
import { openWorker } from '../scene-host/browser.mjs';
import { buildProductWorker } from '../server-in-worker/build.mjs';
import { listFiles } from '../storage/lib/fixtures.mjs';
import { gitIn, makeFolder, wait } from '../storage/lib/folder.mjs';
import { dropFolder, freshProfile, grantFolders, openProfile } from '../storage/lib/profiles.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(HERE, 'dist');
const engines = process.env.ENGINES?.split(',') ?? ['chromium', 'firefox'];

let isWrong = false;
function check(what, got, wanted = true) {
  const isRight = isDeepStrictEqual(got, wanted);
  isWrong ||= !isRight;
  console.log(`  ${isRight ? 'ok   ' : 'WRONG'} ${what}${isRight ? '' : `\n        got    ${JSON.stringify(got)?.slice(0, 900)}\n        wanted ${JSON.stringify(wanted)?.slice(0, 900)}`}`);
}
const isSorted = (list) => [...list].sort();
/** Asks until the answer is `wanted`, or says what it was in the end. */
async function eventually(ask, wanted, ms = 8_000) {
  let got;
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) {
    got = await ask();
    if (isDeepStrictEqual(got, wanted)) {
      break;
    }
  }
  return got;
}
const digest = (bytes) => `${bytes.length} ${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`;
const onDisk = (folder) => Object.fromEntries(listFiles(folder).filter((path) => !path.startsWith('.git/')).map((path) => [path, digest(readFileSync(`${folder}/${path}`))]));
const below = (tree, prefix) => Object.fromEntries(Object.entries(tree).flatMap(([path, value]) => (path.startsWith(prefix) ? [[path.slice(prefix.length), value]] : [])));

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
await buildProductWorker(resolve(HERE, 'src/worker.ts'), DIST);
writeFileSync(resolve(DIST, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Project store</title><body style="height:100vh"><script>
P = { nextDrop: () => new Promise((resolve, reject) => {
  addEventListener('dragover', (event) => event.preventDefault());
  addEventListener('drop', (event) => { event.preventDefault(); event.dataTransfer.items[0].getAsFileSystemHandle().then(resolve, reject); }, { once: true });
}) };</script>\n`);
const server = await serve({ mounts: { '/': DIST } });

/** A page of its own with a worker in it, which `call` gives its tasks. */
async function openTab(context) {
  const page = await context.newPage();
  page.on('pageerror', (error) => console.log(`        page: ${error.message}`));
  await page.goto(server.origin);
  return { page, call: await openWorker(page) };
}

async function ownStorage(engine) {
  const profile = freshProfile(`store-${engine}-${process.pid}`);
  let context = await openProfile(engine, profile);
  console.log(`\n${engine} ${context.browser()?.version() ?? ''}, its own storage`);
  try {
    let { page, call } = await openTab(context);
    check('keeps projects', await call('available'), 'yes');
    const id = await call('create', 'Lamp');
    check('a tab gets the right to write', await call('lock', id), 'writing');
    await call('open', id);
    const many = Array.from({ length: 40 }, (_, i) => ['write', `parts/deep/${i}.part.js`, `// ${i}\r\n`.repeat(200)]);
    check('storing goes on behind the engine', await call('change', [...many, ['write', 'fluidcad.json', '{}'], ['write', 'bom.js', '\uFEFFa'], ['folder', 'empty/inner']]), 'saving');
    const first = await call('flush');
    check(`42 files are stored (${first.ms} ms), counted as they are`, [first.status, await call('most') >= 40], ['saved', true]);
    await call('change', [['move', 'parts', 'pieces'], ['move', 'bom.js', 'Bom.js'], ['remove', 'pieces/deep/1.part.js'], ['write', 'pieces/deep/2.part.js', 'two']]);
    const second = await call('flush');
    const inMemory = await call('memory');
    check(`a folder renamed, a case changed, a file removed and one edited (${second.ms} ms)`, [second.status, Object.keys(inMemory).length], ['saved', 41]);
    check('the storage holds what the engine does', below(await call('storage'), `projects/${id}/`), inMemory);
    check('its size', await call('sizeOf', id), Object.values(inMemory).reduce((sum, value) => sum + Number(value.split(' ')[0]), 0));

    const archive = await call('pack');
    const unpacked = resolve(DIST, `unpacked-${engine}`);
    mkdirSync(unpacked);
    writeFileSync(`${unpacked}.fluidproj`, Buffer.from(archive, 'base64'));
    execFileSync('unzip', ['-q', `${unpacked}.fluidproj`, '-d', unpacked]);
    check('the project file unpacks elsewhere to the same', [onDisk(unpacked), existsSync(`${unpacked}/empty/inner`)], [inMemory, true]);

    const other = await openTab(context);
    check('a second tab is told to wait', await other.call('lock', id), 'waiting');
    check('a project in use is not deleted', await other.call('delete', id), 'ProjectInUseError');
    await call('change', [['write', 'last.js', 'last']]);
    check('the second tab takes over', await other.call('takeOver'), true);
    check('with what the first had left to store', Object.keys(await other.call('open', id)).includes('last.js'));
    check('and the first knows', await call('lockState'), 'yielded');

    const third = await openTab(context);
    await third.call('lock', id);
    void other.call('hang', 6_000).catch(() => {});
    check('a tab that does not answer loses it', await third.call('takeOver'), true);
    check('and knows once it is back', await eventually(() => other.call('lockState'), 'stolen', 15_000), 'stolen');
    await other.call('change', [['write', 'late.js', 'late']]);
    check('and stores nothing more', [(await other.call('state')).blocked, Object.keys(await third.call('storage')).some((path) => path.endsWith('late.js'))], ['stopped', false]);
    await page.close();
    ({ page, call } = await openTab(context));
    await call('lock', id);
    await third.page.close();
    check('a tab that closes leaves it to the next', await eventually(() => call('lockState'), 'writing'), 'writing');

    // Tabs that end at some moment of storing an imported project.
    const zipped = makeFolder(`import-${engine}`, { from: 'packages' });
    const wanted = onDisk(zipped);
    rmSync(`${zipped}.zip`, { force: true });
    execFileSync('zip', ['-q', '-r', `${zipped}.zip`, `import-${engine}`], { cwd: dirname(zipped) });
    const imported = await call('import', { name: 'Imported', archive: readFileSync(`${zipped}.zip`).toString('base64') });
    let endings = 0;
    for (const ms of [30, 200, 600]) {
      const tab = await openTab(context);
      await tab.call('open', imported);
      await wait(ms);
      endings += Number((await tab.call('state')).status !== 'saved');
      await tab.page.close();
    }
    const last = await openTab(context);
    check(`an import of ${Object.keys(wanted).length} files, ${endings} tabs ended while it was stored: all there at once`, await last.call('open', imported), wanted);
    const { status, ms } = await last.call('flush');
    check(`and stored in the end (${ms} ms)`, [status, below(await last.call('storage'), `projects/${imported}/`)], ['saved', wanted]);
    check('the archive is gone', await eventually(async () => Object.keys(await last.call('storage')).filter((path) => path.startsWith('unpacking')), []), []);

    await last.call('rename', { id: imported, name: 'Renamed' });
    await context.close();
    context = await openProfile(engine, profile);
    ({ page, call } = await openTab(context));
    check('all of it is there after a restart', [(await call('list')).map(({ name }) => name), await call('open', imported)], [['Renamed', 'Lamp'], wanted]);
    check('a project is deleted', [await call('delete', id), Object.keys(await call('storage')).some((path) => path.includes(id))], ['deleted', false]);

    if (engine === 'chromium') {
      const cdp = await context.newCDPSession(page);
      const { usage } = await cdp.send('Storage.getUsageAndQuota', { origin: server.origin });
      await cdp.send('Storage.overrideQuotaForOrigin', { origin: server.origin, quotaSize: usage + 100_000 });
      await call('change', [['write', 'large.step', 'x'.repeat(400_000)], ['write', 'small.js', 'small']]);
      const full = await eventually(async () => (await call('flush')).unsaved, [['large.step', 'quota']]);
      check('a full storage is told, and holds up no other file', full, [['large.step', 'quota']]);
      await cdp.send('Storage.overrideQuotaForOrigin', { origin: server.origin });
      check('what did not fit is stored once there is room', (await call('retry')).status, 'saved');
    }
  } finally {
    await context.close().catch(() => {});
    rmSync(profile, { recursive: true, force: true });
  }
}

async function pickedFolder() {
  const folder = makeFolder('picked', { git: true });
  const at = (path) => `${folder}/${path}`;
  const git = (...args) => gitIn(folder, ...args).trim().split('\n').filter((line) => line !== '');
  writeFileSync(at('crlf.js'), 'one\r\ntwo\r\n');
  writeFileSync(at('bom.js'), '\uFEFFconst a = "é";\n');
  writeFileSync(at('script.sh'), '#!/bin/sh\n'); chmodSync(at('script.sh'), 0o755);
  writeFileSync(at('read-only.js'), 'theirs\n'); chmodSync(at('read-only.js'), 0o444);
  mkdirSync(at('kit')); writeFileSync(at('kit/a.js'), 'a\n'); writeFileSync(at('kit/~hidden.js'), 'hidden\n'); symlinkSync('a.js', at('kit/link.js'));
  writeFileSync(at('no-time.js'), 'a\n'); utimesSync(at('no-time.js'), 0, 0);
  git('add', '-A'); git('commit', '-q', '-m', 'odd files');

  const profile = freshProfile(`store-folder-${process.pid}`);
  grantFolders(profile, server.origin, [folder]);
  let context = await openProfile('chromium', profile);
  console.log(`\nchromium ${context.browser()?.version() ?? ''}, a folder of the user's`);
  try {
    let { page, call } = await openTab(context);
    check('the folder is dropped on the page', await dropFolder(page, folder), 'directory');
    const id = await page.evaluate(() => globalThis.callWorker('remember', window.dropped));
    const seen = onDisk(folder);
    delete seen['kit/~hidden.js'];
    delete seen['kit/link.js'];
    check('it is read whole, but for what the browser hides', await call('openFolder', id), seen);
    check('the browser tells of changes', await call('watch'), true);
    for (const path of ['crlf.js', 'bom.js', 'parts/base.part.js', 'fluidcad.json']) {
      await call('rewrite', path);
    }
    check('files written again as they are make no difference in git', [(await call('flush')).status, git('status', '--porcelain')], ['saved', []]);

    await call('change', [
      ['write', 'crlf.js', 'one\r\n2\r\n'], ['move', 'parts/lid.part.js', 'parts/cover.part.js'], ['move', 'parts/knob.part.js', 'parts/Knob.part.js'],
      ['move', 'assemblies', 'groups'], ['remove', 'parts/pin.part.js'], ['write', 'new/deep/a.js', 'a\n'], ['write', 'script.sh', '#!/bin/bash\n'], ['write', 'no-time.js', 'b\n'],
    ]);
    const { status, ms } = await call('flush');
    git('add', '-A');
    check(`edits, renames and a removal are in git what they are (${ms} ms)`, [status, isSorted(git('status', '--porcelain'))], ['saved', isSorted([
      'M  crlf.js', 'M  no-time.js', 'M  script.sh', 'A  new/deep/a.js', 'D  parts/pin.part.js', 'R  assemblies/box.assembly.js -> groups/box.assembly.js',
      'R  parts/lid.part.js -> parts/cover.part.js', 'R  parts/knob.part.js -> parts/Knob.part.js',
    ])]);
    check('and no line but those edited', git('diff', '--cached', '--numstat', '--', 'crlf.js', 'script.sh'), ['1\t1\tcrlf.js', '1\t1\tscript.sh']);
    git('commit', '-q', '-m', 'from the browser');
    await call('change', [['move', 'kit', 'tools']]);
    await call('flush');
    check('a renamed folder leaves what the browser hides, and says so', [readFileSync(at('kit/~hidden.js'), 'utf8'), existsSync(at('kit/a.js')), readFileSync(at('tools/a.js'), 'utf8'), await call('kept')], ['hidden\n', false, 'a\n', ['kit']]);
    await wait(400);
    check('none of it is taken for another program\'s', (await call('events')).filter((event) => event.startsWith('outside')), []);

    const outside = async () => isSorted((await call('events')).filter((event) => event.startsWith('outside')).map((event) => event.slice(8)));
    /** What the page was told since the last time, once it is all of `wanted`. */
    const hears = async (wanted) => { const all = []; return eventually(async () => { all.push(...await outside()); return isSorted(new Set(all)); }, isSorted(wanted)); };
    writeFileSync(at('crlf.js'), 'by hand\n');
    writeFileSync(at('bom.js~'), 'saved by rename\n'); renameSync(at('bom.js~'), at('bom.js'));
    rmSync(at('new'), { recursive: true });
    mkdirSync(at('more/deep'), { recursive: true }); writeFileSync(at('more/deep/b.js'), 'b\n');
    let wanted = ['file-changed crlf.js', 'file-changed bom.js', 'file-removed new/deep/a.js', 'file-added more/deep/b.js'];
    check('what another program does is told', await hears(wanted), isSorted(wanted));
    check('and is what the engine reads', [await call('read', 'crlf.js'), await call('read', 'bom.js'), await call('read', 'new/deep/a.js')], ['by hand\n', 'saved by rename\n', null]);
    git('checkout', '-q', '--', 'crlf.js', 'bom.js', 'new');
    wanted = ['file-changed crlf.js', 'file-changed bom.js', 'file-added new/deep/a.js'];
    check('a git checkout is told', await hears(wanted), isSorted(wanted));

    await call('unwatch');
    writeFileSync(at('crlf.js'), 'theirs\n');
    await call('change', [['write', 'crlf.js', 'ours\n'], ['write', 'bom.js', 'fine\n'], ['write', 'read-only.js', 'ours\n']]);
    check('an edit on both sides is a conflict, and a locked file is one the store cannot write', (await call('flush')).unsaved, [['crlf.js', 'conflict', 'ours\n', 'theirs\n'], ['read-only.js', 'locked']]);
    check('which leave the disk as it was, and stop no other', ['crlf.js', 'bom.js', 'read-only.js'].map((path) => readFileSync(at(path), 'utf8')), ['theirs\n', 'fine\n', 'theirs\n']);
    chmodSync(at('read-only.js'), 0o644);
    check('settled as the user chooses', [(await call('resolve', { path: 'crlf.js', keep: 'ours' })).status, readFileSync(at('crlf.js'), 'utf8'), readFileSync(at('read-only.js'), 'utf8')], ['saved', 'ours\n', 'ours\n']);

    await call('watch');
    await call('events');
    renameSync(folder, `${folder}-away`);
    await call('change', [['write', 'crlf.js', 'while away\n']]);
    check('a folder that is moved away is told', (await call('flush')).blocked, 'folder-gone');
    renameSync(`${folder}-away`, folder);
    check('and once it is back, all is stored', [(await call('retry')).status, readFileSync(at('crlf.js'), 'utf8')], ['saved', 'while away\n']);
    writeFileSync(at('bom.js'), 'after\n');
    await call('reconcile');
    check('and changes are found again on focus', [await call('read', 'bom.js'), (await outside())], ['after\n', ['file-changed bom.js']]);

    // The browser is killed while it writes: every process that names the throwaway profile.
    git('add', '-A'); git('commit', '-q', '-m', 'before the crash');
    const before = onDisk(folder);
    await call('change', Array.from({ length: 200 }, (_, i) => ['write', `crash/${i}.js`, `${i}\n`.repeat(2_000)]));
    await call('change', [['write', 'crlf.js', 'edited\n'.repeat(1_000)], ['move', 'groups', 'sets']]);
    await wait(60);
    for (const pid of execFileSync('pgrep', ['-f', `user-data-dir=${profile}`], { encoding: 'utf8' }).trim().split('\n').map(Number)) {
      try { process.kill(pid, 'SIGKILL'); } catch { /* gone with its parent */ }
    }
    await context.close().catch(() => {});
    await wait(300);
    const after = onDisk(folder);
    const whole = Array.from({ length: 200 }, (_, i) => after[`crash/${i}.js`]).map((value, i) => value === undefined || value.startsWith('0 ') || value === digest(Buffer.from(`${i}\n`.repeat(2_000))));
    const stored = Object.keys(after).filter((path) => path.startsWith('crash/') && !path.endsWith('.crswap')).length;
    check(`a browser killed as it wrote (${stored} of 200 files begun) leaves each whole, empty or not there`, whole.every(Boolean));
    check('an edited file old or new', [before['crlf.js'], digest(Buffer.from('edited\n'.repeat(1_000)))].includes(after['crlf.js']));
    check('a renamed one under a name it had', [after['groups/box.assembly.js'], after['sets/box.assembly.js']].includes(before['groups/box.assembly.js']));
    writeFileSync(at('bom.js.crswap'), 'half'); // One for certain, whatever the kill left.
    const left = listFiles(folder).filter((path) => path.endsWith('.crswap'));
    // Chromium takes the time 0 for none.
    const longAgo = new Date(Date.now() - 3_600_000);
    left.forEach((path) => utimesSync(at(path), longAgo, longAgo));

    context = await openProfile('chromium', profile);
    ({ page, call } = await openTab(context));
    check('the folder is remembered with its permission', await call('folders'), [{ id, name: 'picked', permission: 'granted' }]);
    const reopened = await call('openFolder', id);
    check(`and opens without the ${left.length} swap file(s), which are swept`, [Object.keys(reopened).filter((path) => path.endsWith('.crswap')), listFiles(folder).filter((path) => path.endsWith('.crswap'))], [[], []]);
    await call('close');
  } finally {
    await context.close().catch(() => {});
    rmSync(profile, { recursive: true, force: true });
  }

  // Without "Allow on every visit", the grant ends with the visit.
  const asked = freshProfile(`store-asked-${process.pid}`);
  context = await openProfile('chromium', asked);
  try {
    const { page } = await openTab(context);
    await dropFolder(page, folder);
    const id = await page.evaluate(() => globalThis.callWorker('remember', window.dropped));
    await context.close();
    context = await openProfile('chromium', asked);
    const { call } = await openTab(context);
    check('a folder whose grant has ended says so', [(await call('folders'))[0].permission, await call('openFolder', id).then(() => 'opened', (error) => /NotAllowedError/.test(error.message))], ['prompt', true]);
  } finally {
    await context.close().catch(() => {});
    rmSync(asked, { recursive: true, force: true });
  }
}

const only = process.argv.slice(2);
try {
  if (only.length === 0 || only.includes('storage')) {
    for (const engine of engines) {
      await ownStorage(engine);
    }
  }
  if ((only.length === 0 || only.includes('folder')) && engines.includes('chromium')) {
    await pickedFolder();
  }
} finally {
  await server.close();
}
process.exit(isWrong ? 1 : 0);
