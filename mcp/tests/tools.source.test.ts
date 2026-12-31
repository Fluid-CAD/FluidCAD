import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../src/server.ts';
import { registryFilePath } from '../src/discovery.ts';
import {
  applyRangeEdit,
  applyRangeEdits,
  editRange,
  listFluidFiles,
  previewSourceEdit,
  readFile,
  resolveCandidate,
  buildCandidate,
  candidateCost,
  tryBuild,
  writeFile,
} from '../src/tools/source.ts';
import type { RegistryEntry } from '../src/types.ts';

let fakeHome: string;
let homeSpy: ReturnType<typeof vi.spyOn>;
let project: string;
let fakeServer: http.Server | null = null;
let fakePort = 0;
let dirtyFiles: { path: string; lastModifiedMs: number }[] = [];
let renderRequests: { filePath: string; code: string; changes?: boolean; fitView?: boolean; keepCurrent?: boolean }[] = [];
// Default outcome for the fake `/api/render`. Tests can override per-case.
let renderResponse: { status: number; body: unknown } = {
  status: 200,
  body: { state: 'rendered', version: 1, absPath: '', durationMs: 7 },
};
// Default response for the fake `/api/lint-fluid-js`. Tests can override to
// simulate missing imports. The default (200, empty `missing[]`) means lint
// passes and the write proceeds.
// The fake `/api/recompute`: what a write to a file that is not a model
// asks of the open model (see OpenModelRender).
let recomputeRequests: Record<string, unknown>[] = [];
let recomputeResponse: { status: number; body: string; contentType?: string } = {
  status: 200,
  body: JSON.stringify({ success: true, state: 'rendered', objectErrors: [], uiApplied: true }),
};
// The fake `/api/scratch-build`: what try_build asks the engine to build.
let scratchRequests: { file: string; source?: string; params?: Record<string, unknown>; reuse?: boolean; cost?: boolean }[] = [];
let scratchResponse: { status: number; body: string; contentType?: string } = { status: 200, body: '{}' };
let lintRequests: { code: string; filePath?: string }[] = [];
let lintResponse: { status: number; body: unknown } = {
  status: 200,
  body: { missing: [], suggestion: '' },
};

/** A scratch build that rendered, as the engine answers one. */
const SCRATCH_RENDERED = {
  state: 'rendered',
  id: '0b0e7d0c-5f0e-4c58-9d55-0f3f1a1c2d3e',
  file: '',
  sceneKind: 'part',
  unit: 'mm',
  durationMs: 21,
  builtFrom: 'source',
  configuration: 'Default',
  sessionOverrides: 0,
  unusedParams: [],
  solidCount: 1,
  bounds: { min: [0, 0, 0], max: [40, 40, 30] },
  volume: 48000,
  validation: { ok: true, checked: 1, findings: [], skipped: 0 },
};

function entry(overrides: Partial<RegistryEntry> = {}): RegistryEntry {
  return {
    projectPath: project,
    port: fakePort,
    pid: process.pid,
    version: '0.0.33',
    startedAt: '2026-05-20T12:00:00.000Z',
    ...overrides,
  };
}

function writeRegistry(entries: RegistryEntry[]): void {
  const dir = path.dirname(registryFilePath());
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(registryFilePath(), JSON.stringify({ schemaVersion: 1, instances: entries }));
}

function startFakeServer(): Promise<number> {
  return new Promise((resolve) => {
    fakeServer = http.createServer((req, res) => {
      const url = (req.url ?? '').split('?')[0];
      if (url === '/api/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, version: '0.0.33', projectPath: project, startedAt: 'x', pid: process.pid }));
        return;
      }
      if (url === '/api/editor/dirty-files') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(dirtyFiles));
        return;
      }
      if (url === '/api/render' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            renderRequests.push({
              filePath: parsed.filePath,
              code: parsed.code,
              ...(parsed.changes !== undefined ? { changes: parsed.changes } : {}),
              ...(parsed.fitView !== undefined ? { fitView: parsed.fitView } : {}),
              ...(parsed.keepCurrent !== undefined ? { keepCurrent: parsed.keepCurrent } : {}),
            });
          } catch {
            // fall through — request capture is best-effort
          }
          res.writeHead(renderResponse.status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(renderResponse.body));
        });
        return;
      }
      if (url === '/api/recompute' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          recomputeRequests.push(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
          res.writeHead(recomputeResponse.status, { 'content-type': recomputeResponse.contentType ?? 'application/json' });
          res.end(recomputeResponse.body);
        });
        return;
      }
      if ((url === '/api/scratch-build' || url === '/api/scratch-build/cost') && req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          scratchRequests.push(url.endsWith('/cost') ? { ...body, cost: true } : body);
          res.writeHead(scratchResponse.status, { 'content-type': scratchResponse.contentType ?? 'application/json' });
          res.end(scratchResponse.body);
        });
        return;
      }
      if (url === '/api/lint-fluid-js' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            lintRequests.push({ code: parsed.code, filePath: parsed.filePath });
          } catch {
            // fall through
          }
          res.writeHead(lintResponse.status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(lintResponse.body));
        });
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
    });
    fakeServer.listen(0, '127.0.0.1', () => {
      const addr = fakeServer!.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve(port);
    });
  });
}

beforeEach(async () => {
  fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-mcp-source-test-'));
  homeSpy = vi.spyOn(os, 'homedir').mockReturnValue(fakeHome);
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-source-ws-'));
  project = fs.realpathSync(project);
  dirtyFiles = [];
  renderRequests = [];
  renderResponse = {
    status: 200,
    body: { state: 'rendered', version: 1, absPath: '', durationMs: 7 },
  };
  recomputeRequests = [];
  recomputeResponse = {
    status: 200,
    body: JSON.stringify({ success: true, state: 'rendered', objectErrors: [], uiApplied: true }),
  };
  lintRequests = [];
  lintResponse = {
    status: 200,
    body: { missing: [], suggestion: '' },
  };
  scratchRequests = [];
  scratchResponse = { status: 200, body: JSON.stringify(SCRATCH_RENDERED) };
  fakePort = await startFakeServer();
  writeRegistry([entry()]);
});

afterEach(async () => {
  homeSpy.mockRestore();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(project, { recursive: true, force: true });
  if (fakeServer) {
    await new Promise<void>((resolve) => fakeServer!.close(() => resolve()));
    fakeServer = null;
  }
});

describe('read_file', () => {
  it('reads a project-relative path', async () => {
    fs.writeFileSync(path.join(project, 'part.fluid.js'), 'box(10, 10, 10);');
    const result = await readFile({ path: 'part.fluid.js' });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(result.data.content).toBe('box(10, 10, 10);');
  });

  it('rejects paths that escape the project', async () => {
    const result = await readFile({ path: '../escape.txt' });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('invalid-input');
  });

  it('rejects an absolute path outside the project', async () => {
    const result = await readFile({ path: '/etc/passwd' });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('invalid-input');
  });

  it('rejects a symlink that points outside the project', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'fluidcad-source-outside-'));
    const secret = path.join(outside, 'secret.txt');
    fs.writeFileSync(secret, 'secret');
    try {
      fs.symlinkSync(secret, path.join(project, 'link.fluid.js'));
    } catch {
      // Some CI envs disallow symlinks; skip this assertion if so.
      fs.rmSync(outside, { recursive: true, force: true });
      return;
    }
    const result = await readFile({ path: 'link.fluid.js' });
    expect(result.ok).toBe(false);
    if (result.ok) {
      fs.rmSync(outside, { recursive: true, force: true });
      return;
    }
    expect(result.code).toBe('invalid-input');
    fs.rmSync(outside, { recursive: true, force: true });
  });
});

describe('write_file', () => {
  it('writes a new file atomically', async () => {
    const result = await writeFile({ path: 'new.fluid.js', content: 'sphere(5);' });
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(project, 'new.fluid.js'), 'utf8')).toBe('sphere(5);');
  });

  it('overwrites an existing file', async () => {
    fs.writeFileSync(path.join(project, 'existing.fluid.js'), 'old');
    const result = await writeFile({ path: 'existing.fluid.js', content: 'new' });
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(project, 'existing.fluid.js'), 'utf8')).toBe('new');
  });

  it('refuses to write to a dirty buffer without force', async () => {
    const target = path.join(project, 'dirty.fluid.js');
    fs.writeFileSync(target, 'original');
    dirtyFiles = [{ path: target, lastModifiedMs: Date.now() }];

    const result = await writeFile({ path: 'dirty.fluid.js', content: 'attempted overwrite' });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('dirty-buffer');
    expect((result.details as any)?.dirtyFiles).toContain(target);
    expect(fs.readFileSync(target, 'utf8')).toBe('original');
  });

  it('force: true overrides the dirty-buffer guard', async () => {
    const target = path.join(project, 'forced.fluid.js');
    fs.writeFileSync(target, 'original');
    dirtyFiles = [{ path: target, lastModifiedMs: Date.now() }];

    const result = await writeFile({ path: 'forced.fluid.js', content: 'overwrite', force: true });
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('overwrite');
  });

  it('rejects writes that escape the project', async () => {
    const result = await writeFile({ path: '../escape.fluid.js', content: 'pwned' });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('invalid-input');
  });

  it('posts the written contents to /api/render and surfaces the outcome', async () => {
    const result = await writeFile({ path: 'new.fluid.js', content: 'sphere(5);' });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(renderRequests).toHaveLength(1);
    expect(renderRequests[0].code).toBe('sphere(5);');
    expect(renderRequests[0].filePath).toBe(path.join(project, 'new.fluid.js'));
    expect(result.data.render).toMatchObject({ state: 'rendered', version: 1 });
  });

  // The agent's edit is watched from the viewport: every write asks the
  // pages to frame the model once the render is on screen.
  it('asks /api/render to frame the model on screen', async () => {
    await writeFile({ path: 'framed.fluid.js', content: 'sphere(5);' });
    expect(renderRequests[0].fitView).toBe(true);
  });

  // The change summary is asked for by default, so an agent sees what its
  // edit rebuilt without another call; `includeChanges: false` drops the
  // flag from the request entirely so an older server sees the request it
  // always did.
  it('asks /api/render for the change summary by default and surfaces it', async () => {
    const changes = {
      rebuilt: [{ sceneObjectId: 'o2', name: 'boss', kind: 'extrude', shapes: 1, bounds: { before: { min: [0, 0, 0], max: [1, 1, 1] }, after: { min: [0, 0, 0], max: [1, 1, 2] } } }],
      added: [],
      removed: [],
      reused: 3,
    };
    renderResponse = { status: 200, body: { state: 'rendered', version: 2, absPath: '', durationMs: 7, changes } };
    const result = await writeFile({ path: 'changes.fluid.js', content: 'sphere(5);' });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(renderRequests[0].changes).toBe(true);
    expect(result.data.render).toMatchObject({ state: 'rendered', changes });
  });

  it('includeChanges: false leaves the flag off the render request', async () => {
    const result = await writeFile({ path: 'plain.fluid.js', content: 'sphere(5);', includeChanges: false });
    expect(result.ok).toBe(true);
    expect(renderRequests).toHaveLength(1);
    expect(renderRequests[0]).not.toHaveProperty('changes');
    expect(JSON.stringify(renderRequests[0])).not.toContain('changes');
  });

  it('degrades to render-failed when /api/render is missing (older server)', async () => {
    renderResponse = { status: 404, body: { error: 'not found' } };
    const result = await writeFile({ path: 'old-server.fluid.js', content: 'box(1);' });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(result.data.render.state).toBe('render-failed');
    expect(fs.readFileSync(path.join(project, 'old-server.fluid.js'), 'utf8')).toBe('box(1);');
  });

  it('returns the compile-error outcome when the render fails', async () => {
    renderResponse = {
      status: 200,
      body: {
        state: 'compile-error',
        version: 9,
        durationMs: 12,
        compileError: { message: 'unexpected token', filePath: 'broken.fluid.js' },
      },
    };
    const result = await writeFile({ path: 'broken.fluid.js', content: 'oops(' });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(result.data.render).toMatchObject({
      state: 'compile-error',
      version: 9,
      compileError: { message: 'unexpected token' },
    });
  });

  it('returns the build-error outcome when a feature fails to build', async () => {
    // The file ran, the render settled, and the scene is still served — but
    // a feature produced no geometry. Reporting that as `rendered` is what
    // lets an agent screenshot a broken model and call it done.
    renderResponse = {
      status: 200,
      body: {
        state: 'build-error',
        version: 4,
        absPath: '/ws/part.fluid.js',
        durationMs: 30,
        objectErrors: [
          {
            index: 2,
            id: 'obj-3',
            name: 'Fillet',
            uniqueKind: 'fillet-1',
            message: 'Failed to fillet edges',
            sourceLocation: { filePath: '/ws/part.fluid.js', line: 7, column: 1 },
          },
        ],
      },
    };
    const result = await writeFile({ path: 'part.fluid.js', content: 'fillet(99);' });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(result.data.render.state).toBe('build-error');
    expect(result.data.render).toMatchObject({
      version: 4,
      objectErrors: [{ name: 'Fillet', message: 'Failed to fillet edges' }],
    });
  });

  it('refuses a .fluid.js write that uses FluidCAD symbols without imports', async () => {
    lintResponse = {
      status: 200,
      body: {
        missing: [{ symbol: 'sketch', module: 'fluidcad/core', line: 0, column: 0 }],
        suggestion: 'import { sketch } from "fluidcad/core";',
      },
    };
    const target = path.join(project, 'no-imports.fluid.js');
    const result = await writeFile({ path: 'no-imports.fluid.js', content: 'sketch("xy", () => circle([0, 0], 10));' });

    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('missing-imports');
    expect((result.details as any)?.suggestion).toBe(
      'import { sketch } from "fluidcad/core";',
    );
    expect(fs.existsSync(target)).toBe(false);
    // /api/render was NOT called — lint is the gate.
    expect(renderRequests).toHaveLength(0);
    expect(lintRequests).toHaveLength(1);
  });

  it('force: true overrides the missing-imports guard', async () => {
    lintResponse = {
      status: 200,
      body: {
        missing: [{ symbol: 'sketch', module: 'fluidcad/core', line: 0, column: 0 }],
        suggestion: 'import { sketch } from "fluidcad/core";',
      },
    };
    const result = await writeFile({
      path: 'forced.fluid.js',
      content: 'sketch("xy", () => circle([0, 0], 10));',
      force: true,
    });
    expect(result.ok).toBe(true);
    expect(fs.existsSync(path.join(project, 'forced.fluid.js'))).toBe(true);
    // Lint skipped under force — no probe to /api/lint-fluid-js.
    expect(lintRequests).toHaveLength(0);
  });

  it('refuses a write whose unit() breaks a placement rule, with the rows', async () => {
    lintResponse = {
      status: 200,
      body: {
        missing: [],
        suggestion: '',
        diagnostics: [
          { message: 'unit() must come before any geometry in this file — move it directly after the imports.', line: 3, column: 0 },
        ],
      },
    };
    const target = path.join(project, 'late-unit.fluid.js');
    const result = await writeFile({ path: 'late-unit.fluid.js', content: 'extrude(1);\nunit("in");' });

    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('unit-statement');
    expect(result.message).toContain('line 4:');
    expect((result.details as any)?.diagnostics).toHaveLength(1);
    expect(fs.existsSync(target)).toBe(false);
    expect(renderRequests).toHaveLength(0);
  });

  it('refuses a write that breaks a part rule, with the rows', async () => {
    lintResponse = {
      status: 200,
      body: {
        missing: [],
        suggestion: '',
        diagnostics: [
          { message: "part 'Plate': a part must be exported — write it as export const plate = part('Plate', …) at the top level of the file.", line: 1, column: 0, rule: 'part-export' },
          { message: "part 'Plate': another part in this file is already named 'Plate' — give each part its own name.", line: 2, column: 21, rule: 'part-name' },
        ],
      },
    };
    const target = path.join(project, 'pair.part.js');
    const result = await writeFile({ path: 'pair.part.js', content: "import { part } from 'fluidcad/core';\npart('Plate', () => {});\nexport const lid = part('Plate', () => {});" });

    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('part-rules');
    expect(result.message).toContain("line 2: part 'Plate': a part must be exported");
    expect(result.message).toContain('line 3: part \'Plate\': another part in this file is already named');
    expect((result.details as any)?.diagnostics).toHaveLength(2);
    expect(fs.existsSync(target)).toBe(false);
    expect(renderRequests).toHaveLength(0);
  });

  it('lints assembly and part files too, and tells the server which file it is', async () => {
    const result = await writeFile({ path: 'rig.assembly.js', content: 'insert(p);' });
    expect(result.ok).toBe(true);
    expect(lintRequests).toHaveLength(1);
    expect(lintRequests[0].filePath).toBe(path.join(project, 'rig.assembly.js'));
  });

  it('lints a drawing file and renders it as the model, not as a dependency of the open one', async () => {
    const content = "import { drawing, sheet } from 'fluidcad/drawing';\nexport const d = drawing('D', () => { sheet('A3'); });\n";
    const result = await writeFile({ path: 'bracket.drawing.js', content });
    expect(result.ok).toBe(true);
    expect(lintRequests).toHaveLength(1);
    expect(lintRequests[0].filePath).toBe(path.join(project, 'bracket.drawing.js'));
    expect(renderRequests).toHaveLength(1);
    expect(renderRequests[0].filePath).toBe(path.join(project, 'bracket.drawing.js'));
    expect(renderRequests[0].code).toBe(content);
    expect(renderRequests[0].keepCurrent).toBeUndefined();
  });

  it('refuses a *.params.js write that breaks the params-file rules, with the rows', async () => {
    lintResponse = {
      status: 200,
      body: {
        missing: [],
        suggestion: '',
        diagnostics: [
          { message: 'param("Wall") is not exported — write `export const wall` so other files can import it', line: 2, column: 6 },
          { message: 'extrude() is not allowed in a params file — it holds values, not geometry', line: 3, column: 0 },
        ],
      },
    };
    const target = path.join(project, 'project.params.js');
    const result = await writeFile({
      path: 'project.params.js',
      content: 'import { param, extrude } from "fluidcad/core";\n\nconst wall = param("Wall", 3);\nextrude(wall);\n',
    });

    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('params-file');
    expect(result.message).toContain('line 3:');
    expect(result.message).toContain('line 4:');
    expect(result.message).toContain('not exported');
    expect((result.details as any)?.diagnostics).toHaveLength(2);
    // The lint knew which file it was: the server picks the params rules from the path.
    expect(lintRequests).toHaveLength(1);
    expect(lintRequests[0].filePath).toBe(target);
    expect(fs.existsSync(target)).toBe(false);
    expect(renderRequests).toHaveLength(0);
  });

  it('renders a *.params.js write as a dependency of the open model, never as the model', async () => {
    renderResponse = {
      status: 200,
      body: { state: 'rendered', version: 3, absPath: path.join(project, 'bracket.part.js'), durationMs: 9 },
    };
    const content = 'import { param } from "fluidcad/core";\n\nexport const wall = param("Wall thickness", 3);\n';
    const result = await writeFile({ path: 'project.params.js', content });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(fs.readFileSync(path.join(project, 'project.params.js'), 'utf8')).toBe(content);
    expect(renderRequests).toHaveLength(1);
    expect(renderRequests[0].filePath).toBe(path.join(project, 'project.params.js'));
    expect(renderRequests[0].keepCurrent).toBe(true);
    // The outcome is the open model's render.
    expect(result.data.render.state).toBe('rendered');
    expect((result.data.render as any).absPath).toBe(path.join(project, 'bracket.part.js'));
  });

  it('a model write is rendered as the model: no keepCurrent on the request', async () => {
    const result = await writeFile({ path: 'bracket.part.js', content: '// empty' });
    expect(result.ok).toBe(true);
    expect(renderRequests).toHaveLength(1);
    expect(renderRequests[0].keepCurrent).toBeUndefined();
  });

  it('surfaces the no-model outcome of a *.params.js write with nothing open', async () => {
    renderResponse = {
      status: 200,
      body: { state: 'no-model', version: 0, absPath: path.join(project, 'project.params.js'), durationMs: 1 },
    };
    const result = await writeFile({
      path: 'project.params.js',
      content: 'import { param } from "fluidcad/core";\nexport const wall = param("Wall", 3);\n',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(result.data.render.state).toBe('no-model');
    expect(fs.existsSync(path.join(project, 'project.params.js'))).toBe(true);
  });

  it('skips the import lint for non-fluid.js paths', async () => {
    lintResponse = {
      status: 200,
      body: {
        missing: [{ symbol: 'sketch', module: 'fluidcad/core', line: 0, column: 0 }],
        suggestion: 'import { sketch } from "fluidcad/core";',
      },
    };
    const result = await writeFile({
      path: 'notes.md',
      content: 'See the sketch docs',
    });
    expect(result.ok).toBe(true);
    expect(lintRequests).toHaveLength(0);
  });
});

// A file that is not a model — a custom feature module, a helper, the
// project's fluidcad.json — is never rendered as the model: rendering a
// `*.feature.js` module as one left the viewport on an empty scene or a
// compile error ("Class constructor … cannot be invoked without 'new'"). The
// open model re-renders in full instead, so the module's new code builds.
describe('writing a file that is not a model', () => {
  const STANDOFF = [
    "import { Feature, defineFeature } from 'fluidcad/sdk';",
    "export class Standoff extends Feature.with({ height: { type: 'length', default: 10 } }) {",
    "  static id = 'acme.standoff';",
    '  buildTool() { return []; }',
    '}',
    "export const standoff = defineFeature(Standoff, { label: 'Standoff', group: 'create', call: [{ height: 'height' }] });",
  ].join('\n');

  it('re-renders the open model for a *.feature.js module, never the module itself', async () => {
    const result = await writeFile({ path: 'standoff.feature.js', content: STANDOFF });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(fs.readFileSync(path.join(project, 'standoff.feature.js'), 'utf8')).toBe(STANDOFF);
    expect(renderRequests).toEqual([]);
    expect(lintRequests).toEqual([]);
    expect(recomputeRequests).toEqual([{ awaitUi: true, changes: true }]);
    expect(result.data.render).toEqual({ state: 'rendered', openModel: true, objectErrors: [], uiApplied: true });
  });

  it('carries the open model\'s build errors and change summary', async () => {
    const objectErrors = [{
      index: 4, id: 'o4', name: 'Standoff', uniqueKind: 'acme.standoff',
      message: 'standoff: pick one planar face to stand on (got 0 faces)',
      sourceLocation: { filePath: path.join(project, 'plate.part.js'), line: 12, column: 3 },
    }];
    const changes = { rebuilt: [], added: [], removed: [], reused: 0 };
    recomputeResponse = { status: 200, body: JSON.stringify({ success: true, state: 'build-error', objectErrors, changes }) };
    const result = await writeFile({ path: 'standoff.feature.js', content: STANDOFF });
    expect(result.ok && result.data.render).toEqual({ state: 'build-error', openModel: true, objectErrors, changes });
  });

  it('includeChanges: false leaves the flag off the recompute', async () => {
    await writeFile({ path: 'standoff.feature.js', content: STANDOFF, includeChanges: false });
    expect(recomputeRequests).toEqual([{ awaitUi: true }]);
  });

  it('says so when no model is open', async () => {
    recomputeResponse = { status: 404, body: JSON.stringify({ error: 'No active scene' }) };
    const result = await writeFile({ path: 'standoff.feature.js', content: STANDOFF });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(result.data.render.state).toBe('no-open-model');
    expect((result.data.render as { reason: string }).reason).toMatch(/No model is open/);
  });

  it('reads the error a failing re-render answered with out of the server\'s HTML error page', async () => {
    recomputeResponse = {
      status: 500,
      contentType: 'text/html; charset=utf-8',
      body: '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Error</title>\n</head>\n<body>\n'
        + '<pre>Error: feature &#39;acme.standoff&#39;: param &#39;face&#39;: unknown field &#39;surfce&#39; for a face picker'
        + '<br> &nbsp; &nbsp;at FeatureMetaValidator.fail (file:///x/meta.js:1:1)<br> &nbsp; &nbsp;at Object.resolve (file:///x/meta.js:2:2)</pre>\n</body>\n</html>\n',
    };
    const result = await writeFile({ path: 'standoff.feature.js', content: STANDOFF });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(result.data.render.state).toBe('render-failed');
    const error = (result.data.render as { error: string }).error;
    expect(error).toContain("Error: feature 'acme.standoff': param 'face': unknown field 'surfce' for a face picker");
    expect(error).not.toContain('FeatureMetaValidator.fail');
    expect(error).not.toContain('<');
  });

  it('re-renders the open model for a helper module and for fluidcad.json', async () => {
    await writeFile({ path: 'lib/sizes.js', content: 'export const M3 = 3.4;' });
    await writeFile({ path: 'fluidcad.json', content: '{ "unit": "mm" }' });
    expect(recomputeRequests).toHaveLength(2);
    expect(renderRequests).toEqual([]);
  });

  it('re-renders nothing for a file no model reads', async () => {
    const result = await writeFile({ path: 'standoff.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(result.data.render.state).toBe('not-rendered');
    expect(recomputeRequests).toEqual([]);
    expect(renderRequests).toEqual([]);
  });

  it('edit_range on a feature module re-renders the open model with the edited file on disk', async () => {
    fs.writeFileSync(path.join(project, 'standoff.feature.js'), STANDOFF);
    const column = STANDOFF.split('\n')[1].indexOf('10 }');
    const result = await editRange({
      path: 'standoff.feature.js',
      start: { line: 1, column },
      end: { line: 1, column: column + 2 },
      newText: '12',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(fs.readFileSync(path.join(project, 'standoff.feature.js'), 'utf8')).toContain("default: 12 }");
    expect(recomputeRequests).toHaveLength(1);
    expect(renderRequests).toEqual([]);
    expect(result.data.render).toMatchObject({ state: 'rendered', openModel: true });
  });

  it('a model file still renders itself', async () => {
    await writeFile({ path: 'plate.part.js', content: 'export const x = 1;' });
    expect(renderRequests.map((r) => r.filePath)).toEqual([path.join(project, 'plate.part.js')]);
    expect(recomputeRequests).toEqual([]);
  });
});

describe('edit_range', () => {
  it('replaces a contiguous range', async () => {
    const target = path.join(project, 'edit.fluid.js');
    fs.writeFileSync(target, 'line one\nline two\nline three\n');

    const result = await editRange({
      path: 'edit.fluid.js',
      start: { line: 1, column: 5 },
      end: { line: 1, column: 8 },
      newText: 'TWO',
    });
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('line one\nline TWO\nline three\n');
  });

  it('clamps a column past end-of-line', async () => {
    const target = path.join(project, 'eol.fluid.js');
    fs.writeFileSync(target, 'short\nlonger line\n');

    const result = await editRange({
      path: 'eol.fluid.js',
      start: { line: 0, column: 999 },
      end: { line: 0, column: 999 },
      newText: '!',
    });
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('short!\nlonger line\n');
  });

  it('clamps a line past end-of-file', async () => {
    const target = path.join(project, 'eof.fluid.js');
    fs.writeFileSync(target, 'only line\n');

    const result = await editRange({
      path: 'eof.fluid.js',
      start: { line: 99, column: 0 },
      end: { line: 99, column: 0 },
      newText: 'appended',
    });
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe('only line\nappended');
  });

  it('refuses to edit a dirty file without force', async () => {
    const target = path.join(project, 'dirty.fluid.js');
    fs.writeFileSync(target, 'before');
    dirtyFiles = [{ path: target, lastModifiedMs: Date.now() }];

    const result = await editRange({
      path: 'dirty.fluid.js',
      start: { line: 0, column: 0 },
      end: { line: 0, column: 6 },
      newText: 'after',
    });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('dirty-buffer');
    expect(fs.readFileSync(target, 'utf8')).toBe('before');
  });

  it('rejects an inverted range', async () => {
    fs.writeFileSync(path.join(project, 'inv.fluid.js'), 'abc');
    const result = await editRange({
      path: 'inv.fluid.js',
      start: { line: 0, column: 2 },
      end: { line: 0, column: 1 },
      newText: 'x',
    });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('invalid-input');
  });

  it('posts the post-edit contents (not the original) to /api/render', async () => {
    const target = path.join(project, 'render-edit.fluid.js');
    fs.writeFileSync(target, 'line one\nline two\nline three\n');
    const result = await editRange({
      path: 'render-edit.fluid.js',
      start: { line: 1, column: 5 },
      end: { line: 1, column: 8 },
      newText: 'TWO',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(renderRequests).toHaveLength(1);
    expect(renderRequests[0].code).toBe('line one\nline TWO\nline three\n');
    expect(renderRequests[0].changes).toBe(true);
    expect(result.data.render).toMatchObject({ state: 'rendered' });
  });

  it('includeChanges: false leaves the flag off the render request', async () => {
    const target = path.join(project, 'render-edit-plain.fluid.js');
    fs.writeFileSync(target, 'line one\n');
    const result = await editRange({
      path: 'render-edit-plain.fluid.js',
      start: { line: 0, column: 0 },
      end: { line: 0, column: 4 },
      newText: 'LINE',
      includeChanges: false,
    });
    expect(result.ok).toBe(true);
    expect(renderRequests).toHaveLength(1);
    expect(renderRequests[0]).not.toHaveProperty('changes');
  });

  it('lints the post-edit contents and refuses a write that drops the import', async () => {
    const target = path.join(project, 'lint-edit.fluid.js');
    const original = [
      'import { sketch, line, extrude } from "fluidcad/core";',
      '',
      'sketch("xy", () => line([0, 0], [40, 40]));',
      'extrude(10);',
      '',
    ].join('\n');
    fs.writeFileSync(target, original);
    // Lint server now flags `extrude` as missing — simulating the result of
    // deleting the import line via edit_range.
    lintResponse = {
      status: 200,
      body: {
        missing: [{ symbol: 'extrude', module: 'fluidcad/core', line: 3, column: 0 }],
        suggestion: 'import { extrude } from "fluidcad/core";',
      },
    };
    const result = await editRange({
      path: 'lint-edit.fluid.js',
      start: { line: 0, column: 0 },
      end: { line: 1, column: 0 },
      newText: '',
    });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('missing-imports');
    // Original file on disk unchanged — lint rejection is pre-write.
    expect(fs.readFileSync(target, 'utf8')).toBe(original);
    expect(renderRequests).toHaveLength(0);
  });
  it('folds a *.params.js edit into the open model with keepCurrent, after the params-file lint', async () => {
    const target = path.join(project, 'project.params.js');
    fs.writeFileSync(target, 'import { param } from "fluidcad/core";\nexport const wall = param("Wall", 3);\n');
    const result = await editRange({
      path: 'project.params.js',
      start: { line: 1, column: 34 },
      end: { line: 1, column: 35 },
      newText: '4',
    });
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toContain('param("Wall", 4)');
    expect(lintRequests).toHaveLength(1);
    expect(lintRequests[0].filePath).toBe(target);
    expect(renderRequests).toHaveLength(1);
    expect(renderRequests[0].keepCurrent).toBe(true);
    expect(renderRequests[0].code).toContain('param("Wall", 4)');
  });

  it('refuses a *.params.js edit that breaks the params-file rules', async () => {
    const target = path.join(project, 'project.params.js');
    const original = 'import { param } from "fluidcad/core";\nexport const wall = param("Wall", 3);\n';
    fs.writeFileSync(target, original);
    lintResponse = {
      status: 200,
      body: {
        missing: [],
        suggestion: '',
        diagnostics: [{ message: 'importing the model file "./bracket.part.js" from a params file creates a cycle (model → params → model) — move the value into this file instead', line: 0, column: 0 }],
      },
    };
    const result = await editRange({
      path: 'project.params.js',
      start: { line: 0, column: 0 },
      end: { line: 0, column: 0 },
      newText: 'import { bracket } from "./bracket.part.js";\n',
    });
    expect(result.ok).toBe(false);
    if (result.ok) { return; }
    expect(result.code).toBe('params-file');
    expect(result.message).toContain('line 1:');
    expect(fs.readFileSync(target, 'utf8')).toBe(original);
    expect(renderRequests).toHaveLength(0);
  });
});

describe('previewSourceEdit', () => {
  it('computes what edit_range writes, without writing or asking the engine', async () => {
    const target = path.join(project, 'edit.fluid.js');
    fs.writeFileSync(target, 'line one\nline two\n');
    const input = { pinnedProject: entry(), path: 'edit.fluid.js', start: { line: 1, column: 5 }, end: { line: 1, column: 999 }, newText: '2' };
    const preview = await previewSourceEdit('edit_range', input);
    expect(preview).toEqual({ ok: true, data: { absPath: target, existed: true, before: 'line one\nline two\n', after: 'line one\nline 2\n' } });
    expect(fs.readFileSync(target, 'utf8')).toBe('line one\nline two\n');
    expect(renderRequests).toHaveLength(0);
    expect(lintRequests).toHaveLength(0);
    // The tool writes exactly the preview.
    await editRange(input);
    expect(fs.readFileSync(target, 'utf8')).toBe(preview.ok ? preview.data.after : '');
    expect(applyRangeEdit('ab\ncd', { line: 1, column: 1 }, { line: 9, column: 0 }, 'X')).toBe('ab\ncX');
  });

  it('reports a file write_file would create, and refuses what the tools refuse', async () => {
    expect(await previewSourceEdit('write_file', { pinnedProject: entry(), path: 'sub/new.fluid.js', content: 'x' })).toEqual({
      ok: true,
      data: { absPath: path.join(project, 'sub', 'new.fluid.js'), existed: false, before: '', after: 'x' },
    });
    const escape = await previewSourceEdit('write_file', { pinnedProject: entry(), path: '../outside.fluid.js', content: 'x' });
    expect(escape).toMatchObject({ ok: false, code: 'invalid-input' });
    const missing = await previewSourceEdit('edit_range', {
      pinnedProject: entry(),
      path: 'nope.fluid.js',
      start: { line: 0, column: 0 },
      end: { line: 0, column: 0 },
      newText: '',
    });
    expect(missing).toMatchObject({ ok: false, code: 'invalid-input' });
    const backwards = await previewSourceEdit('edit_range', {
      pinnedProject: entry(),
      path: 'nope.fluid.js',
      start: { line: 2, column: 0 },
      end: { line: 0, column: 0 },
      newText: '',
    });
    expect(backwards).toMatchObject({ ok: false, code: 'invalid-input' });
  });
});

describe('applyRangeEdits', () => {
  const TEXT = 'const a = 1;\nconst b = 2;\nconst c = 3;\n';

  it('applies every edit against the original text, whatever order they come in', () => {
    const edits = [
      { start: { line: 2, column: 10 }, end: { line: 2, column: 11 }, newText: '30' },
      { start: { line: 0, column: 10 }, end: { line: 0, column: 11 }, newText: '100' },
    ];
    const expected = 'const a = 100;\nconst b = 2;\nconst c = 30;\n';
    expect(applyRangeEdits(TEXT, edits)).toEqual({ ok: true, data: expected });
    expect(applyRangeEdits(TEXT, [...edits].reverse())).toEqual({ ok: true, data: expected });
    // One edit is what edit_range writes.
    expect(applyRangeEdits(TEXT, [edits[0]])).toEqual({ ok: true, data: applyRangeEdit(TEXT, edits[0].start, edits[0].end, '30') });
  });

  it('takes an insertion beside a replaced range, and refuses ranges that overlap', () => {
    const beside = applyRangeEdits(TEXT, [
      { start: { line: 1, column: 0 }, end: { line: 1, column: 0 }, newText: '// two\n' },
      { start: { line: 1, column: 0 }, end: { line: 1, column: 12 }, newText: 'const b = 20;' },
    ]);
    expect(beside).toEqual({ ok: true, data: 'const a = 1;\n// two\nconst b = 20;\nconst c = 3;\n' });

    const overlap = applyRangeEdits(TEXT, [
      { start: { line: 0, column: 0 }, end: { line: 1, column: 5 }, newText: '' },
      { start: { line: 1, column: 0 }, end: { line: 1, column: 12 }, newText: '' },
    ]);
    expect(overlap).toMatchObject({ ok: false, code: 'invalid-input', message: expect.stringContaining('overlap') });
  });

  it('refuses a malformed or inverted edit, naming it', () => {
    expect(applyRangeEdits(TEXT, [{ start: { line: 0, column: 0 }, end: { line: 0, column: 1 } } as any]))
      .toMatchObject({ ok: false, code: 'invalid-input', message: expect.stringContaining('edits[0]') });
    expect(applyRangeEdits(TEXT, [
      { start: { line: 0, column: 0 }, end: { line: 0, column: 1 }, newText: '' },
      { start: { line: 2, column: 0 }, end: { line: 1, column: 0 }, newText: '' },
    ])).toMatchObject({ ok: false, code: 'invalid-input', message: expect.stringContaining('edits[1]') });
  });
});

describe('try_build', () => {
  const MODEL = 'const height = 30;\nextrude(height);\n';

  it('sends the whole candidate to the engine, surfaces what it would produce, and writes nothing', async () => {
    const target = path.join(project, 'block.part.js');
    fs.writeFileSync(target, MODEL);
    const result = await tryBuild({ path: 'block.part.js', content: 'const height = 60;\nextrude(height);\n', params: { Wall: 2, Vented: true } });

    expect(result).toEqual({ ok: true, data: SCRATCH_RENDERED });
    expect(scratchRequests).toEqual([
      { file: target, source: 'const height = 60;\nextrude(height);\n', params: { Wall: 2, Vented: true } },
    ]);
    expect(fs.readFileSync(target, 'utf8')).toBe(MODEL);
    expect(fs.readdirSync(project)).toEqual(['block.part.js']);
    // Nothing is rendered as the model, and no buffer is asked about.
    expect(renderRequests).toEqual([]);
    expect(recomputeRequests).toEqual([]);
  });

  it('builds edits against the file on disk, and the file as it is without a candidate', async () => {
    fs.writeFileSync(path.join(project, 'block.part.js'), MODEL);
    await tryBuild({
      path: 'block.part.js',
      edits: [
        { start: { line: 1, column: 8 }, end: { line: 1, column: 14 }, newText: 'height * 2' },
        { start: { line: 0, column: 15 }, end: { line: 0, column: 17 }, newText: '45' },
      ],
    });
    expect(scratchRequests.at(-1)?.source).toBe('const height = 45;\nextrude(height * 2);\n');

    await tryBuild({ path: 'block.part.js' });
    expect(scratchRequests.at(-1)).toEqual({ file: path.join(project, 'block.part.js'), source: MODEL });
  });

  it('surfaces a candidate that fails as its outcome, not as an error', async () => {
    fs.writeFileSync(path.join(project, 'block.part.js'), MODEL);
    const buildError = {
      ...SCRATCH_RENDERED,
      state: 'build-error',
      objectErrors: [{ index: 3, id: 'x', name: 'Fillet 1', uniqueKind: 'fillet', message: 'the radius may be too large' }],
    };
    scratchResponse = { status: 200, body: JSON.stringify(buildError) };
    expect(await tryBuild({ path: 'block.part.js', content: MODEL })).toEqual({ ok: true, data: buildError });

    const compileError = { state: 'compile-error', file: 'x', durationMs: 2, compileError: { message: 'extrude is not defined' } };
    scratchResponse = { status: 200, body: JSON.stringify(compileError) };
    expect(await tryBuild({ path: 'block.part.js', content: MODEL })).toEqual({ ok: true, data: compileError });
  });

  it('applies write_file\'s guards to the candidate, so one that builds is one a write accepts', async () => {
    lintResponse = {
      status: 200,
      body: {
        missing: [{ symbol: 'extrude', module: 'fluidcad/core', line: 1, column: 0 }],
        suggestion: 'import { extrude } from "fluidcad/core";',
      },
    };
    const missing = await tryBuild({ path: 'new.fluid.js', content: MODEL });
    expect(missing).toMatchObject({ ok: false, code: 'missing-imports', details: { suggestion: 'import { extrude } from "fluidcad/core";' } });
    if (missing.ok) { return; }
    // It is no write: the refusal says what a write would meet, and offers no force.
    expect(missing.message).toContain('Not built: write_file would refuse this candidate');
    expect(missing.message).not.toContain('force');

    lintResponse = {
      status: 200,
      body: { missing: [], suggestion: '', diagnostics: [{ message: "part('Lid') is not exported", line: 2, column: 0, rule: 'part-export' }] },
    };
    expect(await tryBuild({ path: 'new.fluid.js', content: MODEL })).toMatchObject({ ok: false, code: 'part-rules' });

    expect(lintRequests).toEqual([
      { code: MODEL, filePath: path.join(project, 'new.fluid.js') },
      { code: MODEL, filePath: path.join(project, 'new.fluid.js') },
    ]);
    expect(scratchRequests).toEqual([]);
  });

  it('builds a file that does not exist yet from its content, and needs the file for edits', async () => {
    expect((await tryBuild({ path: 'parts/new.part.js', content: MODEL })).ok).toBe(true);
    expect(scratchRequests.at(-1)?.file).toBe(path.join(project, 'parts/new.part.js'));
    expect(fs.existsSync(path.join(project, 'parts'))).toBe(false);

    const edit = { start: { line: 0, column: 0 }, end: { line: 0, column: 0 }, newText: '' };
    expect(await tryBuild({ path: 'parts/new.part.js', edits: [edit] })).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(await tryBuild({ path: 'parts/new.part.js' })).toMatchObject({ ok: false, code: 'invalid-input' });
  });

  it('refuses what is no candidate of a model in the project', async () => {
    fs.writeFileSync(path.join(project, 'block.part.js'), MODEL);
    fs.writeFileSync(path.join(project, 'project.params.js'), '');
    const edit = { start: { line: 0, column: 0 }, end: { line: 0, column: 0 }, newText: '' };
    for (const input of [
      { path: '../escape.part.js', content: MODEL },
      { path: 'project.params.js', content: '' },
      { path: 'gear.feature.js', content: '' },
      { path: 'block.part.js', content: MODEL, edits: [edit] },
      { path: 'block.part.js', edits: [] },
      { path: 'block.part.js', content: 5 as any },
    ]) {
      expect(await tryBuild(input), JSON.stringify(input).slice(0, 60)).toMatchObject({ ok: false, code: 'invalid-input' });
    }
    expect(scratchRequests).toEqual([]);
  });

  it('says so when the engine has no scratch builds, and passes the engine\'s refusals on', async () => {
    fs.writeFileSync(path.join(project, 'block.part.js'), MODEL);
    scratchResponse = { status: 404, body: '<pre>Cannot POST /api/scratch-build</pre>', contentType: 'text/html' };
    expect(await tryBuild({ path: 'block.part.js' })).toMatchObject({ ok: false, code: 'http-error', message: expect.stringContaining('upgrade fluidcad') });

    scratchResponse = { status: 503, body: JSON.stringify({ error: 'Engine not initialized yet' }) };
    expect(await tryBuild({ path: 'block.part.js' })).toEqual({ ok: false, code: 'http-error', message: 'Engine not initialized yet', details: { statusCode: 503 } });
  });

  it('resolves a candidate to where it goes, the file as it is and its text, without building', async () => {
    const target = path.join(project, 'block.part.js');
    fs.writeFileSync(target, MODEL);
    const edited = await resolveCandidate({
      path: 'block.part.js',
      edits: [{ start: { line: 0, column: 15 }, end: { line: 0, column: 17 }, newText: '45' }],
    }, 'propose_variants');
    expect(edited).toEqual({ ok: true, data: { absPath: target, existed: true, before: MODEL, text: 'const height = 45;\nextrude(height);\n' } });

    const created = await resolveCandidate({ path: 'new.part.js', content: MODEL });
    expect(created).toEqual({ ok: true, data: { absPath: path.join(project, 'new.part.js'), existed: false, before: '', text: MODEL } });
    expect(scratchRequests).toEqual([]);

    // A refusal names the tool that asked.
    expect(await resolveCandidate({ path: 'notes.txt', content: '' }, 'propose_variants')).toMatchObject({
      ok: false,
      code: 'invalid-input',
      message: expect.stringContaining('propose_variants builds a model file'),
    });

    expect(await buildCandidate({ absPath: target, text: 'extrude(1);\n' })).toEqual({ ok: true, data: SCRATCH_RENDERED });
    expect(scratchRequests).toEqual([{ file: target, source: 'extrude(1);\n' }]);
  });

  it('asks for a kept build with `reuse`, asks what a build costs without building, and keeps the digest from the model', async () => {
    const target = path.join(project, 'block.part.js');
    fs.writeFileSync(target, MODEL);
    const kept = { ...SCRATCH_RENDERED, geometry: 'a1b2', reused: true };
    scratchResponse = { status: 200, body: JSON.stringify(kept) };
    // A host comparing two builds reads the digest.
    expect(await buildCandidate({ absPath: target, text: MODEL, reuse: true })).toEqual({ ok: true, data: kept });
    expect(scratchRequests).toEqual([{ file: target, source: MODEL, reuse: true }]);
    // The model does not.
    const tried = await tryBuild({ path: 'block.part.js' });
    expect(tried).toEqual({ ok: true, data: { ...SCRATCH_RENDERED, reused: true } });
    expect(scratchRequests[1]).toEqual({ file: target, source: MODEL });

    scratchRequests = [];
    scratchResponse = { status: 200, body: JSON.stringify({ reusable: kept, lastBuildMs: 840 }) };
    expect(await candidateCost({ absPath: target, text: MODEL })).toEqual({ ok: true, data: { reusable: kept, lastBuildMs: 840 } });
    expect(scratchRequests).toEqual([{ file: target, source: MODEL, cost: true }]);
    scratchResponse = { status: 404, body: '<pre>Cannot POST /api/scratch-build/cost</pre>', contentType: 'text/html' };
    expect(await candidateCost({ absPath: target, text: MODEL })).toMatchObject({ ok: false, code: 'http-error', message: expect.stringContaining('upgrade fluidcad') });
    scratchResponse = { status: 503, body: JSON.stringify({ error: 'Engine not initialized yet' }) };
    expect(await candidateCost({ absPath: target, text: MODEL })).toEqual({ ok: false, code: 'http-error', message: 'Engine not initialized yet', details: { statusCode: 503 } });
  });

  it('keeps what the engine tells a workspace\'s off-screen model from the model: try_build reads as it did', async () => {
    fs.writeFileSync(path.join(project, 'block.part.js'), MODEL);
    const workspaceFacts = {
      params: [{ label: 'Height', kind: 'part', body: 'Block', defaultValue: 30, currentValue: 30, controlType: 'auto' }],
      configurations: { active: 'Default', names: [], rows: {} },
      sceneFacts: [],
      exports: [{ exportName: 'block', kind: 'part', name: 'Block', rootId: 'row-1' }],
    };
    scratchResponse = { status: 200, body: JSON.stringify({ ...SCRATCH_RENDERED, geometry: 'a1b2', ...workspaceFacts }) };
    expect(await tryBuild({ path: 'block.part.js' })).toEqual({ ok: true, data: SCRATCH_RENDERED });
    // A host reading the build itself gets all of it.
    expect(await buildCandidate({ absPath: path.join(project, 'block.part.js'), text: MODEL }))
      .toEqual({ ok: true, data: { ...SCRATCH_RENDERED, geometry: 'a1b2', ...workspaceFacts } });
  });

  it('refuses a candidate of a file with unsaved editor changes only for a caller that means to write it', async () => {
    const target = path.join(project, 'block.part.js');
    fs.writeFileSync(target, MODEL);
    dirtyFiles = [{ path: target, lastModifiedMs: 1 }];
    expect((await resolveCandidate({ path: 'block.part.js', content: MODEL })).ok).toBe(true);
    expect(await resolveCandidate({ path: 'block.part.js', content: MODEL, refuseDirty: true })).toMatchObject({
      ok: false,
      code: 'dirty-buffer',
      details: { dirtyFiles: [target] },
    });
  });

  it('is a read: annotated read-only, with when to call it, when not to and what it costs in its description', async () => {
    const server = buildServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const tool = (await client.listTools()).tools.find((t) => t.name === 'try_build')!;
      expect(tool.annotations).toEqual({ readOnlyHint: true });
      expect(Object.keys((tool.inputSchema as any).properties).sort()).toEqual(['content', 'edits', 'params', 'path', 'project']);
      expect((tool.inputSchema as any).required).toEqual(['path']);
      for (const said of [
        'It changes nothing',
        'Do NOT call it by default',
        'choosing between real alternatives',
        'a risky value may not build',
        'several variants',
        '"to be safe"',
        're-check what a write just reported',
        'full build from scratch',
        'the engine does nothing else while it runs',
        'one write_file accepts',
      ]) {
        expect(tool.description, said).toContain(said);
      }

      fs.writeFileSync(path.join(project, 'block.part.js'), MODEL);
      const called = await client.callTool({ name: 'try_build', arguments: { path: 'block.part.js', params: { Height: 12 } } });
      expect(called.isError).toBeFalsy();
      expect(JSON.parse((called.content as { text: string }[])[0].text)).toMatchObject({ state: 'rendered', volume: 48000 });
      expect(scratchRequests.at(-1)).toEqual({ file: path.join(project, 'block.part.js'), source: MODEL, params: { Height: 12 } });
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('list_fluid_files', () => {
  it('returns relative paths and skips ignored dirs', async () => {
    fs.writeFileSync(path.join(project, 'a.fluid.js'), '');
    fs.mkdirSync(path.join(project, 'sub'));
    fs.writeFileSync(path.join(project, 'sub', 'b.fluid.js'), '');
    fs.mkdirSync(path.join(project, 'node_modules'));
    fs.writeFileSync(path.join(project, 'node_modules', 'skip.fluid.js'), '');
    fs.mkdirSync(path.join(project, '.git'));
    fs.writeFileSync(path.join(project, '.git', 'no.fluid.js'), '');
    fs.writeFileSync(path.join(project, 'not-fluid.txt'), '');

    const result = await listFluidFiles({});
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(result.data.files.sort()).toEqual(['a.fluid.js', path.join('sub', 'b.fluid.js')].sort());
  });

  it('lists every FluidCAD file kind: parts, drawings, assemblies and custom feature modules too', async () => {
    for (const name of ['plate.part.js', 'plate.drawing.js', 'rig.assembly.js', 'standoff.feature.js', 'legacy.fluid.js', 'helper.js', 'standoff.svg']) {
      fs.writeFileSync(path.join(project, name), '');
    }
    fs.mkdirSync(path.join(project, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(project, 'node_modules', 'pkg', 'x.feature.js'), '');

    const result = await listFluidFiles({});
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    expect(result.data.files.sort()).toEqual(['legacy.fluid.js', 'plate.drawing.js', 'plate.part.js', 'rig.assembly.js', 'standoff.feature.js']);
  });
});

// The tool descriptions are where an agent learns what `render.changes`
// means; the skill only says when to read it. Pin the contract: what the
// summary lists, that bounds are exact and volumes are not included, and
// the input that turns it off.
describe('change summary descriptions', () => {
  it('write_file, edit_range and recompute describe render.changes and takes includeChanges', async () => {
    const server = buildServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const { tools } = await client.listTools();
      const byName = new Map(tools.map((t) => [t.name, t]));
      for (const name of ['write_file', 'edit_range', 'recompute']) {
        const tool = byName.get(name);
        expect(tool, name).toBeDefined();
        expect(tool!.description, name).toContain('changes');
        expect(tool!.description, name).toContain('rebuilt');
        expect(tool!.description, name).toContain('bounds');
        const includeChanges = (tool!.inputSchema as any).properties?.includeChanges;
        expect(includeChanges, `${name}.includeChanges`).toBeDefined();
        expect(includeChanges.description).toContain('Default true');
        expect(includeChanges.description).toContain('exact bounds');
        expect(includeChanges.description).toContain('no volumes');
      }
      expect(byName.get('write_file')!.description).toContain('volumes are not included');
      // A params file is a dependency write: the agent learns the state it
      // gets with nothing open and the guard that lints the file's own rules.
      for (const name of ['write_file', 'edit_range']) {
        expect(byName.get(name)!.description, name).toContain('params-file');
        expect(byName.get(name)!.description, name).toContain('no-model');
      }
      expect(byName.get('write_file')!.description).toContain('`*.params.js`');
      expect(byName.get('write_file')!.description).toContain('reused');
      expect(byName.get('recompute')!.description).toContain('no volumes');
      // rollback_to does not rebuild anything, so it has no summary to offer.
      expect((byName.get('rollback_to')!.inputSchema as any).properties?.includeChanges).toBeUndefined();
      expect(byName.get('rollback_to')!.description).not.toContain('changes');
    } finally {
      await client.close();
      await server.close();
    }
  });
});
