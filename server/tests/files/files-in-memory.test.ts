import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { installPlatform } from '../../../lib/dist/platform/index.js';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../../lib/dist/platform/node.js';
import { dispatch } from '../../src/http/dispatch.ts';
import { createFilesRouter } from '../../src/routes/files.ts';
import { ProjectFiles } from '../../src/files/project-files.ts';
import { readProjectConfig, writeProjectUnit } from '../../src/project-config.ts';
import { ProjectScaffold } from '../../src/project-scaffold.ts';
import { ProjectUiStateStore } from '../../src/routes/project-state.ts';

// A browser build has no disk: the routes and the project's own files must
// ask nothing of Node, which a project that is only in memory shows.

const PROJECT = '/fluidcad-in-memory/project';
let files: MemoryFiles;

async function call(method: string, url: string, body?: unknown): Promise<{ status: number; body: any }> {
  const router = createFilesRouter({ projectPath: PROJECT, openFile: async () => {} });
  const reply = await dispatch(router, { method, url, headers: { 'content-type': 'application/json' }, body: body === undefined ? null : JSON.stringify(body) });
  return { status: reply.status, body: JSON.parse(reply.body as string) };
}

describe('a project in memory', () => {
  beforeEach(() => {
    files = new MemoryFiles();
    files.load(`${PROJECT}/.gitignore`, 'out\n');
    files.load(`${PROJECT}/plate.part.js`, `import { size } from './parts/size.js';\n`);
    files.load(`${PROJECT}/parts/size.js`, 'export const size = 4;\n');
    files.load(`${PROJECT}/out/plate.step`, 'ISO-10303-21;');
    installPlatform({ ...nodePlatform, files });
  });

  afterAll(() => {
    installPlatform(nodePlatform);
  });

  it('is listed and read', async () => {
    const tree = await call('GET', '/files/tree');
    expect(tree.body.files.map((file: { path: string }) => file.path)).toEqual(['plate.part.js', '.gitignore', 'parts/size.js']);
    expect(await ProjectFiles.collect(PROJECT)).toEqual(['parts/size.js', 'plate.part.js']);

    expect((await call('GET', '/files/read?path=parts/size.js')).body.content).toBe('export const size = 4;\n');
    expect((await call('GET', '/files/read?path=gone.js')).status).toBe(404);
    expect((await call('GET', '/files/read?path=../other.js')).status).toBe(403);
  });

  it('is written, created in, renamed in and deleted from', async () => {
    expect((await call('POST', '/files/write', { path: 'new/a.js', content: 'a' })).status).toBe(200);
    expect(files.readText(`${PROJECT}/new/a.js`)).toBe('a');
    expect((await call('POST', '/files/create', { path: 'new/a.js', content: 'b' })).status).toBe(409);
    expect((await call('POST', '/files/create', { path: 'new/a.js', content: 'b', ifExists: 'unique' })).body.path).toBe('new/a-2.js');
    // The project's own `init.js` starts with the engine, one in a folder is any file.
    for (const [name, text] of [['init.js', ProjectScaffold.INIT_JS], ['new/init.js', '']]) {
      expect((await call('POST', '/files/create', { path: name })).status).toBe(200);
      expect(files.readText(`${PROJECT}/${name}`)).toBe(text);
    }

    const renamed = await call('POST', '/files/rename', { path: 'parts/size.js', newPath: 'sizes.js', updateImports: true });
    expect(renamed.status).toBe(200);
    expect(files.readText(`${PROJECT}/plate.part.js`)).toBe(`import { size } from './sizes.js';\n`);

    expect((await call('POST', '/files/delete', { path: 'new/a.js' })).status).toBe(200);
    expect(files.exists(`${PROJECT}/new/a.js`)).toBe(false);
  });

  it('keeps its settings and its state', () => {
    writeProjectUnit(PROJECT, 'in');
    expect(readProjectConfig(PROJECT).unit).toBe('in');
    ProjectUiStateStore.write(PROJECT, { hubInstallTarget: 'project' });
    expect(ProjectUiStateStore.read(PROJECT).hubInstallTarget).toBe('project');
  });
});
