import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from './fixtures/express.ts';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createWorkspaceCatalogRouter } from '../src/routes/workspace-catalog.ts';
import { WorkspaceCatalog } from '../src/packages/workspace-catalog.ts';
import { PackageManifests } from '../src/packages/package-manifests.ts';
import { PackageOffers } from '../src/packages/package-offers.ts';
import { WORKSPACE_API_VERSION } from '../../lib/dist/sdk/version.js';
import { PackageProject } from './packages/package-project.ts';

// The workspace catalog (workspace-panels-plan WP 5.1): the workspaces and commands
// the project's packages declare, read from installed manifests and from
// the project's own `package` block, never by running package code. It
// lists what the feature catalog offers features from: the packages the
// project pins, then the library's newest version of each it does not pin.
// The packages are the `@acme/kit` fixtures with a workspace written into
// their manifests, in a temp library (`FLUIDCAD_PACKAGES`).

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><rect width="10" height="10"/></svg>\n';

const UI_FILES: Record<string, string> = {
  'ui/sheets.html': '<!doctype html>\n<title>Sheets</title>\n',
  'ui/sheets.js': "document.body.textContent = 'Sheets';\n",
  'ui/icons/sheets.svg': SVG,
  'ui/icons/fit.svg': SVG,
  'ui/icons/nest.svg': SVG,
  // Shipped, but a declaration names it nowhere.
  'ui/icons/spare.png': 'PNG',
};

const PERMISSIONS = ['scene:read', 'selection'];

const WORKSPACE = {
  id: 'sheets',
  title: 'Cut sheets',
  entry: 'ui/sheets.html',
  slot: 'split',
  scenes: ['part'],
  when: 'sheetMetal',
  whenMissing: 'This model has no flat part to nest.',
  icon: 'ui/icons/sheets.svg',
  commands: [{ id: 'fit', title: 'Fit the sheets to the workspace', icon: 'ui/icons/fit.svg', shortcut: 'mod+shift+f' }],
};

const COMMANDS = [
  { id: 'nest', title: 'Nest parts', icon: 'ui/icons/nest.svg', shortcut: 'np', run: { workspace: 'sheets', args: { action: 'nest' } } },
  { id: 'dxf', title: 'Export sheets', run: { output: 'flat-pattern' } },
];

let project: PackageProject;
let server: http.Server | null = null;

/** Write the workspace, its commands and its `ui/` files into an installed copy, as pack would have. */
function addWorkspace(dir: string, edit: (manifest: Record<string, any>) => void = () => {}): void {
  for (const [rel, content] of Object.entries(UI_FILES)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  const file = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.permissions = [...PERMISSIONS];
  manifest.workspaces = [structuredClone(WORKSPACE)];
  manifest.commands = structuredClone(COMMANDS);
  manifest.files = [...manifest.files, ...Object.keys(UI_FILES)].sort();
  edit(manifest);
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
}

/** Install `@acme/kit` with the workspace and pin it. */
async function pinKit(version = '0.1.0', edit?: (manifest: Record<string, any>) => void): Promise<{ dir: string; integrity: string }> {
  const installed = await project.install('@acme/kit', version, { edit: (dir) => addWorkspace(dir, edit) });
  project.config({ '@acme/kit': { version, integrity: installed.integrity } });
  return installed;
}

async function serve(options: { pages?: boolean } = {}): Promise<string> {
  const app = express();
  app.use('/api', createWorkspaceCatalogRouter(project.root, options));
  // What the app answers for a path no route takes: the asset route must never fall through to it.
  app.use((_req, res) => res.status(200).send('<!doctype html><title>app</title>'));
  server = http.createServer(app);
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', () => resolve()));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
}

function asset(base: string, key: string, file: string): Promise<Response> {
  return fetch(`${base}/workspaces/asset?workspace=${encodeURIComponent(key)}&path=${encodeURIComponent(file)}`);
}

beforeEach(() => {
  project = new PackageProject('fluidcad-workspace-catalog-');
  PackageManifests.forget();
});

afterEach(async () => {
  if (server) {
    await new Promise<void>(resolve => server!.close(() => resolve()));
    server = null;
  }
  project.dispose();
});

describe('the workspace catalog lists packages', () => {
  it('lists a pinned package\'s workspaces and commands with keyed ids, the declaration, the package and its permissions', async () => {
    await pinKit();
    const pkg = { name: '@acme/kit', version: '0.1.0', availability: 'dependency' };
    expect(WorkspaceCatalog.of(project.root)).toEqual({
      workspaces: [{ ...WORKSPACE, id: '@acme/kit:sheets', package: pkg, permissions: PERMISSIONS }],
      commands: [
        // The workspace a command opens is keyed as the workspace is; an output stays as written.
        { ...COMMANDS[0], id: '@acme/kit:nest', run: { workspace: '@acme/kit:sheets', args: { action: 'nest' } }, package: pkg, permissions: PERMISSIONS },
        { ...COMMANDS[1], id: '@acme/kit:dxf', package: pkg, permissions: PERMISSIONS },
      ],
    });
  });

  it('lists no workspace, nor a command that opens one, where the engine serves no pages', async () => {
    await pinKit();
    const { workspaces, commands } = await (await fetch(`${await serve({ pages: false })}/workspaces/catalog`)).json();
    expect(workspaces).toEqual([]);
    expect(commands.map((command: { id: string }) => command.id)).toEqual(['@acme/kit:dxf']);
  });

  it('carries a declared shortcut on a command and on a title bar button, and binds nothing', async () => {
    await pinKit();
    const { workspaces, commands } = WorkspaceCatalog.of(project.root);
    expect(commands.map((command) => [command.id, command.shortcut])).toEqual([['@acme/kit:nest', 'np'], ['@acme/kit:dxf', undefined]]);
    expect(workspaces[0].commands).toEqual([{ id: 'fit', title: 'Fit the sheets to the workspace', icon: 'ui/icons/fit.svg', shortcut: 'mod+shift+f' }]);
  });

  it('carries where a workspace is opened from: its rail button, and the toolbar group of a command', async () => {
    await pinKit('0.1.0', (manifest) => {
      manifest.workspaces[0].rail = true;
      manifest.commands[0].toolbar = 'sheet-metal';
    });
    const { workspaces, commands } = WorkspaceCatalog.of(project.root);
    expect(workspaces[0]).toMatchObject({ id: '@acme/kit:sheets', rail: true, icon: 'ui/icons/sheets.svg' });
    // A toolbar button that opens a workspace: a command with a toolbar whose run names the workspace.
    expect(commands[0]).toMatchObject({ id: '@acme/kit:nest', toolbar: 'sheet-metal', run: { workspace: '@acme/kit:sheets' } });
    expect(commands[1]).not.toHaveProperty('toolbar');
  });

  it('drops a rail or toolbar button an installed manifest declares without an icon, and keeps the workspace and the command', async () => {
    await pinKit('0.1.0', (manifest) => {
      manifest.workspaces[0].rail = true;
      delete manifest.workspaces[0].icon;
      manifest.commands[1].toolbar = 'sheet-metal';
    });
    const { workspaces, commands } = WorkspaceCatalog.of(project.root);
    expect(workspaces.map((workspace) => [workspace.id, workspace.rail])).toEqual([['@acme/kit:sheets', undefined]]);
    expect(commands.map((command) => [command.id, command.toolbar])).toEqual([['@acme/kit:nest', undefined], ['@acme/kit:dxf', undefined]]);
  });

  it('lists the library\'s newest version of a package the project does not pin, saying it is from the library; and only the pinned one of one it does', async () => {
    const older = await project.install('@acme/kit', '0.1.0', { edit: (dir) => addWorkspace(dir) });
    await project.install('@acme/kit', '0.2.0', { edit: (dir) => addWorkspace(dir, (m) => { m.workspaces[0].title = 'Cut sheets 2'; }) });
    project.config(null);
    const unpinned = WorkspaceCatalog.of(project.root);
    expect(unpinned.workspaces.map((workspace) => [workspace.id, workspace.title, workspace.package])).toEqual([
      ['@acme/kit:sheets', 'Cut sheets 2', { name: '@acme/kit', version: '0.2.0', availability: 'library' }],
    ]);
    expect(unpinned.commands.map((command) => [command.id, command.package?.availability])).toEqual([
      ['@acme/kit:nest', 'library'], ['@acme/kit:dxf', 'library'],
    ]);

    project.config({ '@acme/kit': { version: '0.1.0', integrity: older.integrity } });
    expect(WorkspaceCatalog.of(project.root).workspaces.map((workspace) => [workspace.id, workspace.title, workspace.package])).toEqual([
      ['@acme/kit:sheets', 'Cut sheets', { name: '@acme/kit', version: '0.1.0', availability: 'dependency' }],
    ]);
  });

  it('lists the pins first, then the library\'s packages, and keys two publishers\' workspaces apart', async () => {
    const acme = await project.install('@acme/kit', '0.1.0', { edit: (dir) => addWorkspace(dir) });
    fs.cpSync(acme.dir, project.packageDir('@bea-tools/kit', '0.1.0'), { recursive: true });
    fs.cpSync(acme.dir, project.packageDir('@zed/kit', '0.1.0'), { recursive: true });
    const zed = project.packageDir('@zed/kit', '0.1.0');
    const { TreeHash } = await import('../src/packages/tree-hash.ts');
    project.config({ '@zed/kit': { version: '0.1.0', integrity: TreeHash.ofDirectorySync(zed) } });
    expect(WorkspaceCatalog.of(project.root).workspaces.map((workspace) => [workspace.id, workspace.package?.availability])).toEqual([
      ['@zed/kit:sheets', 'dependency'], ['@acme/kit:sheets', 'library'], ['@bea-tools/kit:sheets', 'library'],
    ]);
  });

  it('lists a pin whose tree differs with the resolver\'s sentence as its problem, and a pin installed nowhere as nothing', async () => {
    const { integrity } = await project.install('@acme/kit', '0.1.0', { edit: (dir) => addWorkspace(dir) });
    project.config({ '@acme/kit': { version: '0.1.0', integrity: integrity.replace(/.=$/, 'A=') } });
    const { workspaces, commands } = WorkspaceCatalog.of(project.root);
    expect(workspaces).toHaveLength(1);
    expect(workspaces[0]).toMatchObject({
      id: '@acme/kit:sheets',
      package: { availability: 'dependency' },
      problem: 'The installed `@acme/kit` 0.1.0 differs from the one this project was built with.',
    });
    expect(commands.map((command) => command.problem)).toEqual([workspaces[0].problem, workspaces[0].problem]);

    project.config({ '@acme/kit': { version: '0.3.0', integrity } });
    expect(WorkspaceCatalog.of(project.root)).toEqual({ workspaces: [], commands: [] });
  });

  it('lists the project\'s own package from its fluidcad.json, with no package, and not an installed copy of it', async () => {
    await project.install('@acme/kit', '0.1.0', { edit: (dir) => addWorkspace(dir) });
    project.config(null, {
      package: {
        name: '@acme/kit',
        version: '0.3.0',
        permissions: ['selection'],
        workspaces: [{ id: 'plates', title: 'Plates', entry: 'ui/plates.html' }],
        commands: [{ id: 'open', title: 'Open plates', run: { workspace: 'plates' } }],
      },
    });
    expect(WorkspaceCatalog.of(project.root)).toEqual({
      workspaces: [{ id: '@acme/kit:plates', title: 'Plates', entry: 'ui/plates.html', slot: 'split', package: null, permissions: ['selection'] }],
      commands: [{ id: '@acme/kit:open', title: 'Open plates', run: { workspace: '@acme/kit:plates' }, package: null, permissions: ['selection'] }],
    });
  });

  it('lists the project\'s own package beside the packages it pins and the library\'s', async () => {
    const acme = await project.install('@acme/kit', '0.1.0', { edit: (dir) => addWorkspace(dir) });
    project.config({ '@acme/kit': { version: '0.1.0', integrity: acme.integrity } }, {
      package: { name: '@acme/gears', version: '0.1.0', workspaces: [{ id: 'teeth', title: 'Teeth', entry: 'ui/teeth.html' }] },
    });
    expect(WorkspaceCatalog.of(project.root).workspaces.map((workspace) => [workspace.id, workspace.package?.name ?? null, workspace.permissions])).toEqual([
      ['@acme/kit:sheets', '@acme/kit', PERMISSIONS], ['@acme/gears:teeth', null, []],
    ]);
  });

  it('lists nothing of a project whose package block is broken, of a package that declares nothing, or without a project', async () => {
    const { integrity } = await project.install('@acme/kit', '0.1.0');
    project.config({ '@acme/kit': { version: '0.1.0', integrity } }, {
      package: { name: '@acme/gears', version: '0.1.0', workspaces: [{ id: 'teeth', title: 'Teeth' }] },
    });
    expect(WorkspaceCatalog.of(project.root)).toEqual({ workspaces: [], commands: [] });
    expect(WorkspaceCatalog.of(null)).toEqual({ workspaces: [], commands: [] });
    expect(WorkspaceCatalog.of('')).toEqual({ workspaces: [], commands: [] });
  });

  it('leaves a malformed workspace of an installed manifest out and keeps the rest, and drops a permission it does not know', async () => {
    await pinKit('0.1.0', (manifest) => {
      manifest.permissions.push('network', 'clipboard');
      manifest.workspaces.push({ id: 'broken', title: 'Broken', entry: '../outside.html' });
      manifest.commands[0].shortcut = 'cmd+n';
    });
    const { workspaces, commands } = WorkspaceCatalog.of(project.root);
    expect(workspaces.map((workspace) => workspace.id)).toEqual(['@acme/kit:sheets']);
    expect(workspaces[0].permissions).toEqual(PERMISSIONS);
    // A malformed shortcut is dropped; its command stays.
    expect(commands.map((command) => [command.id, command.shortcut])).toEqual([['@acme/kit:nest', undefined], ['@acme/kit:dxf', undefined]]);
  });
});

describe('the workspace catalog and the workspace API (WP 5.4)', () => {
  it('gives the workspaces of a package packed against a newer workspace API a problem, and nothing else of it', async () => {
    const { dir } = await pinKit('0.1.0', (manifest) => {
      manifest.workspaceApi = WORKSPACE_API_VERSION + 1;
    });
    const { workspaces, commands } = WorkspaceCatalog.of(project.root);
    expect(workspaces.map((workspace) => [workspace.id, workspace.problem])).toEqual([[
      '@acme/kit:sheets',
      `@acme/kit 0.1.0's workspaces need a newer FluidCAD (workspace API ${WORKSPACE_API_VERSION + 1}; this one has ${WORKSPACE_API_VERSION}). Its features and parts still work.`,
    ]]);
    // The declaration is listed as it is, so the page lists the launcher refused.
    expect(workspaces[0]).toMatchObject({ ...WORKSPACE, id: '@acme/kit:sheets', permissions: PERMISSIONS });
    // The commands carry no problem of their own: one that opens the workspace is refused with its launcher on the page.
    expect(commands.map((command) => [command.id, command.problem])).toEqual([['@acme/kit:nest', undefined], ['@acme/kit:dxf', undefined]]);
    // The package itself is usable: its features are offered, its icons served.
    expect(PackageOffers.of(project.root).map((offer) => [offer.name, offer.problem])).toEqual([['@acme/kit', undefined]]);
    expect(WorkspaceCatalog.asset(project.root, '@acme/kit:sheets', 'ui/icons/sheets.svg')).toEqual({ file: fs.realpathSync(path.join(dir, 'ui/icons/sheets.svg')) });
  });

  it('opens the workspaces of a package packed against this engine\'s workspace API, or before workspaceApi was written', async () => {
    await pinKit('0.1.0', (manifest) => {
      manifest.workspaceApi = WORKSPACE_API_VERSION;
    });
    expect(WorkspaceCatalog.of(project.root).workspaces.map((workspace) => workspace.problem)).toEqual([undefined]);
    await pinKit('0.2.0');
    expect(WorkspaceCatalog.of(project.root).workspaces.map((workspace) => workspace.problem)).toEqual([undefined]);
  });

  it('keeps the resolver\'s sentence over the workspace API\'s when the package can\'t be used here at all', async () => {
    const { integrity } = await pinKit('0.1.0', (manifest) => {
      manifest.workspaceApi = WORKSPACE_API_VERSION + 1;
    });
    project.config({ '@acme/kit': { version: '0.1.0', integrity: integrity.replace(/.=$/, (end) => (end === 'A=' ? 'B=' : 'A=')) } });
    const [workspace] = WorkspaceCatalog.of(project.root).workspaces;
    expect(workspace.problem).toBeDefined();
    expect(workspace.problem).not.toMatch(/workspace API/);
  });
});

describe('GET /api/workspaces/catalog', () => {
  it('answers the catalog, with the workspace API this engine speaks', async () => {
    await pinKit();
    const base = await serve();
    const res = await fetch(`${base}/workspaces/catalog`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ api: WORKSPACE_API_VERSION, ...JSON.parse(JSON.stringify(WorkspaceCatalog.of(project.root))) });
  });

  it('answers an empty catalog for a project with no package', async () => {
    project.config(null);
    const base = await serve();
    expect(await (await fetch(`${base}/workspaces/catalog`)).json()).toEqual({ api: WORKSPACE_API_VERSION, workspaces: [], commands: [] });
  });
});

describe('GET /api/workspaces/asset', () => {
  it('serves an icon with ImageAssets\' headers, by a workspace\'s key or a command\'s', async () => {
    const { dir } = await pinKit();
    const base = await serve();
    const res = await asset(base, '@acme/kit:sheets', 'ui/icons/sheets.svg');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/svg+xml');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(await res.text()).toBe(fs.readFileSync(`${dir}/ui/icons/sheets.svg`, 'utf8'));
    expect((await asset(base, '@acme/kit:nest', 'ui/icons/nest.svg')).status).toBe(200);
    expect((await asset(base, '@acme/kit:sheets', 'ui/icons/spare.png')).headers.get('content-type')).toBe('image/png');
  });

  it('serves a library package\'s icon, and the project\'s own from its ui/ folder', async () => {
    await project.install('@acme/kit', '0.1.0', { edit: (dir) => addWorkspace(dir) });
    project.config(null, {
      package: { name: '@acme/gears', version: '0.1.0', workspaces: [{ id: 'teeth', title: 'Teeth', entry: 'ui/teeth.html', icon: 'ui/teeth.svg' }] },
    });
    project.write('ui/teeth.svg', SVG);
    project.write('ui/teeth.html', '<!doctype html>\n');
    const base = await serve();
    expect((await asset(base, '@acme/kit:sheets', 'ui/icons/sheets.svg')).status).toBe(200);
    const own = await asset(base, '@acme/gears:teeth', 'ui/teeth.svg');
    expect(own.status).toBe(200);
    expect(await own.text()).toBe(SVG);
    expect((await asset(base, '@acme/gears:teeth', 'ui/missing.svg')).status).toBe(404);
  });

  it('refuses a path outside ui/', async () => {
    const { dir } = await pinKit();
    const base = await serve();
    for (const file of ['standoff.svg', './ui/icons/sheets.svg', 'ui/../standoff.svg', '../../../etc/passwd', '/etc/passwd', 'ui\\icons\\sheets.svg']) {
      const res = await asset(base, '@acme/kit:sheets', file);
      expect(res.status, file).toBe(403);
      expect((await res.json()).error, file).toContain('is not a path under ui/');
    }
    // The feature's icon exists in the package and is listed in its manifest, but not under ui/.
    expect(fs.existsSync(`${dir}/standoff.svg`)).toBe(true);
  });

  it('refuses a path the manifest does not list, though the file is there', async () => {
    const { dir } = await project.install('@acme/kit', '0.1.0', { edit: (copy) => addWorkspace(copy) });
    project.config(null);
    fs.writeFileSync(`${dir}/ui/icons/unlisted.svg`, SVG);
    const base = await serve();
    const res = await asset(base, '@acme/kit:sheets', 'ui/icons/unlisted.svg');
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("@acme/kit ships no 'ui/icons/unlisted.svg'");
  });

  it('refuses a listed path that leads outside the package\'s ui/ through a link', async () => {
    const { dir } = await project.install('@acme/kit', '0.1.0', {
      edit: (copy) => addWorkspace(copy, (manifest) => { manifest.files.push('ui/icons/linked.svg'); }),
    });
    project.config(null);
    // Planted after the install: an installed tree holds files only.
    fs.symlinkSync(path.join(dir, 'standoff.svg'), path.join(dir, 'ui/icons/linked.svg'));
    const base = await serve();
    const res = await asset(base, '@acme/kit:sheets', 'ui/icons/linked.svg');
    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain("leads outside @acme/kit's ui/");
  });

  it('answers 415 for a shipped file that is no image: a page is never served here', async () => {
    await pinKit();
    const base = await serve();
    for (const file of ['ui/sheets.html', 'ui/sheets.js']) {
      const res = await asset(base, '@acme/kit:sheets', file);
      expect(res.status, file).toBe(415);
    }
  });

  it('answers 404 for a key the catalog does not list, and serves nothing of a package that can\'t be used here', async () => {
    const { integrity } = await pinKit();
    const base = await serve();
    expect((await asset(base, '@acme/kit:plates', 'ui/icons/sheets.svg')).status).toBe(404);
    expect((await asset(base, '@bea-tools/kit:sheets', 'ui/icons/sheets.svg')).status).toBe(404);
    expect((await asset(base, 'sheets', 'ui/icons/sheets.svg')).status).toBe(404);

    project.config({ '@acme/kit': { version: '0.1.0', integrity: integrity.replace(/.=$/, 'A=') } });
    const differs = await asset(base, '@acme/kit:sheets', 'ui/icons/sheets.svg');
    expect(differs.status).toBe(404);
    expect((await differs.json()).error).toBe('The installed `@acme/kit` 0.1.0 differs from the one this project was built with.');
  });

  it('answers 400 without a workspace or a path, never the app\'s page', async () => {
    await pinKit();
    const base = await serve();
    for (const query of ['', '?workspace=%40acme%2Fkit%3Asheets', '?path=ui/icons/sheets.svg']) {
      const res = await fetch(`${base}/workspaces/asset${query}`);
      expect(res.status, query).toBe(400);
      expect(res.headers.get('content-type'), query).toContain('application/json');
    }
  });
});
