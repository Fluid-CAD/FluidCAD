import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from '../fixtures/express.ts';
import http from 'http';
import fs from 'fs';
import path from 'path';
// The engine first: the workspace catalog the store asks reaches lib's registries, which load in its order.
import '../../../lib/dist/index.js';
import { createPackageDataRouter } from '../../src/routes/package-data.ts';
import { PackageData } from '../../src/packages/package-data.ts';
import { PackageManifests } from '../../src/packages/package-manifests.ts';
import { PackageProject } from '../packages/package-project.ts';

// The package data routes (docs/workspace-improvements-plan.md 3.1, WP D1):
// what the page calls for a workspace's `files.*`, with the workspace's own
// package. The project's own package is `@acme/gears`; `@acme/kit` is the
// hand-written fixture, in the temp library `PackageProject` sets up.
// FLUIDCAD_HOME points at a temp folder, so the user scope never reaches the
// real ~/.fluidcad.

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

let project: PackageProject;
let home: string;
let savedHome: string | undefined;
let servers: http.Server[];
let writes: number;

/** A server for `projectPath`, answering under `/api`. */
async function serve(projectPath: string = project.root): Promise<string> {
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use('/api', createPackageDataRouter({ projectPath, onWrite: () => { writes++; } }));
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}/api/package-data`;
}

async function get(url: string, query: Record<string, string>): Promise<{ status: number; body: any }> {
  const res = await fetch(`${url}?${new URLSearchParams(query)}`);
  return { status: res.status, body: await res.json() };
}

async function post(url: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

/** A workspace granted `files`, written into an installed copy as pack would have. */
function addWorkspace(dir: string): void {
  fs.mkdirSync(path.join(dir, 'ui'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'ui', 'sheets.html'), '<!doctype html>\n<title>Sheets</title>\n');
  const file = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.permissions = ['files'];
  manifest.workspaces = [{ id: 'sheets', title: 'Sheets', entry: 'ui/sheets.html', slot: 'split' }];
  manifest.files = [...manifest.files, 'ui/sheets.html'].sort();
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
}

/** The project is the package `@acme/gears`, and pins `@acme/kit`: the workspaces of each are granted `files`. */
async function usePackages(): Promise<void> {
  const kit = await project.install('@acme/kit', '0.1.0', { edit: addWorkspace });
  project.config({ '@acme/kit': { version: '0.1.0', integrity: kit.integrity } }, {
    package: { name: '@acme/gears', version: '0.1.0', permissions: ['files'], workspaces: [{ id: 'teeth', title: 'Teeth', entry: 'ui/teeth.html' }] },
  });
}

/** A pin's integrity that no tree has: its first digit changed. */
function differing(integrity: string): string {
  const at = 'sha256-'.length;
  return `${integrity.slice(0, at)}${integrity[at] === 'A' ? 'B' : 'A'}${integrity.slice(at + 1)}`;
}

beforeEach(() => {
  project = new PackageProject('fluidcad-package-data-routes-');
  home = path.join(project.scratch, 'fluidcad-home');
  fs.mkdirSync(home, { recursive: true });
  savedHome = process.env.FLUIDCAD_HOME;
  process.env.FLUIDCAD_HOME = home;
  PackageManifests.forget();
  servers = [];
  writes = 0;
});

afterEach(async () => {
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  if (savedHome === undefined) {
    delete process.env.FLUIDCAD_HOME;
  } else {
    process.env.FLUIDCAD_HOME = savedHome;
  }
  project.dispose();
});

describe('the package data routes', () => {
  it('write, read, list and delete a file of the project\'s own package, in <project>/data/@scope/name/', async () => {
    await usePackages();
    const url = await serve();
    const written = await post(`${url}/write`, { package: '@acme/gears', scope: 'project', path: 'quotes/desk.json', text: '{"total":42}' });
    expect(written).toEqual({ status: 200, body: { path: 'quotes/desk.json', size: 12, mtimeMs: expect.any(Number), type: 'application/json' } });
    expect(writes).toBe(1);
    expect(fs.readFileSync(project.at('data/@acme/gears/quotes/desk.json'), 'utf8')).toBe('{"total":42}');

    const read = await get(`${url}/read`, { package: '@acme/gears', scope: 'project', path: 'quotes/desk.json' });
    expect(read).toEqual({ status: 200, body: { ...written.body, text: '{"total":42}' } });

    expect((await get(`${url}/list`, { package: '@acme/gears', scope: 'project' })).body).toEqual({
      entries: [{ path: 'quotes', size: 0, mtimeMs: expect.any(Number), dir: true }],
    });
    expect((await get(`${url}/list`, { package: '@acme/gears', scope: 'project', dir: 'quotes' })).body).toEqual({
      entries: [{ path: 'quotes/desk.json', size: 12, mtimeMs: expect.any(Number), dir: false }],
    });

    expect(await post(`${url}/delete`, { package: '@acme/gears', scope: 'project', path: 'quotes/desk.json' })).toEqual({ status: 200, body: { path: 'quotes/desk.json' } });
    expect(fs.existsSync(project.at('data/@acme/gears/quotes'))).toBe(false);
    expect((await get(`${url}/list`, { package: '@acme/gears', scope: 'project' })).body).toEqual({ entries: [] });
  });

  it('keeps a pinned package\'s user files in the FluidCAD folder, where another project that uses the package reads them', async () => {
    await usePackages();
    const url = await serve();
    expect((await post(`${url}/write`, { package: '@acme/kit', scope: 'user', path: 'materials.json', text: '{"pom":1.41}' })).status).toBe(200);
    expect(fs.readFileSync(path.join(home, 'data', '@acme', 'kit', 'materials.json'), 'utf8')).toBe('{"pom":1.41}');
    expect(fs.existsSync(project.at('data'))).toBe(false);

    // A second project, which pins nothing: the library's copy of the kit is its.
    const other = path.join(project.scratch, 'other');
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, 'fluidcad.json'), JSON.stringify({ unit: 'mm' }));
    const otherUrl = await serve(other);
    expect((await get(`${otherUrl}/read`, { package: '@acme/kit', scope: 'user', path: 'materials.json' })).body.text).toBe('{"pom":1.41}');
    // Its project folder is its own.
    expect((await get(`${otherUrl}/list`, { package: '@acme/kit', scope: 'project' })).body).toEqual({ entries: [] });
  });

  it('writes and reads bytes as base64, and reads text as base64 when asked', async () => {
    await usePackages();
    const url = await serve();
    const written = await post(`${url}/write`, { package: '@acme/kit', scope: 'project', path: 'thumbs/desk.png', base64: PNG.toString('base64') });
    expect(written.body).toEqual({ path: 'thumbs/desk.png', size: PNG.length, mtimeMs: expect.any(Number), type: 'image/png' });
    expect(fs.readFileSync(project.at('data/@acme/kit/thumbs/desk.png')).equals(PNG)).toBe(true);
    const read = await get(`${url}/read`, { package: '@acme/kit', scope: 'project', path: 'thumbs/desk.png', as: 'base64' });
    expect(read.body.base64).toBe(PNG.toString('base64'));
    expect(read.body.text).toBeUndefined();
    await post(`${url}/write`, { package: '@acme/kit', scope: 'project', path: 'notes.md', text: '# Café\n' });
    expect((await get(`${url}/read`, { package: '@acme/kit', scope: 'project', path: 'notes.md', as: 'base64' })).body.base64).toBe(Buffer.from('# Café\n').toString('base64'));
    expect((await post(`${url}/write`, { package: '@acme/kit', scope: 'project', path: 'empty.txt', base64: '' })).body.size).toBe(0);
  });

  it('serves the library\'s newest copy of a package the project does not pin', async () => {
    await project.install('@acme/kit', '0.1.0', { edit: addWorkspace });
    await project.install('@acme/kit', '0.2.0', { edit: addWorkspace });
    project.config(null);
    const url = await serve();
    expect((await post(`${url}/write`, { package: '@acme/kit', scope: 'project', path: 'a.json', text: '{}' })).status).toBe(200);
    // One folder for the package, whatever its version.
    expect(fs.existsSync(project.at('data/@acme/kit/a.json'))).toBe(true);
  });

  it('refuses a package the project does not use, or can\'t use here, with 403, and touches nothing', async () => {
    await usePackages();
    const url = await serve();
    for (const [route, call] of [
      ['list', () => get(`${url}/list`, { package: '@acme/other', scope: 'user' })],
      ['read', () => get(`${url}/read`, { package: '@acme/other', scope: 'project', path: 'a.json' })],
      ['write', () => post(`${url}/write`, { package: '@acme/other', scope: 'project', path: 'a.json', text: '{}' })],
      ['delete', () => post(`${url}/delete`, { package: '@acme/other', scope: 'user', path: 'a.json' })],
    ] as const) {
      const answer = await call();
      expect(answer.status, route).toBe(403);
      expect(answer.body.code, route).toBe('not-used');
      expect(answer.body.error, route).toContain('@acme/other is not a package this project uses');
    }
    expect(fs.existsSync(project.at('data'))).toBe(false);
    expect(fs.existsSync(path.join(home, 'data'))).toBe(false);
    expect(writes).toBe(0);

    const { integrity } = await project.install('@acme/kit', '0.2.0', { edit: addWorkspace });
    project.config({ '@acme/kit': { version: '0.2.0', integrity: differing(integrity) } });
    const differs = await post(`${url}/write`, { package: '@acme/kit', scope: 'project', path: 'a.json', text: '{}' });
    expect(differs).toEqual({ status: 403, body: { code: 'not-used', error: 'The installed `@acme/kit` 0.2.0 differs from the one this project was built with.' } });
  });

  it('refuses a package the project uses whose workspaces do not declare files, with 403, and touches nothing: whoever asks', async () => {
    const kit = await project.install('@acme/kit', '0.1.0');
    project.config({ '@acme/kit': { version: '0.1.0', integrity: kit.integrity } }, { package: { name: '@acme/gears', version: '0.1.0' } });
    const url = await serve();
    for (const name of ['@acme/kit', '@acme/gears']) {
      const answer = await post(`${url}/write`, { package: name, scope: 'user', path: 'a.json', text: '{}' });
      expect(answer).toEqual({
        status: 403,
        body: { code: 'no-permission', error: `${name} does not declare the permission "files", so its workspaces keep no files: add it to the package's permissions.` },
      });
      expect((await get(`${url}/list`, { package: name, scope: 'project' })).status).toBe(403);
    }
    expect(fs.existsSync(project.at('data'))).toBe(false);
    expect(fs.existsSync(path.join(home, 'data'))).toBe(false);
    expect(writes).toBe(0);
  });

  it('refuses every package on a server with no project', async () => {
    const url = await serve('');
    const answer = await post(`${url}/write`, { package: '@acme/kit', scope: 'user', path: 'a.json', text: '{}' });
    expect(answer.status).toBe(403);
    expect(answer.body.code).toBe('not-used');
  });

  it('answers a request that names no package, no scope or no path with 400', async () => {
    await usePackages();
    const url = await serve();
    const cases: [string, Promise<{ status: number; body: any }>, string][] = [
      ['no package', get(`${url}/list`, { scope: 'project' }), 'bad-request'],
      ['a bare name', get(`${url}/list`, { package: 'gears', scope: 'project' }), 'bad-request'],
      ['no scope', get(`${url}/list`, { package: '@acme/gears' }), 'bad-request'],
      ['another scope', get(`${url}/list`, { package: '@acme/gears', scope: 'global' }), 'bad-request'],
      ['no path', get(`${url}/read`, { package: '@acme/gears', scope: 'project' }), 'bad-path'],
      ['an as of neither kind', get(`${url}/read`, { package: '@acme/gears', scope: 'project', path: 'a.json', as: 'hex' }), 'bad-request'],
      ['neither text nor base64', post(`${url}/write`, { package: '@acme/gears', scope: 'project', path: 'a.json' }), 'bad-request'],
      ['text and base64', post(`${url}/write`, { package: '@acme/gears', scope: 'project', path: 'a.json', text: '{}', base64: 'e30=' }), 'bad-request'],
      ['text not a string', post(`${url}/write`, { package: '@acme/gears', scope: 'project', path: 'a.json', text: 12 }), 'bad-request'],
      ['base64 that is not', post(`${url}/write`, { package: '@acme/gears', scope: 'project', path: 'a.png', base64: 'not base64!' }), 'bad-request'],
      ['a delete with no path', post(`${url}/delete`, { package: '@acme/gears', scope: 'project' }), 'bad-path'],
    ];
    for (const [label, call, code] of cases) {
      const answer = await call;
      expect(answer.status, label).toBe(400);
      expect(answer.body.code, label).toBe(code);
      expect(typeof answer.body.error, label).toBe('string');
    }
    expect(writes).toBe(0);
  });

  it('answers a path the rules refuse with 400 bad-path, the sentence saying which rule', async () => {
    await usePackages();
    const url = await serve();
    for (const rel of ['../fluidcad.json', '/etc/passwd.json', 'a/../../b.json', '.git/config.json', 'run.js', 'page.html', 'a\\b.json', `${'x'.repeat(201)}.json`]) {
      const answer = await post(`${url}/write`, { package: '@acme/gears', scope: 'project', path: rel, text: '{}' });
      expect(answer.status, rel).toBe(400);
      expect(answer.body.code, rel).toBe('bad-path');
    }
    expect((await get(`${url}/list`, { package: '@acme/gears', scope: 'project', dir: '../..' })).body.code).toBe('bad-path');
    expect((await get(`${url}/read`, { package: '@acme/gears', scope: 'project', path: '../fluidcad.json' })).body.code).toBe('bad-path');
    expect(fs.existsSync(project.at('data'))).toBe(false);
  });

  it('answers a missing file with 404, a file over 8 MB with 413, and a write onto a folder with 409', async () => {
    await usePackages();
    const url = await serve();
    expect((await get(`${url}/read`, { package: '@acme/gears', scope: 'project', path: 'missing.json' })).status).toBe(404);
    expect((await post(`${url}/delete`, { package: '@acme/gears', scope: 'project', path: 'missing.json' })).status).toBe(404);
    const large = await post(`${url}/write`, { package: '@acme/gears', scope: 'project', path: 'big.json', base64: Buffer.alloc(PackageData.FILE_BYTES + 1).toString('base64') });
    expect(large.status).toBe(413);
    expect(large.body).toEqual({ code: 'too-large', error: '`big.json` is 8.1 MB; a file of a package\'s folder can be at most 8 MB.' });
    fs.mkdirSync(project.at('data/@acme/gears/folder.json'), { recursive: true });
    expect((await post(`${url}/write`, { package: '@acme/gears', scope: 'project', path: 'folder.json', text: '{}' })).body.code).toBe('conflict');
    expect(writes).toBe(0);
  });

  it('answers a path that a link leads out of the package\'s folder with 403', async () => {
    await usePackages();
    const url = await serve();
    fs.mkdirSync(project.at('data/@acme/gears'), { recursive: true });
    try {
      fs.symlinkSync(project.at('fluidcad.json'), project.at('data/@acme/gears/config.json'));
    } catch {
      return; // No symlinks on this platform.
    }
    const answer = await get(`${url}/read`, { package: '@acme/gears', scope: 'project', path: 'config.json' });
    expect(answer.status).toBe(403);
    expect(answer.body.code).toBe('outside');
  });

  it('ends with both of two writes to one file whole, one after the other', async () => {
    await usePackages();
    const url = await serve();
    const a = JSON.stringify({ who: 'a', pad: 'a'.repeat(200_000) });
    const b = JSON.stringify({ who: 'b', pad: 'b'.repeat(200_000) });
    const answers = await Promise.all([
      post(`${url}/write`, { package: '@acme/gears', scope: 'project', path: 'q.json', text: a }),
      post(`${url}/write`, { package: '@acme/gears', scope: 'project', path: 'q.json', text: b }),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    expect([a, b]).toContain(fs.readFileSync(project.at('data/@acme/gears/q.json'), 'utf8'));
    expect(fs.readdirSync(project.at('data/@acme/gears'))).toEqual(['q.json']);
  });

  it('leaves the project\'s .gitignore alone: the project folder is committed with the project', async () => {
    await usePackages();
    fs.writeFileSync(project.at('.gitignore'), '.fluidcad/\n');
    const url = await serve();
    await post(`${url}/write`, { package: '@acme/gears', scope: 'project', path: 'a.json', text: '{}' });
    expect(fs.readFileSync(project.at('.gitignore'), 'utf8')).toBe('.fluidcad/\n');
  });
});
