import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
// The engine first: the workspace catalog the store asks reaches lib's registries, which load in its order.
import '../../../lib/dist/index.js';
import { PackageData, PackageDataError, type PackageDataErrorCode } from '../../src/packages/package-data.ts';
import { PackageLayout } from '../../src/packages/package-manifest.ts';
import { PackageManifests } from '../../src/packages/package-manifests.ts';
import { PackageProject } from './package-project.ts';
import { WorkspaceCatalog } from '../../src/packages/workspace-catalog.ts';

// The package data store (docs/workspace-improvements-plan.md 3.1, WP D1): a
// package's two folders, `<project>/data/@scope/name/` and
// `~/.fluidcad/data/@scope/name/`, and the rules every path, write and
// limit follows. FLUIDCAD_HOME points at a temp folder for every test, so
// the real ~/.fluidcad is never touched; the project and the library are
// `PackageProject`'s.

let project: PackageProject;
let home: string;
let savedHome: string | undefined;

/** The refusal `run` throws. */
function refusal(run: () => unknown): PackageDataError {
  try {
    run();
  } catch (err) {
    expect(err).toBeInstanceOf(PackageDataError);
    return err as PackageDataError;
  }
  throw new Error('expected a refusal');
}

function expectRefused(run: () => unknown, code: PackageDataErrorCode, status: number, label?: string): PackageDataError {
  const err = refusal(run);
  expect({ code: err.code, status: err.status }, label ?? err.message).toEqual({ code, status });
  return err;
}

/** `@acme/nest`'s project folder. */
function nest(): string {
  return PackageData.root('project', project.root, '@acme/nest');
}

/** Every entry under `dir`, relative, folders marked with a trailing slash. */
function tree(dir: string): string[] {
  const out: string[] = [];
  const walk = (folder: string, prefix: string) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const rel = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        out.push(`${rel}/`);
        walk(path.join(folder, entry.name), `${rel}/`);
      } else {
        out.push(rel);
      }
    }
  };
  if (fs.existsSync(dir)) {
    walk(dir, '');
  }
  return out.sort();
}

/** A file of `size` bytes that takes no room on disk: the limits read its size. */
function sparse(file: string, size: number): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  fs.truncateSync(file, size);
}

/** A workspace and its page, written into an installed copy as pack would have, granted `permissions`. */
function addWorkspace(dir: string, permissions: string[] = ['files']): void {
  fs.mkdirSync(path.join(dir, 'ui'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'ui', 'sheets.html'), '<!doctype html>\n<title>Sheets</title>\n');
  const file = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.workspaces = [{ id: 'sheets', title: 'Sheets', entry: 'ui/sheets.html', slot: 'split' }];
  if (permissions.length > 0) {
    manifest.permissions = permissions;
  }
  manifest.files = [...manifest.files, 'ui/sheets.html'].sort();
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
}

/** The project's own package block, `@acme/gears`, with a workspace granted `permissions`. */
function gears(permissions: string[] = ['files']): Record<string, unknown> {
  return { package: { name: '@acme/gears', version: '0.1.0', permissions, workspaces: [{ id: 'teeth', title: 'Teeth', entry: 'ui/teeth.html' }] } };
}

/** A pin's integrity that no tree has: its first digit changed. */
function differing(integrity: string): string {
  const at = 'sha256-'.length;
  return `${integrity.slice(0, at)}${integrity[at] === 'A' ? 'B' : 'A'}${integrity.slice(at + 1)}`;
}

beforeEach(() => {
  project = new PackageProject('fluidcad-package-data-');
  home = path.join(project.scratch, 'fluidcad-home');
  fs.mkdirSync(home, { recursive: true });
  savedHome = process.env.FLUIDCAD_HOME;
  process.env.FLUIDCAD_HOME = home;
  PackageManifests.forget();
});

afterEach(() => {
  vi.restoreAllMocks();
  if (savedHome === undefined) {
    delete process.env.FLUIDCAD_HOME;
  } else {
    process.env.FLUIDCAD_HOME = savedHome;
  }
  project.dispose();
});

describe('PackageData.root: a package\'s two folders', () => {
  it('is <project>/data/@scope/name for the project and data/@scope/name in the FluidCAD folder for the user, made by nothing but a write', () => {
    expect(PackageData.root('project', project.root, '@acme/nest')).toBe(`${project.root}/data/@acme/nest`);
    expect(PackageData.root('user', project.root, '@acme/nest')).toBe(`${home.replace(/\\/g, '/')}/data/@acme/nest`);
    expect(PackageData.root('user', null, '@acme/nest')).toBe(`${home.replace(/\\/g, '/')}/data/@acme/nest`);
    expect(PackageData.dataDir('project', project.root)).toBe(`${project.root}/data`);
    expect(PackageData.dataDir('project', null)).toBeNull();
    expect(fs.existsSync(project.at('data'))).toBe(false);
    expect(fs.existsSync(path.join(home, 'data'))).toBe(false);
  });

  it('has no project folder on a server with no project', () => {
    expectRefused(() => PackageData.root('project', null, '@acme/nest'), 'no-project', 409);
    expectRefused(() => PackageData.root('project', '', '@acme/nest'), 'no-project', 409);
  });

  it('refuses a name that is not a package name', () => {
    for (const name of ['nest', '@acme', '@acme/../nest', '@Acme/nest', '../x', '']) {
      expectRefused(() => PackageData.root('project', project.root, name), 'bad-request', 400, name);
    }
  });

  it('refuses a folder that links lead out of the project, at any level, and lends nothing through it', () => {
    const outside = path.join(project.scratch, 'outside');
    fs.mkdirSync(path.join(outside, '@acme', 'nest'), { recursive: true });
    fs.writeFileSync(path.join(outside, '@acme', 'nest', 'secret.json'), '{}');
    try {
      fs.symlinkSync(outside, project.at('data'));
    } catch {
      return; // No symlinks on this platform.
    }
    expectRefused(() => nest(), 'outside', 403);
    fs.unlinkSync(project.at('data'));
    fs.mkdirSync(project.at('data/@acme'), { recursive: true });
    fs.symlinkSync(path.join(outside, '@acme', 'nest'), project.at('data/@acme/nest'));
    expectRefused(() => nest(), 'outside', 403);
  });

  it('refuses a user folder that links lead out of the FluidCAD folder', () => {
    const outside = path.join(project.scratch, 'outside');
    fs.mkdirSync(outside, { recursive: true });
    try {
      fs.symlinkSync(outside, path.join(home, 'data'));
    } catch {
      return;
    }
    expectRefused(() => PackageData.root('user', project.root, '@acme/nest'), 'outside', 403);
  });
});

describe('PackageData.checkPath: the path rules', () => {
  it('takes relative paths with forward slashes, of the types a data folder holds', () => {
    for (const rel of ['a.json', 'quotes/2026/q-1.json', 'notes.md', 'cut list.CSV', 'readme.txt', 'thumbs/p.png', 'p.jpg', 'p.jpeg', 'p.gif', 'p.webp', 'p.avif', 'p.svg', 'print.css', 'f.woff', 'f.woff2', 'f.ttf', 'f.otf', 'a.b.json']) {
      expect(PackageData.checkPath(rel), rel).toBe(rel);
    }
  });

  it('refuses a path that climbs, is absolute, has an empty or dot part, an unsafe character, or is no data file', () => {
    const bad = [
      '', '/etc/passwd.json', '../up.json', 'a/../b.json', './a.json', '.hidden.json', 'a/.git/x.json', 'quotes/.tmp.json',
      'a//b.json', 'a/', 'a\\b.json', 'C:/x.json', 'a:b.json', 'a*.json', 'a?.json', 'a<b.json', 'a|b.json', 'a"b.json', 'nul\u0000.json', 'tab\t.json',
      'x.js', 'x.mjs', 'x.html', 'x.htm', 'x.cjs', 'x.exe', 'x.sh', 'noext', 'x.json.bak',
    ];
    for (const rel of bad) {
      expectRefused(() => PackageData.checkPath(rel), 'bad-path', 400, JSON.stringify(rel));
    }
    expectRefused(() => PackageData.checkPath(undefined), 'bad-path', 400);
    expectRefused(() => PackageData.checkPath(12), 'bad-path', 400);
  });

  it('takes at most 200 characters', () => {
    const exactly = `${'a'.repeat(195)}.json`;
    expect(exactly.length).toBe(PackageData.PATH_LENGTH);
    expect(PackageData.checkPath(exactly)).toBe(exactly);
    const err = expectRefused(() => PackageData.checkPath(`a${exactly}`), 'bad-path', 400);
    expect(err.message).toContain('longer than 200 characters');
  });

  it('checks a folder\'s path without a type, and takes the package\'s folder itself as empty', () => {
    for (const rel of ['', 'quotes', 'quotes/2026', 'v1.2']) {
      expect(PackageData.checkPath(rel, { folder: true }), rel).toBe(rel);
    }
    for (const rel of ['..', '.git', 'a/..', '/abs', 'a\\b', 'a//b']) {
      expectRefused(() => PackageData.checkPath(rel, { folder: true }), 'bad-path', 400, rel);
    }
  });

  it('takes what ui/ ships less pages and scripts, plus .json, .csv, .txt and .md, as the sentence lists them', () => {
    const listed = PackageData.FILE_TYPES.split(', ');
    for (const extension of listed) {
      expect(PackageData.isDataFile(`a${extension}`), extension).toBe(true);
    }
    const uiTypes = ['.html', '.htm', '.css', '.js', '.mjs', '.json', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.woff', '.woff2', '.ttf', '.otf'];
    for (const extension of uiTypes) {
      expect(PackageLayout.UI_FILE.test(`a${extension}`), extension).toBe(true);
      expect(PackageData.isDataFile(`a${extension}`), extension).toBe(!['.html', '.htm', '.js', '.mjs'].includes(extension));
    }
    expect(new Set(listed)).toEqual(new Set([...uiTypes.filter((type) => !['.html', '.htm', '.js', '.mjs'].includes(type)), '.csv', '.txt', '.md']));
  });

  it('reads a path under data/ as the package and its file, and nothing else', () => {
    expect(PackageData.locate('@acme/nest/quotes/a.json')).toEqual({ package: '@acme/nest', path: 'quotes/a.json' });
    expect(PackageData.locate('@acme/nest/a.json')).toEqual({ package: '@acme/nest', path: 'a.json' });
    for (const rel of ['@acme/nest', '@acme/a.json', 'a.json', 'acme/nest/a.json', '@acme/nest/.a.json.1.tmp', '@acme/nest/run.js', '@acme/nest/.git/x.json']) {
      expect(PackageData.locate(rel), rel).toBeNull();
    }
  });
});

describe('PackageData: read, write, list and remove', () => {
  it('writes a file, making its folders, and reads back the same bytes, typed by extension', () => {
    const root = nest();
    const written = PackageData.write(root, 'quotes/2026/q-1.json', Buffer.from('{"total":12}'));
    expect(written).toEqual({ path: 'quotes/2026/q-1.json', size: 12, mtimeMs: expect.any(Number), type: 'application/json' });
    expect(fs.readFileSync(project.at('data/@acme/nest/quotes/2026/q-1.json'), 'utf8')).toBe('{"total":12}');
    const { file, bytes } = PackageData.read(root, 'quotes/2026/q-1.json');
    expect(bytes.toString('utf8')).toBe('{"total":12}');
    expect(file).toEqual(written);
    const types: Record<string, string> = { 'a.csv': 'text/csv', 'a.txt': 'text/plain', 'a.md': 'text/markdown', 'a.png': 'image/png', 'a.svg': 'image/svg+xml', 'a.css': 'text/css', 'a.woff2': 'font/woff2' };
    for (const [rel, type] of Object.entries(types)) {
      expect(PackageData.write(root, rel, Buffer.from('x')).type, rel).toBe(type);
    }
  });

  it('replaces a file atomically: through a temp file beside it, renamed over it, leaving nothing behind', () => {
    const root = nest();
    PackageData.write(root, 'a.json', Buffer.from('{"v":1}'));
    const renames = vi.spyOn(fs, 'renameSync');
    const writes = vi.spyOn(fs, 'writeFileSync');
    PackageData.write(root, 'a.json', Buffer.from('{"v":2}'));
    const target = fs.realpathSync(project.at('data/@acme/nest/a.json'));
    expect(renames).toHaveBeenCalledTimes(1);
    const [from, to] = renames.mock.calls[0] as [string, string];
    expect(to).toBe(target);
    expect(path.dirname(from)).toBe(path.dirname(target));
    expect(path.basename(from).startsWith('.')).toBe(true);
    // The file itself is never written in place.
    expect(writes.mock.calls.map(([file]) => file)).not.toContain(target);
    expect(fs.readFileSync(target, 'utf8')).toBe('{"v":2}');
    expect(tree(root)).toEqual(['a.json']);
  });

  it('lists what is directly in a folder, sorted, folders marked, paths from the package\'s folder', () => {
    const root = nest();
    PackageData.write(root, 'b.json', Buffer.from('{}'));
    PackageData.write(root, 'a.csv', Buffer.from('x,y\n'));
    PackageData.write(root, 'quotes/q-2.json', Buffer.from('{}'));
    PackageData.write(root, 'quotes/q-1.json', Buffer.from('{"a":1}'));
    expect(PackageData.list(root)).toEqual([
      { path: 'a.csv', size: 4, mtimeMs: expect.any(Number), dir: false },
      { path: 'b.json', size: 2, mtimeMs: expect.any(Number), dir: false },
      { path: 'quotes', size: 0, mtimeMs: expect.any(Number), dir: true },
    ]);
    expect(PackageData.list(root, 'quotes').map((entry) => entry.path)).toEqual(['quotes/q-1.json', 'quotes/q-2.json']);
    expect(PackageData.list(root, 'quotes')[0].size).toBe(7);
  });

  it('lists a missing folder, or a missing folder in it, as empty', () => {
    expect(PackageData.list(nest())).toEqual([]);
    expect(PackageData.list(PackageData.root('user', project.root, '@acme/nest'))).toEqual([]);
    PackageData.write(nest(), 'a.json', Buffer.from('{}'));
    expect(PackageData.list(nest(), 'quotes/2026')).toEqual([]);
  });

  it('leaves out of a listing what the rules refuse: dot-entries, other types, names with unsafe characters', () => {
    const root = nest();
    PackageData.write(root, 'a.json', Buffer.from('{}'));
    fs.writeFileSync(path.join(root, '.a.json.123.tmp'), '');
    fs.writeFileSync(path.join(root, 'run.js'), '');
    fs.writeFileSync(path.join(root, 'page.html'), '');
    fs.writeFileSync(path.join(root, 'a:b.json'), '');
    fs.mkdirSync(path.join(root, '.git'));
    expect(PackageData.list(root).map((entry) => entry.path)).toEqual(['a.json']);
  });

  it('refuses a listing of a file, a read of a folder, and a read of a file that is not there', () => {
    const root = nest();
    PackageData.write(root, 'quotes/a.json', Buffer.from('{}'));
    expectRefused(() => PackageData.list(root, 'quotes/a.json'), 'not-a-folder', 400);
    expectRefused(() => PackageData.read(root, 'missing.json'), 'not-found', 404);
    fs.mkdirSync(path.join(root, 'folder.json'));
    expectRefused(() => PackageData.read(root, 'folder.json'), 'not-a-file', 400);
  });

  it('refuses a write onto a folder, and under a file', () => {
    const root = nest();
    PackageData.write(root, 'a.json', Buffer.from('{}'));
    fs.mkdirSync(path.join(root, 'folder.json'));
    expectRefused(() => PackageData.write(root, 'folder.json', Buffer.from('{}')), 'conflict', 409);
    expectRefused(() => PackageData.write(root, 'a.json/b.json', Buffer.from('{}')), 'conflict', 409);
    expect(fs.readFileSync(path.join(root, 'a.json'), 'utf8')).toBe('{}');
  });

  it('removes a file and the folders it leaves empty, never the package\'s folder', () => {
    const root = nest();
    PackageData.write(root, 'quotes/2026/q-1.json', Buffer.from('{}'));
    PackageData.write(root, 'quotes/keep.json', Buffer.from('{}'));
    PackageData.remove(root, 'quotes/2026/q-1.json');
    expect(tree(root)).toEqual(['quotes/', 'quotes/keep.json']);
    PackageData.remove(root, 'quotes/keep.json');
    expect(tree(root)).toEqual([]);
    expect(fs.existsSync(root)).toBe(true);
    expectRefused(() => PackageData.remove(root, 'quotes/keep.json'), 'not-found', 404);
    fs.mkdirSync(path.join(root, 'folder.json'));
    expectRefused(() => PackageData.remove(root, 'folder.json'), 'not-a-file', 400);
  });

  it('refuses a path that a link inside the folder leads out of it, and lists nothing through it', () => {
    const root = nest();
    PackageData.write(root, 'a.json', Buffer.from('{}'));
    const outside = path.join(project.scratch, 'outside');
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, 'secret.json'), '{"secret":true}');
    try {
      fs.symlinkSync(path.join(outside, 'secret.json'), path.join(root, 'secret.json'));
      fs.symlinkSync(outside, path.join(root, 'out'));
    } catch {
      return; // No symlinks on this platform.
    }
    expectRefused(() => PackageData.read(root, 'secret.json'), 'outside', 403);
    expectRefused(() => PackageData.write(root, 'secret.json', Buffer.from('{}')), 'outside', 403);
    expectRefused(() => PackageData.read(root, 'out/secret.json'), 'outside', 403);
    expectRefused(() => PackageData.write(root, 'out/new.json', Buffer.from('{}')), 'outside', 403);
    expectRefused(() => PackageData.remove(root, 'out/secret.json'), 'outside', 403);
    expectRefused(() => PackageData.list(root, 'out'), 'outside', 403);
    expect(PackageData.list(root).map((entry) => entry.path)).toEqual(['a.json']);
    expect(fs.readFileSync(path.join(outside, 'secret.json'), 'utf8')).toBe('{"secret":true}');
    expect(fs.existsSync(path.join(outside, 'new.json'))).toBe(false);
  });

  it('follows a link that stays inside the folder', () => {
    const root = nest();
    PackageData.write(root, 'real.json', Buffer.from('{"real":true}'));
    try {
      fs.symlinkSync(path.join(root, 'real.json'), path.join(root, 'alias.json'));
    } catch {
      return;
    }
    expect(PackageData.read(root, 'alias.json').bytes.toString()).toBe('{"real":true}');
  });
});

describe('PackageData: the limits', () => {
  it('takes a file of 8 MB and refuses one byte more, on a write and on a read', () => {
    const root = nest();
    expect(PackageData.write(root, 'big.json', Buffer.alloc(PackageData.FILE_BYTES, 0x20)).size).toBe(PackageData.FILE_BYTES);
    const err = expectRefused(() => PackageData.write(root, 'bigger.json', Buffer.alloc(PackageData.FILE_BYTES + 1, 0x20)), 'too-large', 413);
    expect(err.message).toBe('`bigger.json` is 8.1 MB; a file of a package\'s folder can be at most 8 MB.');
    expect(fs.existsSync(path.join(root, 'bigger.json'))).toBe(false);
    // A file grown past the limit by hand is not read.
    sparse(path.join(root, 'grown.json'), PackageData.FILE_BYTES + 1);
    expectRefused(() => PackageData.read(root, 'grown.json'), 'too-large', 413);
  });

  it('refuses a write that takes the folder past 64 MB, counting the file it replaces out', () => {
    const root = nest();
    for (let i = 0; i < 8; i++) {
      sparse(path.join(root, `part-${i}.json`), PackageData.FILE_BYTES);
    }
    expect(PackageData.usage(root)).toEqual({ files: 8, bytes: PackageData.SCOPE_BYTES });
    const err = expectRefused(() => PackageData.write(root, 'one-more.json', Buffer.from('1')), 'full', 413);
    expect(err.message).toBe('The package\'s folder would hold 64.1 MB; it can hold at most 64 MB. Delete the files it no longer needs.');
    // Replacing a file counts its old bytes out.
    expect(PackageData.write(root, 'part-0.json', Buffer.from('{}')).size).toBe(2);
    expect(PackageData.write(root, 'one-more.json', Buffer.from('1')).size).toBe(1);
  });

  it('refuses a new file past 2,000 in the folder, and still replaces one', () => {
    const root = nest();
    fs.mkdirSync(path.join(root, 'many'), { recursive: true });
    for (let i = 0; i < PackageData.SCOPE_FILES; i++) {
      fs.writeFileSync(path.join(root, 'many', `f-${i}.json`), '');
    }
    const err = expectRefused(() => PackageData.write(root, 'new.json', Buffer.from('{}')), 'full', 413);
    expect(err.message).toBe('The package\'s folder would hold 2,001 files; it can hold at most 2,000. Delete the files it no longer needs.');
    expect(PackageData.write(root, 'many/f-0.json', Buffer.from('{}')).size).toBe(2);
  });

  it('counts each scope and each package on its own', () => {
    for (let i = 0; i < 8; i++) {
      sparse(path.join(nest(), `part-${i}.json`), PackageData.FILE_BYTES);
    }
    expect(PackageData.write(PackageData.root('user', project.root, '@acme/nest'), 'a.json', Buffer.from('{}')).size).toBe(2);
    expect(PackageData.write(PackageData.root('project', project.root, '@acme/other'), 'a.json', Buffer.from('{}')).size).toBe(2);
  });
});

describe('PackageData: which packages', () => {
  it('takes the project\'s own package, a pinned one and the library\'s newest of an unpinned one, each granted files; refuses any other', async () => {
    const kit = await project.install('@acme/kit', '0.1.0', { edit: (dir) => addWorkspace(dir) });
    project.config({ '@acme/kit': { version: '0.1.0', integrity: kit.integrity } }, gears());
    expect(() => PackageData.assertUsed(project.root, '@acme/gears')).not.toThrow();
    expect(() => PackageData.assertUsed(project.root, '@acme/kit')).not.toThrow();
    expectRefused(() => PackageData.assertUsed(project.root, '@acme/other'), 'not-used', 403);
    expectRefused(() => PackageData.assertUsed(null, '@acme/kit'), 'not-used', 403);
    project.config(null);
    expect(() => PackageData.assertUsed(project.root, '@acme/kit')).not.toThrow();
    expectRefused(() => PackageData.assertUsed(project.root, '@acme/gears'), 'not-used', 403);
  });

  it('refuses a package the project uses whose workspaces do not declare files: the server holds what the page holds', async () => {
    const kit = await project.install('@acme/kit', '0.1.0', { edit: (dir) => addWorkspace(dir, ['scene:read']) });
    project.config({ '@acme/kit': { version: '0.1.0', integrity: kit.integrity } }, gears(['selection']));
    const err = expectRefused(() => PackageData.assertUsed(project.root, '@acme/kit'), 'no-permission', 403);
    expect(err.message).toBe('@acme/kit does not declare the permission "files", so its workspaces keep no files: add it to the package\'s permissions.');
    expectRefused(() => PackageData.assertUsed(project.root, '@acme/gears'), 'no-permission', 403);
    // Nor a package without workspaces, nor an own block that declares none.
    const bare = await project.install('@acme/kit', '0.2.0');
    project.config({ '@acme/kit': { version: '0.2.0', integrity: bare.integrity } }, { package: { name: '@acme/gears', version: '0.1.0' } });
    expectRefused(() => PackageData.assertUsed(project.root, '@acme/kit'), 'no-permission', 403);
    expectRefused(() => PackageData.assertUsed(project.root, '@acme/gears'), 'no-permission', 403);
  });

  it('refuses a pinned package that can\'t be used here, saying why', async () => {
    const { integrity } = await project.install('@acme/kit', '0.1.0', { edit: (dir) => addWorkspace(dir) });
    project.config({ '@acme/kit': { version: '0.1.0', integrity: differing(integrity) } });
    const err = expectRefused(() => PackageData.assertUsed(project.root, '@acme/kit'), 'not-used', 403);
    expect(err.message).toBe('The installed `@acme/kit` 0.1.0 differs from the one this project was built with.');
  });

  it('tells the page about the packages whose workspaces declare files: the project\'s own and its catalog\'s', async () => {
    await project.install('@acme/kit', '0.1.0', { edit: (dir) => addWorkspace(dir) });
    project.config(null, gears());
    expect(PackageData.packagesInUse(project.root)).toEqual(['@acme/gears', '@acme/kit']);
    // The page binds a workspace's files to the package its keyed id names: the project's own package's carries the block's name.
    expect(WorkspaceCatalog.of(project.root).workspaces.map((workspace) => [workspace.id, workspace.package?.name ?? null]))
      .toEqual([['@acme/kit:sheets', '@acme/kit'], ['@acme/gears:teeth', null]]);
    project.config(null);
    expect(PackageData.packagesInUse(project.root)).toEqual(['@acme/kit']);
    expect(PackageData.packagesInUse(null)).toEqual([]);
  });

  it('leaves out a package that declares no workspace, and one whose workspaces do not declare files', async () => {
    const bare = await project.install('@acme/kit', '0.1.0');
    project.config({ '@acme/kit': { version: '0.1.0', integrity: bare.integrity } }, gears([]));
    expect(PackageData.packagesInUse(project.root)).toEqual([]);
    const kit = await project.install('@acme/kit', '0.2.0', { edit: (dir) => addWorkspace(dir, ['scene:read', 'selection']) });
    project.config({ '@acme/kit': { version: '0.2.0', integrity: kit.integrity } }, gears(['scene:read']));
    expect(PackageData.packagesInUse(project.root)).toEqual([]);
  });
});
