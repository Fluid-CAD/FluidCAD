import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
// The engine first: the store reaches lib's registries through the workspace catalog, which load in its order.
import '../../../lib/dist/index.js';
import { PackageData } from '../../src/packages/package-data.ts';
import { PackageDataWatcher, type PackageDataChange } from '../../src/packages/package-data-watcher.ts';

// A change in a package's own folders reaches the page (docs/workspace-
// improvements-plan.md WP D1): `<project>/data/@scope/name/` and
// `data/@scope/name/` in the FluidCAD folder, for the packages in use, told
// by package and scope with paths from the package's folder. FLUIDCAD_HOME
// points at a temp folder, so the real ~/.fluidcad is never watched.

let scratch: string;
let project: string;
let home: string;
let savedHome: string | undefined;
let watcher: PackageDataWatcher;
let changes: PackageDataChange[];

/** The changes told so far, once `match` is one of them. */
async function until(match: (change: PackageDataChange) => boolean, timeoutMs = 4000): Promise<PackageDataChange[]> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (changes.some(match)) {
      return changes;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`no matching change; saw ${JSON.stringify(changes)}`);
}

/** Wait out a batch, so what was not told by now is not told. */
async function quiet(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 300));
}

function write(file: string, content = '{}'): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

const inProject = (...parts: string[]) => path.join(project, 'data', ...parts);
const inHome = (...parts: string[]) => path.join(home, 'data', ...parts);

beforeEach(() => {
  scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-package-data-watch-')));
  project = path.join(scratch, 'project');
  home = path.join(scratch, 'fluidcad-home');
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  savedHome = process.env.FLUIDCAD_HOME;
  process.env.FLUIDCAD_HOME = home;
  changes = [];
  watcher = new PackageDataWatcher({ project, onChange: (change) => { changes.push(change); }, batchMs: 50 });
});

afterEach(async () => {
  await watcher.close();
  if (savedHome === undefined) {
    delete process.env.FLUIDCAD_HOME;
  } else {
    process.env.FLUIDCAD_HOME = savedHome;
  }
  fs.rmSync(scratch, { recursive: true, force: true });
});

describe('PackageDataWatcher', () => {
  it('tells a file added, changed and removed in each scope, by package and scope, from the package\'s folder', async () => {
    await watcher.watch(['@acme/nest']);
    write(inProject('@acme', 'nest', 'quotes', 'desk.json'));
    expect(await until((c) => c.scope === 'project')).toEqual([{ package: '@acme/nest', scope: 'project', paths: ['quotes/desk.json'] }]);

    changes = [];
    write(inHome('@acme', 'nest', 'materials.json'));
    expect(await until((c) => c.scope === 'user')).toEqual([{ package: '@acme/nest', scope: 'user', paths: ['materials.json'] }]);

    changes = [];
    write(inHome('@acme', 'nest', 'materials.json'), '{"pom":1.41}');
    expect(await until((c) => c.scope === 'user')).toEqual([{ package: '@acme/nest', scope: 'user', paths: ['materials.json'] }]);

    changes = [];
    fs.unlinkSync(inProject('@acme', 'nest', 'quotes', 'desk.json'));
    expect(await until((c) => c.scope === 'project')).toEqual([{ package: '@acme/nest', scope: 'project', paths: ['quotes/desk.json'] }]);
  });

  it('tells a burst once per package and scope, its paths sorted', async () => {
    await watcher.watch(['@acme/nest', '@acme/kerf']);
    write(inProject('@acme', 'nest', 'b.json'));
    write(inProject('@acme', 'nest', 'a.json'));
    write(inProject('@acme', 'kerf', 'quotes', 'q.json'));
    await until((c) => c.package === '@acme/nest' && c.paths.length === 2);
    await until((c) => c.package === '@acme/kerf');
    await quiet();
    expect(changes).toHaveLength(2);
    expect(changes).toContainEqual({ package: '@acme/nest', scope: 'project', paths: ['a.json', 'b.json'] });
    expect(changes).toContainEqual({ package: '@acme/kerf', scope: 'project', paths: ['quotes/q.json'] });
  });

  it('tells a write through the store once, with its file and never its temp file', async () => {
    await watcher.watch(['@acme/nest']);
    const root = PackageData.root('user', project, '@acme/nest');
    PackageData.write(root, 'materials.json', Buffer.from('{"a":1}'));
    await until((c) => c.paths.includes('materials.json'));
    PackageData.write(root, 'materials.json', Buffer.from('{"a":2}'));
    await quiet();
    expect(changes.flatMap((c) => c.paths).every((rel) => rel === 'materials.json')).toBe(true);
  });

  it('tells nothing of another package, a dot-entry, a type a data folder does not take, or a file outside a package\'s folder', async () => {
    await watcher.watch(['@acme/nest']);
    write(inProject('@acme', 'other', 'a.json'));
    write(inProject('@zeta', 'nest', 'a.json'));
    write(inProject('@acme', 'nest', '.a.json.123.tmp'));
    write(inProject('@acme', 'nest', '.git', 'config.json'));
    write(inProject('@acme', 'nest', 'run.js'));
    write(inProject('@acme', 'loose.json'));
    write(inProject('loose.json'));
    write(path.join(project, 'model.fluid.js'), '');
    // Written last: once it is told, the others had as long and were not.
    write(inProject('@acme', 'nest', 'last.json'));
    await until((c) => c.paths.includes('last.json'));
    await quiet();
    expect(changes).toEqual([{ package: '@acme/nest', scope: 'project', paths: ['last.json'] }]);
  });

  it('watches nothing for no package, and follows a new set of packages', async () => {
    await watcher.watch([]);
    write(inProject('@acme', 'nest', 'a.json'));
    await quiet();
    expect(changes).toEqual([]);

    await watcher.watch(['@acme/nest']);
    expect(watcher.watched()).toEqual(['@acme/nest']);
    write(inProject('@acme', 'nest', 'b.json'));
    await until((c) => c.paths.includes('b.json'));

    changes = [];
    await watcher.watch(['@acme/kerf']);
    write(inProject('@acme', 'nest', 'c.json'));
    write(inProject('@acme', 'kerf', 'd.json'));
    await until((c) => c.package === '@acme/kerf');
    await quiet();
    expect(changes).toEqual([{ package: '@acme/kerf', scope: 'project', paths: ['d.json'] }]);
  });

  it('sees a data folder made after the watch began, and one removed and made again', async () => {
    await watcher.watch(['@acme/nest']);
    expect(fs.existsSync(inProject())).toBe(false);
    write(inProject('@acme', 'nest', 'a.json'));
    await until((c) => c.paths.includes('a.json'));
    fs.rmSync(inProject(), { recursive: true });
    await until((c) => c.paths.includes('a.json') && changes.length > 1);
    changes = [];
    write(inProject('@acme', 'nest', 'again.json'));
    expect(await until((c) => c.paths.includes('again.json'))).toEqual([{ package: '@acme/nest', scope: 'project', paths: ['again.json'] }]);
  });

  it('watches a FluidCAD folder that did not exist once a write says it may', async () => {
    process.env.FLUIDCAD_HOME = path.join(scratch, 'later', 'fluidcad-home');
    await watcher.watch(['@acme/nest']);
    const root = PackageData.root('user', project, '@acme/nest');
    PackageData.write(root, 'first.json', Buffer.from('{}'));
    await watcher.noteWrite();
    write(path.join(root, 'second.json'));
    expect(await until((c) => c.paths.includes('second.json'))).toEqual([{ package: '@acme/nest', scope: 'user', paths: ['second.json'] }]);
  });

  it('watches the FluidCAD folder alone without a project', async () => {
    await watcher.close();
    watcher = new PackageDataWatcher({ project: null, onChange: (change) => { changes.push(change); }, batchMs: 50 });
    await watcher.watch(['@acme/nest']);
    write(inHome('@acme', 'nest', 'a.json'));
    expect(await until((c) => c.scope === 'user')).toEqual([{ package: '@acme/nest', scope: 'user', paths: ['a.json'] }]);
  });

  it('tells nothing once closed', async () => {
    await watcher.watch(['@acme/nest']);
    await watcher.close();
    write(inProject('@acme', 'nest', 'a.json'));
    await quiet();
    expect(changes).toEqual([]);
  });
});
