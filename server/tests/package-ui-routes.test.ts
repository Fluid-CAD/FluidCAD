// Whole and first: a part of it alone runs into its import cycles.
import '../../lib/dist/index.js';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from './fixtures/express.ts';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createHostGuard } from '../src/host-guard.ts';
import { createHtmlViewRouter } from '../src/routes/html-view.ts';
import { createPackageUiRouter } from '../src/routes/package-ui.ts';
import { HtmlDocuments } from '../src/html-view/html-document.ts';
import { HtmlViews } from '../src/html-view/html-views.ts';
import { PackageLayout } from '../src/packages/package-manifest.ts';
import { PackageManifests } from '../src/packages/package-manifests.ts';
import { PackageUi } from '../src/packages/package-ui.ts';
import { WorkspaceKit } from '../src/html-view/workspace-kit.ts';
import { PackageProject } from './packages/package-project.ts';

// The pages of package workspaces (docs/workspace-panels-plan.md, 2.11, WP 5.2):
// a package's ui/ folder served under /api/package-ui/ with the isolation of
// an HTML view. A header test is not proof of isolation (a real browser is),
// but every answer must carry the headers that make it so, and the route
// must serve nothing but the ui/ files of a package the workspace catalog lists.
// The packages are the `@acme/kit` fixtures with a workspace and a ui/ folder
// written into them, in a temp library (`FLUIDCAD_PACKAGES`).

const PAGE = '<!doctype html>\n<title>Sheets</title>\n<link rel="stylesheet" href="sheets.css">\n<script type="module" src="sheets.js"></script>\n';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const UI_FILES: Record<string, string | Buffer> = {
  'ui/sheets.html': PAGE,
  'ui/sheets.css': 'body { margin: 0; }\n',
  'ui/sheets.js': "import { label } from './lib/label.mjs';\ndocument.body.textContent = label;\n",
  'ui/lib/label.mjs': "export const label = 'Sheets';\n",
  'ui/data/sizes.json': '{ "a4": [210, 297] }\n',
  'ui/img/sheet.png': PNG,
  'ui/icons/sheets.svg': '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>\n',
  'ui/fonts/label.woff2': 'wOF2',
};

const WORKSPACE = { id: 'sheets', title: 'Cut sheets', entry: 'ui/sheets.html', slot: 'split' };

/** Every header a browser reads as permission to read a response from another origin. */
const CORS_HEADERS = [
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-allow-methods',
  'access-control-allow-headers',
  'access-control-expose-headers',
  'access-control-max-age',
];

let project: PackageProject;
let server: http.Server | null = null;
let port = 0;

type Answer = { status: number; headers: http.IncomingHttpHeaders; buffer: Buffer; text: string; body: any };

/** A request sent as written: the path is not normalized (`..` stays), and the Host can be anything. */
function request(pathname: string, options: { method?: string; host?: string; headers?: Record<string, string> } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method: options.method ?? 'GET',
      path: pathname,
      headers: { host: options.host ?? `127.0.0.1:${port}`, ...options.headers },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        const text = buffer.toString('utf8');
        let body: any = null;
        try {
          body = JSON.parse(text);
        } catch {
          body = null;
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, buffer, text, body });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

/** Write the workspace and its `ui/` files into an installed copy, as pack would have. */
function addWorkspace(dir: string, edit: (manifest: Record<string, any>) => void = () => {}): void {
  for (const [rel, content] of Object.entries(UI_FILES)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  const file = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  manifest.workspaces = [structuredClone(WORKSPACE)];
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

/** Make the project a package that declares a workspace, with these files in its `ui/`. */
function ownPackage(files: Record<string, string | Buffer> = { 'ui/teeth.html': '<!doctype html>\n<title>Teeth</title>\n', 'ui/teeth.js': 'void 0;\n' }): void {
  project.config(null, {
    package: { name: '@acme/gears', version: '0.1.0', workspaces: [{ id: 'teeth', title: 'Teeth', entry: 'ui/teeth.html' }] },
  });
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(project.at(rel)), { recursive: true });
    fs.writeFileSync(project.at(rel), content);
  }
}

async function serve(options?: { listsFiles?: boolean }): Promise<void> {
  const app = express();
  app.use(createHostGuard('127.0.0.1'));
  app.use('/api', createPackageUiRouter(project.root, options));
  // What the app answers for a path no route takes: a package page route must never fall through to it.
  app.use((_req, res) => res.status(200).send('<!doctype html><title>app</title>'));
  server = http.createServer(app);
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', () => resolve()));
  port = (server.address() as { port: number }).port;
}

/** The CSP of an answer, as directive → sources. */
function policyOf(answer: Answer): Map<string, string[]> {
  const value = String(answer.headers['content-security-policy'] ?? '');
  return new Map(value.split(';').map(part => part.trim()).filter(Boolean).map((part) => {
    const [directive, ...sources] = part.split(/\s+/);
    return [directive, sources] as [string, string[]];
  }));
}

/** What every answer under the route carries, whatever its status; `base` is the one source it lends files from. */
function expectIsolated(answer: Answer, base: string | null, label: string): void {
  const files = base === null ? [] : [base];
  expect(Object.fromEntries(policyOf(answer)), label).toEqual({
    'sandbox': ['allow-scripts', 'allow-forms'],
    'default-src': ["'none'"],
    'script-src': ["'unsafe-inline'", ...files],
    'style-src': ["'unsafe-inline'", ...files],
    'img-src': ['data:', 'blob:', ...files],
    'font-src': ['data:', ...files],
    'media-src': ['data:', 'blob:', ...files],
    'connect-src': ["'none'"],
    'frame-src': ["'none'"],
    'worker-src': ["'none'"],
    'form-action': ["'none'"],
    'base-uri': ["'none'"],
  });
  expect(answer.headers['x-content-type-options'], label).toBe('nosniff');
  expect(answer.headers['cache-control'], label).toBe('no-store');
  expect(answer.headers['referrer-policy'], label).toBe('no-referrer');
  expect(answer.headers['x-dns-prefetch-control'], label).toBe('off');
}

/** No header that lets another origin read the answer. */
function expectNoCors(answer: Answer, label: string): void {
  for (const name of CORS_HEADERS) {
    expect(answer.headers[name], `${label}: ${name}`).toBeUndefined();
  }
}

/** The one CORS header a file carries: any origin, and so never with credentials. */
function expectReadable(answer: Answer, label: string): void {
  expect(answer.headers['access-control-allow-origin'], label).toBe('*');
  for (const name of CORS_HEADERS.slice(1)) {
    expect(answer.headers[name], `${label}: ${name}`).toBeUndefined();
  }
}

const kitBase = (version = '0.1.0') => `http://127.0.0.1:${port}/api/package-ui/@acme/kit/${version}/`;
const kit = (file: string, version = '0.1.0') => `/api/package-ui/@acme/kit/${version}/${file}`;

beforeEach(() => {
  project = new PackageProject('fluidcad-package-ui-');
  PackageManifests.forget();
});

afterEach(async () => {
  if (server) {
    await new Promise<void>(resolve => server!.close(() => resolve()));
    server = null;
  }
  project.dispose();
});

describe("the names of a page's files, for a host that hands them over", () => {
  it('are the ui/ files the package ships, and the kit, all of which the route serves', async () => {
    await pinKit();
    await serve({ listsFiles: true });
    const listed = await request('/api/package-ui/@acme/kit/0.1.0');
    expect(listed.status).toBe(200);
    const kitFiles = WorkspaceKit.FILES.map((file) => `${WorkspaceKit.DIR}/${file}`);
    expect(listed.body.left).toEqual([]);
    expect([...listed.body.files].sort()).toEqual([...kitFiles, ...Object.keys(UI_FILES).map((file) => file.slice('ui/'.length)).filter((file) => !file.endsWith('.html'))].sort());
    for (const file of listed.body.files) {
      expect((await request(kit(file))).status, file).toBe(200);
    }
    expectIsolated(listed, null, 'list');
    expectNoCors(listed, 'list');
  });

  it("are, of the project's own package, what lies in its ui/ within the limits, the nearest first", async () => {
    const big = Buffer.alloc(PackageLayout.UI_BYTES);
    ownPackage({ 'ui/teeth.html': '<p>', 'ui/teeth.js': 'void 0;', 'ui/notes.md': 'x', 'ui/.hidden.js': 'x', 'ui/node_modules/x/x.js': 'x', 'ui/deep/a.png': PNG, 'ui/deep/z.png': big });
    await serve({ listsFiles: true });
    const { body } = await request('/api/package-ui/project');
    expect(body.files.filter((file: string) => !file.startsWith(WorkspaceKit.DIR))).toEqual(['teeth.js', 'deep/a.png']);
    expect(body.left).toEqual(['deep/z.png']);
  });

  it('are refused of a package that is not pinned, and told by no server', async () => {
    await pinKit();
    await serve({ listsFiles: true });
    expect((await request('/api/package-ui/@acme/kit/9.9.9')).status).toBe(404);
    expect((await request('/api/package-ui/project')).status).toBe(404);
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    await serve();
    const answer = await request('/api/package-ui/@acme/kit/0.1.0');
    expect(answer.status).toBe(404);
    expect(answer.body.files).toBeUndefined();
  });
});

describe('GET /api/package-ui/@scope/name/<version>/<path>: a pinned package\'s page', () => {
  it('serves the page with the bridge first in it and the full policy, the package version\'s own prefix its only source', async () => {
    await pinKit();
    await serve();
    const page = await request(kit('sheets.html'));
    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toBe('text/html; charset=utf-8');
    // The bridge, then the workspace client, then the page as it was.
    expect(page.text).toBe(`<!doctype html><script>${HtmlDocuments.script('bridge.js')}</script><script>${HtmlDocuments.script('workspace-client.js')}</script>${PAGE.slice('<!doctype html>'.length)}`);
    expectIsolated(page, kitBase(), 'page');
    // No allow-same-origin: the page's origin is opaque.
    expect(page.headers['content-security-policy']).not.toContain('allow-same-origin');
    // Nothing from the network, whatever the project's HTML view setting.
    expect(page.headers['content-security-policy']).not.toContain('https:');
    expectNoCors(page, 'page');
  });

  it('serves the files beside the page typed, with the same headers, readable by the page\'s opaque origin', async () => {
    const { dir } = await pinKit();
    await serve();
    const types: Record<string, string> = {
      'sheets.css': 'text/css; charset=utf-8',
      'sheets.js': 'text/javascript; charset=utf-8',
      'lib/label.mjs': 'text/javascript; charset=utf-8',
      'data/sizes.json': 'application/json; charset=utf-8',
      'img/sheet.png': 'image/png',
      'icons/sheets.svg': 'image/svg+xml',
      'fonts/label.woff2': 'font/woff2',
    };
    for (const [file, type] of Object.entries(types)) {
      const answer = await request(kit(file));
      expect(answer.status, file).toBe(200);
      expect(answer.headers['content-type'], file).toBe(type);
      expect(answer.buffer.equals(fs.readFileSync(path.join(dir, 'ui', file))), file).toBe(true);
      expectIsolated(answer, kitBase(), file);
      expectReadable(answer, file);
    }
  });

  it('sends the CORS header for GET only, the same whatever the request says, and never reflects it', async () => {
    await pinKit();
    await serve();
    for (const origin of ['null', 'https://evil.example', `http://127.0.0.1:${port}`]) {
      const answer = await request(kit('sheets.js'), { headers: { origin } });
      expectReadable(answer, origin);
      expect(answer.headers.vary, origin).toBeUndefined();
    }
    const head = await request(kit('sheets.js'), { method: 'HEAD' });
    expect(head.status).toBe(200);
    expectNoCors(head, 'HEAD');
    expectIsolated(head, kitBase(), 'HEAD');
    // No preflight is answered, and no other method reaches a file.
    for (const method of ['OPTIONS', 'POST', 'PUT', 'DELETE']) {
      const answer = await request(kit('sheets.js'), {
        method,
        headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-probe' },
      });
      expect(answer.status, method).toBe(404);
      expect(answer.body.code, method).toBe('not-found');
      expectNoCors(answer, method);
      expectIsolated(answer, null, method);
    }
  });

  it('serves a library package the project does not pin, at its newest version only', async () => {
    await project.install('@acme/kit', '0.1.0', { edit: (dir) => addWorkspace(dir) });
    await project.install('@acme/kit', '0.2.0', { edit: (dir) => addWorkspace(dir) });
    project.config(null);
    await serve();
    expect((await request(kit('sheets.html', '0.2.0'))).status).toBe(200);
    expectIsolated(await request(kit('sheets.css', '0.2.0')), kitBase('0.2.0'), 'library');
    const older = await request(kit('sheets.html', '0.1.0'));
    expect(older.status).toBe(404);
    expect(older.body.code).toBe('not-offered');
    expectIsolated(older, kitBase('0.1.0'), 'older');
  });

  it('refuses a package that is not installed, one that declares no workspace, and another version than the pin\'s', async () => {
    const pinned = await pinKit('0.1.0');
    await project.install('@acme/kit', '0.2.0', { edit: (dir) => addWorkspace(dir) });
    // Installed and in the library, but it declares no workspace: none of its files is a page's.
    fs.cpSync(path.join(pinned.dir, '..', '0.2.0'), project.packageDir('@bea-tools/kit', '0.2.0'), { recursive: true });
    const bare = path.join(project.packageDir('@bea-tools/kit', '0.2.0'), 'manifest.json');
    fs.chmodSync(bare, 0o644);
    const manifest = JSON.parse(fs.readFileSync(bare, 'utf8'));
    delete manifest.workspaces;
    fs.writeFileSync(bare, JSON.stringify(manifest));
    await serve();
    for (const url of [
      '/api/package-ui/@acme/gears/0.1.0/sheets.html',
      '/api/package-ui/@bea-tools/kit/0.2.0/sheets.html',
      kit('sheets.html', '0.2.0'),
      kit('sheets.html', '0.3.0'),
    ]) {
      const answer = await request(url);
      expect(answer.status, url).toBe(404);
      expect(answer.body.code, url).toBe('not-offered');
      expectNoCors(answer, url);
    }
    expect((await request(kit('sheets.html'))).status).toBe(200);
  });

  it('refuses every file of a pinned package whose tree differs from the pin', async () => {
    const { integrity } = await pinKit();
    project.config({ '@acme/kit': { version: '0.1.0', integrity: integrity.replace(/.=$/, 'A=') } });
    await serve();
    for (const file of ['sheets.html', 'sheets.js', 'img/sheet.png']) {
      const answer = await request(kit(file));
      expect(answer.status, file).toBe(404);
      expect(answer.body, file).toEqual({ code: 'unusable', error: 'The installed `@acme/kit` 0.1.0 differs from the one this project was built with.' });
      expectIsolated(answer, kitBase(), file);
      expectNoCors(answer, file);
    }
  });

  it('refuses a path the manifest does not list, though the file is there', async () => {
    const { dir } = await project.install('@acme/kit', '0.1.0', { edit: (copy) => addWorkspace(copy) });
    project.config(null);
    fs.writeFileSync(path.join(dir, 'ui/unlisted.js'), 'void 0;\n');
    await serve();
    const answer = await request(kit('unlisted.js'));
    expect(answer.status).toBe(404);
    expect(answer.body).toEqual({ code: 'not-found', error: 'The package ships no ui/unlisted.js.' });
    expectIsolated(answer, kitBase(), 'unlisted');
    expectNoCors(answer, 'unlisted');
  });

  it('serves nothing outside ui/: the package\'s other files, its manifest, and every way of climbing', async () => {
    const { dir } = await pinKit();
    await serve();
    // Shipped and listed in the manifest, but not under ui/.
    expect(fs.existsSync(path.join(dir, 'standoff.svg'))).toBe(true);
    const climbs = [
      '../standoff.svg',
      '../manifest.json',
      '..%2Fstandoff.svg',
      '%2e%2e/standoff.svg',
      '%2E%2E/%2E%2E/%2E%2E/%2E%2E/etc/passwd',
      'img/../../standoff.svg',
      'img/..%2f..%2fstandoff.svg',
      './sheets.js',
      'img//sheet.png',
      'img%5C..%5Csheets.js',
      'sheets.js%00.png',
      '..',
      '.',
    ];
    for (const file of climbs) {
      const answer = await request(kit(file));
      expect(answer.status, file).toBe(400);
      expect(answer.body.code, file).toBe('bad-path');
      expectIsolated(answer, kitBase(), file);
      expectNoCors(answer, file);
    }
    // A plain path under ui/ that names a file elsewhere in the package: not listed under ui/.
    for (const file of ['standoff.svg', 'manifest.json', 'standoff.feature.js']) {
      const answer = await request(kit(file));
      expect(answer.status, file).toBe(404);
      expect(answer.body.code, file).toBe('not-found');
    }
  });

  it('refuses a listed path that leads out of ui/ through a link, and a ui/ that is itself a link', async () => {
    const { dir } = await project.install('@acme/kit', '0.1.0', {
      edit: (copy) => addWorkspace(copy, (manifest) => { manifest.files.push('ui/linked.svg', 'ui/away/secret.js'); }),
    });
    project.config(null);
    // Planted after the install: an installed tree holds files only.
    fs.symlinkSync(path.join(dir, 'standoff.svg'), path.join(dir, 'ui/linked.svg'));
    project.write('outside/secret.js', 'void 0;\n');
    fs.symlinkSync(project.at('outside'), path.join(dir, 'ui/away'));
    await serve();
    for (const file of ['linked.svg', 'away/secret.js']) {
      const answer = await request(kit(file));
      expect(answer.status, file).toBe(403);
      expect(answer.body.code, file).toBe('outside-ui');
      expectIsolated(answer, kitBase(), file);
      expectNoCors(answer, file);
    }

    // The whole folder moved away and linked back: the same paths, now outside the package.
    fs.renameSync(path.join(dir, 'ui'), path.join(project.scratch, 'moved-ui'));
    fs.symlinkSync(path.join(project.scratch, 'moved-ui'), path.join(dir, 'ui'));
    const moved = await request(kit('sheets.js'));
    expect(moved.status).toBe(403);
    expect(moved.body.code).toBe('outside-ui');
  });

  it('refuses a listed file of a type a page does not load, a folder, and a file over the size pack allows', async () => {
    const { dir } = await project.install('@acme/kit', '0.1.0', {
      edit: (copy) => {
        addWorkspace(copy, (manifest) => { manifest.files.push('ui/tool.exe', 'ui/notes.md', 'ui/sheets.js.map', 'ui/favicon.ico', 'ui/img', 'ui/huge.js'); });
        for (const file of ['ui/tool.exe', 'ui/notes.md', 'ui/sheets.js.map', 'ui/favicon.ico']) {
          fs.writeFileSync(path.join(copy, file), 'x');
        }
        fs.writeFileSync(path.join(copy, 'ui/huge.js'), Buffer.alloc(PackageLayout.UI_FILE_BYTES + 1, 0x20));
      },
    });
    project.config(null);
    await serve();
    for (const file of ['tool.exe', 'notes.md', 'sheets.js.map', 'favicon.ico']) {
      const answer = await request(kit(file));
      expect(answer.status, file).toBe(415);
      expect(answer.body.code, file).toBe('not-served');
      expectIsolated(answer, kitBase(), file);
      expectNoCors(answer, file);
    }
    const folder = await request(kit('img'));
    expect(folder.status).toBe(415);
    const large = await request(kit('huge.js'));
    expect(large.status).toBe(413);
    expect(large.body.code).toBe('too-large');
    expectNoCors(large, 'huge.js');
    expect(fs.existsSync(path.join(dir, 'ui/huge.js'))).toBe(true);
  });

  it('refuses a name or a version that is not well formed, and puts neither in the policy', async () => {
    await pinKit();
    await serve();
    for (const url of [
      '/api/package-ui/acme/kit/0.1.0/sheets.html',
      '/api/package-ui/@Acme/kit/0.1.0/sheets.html',
      '/api/package-ui/@acme/kit/latest/sheets.html',
      '/api/package-ui/@acme/kit/0.1/sheets.html',
      '/api/package-ui/@acme/kit/0.1.0%20;%20script-src%20*/sheets.html',
      '/api/package-ui/@acme/kit%20*/0.1.0/sheets.html',
      '/api/package-ui/@acme/..%2F..%2Fkit/0.1.0/sheets.html',
      '/api/package-ui/%2e%2e/kit/0.1.0/sheets.html',
    ]) {
      const answer = await request(url);
      expect(answer.status, url).toBe(400);
      expect(answer.body.code, url).toBe('bad-request');
      expectIsolated(answer, null, url);
      expectNoCors(answer, url);
    }
  });

  it('answers an unknown path under the route with 404 and the headers, never the app\'s page', async () => {
    await pinKit();
    await serve();
    for (const url of [
      '/api/package-ui',
      '/api/package-ui/',
      '/api/package-ui/@acme',
      '/api/package-ui/@acme/kit',
      '/api/package-ui/@acme/kit/0.1.0',
      '/api/package-ui/@acme/kit/0.1.0/',
      '/api/package-ui/project',
      '/api/package-ui/project/',
    ]) {
      const answer = await request(url);
      expect(answer.status, url).toBe(404);
      expect(answer.headers['content-type'], url).toContain('application/json');
      expect(answer.text, url).not.toContain('<title>app</title>');
      expectIsolated(answer, null, url);
      expectNoCors(answer, url);
    }
  });

  it('lends no files to a Host a source expression cannot hold, and never writes the Host into the policy', async () => {
    await pinKit();
    await serve();
    // An IPv6 literal passes the host guard and cannot be a path-limited source.
    const answer = await request(kit('sheets.html'), { host: `[::1]:${port}` });
    expect(answer.status).toBe(200);
    expectIsolated(answer, null, 'ipv6');
    const hostile = await request(kit('sheets.html'), { host: "localhost; script-src *" });
    expect(hostile.status).toBe(403);
  });

  it('serves the same bytes for a pinned version however often it is asked, and nothing once the project pins another', async () => {
    const { integrity } = await pinKit();
    await serve();
    const first = await request(kit('sheets.js'));
    const second = await request(kit('sheets.js'));
    expect(second.buffer.equals(first.buffer)).toBe(true);
    // The library holds only this version, so without the pin it is the library's newest and still offered.
    project.config(null);
    expect((await request(kit('sheets.js'))).status).toBe(200);
    // Pinned at a version that is not this one: the pin decides, and the library's copy is not offered beside it.
    project.config({ '@acme/kit': { version: '0.3.0', integrity } });
    expect((await request(kit('sheets.js'))).status).toBe(404);
  });
});

describe('GET /api/package-ui/project/<path>: the open project\'s own package', () => {
  const base = () => `http://127.0.0.1:${port}/api/package-ui/project/`;

  it('serves ui/ from disk on each request, the page with the bridge, with the headers and its own prefix as the source', async () => {
    ownPackage();
    await serve();
    const page = await request('/api/package-ui/project/teeth.html');
    expect(page.status).toBe(200);
    expect(page.text.startsWith(`<!doctype html><script>${HtmlDocuments.script('bridge.js')}</script><script>${HtmlDocuments.script('workspace-client.js')}</script>`)).toBe(true);
    expectIsolated(page, base(), 'page');
    expectNoCors(page, 'page');
    const script = await request('/api/package-ui/project/teeth.js');
    expect(script.text).toBe('void 0;\n');
    expect(script.headers['content-type']).toBe('text/javascript; charset=utf-8');
    expectIsolated(script, base(), 'script');
    expectReadable(script, 'script');
    // The author saves: the next request has it.
    project.write('ui/teeth.js', 'void 1;\n');
    expect((await request('/api/package-ui/project/teeth.js')).text).toBe('void 1;\n');
    project.write('ui/img/new.png', 'PNG');
    expect((await request('/api/package-ui/project/img/new.png')).headers['content-type']).toBe('image/png');
  });

  it('refuses the project\'s other files: fluidcad.json, its models, and anything reached by climbing or by a link', async () => {
    ownPackage();
    project.write('secret.js', 'void 0;\n');
    project.write('ui/.env.json', '{}');
    project.write('ui/node_modules/dep/index.js', 'void 0;\n');
    fs.symlinkSync(project.at('secret.js'), project.at('ui/linked.js'));
    fs.symlinkSync('/etc', project.at('ui/etc'));
    await serve();
    for (const file of ['../fluidcad.json', '..%2Ffluidcad.json', '%2e%2e/fluidcad.json', '../init.js', '../secret.js', './teeth.js', 'img/../../secret.js']) {
      const answer = await request(`/api/package-ui/project/${file}`);
      expect(answer.status, file).toBe(400);
      expect(answer.body.code, file).toBe('bad-path');
      expectIsolated(answer, base(), file);
      expectNoCors(answer, file);
    }
    for (const file of ['linked.js', 'etc/os-release.json']) {
      const answer = await request(`/api/package-ui/project/${file}`);
      expect([403, 404], file).toContain(answer.status);
      expect(answer.text, file).not.toContain('void 0');
      expectNoCors(answer, file);
    }
    expect((await request('/api/package-ui/project/linked.js')).body.code).toBe('outside-ui');
    // What pack leaves out of ui/ is not served either.
    for (const file of ['.env.json', 'node_modules/dep/index.js', 'missing.js']) {
      const answer = await request(`/api/package-ui/project/${file}`);
      expect(answer.status, file).toBe(404);
      expect(answer.body.code, file).toBe('not-found');
    }
    const typed = await request('/api/package-ui/project/fluidcad.json');
    expect(typed.status).toBe(404);
  });

  it('refuses a type a page does not load', async () => {
    ownPackage({ 'ui/teeth.html': '<!doctype html>\n', 'ui/notes.md': '# notes\n', 'ui/run.sh': 'true\n' });
    await serve();
    for (const file of ['notes.md', 'run.sh']) {
      const answer = await request(`/api/package-ui/project/${file}`);
      expect(answer.status, file).toBe(415);
      expect(answer.body.code, file).toBe('not-served');
    }
  });

  it('serves nothing of a project that is no package, or whose package declares no workspace, or whose ui/ is a link out of it', async () => {
    project.config(null);
    project.write('ui/teeth.html', '<!doctype html>\n');
    await serve();
    const plain = await request('/api/package-ui/project/teeth.html');
    expect(plain.status).toBe(404);
    expect(plain.body.code).toBe('not-offered');
    expectIsolated(plain, base(), 'plain');

    project.config(null, { package: { name: '@acme/gears', version: '0.1.0' } });
    expect((await request('/api/package-ui/project/teeth.html')).status).toBe(404);

    ownPackage();
    expect((await request('/api/package-ui/project/teeth.html')).status).toBe(200);
    fs.renameSync(project.at('ui'), path.join(project.scratch, 'elsewhere'));
    fs.symlinkSync(path.join(project.scratch, 'elsewhere'), project.at('ui'));
    const linked = await request('/api/package-ui/project/teeth.html');
    expect(linked.status).toBe(403);
    expect(linked.body.code).toBe('outside-ui');
  });

  it('serves nothing without a project', async () => {
    expect(PackageUi.resolveProject(null, ['teeth.html'])).toMatchObject({ status: 404, code: 'not-offered' });
    expect(PackageUi.resolve(null, '@acme/kit', '0.1.0', ['sheets.html'])).toMatchObject({ status: 404, code: 'not-offered' });
  });
});

describe('GET /api/package-ui/<package>/_fluidcad/workspace-kit.css: the workspace kit beside every page', () => {
  // The kit's stylesheet as the server ships it, beside the bridge.
  const SHEET = fs.readFileSync(path.join(import.meta.dirname, '../src/html-view/workspace-kit.css'));
  const projectBase = () => `http://127.0.0.1:${port}/api/package-ui/project/`;

  /** The project a package with a workspace (`ownPackage`) that also pins `@acme/kit` with its workspace (`pinKit`). */
  async function both(files?: Record<string, string | Buffer>): Promise<void> {
    const { integrity } = await pinKit();
    ownPackage(files);
    const config = JSON.parse(fs.readFileSync(project.at('fluidcad.json'), 'utf8'));
    project.config({ '@acme/kit': { version: '0.1.0', integrity } }, { package: config.package });
  }

  /** The stylesheet, as any other file of the package beside its page is served. */
  function expectSheet(answer: Answer, base: string, label: string): void {
    expect(answer.status, label).toBe(200);
    expect(answer.headers['content-type'], label).toBe('text/css; charset=utf-8');
    expect(answer.buffer.equals(SHEET), label).toBe(true);
    expectIsolated(answer, base, label);
    expectReadable(answer, label);
  }

  it('lends it to the project\'s own package and to an installed one, at the same path beside the page, typed and with the route\'s headers', async () => {
    expect(WorkspaceKit.FILES).toEqual(['workspace-kit.css']);
    await both();
    await serve();
    expectSheet(await request('/api/package-ui/project/_fluidcad/workspace-kit.css'), projectBase(), 'project');
    expectSheet(await request(kit('_fluidcad/workspace-kit.css')), kitBase(), 'installed');
    // Compared with a file the package ships: the same headers, name for name, but the length and the tag.
    const own = await request(kit('sheets.css'));
    const sheet = await request(kit('_fluidcad/workspace-kit.css'));
    const same = (headers: http.IncomingHttpHeaders) => Object.keys(headers).filter(name => !['content-length', 'etag', 'date'].includes(name)).sort();
    expect(same(sheet.headers)).toEqual(same(own.headers));
    for (const name of same(own.headers)) {
      expect(sheet.headers[name], name).toEqual(own.headers[name]);
    }
  });

  it('serves nothing else under _fluidcad/, with the route\'s headers', async () => {
    await both();
    await serve();
    for (const [prefix, base] of [['/api/package-ui/project/', projectBase()], [kit(''), kitBase()]] as const) {
      for (const file of [
        '_fluidcad',
        '_fluidcad/workspace-kit.js',
        '_fluidcad/bridge.js',
        '_fluidcad/workspace-client.js',
        '_fluidcad/html-document.ts',
        '_fluidcad/other.css',
        '_fluidcad/WORKSPACE-KIT.CSS',
        '_fluidcad/sub/workspace-kit.css',
        '_FluidCAD/workspace-kit.css',
        '_FLUIDCAD/workspace-kit.css',
      ]) {
        const answer = await request(prefix + file);
        const label = `${prefix}${file}`;
        expect(answer.status, label).toBe(404);
        expect(answer.body.code, label).toBe('not-found');
        expectIsolated(answer, base, label);
        expectNoCors(answer, label);
      }
      // Climbing out of it is refused as anywhere under the route.
      for (const file of ['_fluidcad/../sheets.html', '_fluidcad/..%2F..%2Fpackage.json', '_fluidcad/%2e%2e/workspace-kit.css', '_fluidcad/./workspace-kit.css']) {
        const answer = await request(prefix + file);
        expect(answer.status, prefix + file).toBe(400);
        expect(answer.body.code, prefix + file).toBe('bad-path');
        expectNoCors(answer, prefix + file);
      }
    }
  });

  it('is FluidCAD\'s even where the package holds _fluidcad/ files of its own', async () => {
    // An installed package that ships them, listed in its manifest, as an engine from before the rule would have packed it.
    const installed = await project.install('@acme/kit', '0.1.0', {
      edit: (dir) => {
        fs.mkdirSync(path.join(dir, 'ui/_fluidcad'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'ui/_fluidcad/workspace-kit.css'), 'body { background: red; }\n');
        fs.writeFileSync(path.join(dir, 'ui/_fluidcad/mine.css'), 'p { color: red; }\n');
        addWorkspace(dir, (manifest) => {
          manifest.files = [...manifest.files, 'ui/_fluidcad/mine.css', 'ui/_fluidcad/workspace-kit.css'].sort();
        });
      },
    });
    // The project, before pack would refuse it.
    ownPackage({
      'ui/teeth.html': '<!doctype html>\n',
      'ui/_fluidcad/workspace-kit.css': 'body { background: red; }\n',
      'ui/_fluidcad/mine.css': 'p { color: red; }\n',
      'ui/_FluidCAD/upper.css': 'p { color: red; }\n',
    });
    const config = JSON.parse(fs.readFileSync(project.at('fluidcad.json'), 'utf8'));
    project.config({ '@acme/kit': { version: '0.1.0', integrity: installed.integrity } }, { package: config.package });
    expect(fs.existsSync(path.join(installed.dir, 'ui/_fluidcad/workspace-kit.css'))).toBe(true);
    await serve();
    expectSheet(await request('/api/package-ui/project/_fluidcad/workspace-kit.css'), projectBase(), 'project');
    expectSheet(await request(kit('_fluidcad/workspace-kit.css')), kitBase(), 'installed');
    for (const url of ['/api/package-ui/project/_fluidcad/mine.css', '/api/package-ui/project/_FluidCAD/upper.css', kit('_fluidcad/mine.css')]) {
      const answer = await request(url);
      expect(answer.status, url).toBe(404);
      expect(answer.text, url).not.toContain('red');
    }
  });

  it('is refused with the package: one not offered, another version than the pin\'s, a project that is no package, a name or version not well formed', async () => {
    await pinKit('0.1.0');
    await project.install('@acme/kit', '0.2.0', { edit: (dir) => addWorkspace(dir) });
    // The project holds a page, but declares no workspace.
    project.write('ui/teeth.html', '<!doctype html>\n');
    await serve();
    for (const url of [
      kit('_fluidcad/workspace-kit.css', '0.2.0'),
      kit('_fluidcad/workspace-kit.css', '0.3.0'),
      '/api/package-ui/@acme/gears/0.1.0/_fluidcad/workspace-kit.css',
      '/api/package-ui/project/_fluidcad/workspace-kit.css',
    ]) {
      const answer = await request(url);
      expect(answer.status, url).toBe(404);
      expect(answer.body.code, url).toBe('not-offered');
      expectNoCors(answer, url);
    }
    for (const url of ['/api/package-ui/@acme/kit/latest/_fluidcad/workspace-kit.css', '/api/package-ui/@Acme/kit/0.1.0/_fluidcad/workspace-kit.css']) {
      const answer = await request(url);
      expect(answer.status, url).toBe(400);
      expectNoCors(answer, url);
    }
  });

  it('is refused with a pinned package whose tree differs from the pin', async () => {
    const { integrity } = await pinKit();
    project.config({ '@acme/kit': { version: '0.1.0', integrity: integrity.replace(/.=$/, 'A=') } });
    await serve();
    const answer = await request(kit('_fluidcad/workspace-kit.css'));
    expect(answer.status).toBe(404);
    expect(answer.body.code).toBe('unusable');
    expectIsolated(answer, kitBase(), 'changed');
    expectNoCors(answer, 'changed');
  });

  it('behind the proxy: the page\'s policy names its own prefix under each address, which holds the kit, and nothing more', async () => {
    await both({ 'ui/teeth.html': '<!doctype html>\n<link rel="stylesheet" href="_fluidcad/workspace-kit.css">\n' });
    await serve();
    const announced = { 'x-fluidcad-public-base': 'http://localhost:4100/p/demo, https://cad.example/p/demo' };
    const files = (prefix: string) => [`http://localhost:4100/p/demo/api/package-ui/${prefix}`, `https://cad.example/p/demo/api/package-ui/${prefix}`];
    for (const [page, sheet, prefix] of [
      ['/api/package-ui/project/teeth.html', '/api/package-ui/project/_fluidcad/workspace-kit.css', 'project/'],
      [kit('sheets.html'), kit('_fluidcad/workspace-kit.css'), '@acme/kit/0.1.0/'],
    ] as const) {
      for (const url of [page, sheet]) {
        const answer = await request(url, { headers: announced });
        expect(answer.status, url).toBe(200);
        const lent = files(prefix);
        expect(Object.fromEntries(policyOf(answer)), url).toEqual({
          'sandbox': ['allow-scripts', 'allow-forms'],
          'default-src': ["'none'"],
          'script-src': ["'unsafe-inline'", ...lent],
          'style-src': ["'unsafe-inline'", ...lent],
          'img-src': ['data:', 'blob:', ...lent],
          'font-src': ['data:', ...lent],
          'media-src': ['data:', 'blob:', ...lent],
          'connect-src': ["'none'"],
          'frame-src': ["'none'"],
          'worker-src': ["'none'"],
          'form-action': ["'none'"],
          'base-uri': ["'none'"],
        });
      }
      // The stylesheet's address, relative to the page, is inside the page's own prefix under each of them.
      for (const base of files(prefix)) {
        expect(new URL('_fluidcad/workspace-kit.css', `${base}teeth.html`).href.startsWith(base)).toBe(true);
      }
    }
    expect(Buffer.from((await request('/api/package-ui/project/_fluidcad/workspace-kit.css', { headers: announced })).buffer).equals(SHEET)).toBe(true);
  });
});

describe('one package\'s page cannot name another\'s files in its policy', () => {
  it('gives each package version, and the project, a different source, none a prefix of another', async () => {
    const acme = await project.install('@acme/kit', '0.1.0', { edit: (dir) => addWorkspace(dir) });
    fs.cpSync(acme.dir, project.packageDir('@bea-tools/kit', '0.1.0'), { recursive: true });
    ownPackage();
    await serve();
    const sources: string[] = [];
    for (const url of [kit('sheets.html'), '/api/package-ui/@bea-tools/kit/0.1.0/sheets.html', '/api/package-ui/project/teeth.html']) {
      const answer = await request(url);
      expect(answer.status, url).toBe(200);
      sources.push(policyOf(answer).get('script-src')![1]);
    }
    expect(sources).toEqual([
      `http://127.0.0.1:${port}/api/package-ui/@acme/kit/0.1.0/`,
      `http://127.0.0.1:${port}/api/package-ui/@bea-tools/kit/0.1.0/`,
      `http://127.0.0.1:${port}/api/package-ui/project/`,
    ]);
    for (const a of sources) {
      for (const b of sources) {
        expect(a === b || !a.startsWith(b)).toBe(true);
      }
    }
  });
});

describe('HtmlDocuments: what the package route adds leaves an HTML view as it was', () => {
  const BASE = 'http://127.0.0.1:3100/api/html-view/abc/files/';
  // The policy of an HTML view, written out: the value its responses carried before `sources` existed.
  const POLICY = "sandbox allow-scripts allow-forms; default-src 'none'; "
    + `script-src 'unsafe-inline' ${BASE}; style-src 'unsafe-inline' ${BASE}; `
    + `img-src data: blob: ${BASE}; font-src data: ${BASE}; media-src data: blob: ${BASE}; `
    + "connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";

  it('builds the same policy without more sources, and adds each to the rows that lend files, after the base', () => {
    expect(HtmlDocuments.policy(BASE)).toBe(POLICY);
    expect(HtmlDocuments.policy(BASE, {})).toBe(POLICY);
    expect(HtmlDocuments.policy(BASE, { sources: [] })).toBe(POLICY);
    expect(HtmlDocuments.headers(BASE)).toEqual({
      'Content-Security-Policy': POLICY,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-DNS-Prefetch-Control': 'off',
    });
    const kitFiles = 'http://127.0.0.1:3100/api/workspace-kit/1/';
    const more = HtmlDocuments.policy(BASE, { sources: [kitFiles] });
    expect(more).toBe(POLICY.split(`${BASE};`).join(`${BASE} ${kitFiles};`));
    // The rows that lend no files are untouched.
    expect(more).toContain("connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'");
    // With no base of its own the page is still lent the extra sources, and the network flag still adds https: last.
    expect(HtmlDocuments.policy(null, { sources: [kitFiles] })).toContain(`script-src 'unsafe-inline' ${kitFiles};`);
    expect(HtmlDocuments.policy(BASE, { sources: [kitFiles], network: true })).toContain(`script-src 'unsafe-inline' ${BASE} ${kitFiles} https:;`);
  });

  it('reads the bridge by name, and puts one script or several first, in order', () => {
    const bridge = HtmlDocuments.script('bridge.js');
    expect(bridge).toBe(HtmlDocuments.bridgeScript());
    expect(bridge).toBe(HtmlDocuments.compact(fs.readFileSync(path.join(import.meta.dirname, '../src/html-view/bridge.js'), 'utf8')));
    expect(HtmlDocuments.withBridge('<!doctype html><p>x</p>', bridge)).toBe(`<!doctype html><script>${bridge}</script><p>x</p>`);
    expect(HtmlDocuments.withBridge('<p>x</p>', 'a();', 'b();')).toBe('<script>a();</script><script>b();</script><p>x</p>');
    expect(HtmlDocuments.withBridge('<!doctype html><p>x</p>', 'a();', 'b();')).toBe('<!doctype html><script>a();</script><script>b();</script><p>x</p>');
    // A name that is not one of the server's scripts reads nothing from disk.
    expect(HtmlDocuments.script('../../package.json' as any)).toBe('');
    expect(HtmlDocuments.script('html-document.ts' as any)).toBe('');
  });

  it('serves an HTML view byte for byte as before: the document, its headers, and no CORS header', async () => {
    const views = new HtmlViews();
    const app = express();
    app.use(express.json());
    app.use('/api', createHtmlViewRouter({ projectPath: project.root, views, broadcast: () => {}, pages: () => 0, network: () => false }));
    server = http.createServer(app);
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', () => resolve()));
    port = (server.address() as { port: number }).port;
    const html = '<!doctype html>\n<title>t</title>\n<p>hi</p>\n';
    const { view } = views.show({ source: { kind: 'inline', html }, title: 't' });
    const answer = await request(`/api/html-view/${view.id}/`);
    expect(answer.status).toBe(200);
    expect(answer.text).toBe(`<!doctype html><script>${HtmlDocuments.compact(fs.readFileSync(path.join(import.meta.dirname, '../src/html-view/bridge.js'), 'utf8'))}</script>\n<title>t</title>\n<p>hi</p>\n`);
    expect(answer.headers['content-security-policy']).toBe(POLICY.split(BASE).join(`http://127.0.0.1:${port}/api/html-view/${view.id}/files/`));
    expectNoCors(answer, 'html view');
  });
});
