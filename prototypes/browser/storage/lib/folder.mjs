// Question 4: a real folder in Chromium, with Node standing in for everything
// else on the computer that touches the same files.
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { fixture, listFiles } from './fixtures.mjs';
import { DIST } from './paths.mjs';
import { dropFolder, openProfile, openRealFolder } from './profiles.mjs';
import { load, report } from './results.mjs';
import { serveSite } from './server.mjs';

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A generated project in a folder of its own, optionally a git repository with one commit. */
export function makeFolder(name, { from = 'small', git = false } = {}) {
  const folder = `${DIST}/folders/${name}`;
  rmSync(folder, { recursive: true, force: true });
  cpSync(fixture(from), folder, { recursive: true });
  if (git) {
    gitIn(folder, 'init', '-q', '-b', 'main');
    gitIn(folder, 'add', '-A');
    gitIn(folder, 'commit', '-q', '-m', 'start');
  }
  return folder;
}

/** The user's git configuration stays out of the scratch repositories. */
export function gitIn(folder, ...args) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
  return execFileSync('git', args, { cwd: folder, env, encoding: 'utf8' });
}

const swapFiles = (folder) => listFiles(folder).filter((path) => path.endsWith('.crswap'));

export async function folderTimes() {
  const server = await serveSite();
  const results = {};
  for (const name of ['small', 'packages', 'asset']) {
    const folder = makeFolder(`times-${name}`, { from: name });
    const { context, page, permission } = await openRealFolder(server, folder);
    const before = load();
    results[name] = { permission, load: before, ...(await page.evaluate(() => P.measureStore(P.live.store))) };
    results[name].leftover = swapFiles(folder);
    await context.close();
  }
  await server.close();
  report('folder-times', results);
}

const describeFile = (path) => {
  const stat = lstatSync(path);
  return { mode: (stat.mode & 0o7777).toString(8), inode: stat.ino, links: stat.nlink, symlink: stat.isSymbolicLink() };
};

export async function folderWrites() {
  const server = await serveSite();
  const folder = makeFolder('writes', { git: true });
  const at = (path) => `${folder}/${path}`;
  writeFileSync(at('script.sh'), '#!/bin/sh\n'); chmodSync(at('script.sh'), 0o755);
  writeFileSync(at('private.txt'), 'a\n'); chmodSync(at('private.txt'), 0o600);
  writeFileSync(at('read-only.txt'), 'a\n'); chmodSync(at('read-only.txt'), 0o444);
  writeFileSync(at('crlf.js'), 'one\r\ntwo\r\n');
  writeFileSync(at('bom.js'), '\uFEFFconst a = "é";\n');
  writeFileSync(at('hard-a.txt'), 'a\n'); linkSync(at('hard-a.txt'), at('hard-b.txt'));
  mkdirSync(`${folder}-outside`, { recursive: true }); writeFileSync(`${folder}-outside/target.txt`, 'outside\n');
  symlinkSync(`${folder}-outside/target.txt`, at('link.txt'));
  symlinkSync(`${folder}-outside`, at('linked-directory'));
  const odd = ['.env.local', 'shortcut.lnk', 'site.url', 'desktop.ini', 'with:colon.txt', 'back\\slash.txt', 'trailing.', 'trailing ', '~tilde.txt', 'ünïcode.js', 'run.exe', 'part.SCF'];
  for (const name of odd) { writeFileSync(at(name), 'x\n'); }
  gitIn(folder, 'add', '-A'); gitIn(folder, 'commit', '-q', '-m', 'odd files');

  const { context, page, permission } = await openRealFolder(server, folder);
  const results = { permission, load: load() };

  results.listing = await page.evaluate(async (names) => {
    const { files, directories, unreadable } = await P.live.store.snapshot();
    const readable = {}; const writable = {};
    for (const name of [...names, 'link.txt', 'linked-directory/target.txt', 'read-only.txt']) {
      readable[name] = files.has(name) ? 'listed' : 'not listed';
      try {
        const handle = name.includes('/') ? null : await window.dropped.getFileHandle(name);
        writable[name] = handle ? 'opens by name' : 'not tried';
        if (handle) { const stream = await handle.createWritable(); await stream.abort(); writable[name] += ', writable'; }
      } catch (error) { writable[name] = `${writable[name] ?? ''} ${error.name}: ${error.message}`; }
    }
    return { readable, writable, directories: [...directories], unreadable: Object.fromEntries(unreadable) };
  }, odd);

  const subjects = ['script.sh', 'private.txt', 'hard-a.txt'];
  const before = Object.fromEntries(subjects.map((path) => [path, describeFile(at(path))]));
  await page.evaluate(async (paths) => { for (const path of paths) { await P.live.store.write(path, 'changed\n'); } }, subjects);
  results.metadata = Object.fromEntries(subjects.map((path) => [path, { before: before[path], after: describeFile(at(path)) }]));
  results.hardLinkTwin = readFileSync(at('hard-b.txt'), 'utf8');
  results.newFileMode = await page.evaluate(() => P.live.store.write('brand-new.js', 'x')).then(() => describeFile(at('brand-new.js')).mode);
  gitIn(folder, 'checkout', '-q', '--', '.');

  results.bytes = await page.evaluate(async () => {
    const same = {};
    for (const path of ['crlf.js', 'bom.js']) {
      const file = await P.live.store.read(path);
      await P.live.store.write(path, file.bytes, { expected: file });
      const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(file.bytes);
      await P.live.store.write(path, text); // As the editor would: decoded and encoded again.
      same[path] = P.sameStamp({ size: file.size, mtime: 0 }, { size: (await P.live.store.stat(path)).size, mtime: 0 });
    }
    return same;
  });
  results.gitAfterRewritingSameBytes = gitIn(folder, 'status', '--porcelain') || 'clean';
  await page.evaluate(async () => {
    const file = await P.live.store.read('parts/base.part.js');
    await P.live.store.write('parts/base.part.js', new TextDecoder().decode(file.bytes).replace('extrude(', 'extrude(1'), { expected: file });
    await P.live.store.rename('parts/lid.part.js', 'parts/cover.part.js');
    await P.live.store.rename('parts/knob.part.js', 'parts/Knob.part.js');
    await P.live.store.rename('assemblies', 'groups');
  });
  gitIn(folder, 'add', '-A');
  results.gitAfterEditAndRenames = gitIn(folder, 'status', '--porcelain').trim().split('\n');
  results.gitNumstat = gitIn(folder, 'diff', '--cached', '--numstat', '-M').trim().split('\n').slice(0, 6);

  // A directory holding entries the browser does not list: the native recursive removal against the store's rename.
  const hidden = (name) => { mkdirSync(at(name), { recursive: true }); writeFileSync(at(`${name}/seen.js`), 'x'); writeFileSync(at(`${name}/~unseen.js`), 'x'); symlinkSync('seen.js', at(`${name}/link.js`)); };
  const below = (name) => (existsSync(at(name)) ? readdirSync(at(name)).sort() : 'gone');
  hidden('removed'); hidden('renamed');
  results.hiddenEntries = {
    removeRecursive: await page.evaluate(() => window.dropped.removeEntry('removed', { recursive: true }).then(() => 'succeeded', String)),
    leftOfRemoved: below('removed'),
    rename: await page.evaluate(() => P.live.store.rename('renamed', 'moved').then(() => 'succeeded', String)),
    leftOfSource: below('renamed'), target: below('moved'),
  };

  // What the disk shows while a write is under way, and what a reload, an abort and a crash leave behind.
  const openWrite = (path) => page.evaluate(async (name) => {
    const handle = await window.dropped.getFileHandle(name, { create: true });
    window.stream = await handle.createWritable();
    await window.stream.write('half');
  }, path);
  await openWrite('fresh.js');
  results.duringWriteOfNewFile = { swap: swapFiles(folder), target: `${statSync(at('fresh.js')).size} bytes`, git: gitIn(folder, 'status', '--porcelain', '-uall').trim().split('\n').filter((line) => line.includes('fresh')) };
  await page.evaluate(() => window.stream.abort());
  results.afterAbort = { swap: swapFiles(folder), target: existsSync(at('fresh.js')) ? `${statSync(at('fresh.js')).size} bytes` : 'absent' };
  await openWrite('script.sh');
  results.duringWriteOfExisting = { swap: swapFiles(folder), target: readFileSync(at('script.sh'), 'utf8') };
  await page.reload();
  await wait(500);
  results.afterReload = { swap: swapFiles(folder), target: readFileSync(at('script.sh'), 'utf8') };
  const again = await dropFolder(page, folder);
  results.dropAfterReload = again;
  await openWrite('script.sh');
  await context.browser()?.close().catch(() => {});
  await context.close().catch(() => {});
  await wait(300);
  results.afterClosingTheBrowser = { swap: swapFiles(folder), target: readFileSync(at('script.sh'), 'utf8') };
  await server.close();
  report('folder-writes', results);
}

export async function folderCrash() {
  const server = await serveSite();
  const folder = makeFolder('crash');
  const { context, page, profile } = await openRealFolder(server, folder);
  await page.evaluate(async () => {
    window.stream = await (await window.dropped.getFileHandle('init.js')).createWritable();
    await window.stream.write('half');
  });
  const during = swapFiles(folder);
  // Every process of this browser, and only this one: they all name the throwaway profile or descend from one that does.
  const pids = execFileSync('pgrep', ['-f', `user-data-dir=${profile}`], { encoding: 'utf8' }).trim().split('\n').map(Number);
  for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
  await context.close().catch(() => {});
  await wait(300);
  const afterKill = swapFiles(folder);
  const second = await openRealFolder(server, folder);
  const next = await second.page.evaluate(async () => {
    const { files } = await P.live.store.snapshot();
    await P.live.store.write('init.js', 'after the crash\n');
    const raw = [];
    for await (const name of window.dropped.keys()) { raw.push(name); }
    const removeSwap = await window.dropped.removeEntry('init.js.crswap').then(() => 'removed', (error) => `${error.name}: ${error.message}`);
    return { snapshot: [...files.keys()].filter((path) => path.includes('init')), rawListing: raw.filter((name) => name.includes('init')), removeSwap };
  });
  const results = { during, afterKill, target: readFileSync(`${folder}/init.js`, 'utf8'), snapshotAfterwards: next, afterNextWrite: swapFiles(folder) };
  await second.context.close();
  await server.close();
  report('folder-crash', results);
}

export async function folderConflicts() {
  const server = await serveSite();
  const folder = makeFolder('conflicts');
  const model = `${folder}/parts/base.part.js`;
  const { context, page } = await openRealFolder(server, folder);
  const results = { load: load() };
  /** Page reads, Node edits, page writes with the stamp it read. */
  const attempt = async (edit) => {
    writeFileSync(model, 'aaaa\n');
    await wait(20);
    await page.evaluate(async () => { window.seen = await P.live.store.read('parts/base.part.js'); });
    await edit();
    const outcome = await page.evaluate(() => P.live.store.write('parts/base.part.js', 'page\n', { expected: window.seen }).then(() => 'wrote over it', (error) => error.name));
    return { outcome, onDisk: readFileSync(model, 'utf8').trim() };
  };
  results.noExternalEdit = await attempt(() => {});
  results.differentSize = await attempt(() => writeFileSync(model, 'external\n'));
  results.sameSize = await attempt(() => writeFileSync(model, 'bbbb\n'));
  results.replacedByRename = await attempt(() => { writeFileSync(`${model}~`, 'bbbb\n'); renameSync(`${model}~`, model); });
  results.deleted = await attempt(() => { rmSync(model); writeFileSync(model + '.gone', ''); }).catch((error) => ({ outcome: 'ProjectConflictError, file stays deleted', note: error.code }));
  results.sameSizeAndTimeKept = await attempt(() => { const { atime, mtime } = statSync(model); writeFileSync(model, 'bbbb\n'); utimesSync(model, atime, mtime); });

  // The gap the check cannot close: an edit after the check and before the page's stream closes.
  writeFileSync(model, 'aaaa\n');
  await page.evaluate(async () => { window.stream = await (await (await window.dropped.getDirectoryHandle('parts')).getFileHandle('base.part.js')).createWritable(); await window.stream.write('page\n'); });
  writeFileSync(model, 'external, during the page\'s write\n');
  results.editWhileStreamIsOpen = { close: await page.evaluate(() => window.stream.close().then(() => 'closed without complaint', String)), onDisk: readFileSync(model, 'utf8').trim() };
  results.windowMs = await page.evaluate(() => {
    const model = P.model(1);
    return P.time(50, async () => { const stamp = await P.live.store.stat('init.js'); await P.live.store.write('init.js', model, { expected: stamp }); });
  });

  // Reading a file that is replaced between `getFile` and the read.
  const stale = async (edit) => {
    writeFileSync(model, 'aaaa\n');
    await page.evaluate(async () => { window.file = await (await (await window.dropped.getDirectoryHandle('parts')).getFileHandle('base.part.js')).getFile(); });
    await wait(20);
    edit();
    return page.evaluate(() => window.file.text().catch((error) => `${error.name}: ${error.message}`));
  };
  results.staleFileObject = { overwritten: await stale(() => writeFileSync(model, 'bbbb\n')), untouched: await stale(() => {}) };

  // Resolution: what `lastModified` makes of a time with nanoseconds, and how far apart two edits must be.
  writeFileSync(model, 'time\n');
  execFileSync('touch', ['-d', '2026-01-02 03:04:05.678912345 UTC', model]);
  results.mtime = { disk: statSync(model, { bigint: true }).mtimeNs.toString(), page: (await page.evaluate(() => P.live.store.stat('parts/base.part.js'))).mtime };
  results.sameMillisecond = 0;
  for (let i = 0; i < 200; i++) {
    writeFileSync(model, 'aaaa\n'); const first = Math.floor(statSync(model).mtimeMs);
    writeFileSync(model, 'bbbb\n'); if (Math.floor(statSync(model).mtimeMs) === first) { results.sameMillisecond++; }
  }
  await context.close();
  await server.close();
  report('folder-conflicts', results);
}

/** Handles in IndexedDB, with and without the remembered grant, and the folders Chromium refuses. */
export async function folderGrants() {
  const server = await serveSite();
  const folder = makeFolder('grants');
  const results = {};
  const restore = (page) => page.evaluate(async () => {
    const handle = await P.idbGet('project');
    const permission = await handle.queryPermission({ mode: 'readwrite' });
    const read = await handle.queryPermission({ mode: 'read' });
    const listed = await handle.keys().next().then(({ value }) => `lists "${value}"`, (error) => error.name);
    const askedWithoutClick = permission === 'granted' ? 'not needed' : await Promise.race([
      handle.requestPermission({ mode: 'readwrite' }).catch((error) => `${error.name}: ${error.message}`),
      new Promise((resolve) => setTimeout(resolve, 2000, 'a prompt is showing')),
    ]);
    return { read, readwrite: permission, listed, askedWithoutClick };
  });
  for (const remembered of [true, false]) {
    const first = await openRealFolder(server, folder, { granted: remembered ? [folder] : [] });
    const entry = { onDrop: first.permission };
    await first.page.evaluate(() => P.idbPut('project', window.dropped));
    await first.page.reload();
    entry.afterReload = await restore(first.page);
    await first.context.close();
    const context = await openProfile('chromium', first.profile);
    const page = context.pages()[0];
    await page.goto(server.origin);
    entry.afterRestart = await restore(page);
    await context.close();
    results[remembered ? 'rememberedGrant' : 'noGrant'] = entry;
  }

  // Chromium looks these folders up from HOME, so a made-up home shows the rule without touching the real one.
  const home = `${DIST}/fake-home`;
  rmSync(home, { recursive: true, force: true });
  const folders = ['', 'Documents', 'Documents/project', 'Desktop', 'Downloads', 'Downloads/project', '.config', '.ssh', 'projects'];
  for (const path of folders) { mkdirSync(`${home}/${path}`, { recursive: true }); }
  writeFileSync(`${home}/.config/user-dirs.dirs`, 'XDG_DESKTOP_DIR="$HOME/Desktop"\nXDG_DOCUMENTS_DIR="$HOME/Documents"\nXDG_DOWNLOAD_DIR="$HOME/Downloads"\n');
  results.blockedFolders = {};
  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: `${home}/.config` };
  const { context, page } = await openRealFolder(server, `${home}/projects`, { granted: [], env });
  for (const path of folders) {
    await page.reload();
    results.blockedFolders[path || 'home itself'] = await dropFolder(page, `${home}/${path}`.replace(/\/$/, ''));
  }
  await context.close();
  await server.close();
  report('folder-grants', results);
}
