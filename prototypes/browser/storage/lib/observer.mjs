// Question 5: what `FileSystemObserver` says when something else, or the page
// itself, changes the folder, and whether the watcher ends up right.
import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { listFiles } from './fixtures.mjs';
import { gitIn, makeFolder, wait } from './folder.mjs';
import { DIST } from './paths.mjs';
import { openRealFolder } from './profiles.mjs';
import { load, report } from './results.mjs';
import { serveSite } from './server.mjs';

const startRecorder = (page) => page.evaluate(() => { window.recorder = new P.Recorder(); return window.recorder.start(window.dropped); });
const takeRecords = (page) => page.evaluate(() => window.recorder.take());

/** `modified parts/a.js (file)`, with repeats counted. */
function condense(records, limit = 14) {
  const lines = [];
  for (const record of records) {
    const line = `${record.type} ${record.from !== undefined ? `${record.from} -> ` : ''}${record.path || '(root)'} (${record.kind ?? 'no handle'})`;
    if (lines.at(-1)?.line === line) { lines.at(-1).count++; } else { lines.push({ line, count: 1 }); }
  }
  const text = lines.map(({ line, count }) => (count > 1 ? `${line} x${count}` : line));
  return text.length > limit ? [...text.slice(0, limit), `... ${text.length - limit} more`] : text;
}

const countTypes = (records) => records.reduce((counts, { type }) => ({ ...counts, [type]: (counts[type] ?? 0) + 1 }), {});

export async function observerRecords() {
  const server = await serveSite();
  const folder = makeFolder('observer', { git: true });
  const at = (path) => `${folder}/${path}`;
  const model = at('parts/base.part.js');
  const { context, page } = await openRealFolder(server, folder);
  const results = { load: load(), observe: await startRecorder(page) };
  const scenario = async (name, act, ms = 600) => {
    await takeRecords(page);
    const start = Date.now();
    await act();
    await wait(ms);
    const records = await takeRecords(page);
    results[name] = { firstAfterMs: records.length ? records[0].at - start : null, batches: new Set(records.map(({ batch }) => batch)).size, records: condense(records) };
  };
  await scenario('in-place write', () => writeFileSync(model, 'a\n'));
  await scenario('append', () => appendFileSync(model, 'b\n'));
  await scenario('write temp, rename over', () => { writeFileSync(at('parts/.base.tmp'), 'c\n'); renameSync(at('parts/.base.tmp'), model); });
  await scenario('temp outside the folder, rename over', () => { writeFileSync(`${folder}.tmp`, 'c2\n'); renameSync(`${folder}.tmp`, model); });
  await scenario('vim: move aside, write new, delete old', () => { renameSync(model, `${model}~`); writeFileSync(model, 'd\n'); rmSync(`${model}~`); });
  await scenario('create', () => writeFileSync(at('parts/new.part.js'), 'x'));
  await scenario('delete', () => rmSync(at('parts/new.part.js')));
  await scenario('chmod only', () => chmodSync(model, 0o755));
  await scenario('read only', () => readFileSync(model));
  await scenario('rename a directory', () => renameSync(at('parts'), at('pieces')));
  await scenario('write inside the renamed directory', () => writeFileSync(at('pieces/base.part.js'), 'e\n'));
  await scenario('nested directories and a file at once', () => { mkdirSync(at('deep/er/still'), { recursive: true }); writeFileSync(at('deep/er/still/a.js'), 'x'); writeFileSync(at('deep/b.js'), 'x'); });
  await scenario('write there afterwards', () => writeFileSync(at('deep/er/still/a.js'), 'yy'));
  await scenario('move a directory out of the folder', () => renameSync(at('deep'), `${folder}-deep`));
  await scenario('move a directory into the folder', () => renameSync(`${folder}-deep`, at('deep')));
  await scenario('delete a directory', () => rmSync(at('deep'), { recursive: true }));
  await scenario('git add and commit', () => { gitIn(folder, 'add', '-A'); gitIn(folder, 'commit', '-q', '-m', 'more'); });
  await scenario("page's own write", () => page.evaluate(() => P.live.store.write('init.js', 'page\n')));
  await scenario("page's own new file", () => page.evaluate(() => P.live.store.write('made.js', 'page\n')));
  await scenario("page's own rename", () => page.evaluate(() => P.live.store.rename('made.js', 'moved.js')));
  await scenario("page's own delete", () => page.evaluate(() => P.live.store.remove('moved.js')));
  const latencies = [];
  for (let i = 0; i < 40; i++) {
    const start = Date.now();
    writeFileSync(at('init.js'), `${i}\n`);
    await wait(120);
    const [first] = await takeRecords(page);
    if (first) { latencies.push(first.at - start); }
  }
  latencies.sort((a, b) => a - b);
  results.latencyMs = { n: latencies.length, median: latencies[Math.floor(latencies.length / 2)], p95: latencies[Math.floor(latencies.length * 0.95)] };
  await scenario('the folder itself renamed', () => renameSync(folder, `${folder}-elsewhere`));
  await scenario('a write after that', () => writeFileSync(`${folder}-elsewhere/init.js`, 'z'));
  await scenario('the folder back in place, and a write', () => { rmSync(folder, { recursive: true, force: true }); renameSync(`${folder}-elsewhere`, folder); writeFileSync(at('init.js'), 'zz'); });
  await context.close();
  await server.close();
  report('observer-records', results);
}

/** The watcher against the disk: after every scenario both must agree on every file. */
export async function watcherConvergence() {
  const server = await serveSite();
  const folder = makeFolder('watcher', { from: 'packages', git: true });
  const at = (path) => `${folder}/${path}`;
  gitIn(folder, 'checkout', '-q', '-b', 'other');
  const sources = listFiles(folder).filter((path) => path.endsWith('.part.js'));
  for (const path of sources.slice(0, 150)) { appendFileSync(at(path), '// other\n'); }
  rmSync(at('packages/@vendor0/kit-0'), { recursive: true });
  for (let i = 0; i < 40; i++) { mkdirSync(at(`extra/${i}`), { recursive: true }); writeFileSync(at(`extra/${i}/file.js`), 'x'); }
  gitIn(folder, 'add', '-A'); gitIn(folder, 'commit', '-q', '-m', 'other'); gitIn(folder, 'checkout', '-q', 'main');

  const { context, page } = await openRealFolder(server, folder);
  const results = { load: load(), files: sources.length };
  results.started = await page.evaluate(async () => {
    await P.live.store.snapshot();
    P.live.watcher = new P.ProjectWatcher(P.live.store, { onChange: (changes) => P.live.changes.push(...changes.map((change) => ({ ...change, at: Date.now() }))) });
    return P.live.watcher.start();
  });
  const scenario = async (name, act, ms = 1200) => {
    await page.evaluate(() => { P.live.changes.length = 0; P.live.watcher.reconciles = 0; P.live.watcher.lastReconcile = null; });
    const start = Date.now();
    await act();
    const took = Date.now() - start;
    await wait(ms);
    const state = await page.evaluate(() => ({ seen: [...P.live.store.seen], changes: P.live.changes, reconciles: P.live.watcher.reconciles, reason: P.live.watcher.lastReconcile }));
    const seen = new Map(state.seen);
    const disk = listFiles(folder).filter((path) => !/(^|\/)(\.git|node_modules)\//.test(path) && !path.endsWith('.crswap'));
    const wrong = disk.filter((path) => { const { size, mtimeMs } = statSync(at(path)); const known = seen.get(path); return !known || known.size !== size || known.mtime !== Math.floor(mtimeMs); });
    wrong.push(...[...seen.keys()].filter((path) => !disk.includes(path)));
    results[name] = {
      took, reported: state.changes.reduce((counts, { kind }) => ({ ...counts, [kind]: (counts[kind] ?? 0) + 1 }), {}),
      lastReportAfterMs: state.changes.length ? state.changes.at(-1).at - start : null, fullPasses: state.reconciles, reason: state.reason, stillWrong: wrong.length ? wrong.slice(0, 5) : 'nothing',
    };
  };
  await scenario('one save', () => writeFileSync(at('init.js'), 'external\n'));
  await scenario("20 page writes", () => page.evaluate(() => Promise.all(Array.from({ length: 20 }, (_, i) => P.live.store.write(`mine/${i}.js`, `page ${i}`)))));
  await scenario("page rename of a directory", () => page.evaluate(() => P.live.store.rename('mine', 'ours')));
  await scenario('git checkout other', () => gitIn(folder, 'checkout', '-q', 'other'));
  await scenario('git checkout main', () => gitIn(folder, 'checkout', '-q', 'main'));
  await scenario('directory rename', () => renameSync(at('packages/@vendor1'), at('packages/@renamed')));
  await scenario('directory delete', () => rmSync(at('packages/@renamed'), { recursive: true }));
  await scenario('3000 files into node_modules', () => { for (let d = 0; d < 300; d++) { mkdirSync(at(`node_modules/p${d}`), { recursive: true }); for (let i = 0; i < 10; i++) { writeFileSync(at(`node_modules/p${d}/${i}.js`), 'x'); } } }, 2500);
  await scenario('one save after that', () => writeFileSync(at('init.js'), 'again\n'));
  await context.close();
  await server.close();
  report('watcher', results);
}

/** Watches held by the browser that owns `profile`, from the kernel's own list. */
function inotifyWatches(profile) {
  const pids = execFileSync('pgrep', ['-f', `user-data-dir=${profile}`], { encoding: 'utf8' }).trim().split('\n');
  let watches = 0;
  for (const pid of pids) {
    try {
      for (const fd of readdirSync(`/proc/${pid}/fd`)) {
        if (readlinkSync(`/proc/${pid}/fd/${fd}`) === 'anon_inode:inotify') {
          watches += readFileSync(`/proc/${pid}/fdinfo/${fd}`, 'utf8').split('\n').filter((line) => line.startsWith('inotify')).length;
        }
      }
    } catch { /* the process or descriptor went away */ }
  }
  return watches;
}

function largeTree(name, directories, filesEach) {
  const folder = makeFolder(name);
  for (let d = 0; d < directories; d++) {
    const directory = `${folder}/tree/${d % 40}/${d}`;
    mkdirSync(directory, { recursive: true });
    for (let i = 0; i < filesEach; i++) { writeFileSync(`${directory}/${i}.js`, 'x'); }
  }
  return folder;
}

export async function observerScale() {
  const server = await serveSite();
  const results = {};
  for (const [label, directories, filesEach] of [['1000 directories, 5000 files', 1000, 5], ['8000 directories, 8000 files', 8000, 1]]) {
    const folder = largeTree('large', directories, filesEach);
    const { context, page, profile } = await openRealFolder(server, folder);
    const before = inotifyWatches(profile);
    const entry = { load: load(), observe: await startRecorder(page), watches: inotifyWatches(profile) - before };
    entry.list = await page.evaluate(() => P.time(2, () => P.live.store.list()));
    entry.snapshot = await page.evaluate(() => P.time(1, () => P.live.store.snapshot()));
    const start = Date.now();
    writeFileSync(`${folder}/tree/0/0/0.js`, 'changed');
    await wait(1500);
    const records = await takeRecords(page);
    entry.oneWrite = { afterMs: records[0] ? records[0].at - start : null, records: condense(records) };
    // More events in one go than the kernel queues for a watcher (16384 here).
    execFileSync('sh', ['-c', 'for r in 1 2 3 4 5 6 7 8; do find "$0/tree" -name "*.js" -exec touch {} +; done', folder]);
    await wait(4000);
    const flood = await takeRecords(page);
    entry.flood = { touches: 8 * directories * filesEach, records: flood.length, types: countTypes(flood), first: condense(flood, 3) };
    writeFileSync(`${folder}/init.js`, 'after the flood');
    await wait(800);
    entry.oneWriteAfterFlood = condense(await takeRecords(page), 4);
    await context.close();
    results[label] = entry;
  }
  await server.close();
  rmSync(`${DIST}/folders/large`, { recursive: true, force: true });
  report('observer-scale', results);
}

/** The per-user watch limit, lowered inside a user namespace that only this browser lives in. The system's limit is untouched. */
export async function observerLimit() {
  const server = await serveSite();
  const { chromium } = await import('playwright');
  const wrapper = `${DIST}/chrome-with-few-watches.sh`;
  writeFileSync(wrapper, `#!/bin/sh\nexec unshare --user --map-current-user --keep-caps sh -c 'echo 300 > /proc/sys/user/max_inotify_watches; exec "$0" "$@"' ${chromium.executablePath()} "$@"\n`);
  chmodSync(wrapper, 0o755);
  const folder = largeTree('limited', 1000, 1);
  const { context, page, profile } = await openRealFolder(server, folder, { channel: undefined, executablePath: wrapper });
  const results = { observe: await startRecorder(page), watches: inotifyWatches(profile) };
  const written = [];
  for (const d of [0, 1, 500, 999]) { writeFileSync(`${folder}/tree/${d % 40}/${d}/0.js`, 'changed'); written.push(`tree/${d % 40}/${d}/0.js`); }
  writeFileSync(`${folder}/init.js`, 'changed');
  await wait(1000);
  results.wrote = [...written, 'init.js'];
  results.records = condense(await takeRecords(page));
  await context.close();
  await server.close();
  rmSync(folder, { recursive: true, force: true });
  report('observer-limit', results);
}
