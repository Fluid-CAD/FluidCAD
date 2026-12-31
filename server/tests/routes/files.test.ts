import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from '../fixtures/express.ts';
import http from 'http';
import nodeFs from 'fs';
import os from 'os';
import path from 'path';
import { projectDisk, type DiskCalls } from '../fixtures/project-disk.ts';
import { createFilesRouter } from '../../src/routes/files.ts';
import { FileKinds } from '../../src/file-kinds.ts';

// The file routes are the in-page editor's disk access. Two things are being
// checked here: that they round-trip a real project, and that PROJECT_PATH
// is a boundary — this server binds to localhost but anything on the machine
// can reach it.

let server: http.Server;
let baseUrl: string;
let project: string;
/** The disk the project is on. */
let fs: DiskCalls;
let settled: () => Promise<void>;
let closeDisk: () => void;
let opened: string[];
let closed: string[];
let forgotten: string[];
let written: { absPath: string; content: string }[];

async function get(route: string): Promise<{ status: number; body: any }> {
  await settled();
  const res = await fetch(`${baseUrl}/api${route}`);
  return { status: res.status, body: await res.json() };
}

async function post(route: string, body: unknown): Promise<{ status: number; body: any }> {
  await settled();
  const res = await fetch(`${baseUrl}/api${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  await settled();
  return { status: res.status, body: await res.json() };
}

describe('project file routes', () => {
  beforeAll(async () => {
    ({ root: project, disk: fs, settled, close: closeDisk } = await projectDisk('fluidcad-files-'));

    const app = express();
    app.use(express.json());
    app.use('/api', createFilesRouter({
      projectPath: project,
      openFile: async (absPath) => { opened.push(absPath); },
      closeFile: (absPath) => { closed.push(absPath); },
      forgetFile: (absPath) => { forgotten.push(absPath); },
      onWrite: (absPath, content) => { written.push({ absPath, content }); },
    }));

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDisk();
  });

  beforeEach(() => {
    opened = [];
    closed = [];
    forgotten = [];
    written = [];
    for (const entry of fs.readdirSync(project)) {
      fs.rmSync(path.join(project, entry), { recursive: true, force: true });
    }
  });

  describe('tree', () => {
    it('lists project files, models first, with kinds', async () => {
      fs.writeFileSync(path.join(project, 'helper.js'), 'export const a = 1;');
      fs.writeFileSync(path.join(project, 'bracket.fluid.js'), '// model');
      fs.mkdirSync(path.join(project, 'parts'));
      fs.writeFileSync(path.join(project, 'parts', 'plate.fluid.js'), '// part');

      const { status, body } = await get('/files/tree');
      expect(status).toBe(200);
      const byPath = Object.fromEntries(body.files.map((f: any) => [f.path, f]));
      expect(Object.keys(byPath).sort()).toEqual(['bracket.fluid.js', 'helper.js', 'parts/plate.fluid.js']);
      expect(byPath['bracket.fluid.js'].kind).toBe('model');
      expect(byPath['helper.js'].kind).toBe('source');
      expect(body.files[0].kind).toBe('model');
      expect(byPath['helper.js'].absPath).toBe(path.join(project, 'helper.js'));
    });

    it('classifies every fluid-script suffix as a model, not just .fluid.js', async () => {
      // `.part.js` / `.assembly.js` are the primary spellings (`file-kind.ts`);
      // the editor's tab icons, quick-open ordering and open-on-activate all
      // key off this kind, so an assembly file must not list as a helper.
      fs.writeFileSync(path.join(project, 'robot.assembly.js'), '// assembly');
      fs.writeFileSync(path.join(project, 'arm.part.js'), '// part');
      fs.writeFileSync(path.join(project, 'legacy.fluid.js'), '// part');
      fs.writeFileSync(path.join(project, 'assembly.js'), '// a helper that merely ends in the word');

      const { body } = await get('/files/tree');
      const byPath = Object.fromEntries(body.files.map((f: any) => [f.path, f]));
      expect(byPath['robot.assembly.js'].kind).toBe('model');
      expect(byPath['arm.part.js'].kind).toBe('model');
      expect(byPath['legacy.fluid.js'].kind).toBe('model');
      expect(byPath['assembly.js'].kind).toBe('source');
    });

    it('lists every folder, including empty ones the picker just created', async () => {
      fs.mkdirSync(path.join(project, 'parts', 'brackets'), { recursive: true });
      fs.mkdirSync(path.join(project, 'empty'));
      fs.writeFileSync(path.join(project, 'parts', 'plate.fluid.js'), '// part');

      const { body } = await get('/files/tree');
      expect(body.folders).toEqual(['empty', 'parts', 'parts/brackets']);
    });

    it('skips node_modules and .git without being told to', async () => {
      fs.mkdirSync(path.join(project, 'node_modules', 'fluidcad'), { recursive: true });
      fs.writeFileSync(path.join(project, 'node_modules', 'fluidcad', 'index.js'), '');
      fs.mkdirSync(path.join(project, '.git'), { recursive: true });
      fs.writeFileSync(path.join(project, '.git', 'config'), '');
      fs.writeFileSync(path.join(project, 'keep.fluid.js'), '');

      const { body } = await get('/files/tree');
      expect(body.files.map((f: any) => f.path)).toEqual(['keep.fluid.js']);
    });

    it('honours .gitignore, including a nested one', async () => {
      fs.writeFileSync(path.join(project, '.gitignore'), 'build/\n*.tmp.js\n');
      fs.mkdirSync(path.join(project, 'build'), { recursive: true });
      fs.writeFileSync(path.join(project, 'build', 'out.js'), '');
      fs.writeFileSync(path.join(project, 'scratch.tmp.js'), '');
      fs.mkdirSync(path.join(project, 'sub'), { recursive: true });
      fs.writeFileSync(path.join(project, 'sub', '.gitignore'), 'local.js\n');
      fs.writeFileSync(path.join(project, 'sub', 'local.js'), '');
      fs.writeFileSync(path.join(project, 'sub', 'shared.js'), '');

      const { body } = await get('/files/tree');
      const paths = body.files.map((f: any) => f.path).sort();
      expect(paths).toContain('sub/shared.js');
      expect(paths).not.toContain('build/out.js');
      expect(paths).not.toContain('scratch.tmp.js');
      expect(paths).not.toContain('sub/local.js');
    });
  });

  describe('read / write / create / rename / delete', () => {
    it('reports every write and create to onWrite so the disk-watcher echo can be recognised', async () => {
      await post('/files/write', { path: 'arm.part.js', content: '// v1' });
      await post('/files/create', { path: 'new.part.js', content: '// fresh' });
      await post('/files/create', { path: 'empty.js' });
      expect(written).toEqual([
        { absPath: path.join(project, 'arm.part.js'), content: '// v1' },
        { absPath: path.join(project, 'new.part.js'), content: '// fresh' },
        { absPath: path.join(project, 'empty.js'), content: '' },
      ]);
    });

    it('prefills a new assembly file with the assembly() wrapper', async () => {
      const { status } = await post('/files/create', { path: 'rig.assembly.js' });
      expect(status).toBe(200);
      const content = fs.readFileSync(path.join(project, 'rig.assembly.js'), 'utf8');
      expect(content).toContain(`import { assembly } from 'fluidcad/core';`);
      expect(content).toContain(`export const rig = assembly('rig', () => {`);
      // The prefill is what lands in the write ledger too, so the watcher
      // echo of the template is recognised as our own write.
      expect(written).toEqual([{ absPath: path.join(project, 'rig.assembly.js'), content }]);
    });

    it('keeps explicit content over the assembly prefill', async () => {
      await post('/files/create', { path: 'custom.assembly.js', content: '// mine' });
      expect(fs.readFileSync(path.join(project, 'custom.assembly.js'), 'utf8')).toBe('// mine');
    });

    it('round-trips a file by project-relative path', async () => {
      fs.writeFileSync(path.join(project, 'a.fluid.js'), 'const x = 1;');

      const read = await get('/files/read?path=a.fluid.js');
      expect(read.status).toBe(200);
      expect(read.body.content).toBe('const x = 1;');
      expect(read.body.kind).toBe('model');
      expect(typeof read.body.mtimeMs).toBe('number');

      const write = await post('/files/write', { path: 'a.fluid.js', content: 'const x = 2;' });
      expect(write.status).toBe(200);
      expect(fs.readFileSync(path.join(project, 'a.fluid.js'), 'utf8')).toBe('const x = 2;');
      expect(write.body.mtimeMs).toBeGreaterThanOrEqual(read.body.mtimeMs);
    });

    it('accepts an absolute path inside the project', async () => {
      fs.writeFileSync(path.join(project, 'abs.fluid.js'), 'ok');
      const abs = path.join(project, 'abs.fluid.js');
      const read = await get(`/files/read?path=${encodeURIComponent(abs)}`);
      expect(read.status).toBe(200);
      expect(read.body.content).toBe('ok');
    });

    it('creates parent directories on write', async () => {
      const { status } = await post('/files/write', { path: 'deep/nested/new.js', content: 'hi' });
      expect(status).toBe(200);
      expect(fs.readFileSync(path.join(project, 'deep/nested/new.js'), 'utf8')).toBe('hi');
    });

    it('404s a missing file and 409s a create over an existing one', async () => {
      expect((await get('/files/read?path=nope.fluid.js')).status).toBe(404);

      const created = await post('/files/create', { path: 'fresh.fluid.js' });
      expect(created.status).toBe(200);
      expect(fs.existsSync(path.join(project, 'fresh.fluid.js'))).toBe(true);

      const again = await post('/files/create', { path: 'fresh.fluid.js' });
      expect(again.status).toBe(409);
    });

    it('answers 500, not 404, for a path that leads through a file', async () => {
      fs.writeFileSync(path.join(project, 'a.js'), 'a');

      const read = await get('/files/read?path=a.js/b.js');
      expect(read.status).toBe(500);
      expect(read.body.error).toContain('ENOTDIR: not a directory, stat ');
      expect((await post('/files/rename', { path: 'a.js/b.js', newPath: 'c.js' })).status).toBe(500);
      expect((await post('/files/delete', { path: 'a.js/b.js' })).status).toBe(500);
    });

    it('with ifExists "unique" makes the file under the first free numbered name, the number before its kind\'s suffix, and replaces nothing (WP D3)', async () => {
      const remove = FileKinds.register({ id: '@acme/kerf:quote', suffix: '.quote.json', role: 'document', title: 'Quote', workspace: '@acme/kerf:quotes', subject: 'field' });
      try {
        fs.mkdirSync(path.join(project, 'shop'));
        fs.writeFileSync(path.join(project, 'shop', 'bench.quote.json'), '{"total":1}');
        fs.writeFileSync(path.join(project, 'shop', 'bench-2.quote.json'), '{"total":2}');
        const made = await post('/files/create', { path: 'shop/bench.quote.json', content: '{"total":3}', ifExists: 'unique' });
        expect(made.status).toBe(200);
        expect(made.body).toMatchObject({ path: 'shop/bench-3.quote.json', absPath: path.join(project, 'shop', 'bench-3.quote.json') });
        expect(fs.readFileSync(path.join(project, 'shop', 'bench.quote.json'), 'utf8')).toBe('{"total":1}');
        expect(fs.readFileSync(path.join(project, 'shop', 'bench-2.quote.json'), 'utf8')).toBe('{"total":2}');
        expect(fs.readFileSync(path.join(project, 'shop', 'bench-3.quote.json'), 'utf8')).toBe('{"total":3}');
        expect(written).toEqual([{ absPath: path.join(project, 'shop', 'bench-3.quote.json'), content: '{"total":3}' }]);
        // A free name is used as it is, and makes its folder.
        const fresh = await post('/files/create', { path: 'jobs/desk v1.2.quote.json', content: '{}', ifExists: 'unique' });
        expect(fresh.body.path).toBe('jobs/desk v1.2.quote.json');
      } finally {
        remove();
      }
      // A file of no kind is numbered before its extension; a model before its own suffix.
      fs.writeFileSync(path.join(project, 'notes.txt'), 'one');
      expect((await post('/files/create', { path: 'notes.txt', content: 'two', ifExists: 'unique' })).body.path).toBe('notes-2.txt');
      fs.writeFileSync(path.join(project, 'plate.part.js'), '// one');
      expect((await post('/files/create', { path: 'plate.part.js', ifExists: 'unique' })).body.path).toBe('plate-2.part.js');
      expect(fs.readFileSync(path.join(project, 'plate-2.part.js'), 'utf8')).toContain("export const plate2 = part('plate-2'");
    });

    it('refuses an ifExists it does not know, and by default or with "refuse" a taken name', async () => {
      fs.writeFileSync(path.join(project, 'taken.part.js'), '// mine');
      expect((await post('/files/create', { path: 'taken.part.js', ifExists: 'replace' })).status).toBe(400);
      expect((await post('/files/create', { path: 'taken.part.js', ifExists: 'refuse' })).status).toBe(409);
      expect(fs.readFileSync(path.join(project, 'taken.part.js'), 'utf8')).toBe('// mine');
      expect(written).toEqual([]);
    });

    it('renames and deletes', async () => {
      fs.writeFileSync(path.join(project, 'old.fluid.js'), 'body');

      const renamed = await post('/files/rename', { path: 'old.fluid.js', newPath: 'new.fluid.js' });
      expect(renamed.status).toBe(200);
      expect(renamed.body.from).toBe('old.fluid.js');
      expect(fs.existsSync(path.join(project, 'old.fluid.js'))).toBe(false);
      expect(fs.readFileSync(path.join(project, 'new.fluid.js'), 'utf8')).toBe('body');

      const deleted = await post('/files/delete', { path: 'new.fluid.js' });
      expect(deleted.status).toBe(200);
      expect(fs.existsSync(path.join(project, 'new.fluid.js'))).toBe(false);
      expect((await post('/files/delete', { path: 'new.fluid.js' })).status).toBe(404);
    });

    // What the server kept by path of a file that is gone — the editor's
    // last buffer — would be rendered for a file made under the same name.
    it('says which path is gone when a file is renamed away or deleted, and only then', async () => {
      fs.writeFileSync(path.join(project, 'old.fluid.js'), 'body');
      fs.writeFileSync(path.join(project, 'taken.fluid.js'), 'other');

      expect((await post('/files/rename', { path: 'old.fluid.js', newPath: 'taken.fluid.js' })).status).toBe(409);
      expect((await post('/files/delete', { path: 'missing.fluid.js' })).status).toBe(404);
      expect(forgotten).toEqual([]);

      await post('/files/rename', { path: 'old.fluid.js', newPath: 'new.fluid.js' });
      expect(forgotten).toEqual([path.join(project, 'old.fluid.js')]);
      await post('/files/delete', { path: 'new.fluid.js' });
      expect(forgotten).toEqual([path.join(project, 'old.fluid.js'), path.join(project, 'new.fluid.js')]);
    });

    it('renames without touching importers unless asked, and never over an existing file', async () => {
      fs.writeFileSync(path.join(project, 'bracket.part.js'), 'export const bracket = 1;\n');
      fs.writeFileSync(path.join(project, 'rig.assembly.js'), "import { bracket } from './bracket.part.js';\n");
      fs.writeFileSync(path.join(project, 'taken.part.js'), 'taken');

      const plain = await post('/files/rename', { path: 'bracket.part.js', newPath: 'arm.part.js' });
      expect(plain.status).toBe(200);
      expect(plain.body.imports).toBeUndefined();
      expect(fs.readFileSync(path.join(project, 'rig.assembly.js'), 'utf8')).toContain('./bracket.part.js');

      const clash = await post('/files/rename', { path: 'arm.part.js', newPath: 'taken.part.js', updateImports: true });
      expect(clash.status).toBe(409);
      expect(fs.readFileSync(path.join(project, 'taken.part.js'), 'utf8')).toBe('taken');
      expect(fs.existsSync(path.join(project, 'arm.part.js'))).toBe(true);

      expect((await post('/files/rename', { path: 'arm.part.js', newPath: 'arm.part.js' })).status).toBe(400);
      fs.mkdirSync(path.join(project, 'dir'));
      expect((await post('/files/rename', { path: 'dir', newPath: 'dir2' })).status).toBe(400);
      expect(fs.existsSync(path.join(project, 'dir'))).toBe(true);
    });

    it('updates importers on rename: clean files on disk, unsaved buffers by return value', async () => {
      fs.writeFileSync(path.join(project, 'bracket.part.js'), 'export const bracket = 1;\n');
      fs.writeFileSync(path.join(project, 'rig.assembly.js'), "import { bracket } from './bracket.part.js';\n");
      fs.mkdirSync(path.join(project, 'sub'));
      fs.writeFileSync(path.join(project, 'sub', 'other.js'), "import { bracket } from '../bracket.part.js';\n");
      fs.writeFileSync(path.join(project, 'broken.js'), "import { bracket } from './bracket.part.js';\nlet = ;\n");

      const { status, body } = await post('/files/rename', {
        path: 'bracket.part.js',
        newPath: 'parts/arm.part.js',
        updateImports: true,
        buffers: { 'sub/other.js': "// unsaved\nimport { bracket } from '../bracket.part.js';\n" },
      });
      expect(status).toBe(200);
      expect(body.from).toBe('bracket.part.js');
      expect(body.path).toBe('parts/arm.part.js');
      expect(fs.readFileSync(path.join(project, 'parts', 'arm.part.js'), 'utf8')).toBe('export const bracket = 1;\n');
      expect(fs.existsSync(path.join(project, 'bracket.part.js'))).toBe(false);

      expect(body.imports.truncated).toBe(false);
      expect(body.imports.skipped).toEqual([{ path: 'broken.js', reason: 'it has syntax errors' }]);
      expect(body.imports.updated.map((u: any) => [u.path, u.mtimeMs === null, u.replacements])).toEqual([
        ['rig.assembly.js', false, [{ from: './bracket.part.js', to: './parts/arm.part.js' }]],
        ['sub/other.js', true, [{ from: '../bracket.part.js', to: '../parts/arm.part.js' }]],
      ]);
      expect(fs.readFileSync(path.join(project, 'rig.assembly.js'), 'utf8')).toBe("import { bracket } from './parts/arm.part.js';\n");
      // The unsaved buffer's file stays as it was on disk; the rewritten text came back instead.
      expect(fs.readFileSync(path.join(project, 'sub', 'other.js'), 'utf8')).toBe("import { bracket } from '../bracket.part.js';\n");
      expect(body.imports.updated[1].content).toBe("// unsaved\nimport { bracket } from '../parts/arm.part.js';\n");
      // The file that couldn't be rewritten is exactly as it was.
      expect(fs.readFileSync(path.join(project, 'broken.js'), 'utf8')).toBe("import { bracket } from './bracket.part.js';\nlet = ;\n");
      // Both the moved model and the rewritten importer went through the ledger.
      expect(written.map((w) => path.relative(project, w.absPath)).sort()).toEqual(['parts/arm.part.js', 'rig.assembly.js']);
      expect(fs.readdirSync(project).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    });

    it('creates a folder, accepts one that already exists, and refuses a file of that name', async () => {
      const created = await post('/files/mkdir', { path: 'sub/fresh' });
      expect(created.status).toBe(200);
      expect(created.body.path).toBe('sub/fresh');
      expect(fs.statSync(path.join(project, 'sub', 'fresh')).isDirectory()).toBe(true);

      const again = await post('/files/mkdir', { path: 'sub/fresh' });
      expect(again.status).toBe(200);

      const deep = await post('/files/mkdir', { path: 'test/folder/subpath' });
      expect(deep.status).toBe(200);
      expect(fs.statSync(path.join(project, 'test', 'folder', 'subpath')).isDirectory()).toBe(true);
      const { body } = await get('/files/tree');
      expect(body.folders).toEqual(['sub', 'sub/fresh', 'test', 'test/folder', 'test/folder/subpath']);

      fs.writeFileSync(path.join(project, 'taken.js'), '');
      const clash = await post('/files/mkdir', { path: 'taken.js' });
      expect(clash.status).toBe(409);
    });

    it('rejects a write whose content is not a string', async () => {
      const { status } = await post('/files/write', { path: 'a.js', content: { not: 'a string' } });
      expect(status).toBe(400);
    });
  });

  describe('open', () => {
    it('renders the file as the current model', async () => {
      fs.writeFileSync(path.join(project, 'open-me.fluid.js'), '');
      const { status, body } = await post('/files/open', { path: 'open-me.fluid.js' });
      expect(status).toBe(200);
      expect(body.success).toBe(true);
      expect(opened).toEqual([path.join(project, 'open-me.fluid.js')]);
    });

    it('404s rather than rendering a file that does not exist', async () => {
      const { status } = await post('/files/open', { path: 'ghost.fluid.js' });
      expect(status).toBe(404);
      expect(opened).toEqual([]);
    });
  });

  describe('close', () => {
    it('asks the server to drop the scene the file produced', async () => {
      const { status, body } = await post('/files/close', { path: 'gone.part.js' });
      expect(status).toBe(200);
      expect(body.success).toBe(true);
      // Not gated on existence: the tab may be closing because the file was deleted.
      expect(closed).toEqual([path.join(project, 'gone.part.js')]);
    });
  });

  describe('the project boundary', () => {
    const escapes = [
      '../../etc/passwd',
      '../outside.js',
      './sub/../../outside.js',
      '/etc/passwd',
    ];

    for (const attempt of escapes) {
      it(`refuses to read ${attempt}`, async () => {
        const { status, body } = await get(`/files/read?path=${encodeURIComponent(attempt)}`);
        expect(status).toBe(403);
        expect(body.error).toMatch(/outside the project/);
      });

      it(`refuses to write ${attempt}`, async () => {
        const { status } = await post('/files/write', { path: attempt, content: 'pwned' });
        expect(status).toBe(403);
      });

      it(`refuses to create folder ${attempt}`, async () => {
        const { status } = await post('/files/mkdir', { path: attempt });
        expect(status).toBe(403);
      });
    }

    it('refuses a symlink that points out of the project', async () => {
      const outside = nodeFs.realpathSync(nodeFs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-outside-')));
      nodeFs.writeFileSync(path.join(outside, 'secret.js'), 'secret');
      try {
        fs.symlinkSync(outside, path.join(project, 'link'));
      } catch {
        return; // Platforms without symlink permission (Windows CI) skip this.
      }

      const { status } = await get('/files/read?path=link/secret.js');
      expect(status).toBe(403);

      nodeFs.rmSync(outside, { recursive: true, force: true });
    });

    it('refuses a rename whose destination escapes', async () => {
      fs.writeFileSync(path.join(project, 'inside.js'), '');
      const { status } = await post('/files/rename', { path: 'inside.js', newPath: '../escaped.js' });
      expect(status).toBe(403);
      expect(fs.existsSync(path.join(project, 'inside.js'))).toBe(true);
    });

    it('refuses the project root itself', async () => {
      const { status } = await get(`/files/read?path=${encodeURIComponent(project)}`);
      expect(status).toBe(403);
    });
  });
  describe('binary', () => {
    const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

    async function getRaw(route: string): Promise<{ status: number; type: string | null; bytes: Buffer; body?: any }> {
      await settled();
      const res = await fetch(`${baseUrl}/api${route}`);
      const type = res.headers.get('content-type');
      if (type && type.includes('application/json')) {
        return { status: res.status, type, bytes: Buffer.alloc(0), body: await res.json() };
      }
      return { status: res.status, type, bytes: Buffer.from(await res.arrayBuffer()) };
    }

    it('writes decoded bytes, creating the folder, and serves them back labelled by extension', async () => {
      const { status, body } = await post('/files/write-binary', { path: 'images/side.png', data: PNG.toString('base64') });
      expect(status).toBe(200);
      expect(body).toEqual({ path: 'images/side.png', absPath: path.join(project, 'images', 'side.png'), size: PNG.length });
      expect(fs.readFileSync(path.join(project, 'images', 'side.png'))).toEqual(PNG);
      // Not a text write: the watcher ledger is for source edits.
      expect(written).toEqual([]);

      const raw = await getRaw('/files/raw?path=images/side.png');
      expect(raw.status).toBe(200);
      expect(raw.type).toBe('image/png');
      expect(raw.bytes).toEqual(PNG);

      const abs = await getRaw(`/files/raw?path=${encodeURIComponent(path.join(project, 'images', 'side.png'))}`);
      expect(abs.status).toBe(200);
      expect(abs.bytes).toEqual(PNG);
    });

    it('replaces by default and writes beside an existing file under ifExists: unique', async () => {
      await post('/files/write-binary', { path: 'images/side.png', data: PNG.toString('base64') });
      const other = Buffer.from('ffd8ffe0', 'hex');
      const replaced = await post('/files/write-binary', { path: 'images/side.png', data: other.toString('base64') });
      expect(replaced.body.path).toBe('images/side.png');
      expect(fs.readFileSync(path.join(project, 'images', 'side.png'))).toEqual(other);

      const unique = await post('/files/write-binary', { path: 'images/side.png', data: PNG.toString('base64'), ifExists: 'unique' });
      expect(unique.status).toBe(200);
      expect(unique.body.path).toBe('images/side-2.png');
      const third = await post('/files/write-binary', { path: 'images/side.png', data: PNG.toString('base64'), ifExists: 'unique' });
      expect(third.body.path).toBe('images/side-3.png');
      expect(fs.readFileSync(path.join(project, 'images', 'side-3.png'))).toEqual(PNG);
    });

    it('labels unknown extensions as a byte stream', async () => {
      await post('/files/write-binary', { path: 'blob.bin', data: PNG.toString('base64') });
      const raw = await getRaw('/files/raw?path=blob.bin');
      expect(raw.type).toBe('application/octet-stream');
      expect(raw.bytes).toEqual(PNG);
    });

    it('rejects a bad body', async () => {
      expect((await post('/files/write-binary', { path: 'a.png' })).status).toBe(400);
      expect((await post('/files/write-binary', { path: 'a.png', data: '' })).status).toBe(400);
      expect((await post('/files/write-binary', { path: 'a.png', data: '!!!' })).status).toBe(400);
      expect((await post('/files/write-binary', { path: 'a.png', data: 'AAAA', ifExists: 'skip' })).status).toBe(400);
      expect((await post('/files/write-binary', { data: 'AAAA' })).status).toBe(403);
    });

    it('keeps both routes inside the project', async () => {
      expect((await post('/files/write-binary', { path: '../escape.png', data: 'AAAA' })).status).toBe(403);
      expect((await post('/files/write-binary', { path: '/etc/escape.png', data: 'AAAA' })).status).toBe(403);
      expect((await getRaw('/files/raw?path=../../etc/passwd')).status).toBe(403);
      expect((await getRaw('/files/raw?path=/etc/passwd')).status).toBe(403);
      expect((await getRaw('/files/raw')).status).toBe(403);
    });

    it('answers 404 for a missing file and 400 for a folder', async () => {
      expect((await getRaw('/files/raw?path=nope.png')).status).toBe(404);
      fs.mkdirSync(path.join(project, 'images'));
      expect((await getRaw('/files/raw?path=images')).status).toBe(400);
    });
  });
});
