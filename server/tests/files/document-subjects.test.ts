import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import express from 'express';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { DocumentSubjects } from '../../src/files/document-subjects.ts';
import { FileKinds } from '../../src/file-kinds.ts';
import { createFilesRouter } from '../../src/routes/files.ts';

// The model a package's document is about, its subject (workspace-panels-plan
// WP 4.3): a code document names it by importing it, a data document by its
// "model" field. Opening the document's tab (`POST /api/files/open`) renders
// that model unless it is on screen already, and a document about nothing
// leaves the scene as it is.

let workspace: string;
let outside: string;
const unregister: Array<() => void> = [];

function write(rel: string, content: string): string {
  const abs = path.join(workspace, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}

beforeAll(() => {
  unregister.push(
    FileKinds.register({ id: '@acme/nest:job', suffix: '.job.json', role: 'document', title: 'Nesting job', panel: '@acme/nest:sheets', subject: 'field' }),
    FileKinds.register({ id: '@acme/cam:path', suffix: '.path.js', role: 'document', title: 'Toolpath', panel: '@acme/cam:paths', subject: 'import' }),
    FileKinds.register({ id: '@acme/nest:notes', suffix: '.notes.json', role: 'document', title: 'Notes', panel: '@acme/nest:notes', subject: 'none' }),
  );
});

afterAll(() => {
  for (const off of unregister.splice(0)) {
    off();
  }
});

beforeEach(() => {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-document-subjects-')));
  workspace = path.join(scratch, 'ws');
  outside = path.join(scratch, 'elsewhere');
  fs.mkdirSync(workspace);
  fs.mkdirSync(outside);
  write('parts/bracket.part.js', "import { extrude } from 'fluidcad/core';\nexport const bracket = 1;\n");
  write('robot.assembly.js', '// an assembly\n');
  write('helpers/sizes.js', 'export const width = 4;\n');
});

afterEach(() => {
  fs.rmSync(path.dirname(workspace), { recursive: true, force: true });
});

describe('DocumentSubjects.of', () => {
  it('a data document\'s subject is its "model", from the document\'s own folder', async () => {
    const job = write('cuts/plate.job.json', JSON.stringify({ model: '../parts/bracket.part.js', sheets: [] }));
    expect(await DocumentSubjects.of(workspace, job, 'field')).toBe('parts/bracket.part.js');
    const flat = write('plate.job.json', JSON.stringify({ model: 'robot.assembly.js' }));
    expect(await DocumentSubjects.of(workspace, flat, 'field')).toBe('robot.assembly.js');
  });

  it('a data document names no subject with no model, another kind of file, one that is not there, one outside the workspace, or JSON it can\'t read', async () => {
    const cases: unknown[] = [
      {},
      { model: '' },
      { model: 7 },
      { model: 'helpers/sizes.js' },
      { model: 'parts/missing.part.js' },
      { model: '../elsewhere/far.part.js' },
      { model: '/etc/passwd.part.js' },
      { model: path.join(workspace, 'parts/bracket.part.js') },
      ['parts/bracket.part.js'],
    ];
    fs.writeFileSync(path.join(outside, 'far.part.js'), '// far\n');
    for (const content of cases) {
      const job = write('plate.job.json', JSON.stringify(content));
      expect(await DocumentSubjects.of(workspace, job, 'field'), JSON.stringify(content)).toBeNull();
    }
    const broken = write('plate.job.json', '{ "model": ');
    expect(await DocumentSubjects.of(workspace, broken, 'field')).toBeNull();
  });

  it('a link inside the workspace that leads out of it is no subject', async () => {
    fs.writeFileSync(path.join(outside, 'far.part.js'), '// far\n');
    fs.symlinkSync(path.join(outside, 'far.part.js'), path.join(workspace, 'linked.part.js'));
    const job = write('plate.job.json', JSON.stringify({ model: 'linked.part.js' }));
    expect(await DocumentSubjects.of(workspace, job, 'field')).toBeNull();
  });

  it('a code document\'s subject is the first model it imports, resolved as the render would, its other imports skipped', async () => {
    const doc = write('cam/plate.path.js', [
      "import { mill } from 'fluidcad/core';",
      "import { width } from '../helpers/sizes.js';",
      "import { gone } from './gone.js';",
      "import { bracket } from '../parts/bracket.part';",
      "import '../robot.assembly.js';",
      'export default mill(bracket, width, gone);',
      '',
    ].join('\n'));
    expect(await DocumentSubjects.of(workspace, doc, 'import')).toBe('parts/bracket.part.js');
  });

  it('a code document that imports no model, or does not parse, has no subject', async () => {
    const none = write('plate.path.js', "import { width } from './helpers/sizes.js';\nexport default width;\n");
    expect(await DocumentSubjects.of(workspace, none, 'import')).toBeNull();
    const broken = write('plate.path.js', "import { bracket } from './parts/bracket.part.js'\nexport default (;\n");
    expect(await DocumentSubjects.of(workspace, broken, 'import')).toBeNull();
  });

  it('a document about nothing, or one outside the workspace, has no subject', async () => {
    const notes = write('plate.notes.json', JSON.stringify({ model: 'parts/bracket.part.js' }));
    expect(await DocumentSubjects.of(workspace, notes, 'none')).toBeNull();
    expect(await DocumentSubjects.of(workspace, notes, undefined)).toBeNull();
    const far = path.join(outside, 'far.job.json');
    fs.writeFileSync(far, JSON.stringify({ model: '../ws/parts/bracket.part.js' }));
    expect(await DocumentSubjects.of(workspace, far, 'field')).toBeNull();
  });
});

describe('POST /api/files/open for a document', () => {
  let server: http.Server;
  let baseUrl: string;
  let opened: string[];
  let current: string | null;

  beforeEach(async () => {
    opened = [];
    current = null;
    const app = express();
    app.use(express.json());
    app.use('/api', createFilesRouter({
      get workspacePath() {
        return workspace;
      },
      openFile: async (absPath) => {
        opened.push(absPath);
        current = absPath;
      },
      currentFile: () => current,
    }));
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function open(rel: string): Promise<{ status: number; body: any }> {
    const res = await fetch(`${baseUrl}/api/files/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: rel }),
    });
    return { status: res.status, body: await res.json() };
  }

  it('renders the part a .json document names, once, and names it in the answer', async () => {
    write('cuts/plate.job.json', JSON.stringify({ model: '../parts/bracket.part.js' }));
    const { status, body } = await open('cuts/plate.job.json');
    expect(status).toBe(200);
    const bracket = path.join(workspace, 'parts/bracket.part.js').replace(/\\/g, '/');
    expect(body).toEqual({
      success: true,
      path: 'cuts/plate.job.json',
      absPath: path.join(workspace, 'cuts/plate.job.json').replace(/\\/g, '/'),
      subject: { path: 'parts/bracket.part.js', absPath: bracket },
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(opened).toEqual([bracket]);
    // On screen already: not rendered again.
    await open('cuts/plate.job.json');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(opened).toEqual([bracket]);
  });

  it('leaves the scene as it is for a document that names nothing, and for a document about no model', async () => {
    write('plate.job.json', JSON.stringify({ sheets: [] }));
    write('plate.notes.json', JSON.stringify({ model: 'parts/bracket.part.js' }));
    expect((await open('plate.job.json')).body.subject).toBeNull();
    expect((await open('plate.notes.json')).body.subject).toBeNull();
    // A params file, a core document, as before: nothing renders.
    write('project.params.js', 'export default {};\n');
    expect((await open('project.params.js')).body).toMatchObject({ success: true, subject: null });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(opened).toEqual([]);
  });

  it('a model opens as before', async () => {
    const { body } = await open('robot.assembly.js');
    expect(body).toEqual({ success: true, path: 'robot.assembly.js', absPath: path.join(workspace, 'robot.assembly.js').replace(/\\/g, '/') });
    expect(opened).toHaveLength(1);
  });
});
