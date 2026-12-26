// Deleting a mate from an assembly: the removal itself is the host's (the
// file's own delete sweep), and the connectors a mate dialog wrote into
// parts' files for that mate go after it — each one only when no script of
// the project reads it any more.

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from '../fixtures/express.ts';
import http from 'http';
import { mkdtemp, writeFile, mkdir, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { createTimelineRouter } from '../../src/routes/timeline.ts';
import { createApplyFeatureRouter } from '../../src/routes/apply-feature/index.ts';
import { FeatureEditDispatcher } from '../../src/edit-dispatch.ts';

let server: http.Server;
let baseUrl: string;
let project: string;
let relayed: any[];
let buffers: Record<string, string>;
let armFile: string;
let rigFile: string;
let otherFile: string;
/** What the kernel says the rendered assembly's mates read; null for a kernel that predates the question. */
let implicit: { name: string; filePath: string; line: number; column: number }[] | null;

const ARM = [
  `import { part, sketch, circle, extrude, connector } from 'fluidcad/core';`,   // 1
  ``,                                                                              // 2
  `export const arm = part('Arm', () => {`,                                        // 3
  `  sketch('xy', () => { circle([0, 0], 20); });`,                                // 4
  `  const e = extrude(10);`,                                                      // 5
  `  connector('hinge', e.startFaces(0).center());`,                               // 6
  `  connector('c1', e.endFaces(0).center()).implicit();`,                         // 7
  `});`,
  ``,
].join('\n');

const RIG = [
  `import { insert, mate } from 'fluidcad/core';`,                                 // 1
  `import { arm } from './parts/arm.part.js';`,                                    // 2
  `import { base } from './parts/base.part.js';`,                                  // 3
  ``,                                                                              // 4
  `const base1 = insert(base).grounded();`,                                        // 5
  `const arm1 = insert(arm);`,                                                     // 6
  `mate('fastened', base1.connectors.top, arm1.connectors.c1);`,                   // 7
  ``,
].join('\n');

/** Another assembly of the project that mates on the same connector. */
const OTHER = RIG.replace(`mate('fastened'`, `mate('revolute'`);

const fakeServer: Record<string, unknown> = {
  getCurrentCode: () => buffers[rigFile],
  getCurrentFileName: () => rigFile,
  getLiveBuffer: (filePath: string) => buffers[filePath] ?? null,
};

async function removeMate(): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/remove-feature`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sourceLocation: { filePath: rigFile, line: 7 } }),
  });
  return { status: res.status, body: await res.json() };
}

/** Wait for the part-file edit the sweep sends, play the editor for it, and answer whether one came. */
async function playPartEdit(waitMs = 400): Promise<boolean> {
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    const msg = relayed.find(m => m.type === 'apply-feature-edit');
    if (!msg) {
      await new Promise(resolve => setTimeout(resolve, 5));
      continue;
    }
    const filePath = msg.spec.filePath;
    const res = await fetch(`${baseUrl}/api/code/apply-feature`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: buffers[filePath], spec: msg.spec }),
    });
    const result = await res.json();
    if (typeof result.newCode === 'string' && !result.error) {
      buffers[filePath] = result.newCode;
    }
    return true;
  }
  return false;
}

describe('POST /api/remove-feature — a mate\'s implicit connectors', () => {
  beforeAll(async () => {
    project = await mkdtemp(join(tmpdir(), 'fluidcad-remove-mate-'));
    await mkdir(join(project, 'parts'));
    armFile = join(project, 'parts/arm.part.js');
    rigFile = join(project, 'rig.assembly.js');
    otherFile = join(project, 'other.assembly.js');
    await writeFile(armFile, '// stale on disk — the buffer wins\n');
    await writeFile(rigFile, RIG);

    const app = express();
    app.use(express.json());
    const send = (msg: any) => {
      relayed.push(msg);
      return true;
    };
    const dispatcher = new FeatureEditDispatcher(fakeServer as any, send, { ackTimeoutMs: 500 });
    app.use('/api', createTimelineRouter(fakeServer as any, send, () => {}, { dispatcher, projectPath: project }));
    app.use('/api', createApplyFeatureRouter(fakeServer as any, send, { dispatcher }));
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(project, { recursive: true, force: true });
  });

  beforeEach(async () => {
    relayed = [];
    buffers = { [armFile]: ARM, [rigFile]: RIG };
    implicit = [{ name: 'c1', filePath: armFile, line: 7, column: 2 }];
    fakeServer.implicitMateConnectors = () => implicit ?? [];
    await rm(otherFile, { force: true });
  });

  it('hands the removal to the host, then deletes the connector the mate was the last to read', async () => {
    const { status, body } = await removeMate();
    expect(status).toBe(200);
    expect(body).toEqual({ success: true });
    // The mate's own removal is the host's, as before.
    expect(relayed[0]).toEqual({ type: 'remove-feature', filePath: rigFile, line: 7 });

    expect(await playPartEdit()).toBe(true);
    const edit = relayed.find(m => m.type === 'apply-feature-edit');
    expect(edit.spec.filePath).toBe(armFile);
    expect(buffers[armFile]).not.toContain(`connector('c1'`);
    // The connector the part declares for itself stays.
    expect(buffers[armFile]).toContain(`connector('hinge', e.startFaces(0).center());`);
  });

  it('leaves the connector while another assembly of the project mates on it', async () => {
    await writeFile(otherFile, OTHER);
    const { body } = await removeMate();
    expect(body).toEqual({ success: true });
    expect(await playPartEdit(250)).toBe(false);
    expect(buffers[armFile]).toContain(`connector('c1', e.endFaces(0).center()).implicit();`);
  });

  it('leaves the connector while the file itself still reads it after the removal', async () => {
    buffers[rigFile] = RIG.replace(
      `mate('fastened', base1.connectors.top, arm1.connectors.c1);`,
      `mate('fastened', base1.connectors.top, arm1.connectors.c1);\nmate('revolute', base1.connectors.side, arm1.connectors.c1);`,
    );
    const { body } = await removeMate();
    expect(body).toEqual({ success: true });
    expect(await playPartEdit(250)).toBe(false);
  });

  it('removes as before on a kernel that predates implicit connectors', async () => {
    delete fakeServer.implicitMateConnectors;
    const { status, body } = await removeMate();
    expect(status).toBe(200);
    expect(body).toEqual({ success: true });
    expect(relayed).toEqual([{ type: 'remove-feature', filePath: rigFile, line: 7 }]);
    expect(await playPartEdit(150)).toBe(false);
  });
});
