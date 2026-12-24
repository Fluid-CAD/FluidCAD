import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from '../fixtures/express.ts';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ArchiveFixture } from '../packages/archive-fixture.ts';
import { createPackagesRouter } from '../../src/routes/packages.ts';
import { PackageArchive } from '../../src/packages/package-archive.ts';
import { PackageRoots, type PackageTarget } from '../../src/packages/package-roots.ts';
import { TreeHash } from '../../src/packages/tree-hash.ts';
import { normalizePath } from '../../src/normalize-path.ts';
import { readProjectConfig } from '../../src/project-config.ts';

// The package routes over a temp project and a temp library, with no scene
// and no engine: installing reads only the archive. Packages install only
// from the hub (HD31), so no route takes an archive: the tokens come from
// `PackageArchive.inspect` in-process, as the hub download makes them.
// FLUIDCAD_PACKAGES points at the temp library, and HOME (with
// XDG_CONFIG_HOME and APPDATA) at a temp folder, so the "New packages go to"
// setting read here is this test's, not the developer's.

const ENV_KEYS = ['FLUIDCAD_PACKAGES', 'HOME', 'XDG_CONFIG_HOME', 'APPDATA'] as const;
let saved: Record<string, string | undefined>;
let tmp: string;
let project: string;
let library: string;
let servers: http.Server[];

async function serve(projectPath: string): Promise<string> {
  const app = express();
  app.use(express.json());
  app.use('/api', createPackagesRouter({ projectPath }));
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
}

async function call(url: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
  const res = await fetch(url, init);
  return { status: res.status, body: await res.json() };
}

/** An archive inspected in-process into `target`'s scratch, as the hub download inspects one: `{ body: { token, integrity } }`. */
async function inspect(options: Parameters<typeof ArchiveFixture.zip>[0] = {}, target: PackageTarget = 'library') {
  const inspection = await PackageArchive.inspect(await ArchiveFixture.zip(options), {
    root: PackageRoots.rootFor(target, project),
    engineVersion: ArchiveFixture.ENGINE,
  });
  return { body: inspection };
}

function postJson(url: string, body: unknown) {
  return call(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

function writable(dir: string): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const child = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      writable(child);
    } else if (entry.isFile()) {
      fs.chmodSync(child, 0o644);
    }
  }
}

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  tmp = normalizePath(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-packages-route-'))));
  project = path.posix.join(tmp, 'project');
  library = path.posix.join(tmp, 'library');
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, 'fluidcad.json'), JSON.stringify({ engine: ArchiveFixture.ENGINE }));
  process.env.FLUIDCAD_PACKAGES = library;
  process.env.HOME = path.join(tmp, 'home');
  process.env.XDG_CONFIG_HOME = path.join(tmp, 'home');
  process.env.APPDATA = path.join(tmp, 'home');
  PackageRoots.forget();
  servers = [];
});

afterEach(async () => {
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = saved[key];
    }
  }
  PackageRoots.forget();
  writable(tmp);
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('no upload route (HD31)', () => {
  it('answers 404 for POST /api/packages/inspect, and holds nothing', async () => {
    const base = await serve(project);
    const res = await fetch(`${base}/packages/inspect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip' },
      body: new Uint8Array(await ArchiveFixture.zip()),
    });
    expect(res.status).toBe(404);
    expect(fs.existsSync(library)).toBe(false);
  });
});

describe('POST /api/packages/install', () => {
  it("installs an inspected archive under its manifest's name, pinned and listed by that name", async () => {
    const base = await serve(project);
    const inspected = await inspect();
    const installed = await postJson(`${base}/packages/install`, { token: inspected.body.token, target: 'library', pin: true });
    expect(installed.status).toBe(200);
    expect(installed.body).toMatchObject({ name: '@acme/kit', status: 'installed', pin: 'pinned' });
    expect(installed.body.directory).toBe(path.posix.join(library, '@acme', 'kit', '0.1.0'));
    expect(readProjectConfig(project).dependencies).toEqual({ '@acme/kit': { version: '0.1.0', integrity: inspected.body.integrity } });
    const listed = await call(`${base}/packages`);
    expect(listed.body.library.packages.map((p: any) => `${p.name}@${p.version}`)).toEqual(['@acme/kit@0.1.0']);
  });

  it('drops a declined inspection on discard, after which install finds nothing', async () => {
    const base = await serve(project);
    const inspected = await inspect();
    expect(fs.readdirSync(path.join(library, '.tmp'))).toHaveLength(1);
    expect((await postJson(`${base}/packages/discard`, { token: inspected.body.token })).body).toEqual({ success: true });
    expect(fs.existsSync(path.join(library, '.tmp'))).toBe(false);
    const gone = await postJson(`${base}/packages/install`, { token: inspected.body.token, target: 'library' });
    expect(gone.status).toBe(404);
    expect(gone.body).toEqual({ code: 'unknown-token', error: 'That inspected package is gone (installed already, or it expired); start the install again.' });
  });

  it('installs into the library without pinning, and into the project with a pin', async () => {
    const base = await serve(project);

    const first = await inspect();
    const intoLibrary = await postJson(`${base}/packages/install`, { token: first.body.token, target: 'library' });
    expect(intoLibrary.status).toBe(200);
    expect(intoLibrary.body).toMatchObject({ target: 'library', status: 'installed', pin: null });
    expect(readProjectConfig(project).dependencies).toBeNull();

    const second = await inspect();
    const intoProject = await postJson(`${base}/packages/install`, { token: second.body.token, target: 'project' });
    expect(intoProject.body).toMatchObject({ target: 'project', status: 'installed', pin: 'pinned' });
    expect(readProjectConfig(project).dependencies).toEqual({ '@acme/kit': { version: '0.1.0', integrity: second.body.integrity } });
    expect(await TreeHash.ofDirectory(intoProject.body.directory)).toBe(second.body.integrity);
  });

  it('pins a library install on request, and refuses a pin to another version with a 409', async () => {
    const base = await serve(project);
    const first = await inspect();
    expect((await postJson(`${base}/packages/install`, { token: first.body.token, target: 'library', pin: true })).body.pin).toBe('pinned');

    const newer = await inspect({ version: '0.2.0' });
    const refused = await postJson(`${base}/packages/install`, { token: newer.body.token, target: 'library', pin: true });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('version-change');
    expect(fs.existsSync(path.join(library, '@acme', 'kit', '0.2.0'))).toBe(false);
  });

  it('answers 409 for other contents under the same version, and replaces them when asked', async () => {
    const base = await serve(project);
    const first = await inspect();
    await postJson(`${base}/packages/install`, { token: first.body.token, target: 'library' });

    const files = ArchiveFixture.defaultFiles();
    files['index.js'] += '// changed\n';
    const other = await inspect({ files });
    const conflict = await postJson(`${base}/packages/install`, { token: other.body.token, target: 'library' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('conflict');

    const again = await inspect({ files });
    const replaced = await postJson(`${base}/packages/install`, { token: again.body.token, target: 'library', replace: true });
    expect(replaced.body.status).toBe('replaced');
  });

  it('refuses a malformed body, a token that is gone, and a project target with no project', async () => {
    const base = await serve(project);
    expect((await postJson(`${base}/packages/install`, { token: 'x', target: 'elsewhere' })).status).toBe(400);
    const gone = await postJson(`${base}/packages/install`, { token: 'not-a-token', target: 'library' });
    expect(gone.status).toBe(404);
    expect(gone.body.code).toBe('unknown-token');

    const noProject = await serve('');
    const inspected = await inspect();
    expect((await postJson(`${noProject}/packages/install`, { token: inspected.body.token, target: 'project' })).status).toBe(400);
  });
});

describe('a package that opens a suffix a pinned package opens (WP 4.3)', () => {
  /** An archive of `name` whose split workspace opens `.job.json` files. */
  function job(name: string, version = '0.1.0') {
    const files = { ...ArchiveFixture.defaultFiles(), 'ui/sheets.html': '<!doctype html>\n' };
    return inspect({
      name,
      version,
      files,
      manifest: {
        workspaces: [{ id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.html', slot: 'split' }],
        documents: [{ id: 'job', suffix: '.job.json', title: 'Nesting job', workspace: 'sheets', subject: 'field' }],
        workspaceApi: 1,
      },
    });
  }

  it('installs it into the library, refuses to pin it with a 409 naming both, leaves the project as it was, and tells what changed only on success', async () => {
    let changes = 0;
    const app = express();
    app.use(express.json());
    app.use('/api', createPackagesRouter({ projectPath: project, onChanged: () => { changes += 1; } }));
    const server = http.createServer(app);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;

    const kit = await job('@acme/kit');
    expect((await postJson(`${base}/packages/install`, { token: kit.body.token, target: 'library', pin: true })).body.pin).toBe('pinned');
    const nest = await job('@bea/nest');
    const intoLibrary = await postJson(`${base}/packages/install`, { token: nest.body.token, target: 'library' });
    expect(intoLibrary.status).toBe(200);
    expect(changes).toBe(2);
    const config = fs.readFileSync(path.join(project, 'fluidcad.json'), 'utf8');

    const newer = await job('@bea/nest', '0.2.0');
    const refused = await postJson(`${base}/packages/install`, { token: newer.body.token, target: 'library', pin: true });
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('document-suffix');
    expect(refused.body.error).toContain('@bea/nest opens .job.json files (Nesting job), and @acme/kit, which this project uses, already opens them');
    expect(fs.readFileSync(path.join(project, 'fluidcad.json'), 'utf8')).toBe(config);
    expect(fs.existsSync(path.join(library, '@bea', 'nest', '0.2.0'))).toBe(false);
    const copied = await postJson(`${base}/packages/copy`, { name: '@bea/nest', version: '0.1.0', to: 'project' });
    expect(copied.status).toBe(200);
    expect(readProjectConfig(project).dependencies).toEqual({ '@acme/kit': { version: '0.1.0', integrity: kit.body.integrity } });
    expect(changes).toBe(3);
  });
});

describe('GET, copy and DELETE', () => {
  it('lists both roots and the pins with where each is installed', async () => {
    const base = await serve(project);
    const first = await inspect();
    await postJson(`${base}/packages/install`, { token: first.body.token, target: 'library', pin: true });
    fs.writeFileSync(path.join(project, 'fluidcad.json'), JSON.stringify({
      engine: ArchiveFixture.ENGINE,
      dependencies: {
        '@acme/kit': { version: '0.1.0', integrity: first.body.integrity },
        '@acme/gears': { version: '1.2.0', integrity: first.body.integrity },
      },
    }));

    const { status, body } = await call(`${base}/packages`);
    expect(status).toBe(200);
    expect(body.library.path).toBe(library);
    expect(body.library.packages.map((p: any) => `${p.name}@${p.version}`)).toEqual(['@acme/kit@0.1.0']);
    expect(body.project).toEqual({ path: path.posix.join(project, 'packages'), packages: [] });
    expect(body.pins.map((p: any) => [p.name, p.availability])).toEqual([['@acme/gears', 'missing'], ['@acme/kit', 'library']]);
    expect(body.defaultTarget).toBe('library');
  });

  it('copies into the project and back, and removes from either root', async () => {
    const base = await serve(project);
    const first = await inspect();
    await postJson(`${base}/packages/install`, { token: first.body.token, target: 'library', pin: true });

    const copied = await postJson(`${base}/packages/copy`, { name: '@acme/kit', version: '0.1.0', to: 'project' });
    expect(copied.status).toBe(200);
    expect(copied.body).toMatchObject({ target: 'project', integrity: first.body.integrity });

    const fromLibrary = await call(`${base}/packages/@acme/kit/0.1.0?target=library`, { method: 'DELETE' });
    expect(fromLibrary.status).toBe(200);
    expect(fromLibrary.body).toMatchObject({ removed: { target: 'library', version: '0.1.0' }, strandedPin: null });

    // The only version left, named by package alone; now nothing installs the pin.
    const fromProject = await call(`${base}/packages/@acme/kit?target=project`, { method: 'DELETE' });
    expect(fromProject.body.strandedPin).toMatchObject({ name: '@acme/kit', availability: 'missing' });

    // Taken out of the project altogether, the pin goes too.
    const dropped = await call(`${base}/packages/@acme/kit?target=project&unpin=1`, { method: 'DELETE' });
    expect(dropped.body).toEqual({ removed: [], unpinned: true });
    expect((await call(`${base}/packages`)).body.pins).toEqual([]);

    const absent = await call(`${base}/packages/@acme/kit/0.1.0`, { method: 'DELETE' });
    expect(absent.status).toBe(400);
    expect(absent.body.code).toBe('not-installed');
    expect((await call(`${base}/packages/@acme/kit/0.1.0?target=nowhere`, { method: 'DELETE' })).status).toBe(400);
    expect((await postJson(`${base}/packages/copy`, { name: 'kit', version: '0.1.0', to: 'project' })).status).toBe(400);
  });
});
