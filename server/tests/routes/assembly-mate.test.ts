import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import express from '../fixtures/express.ts';
import http from 'http';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createAssemblyMateRouter } from '../../src/routes/assembly-mate.ts';
import { createApplyFeatureRouter } from '../../src/routes/apply-feature/index.ts';
import { FeatureEditDispatcher } from '../../src/edit-dispatch.ts';

// The mate dialog's commit endpoint: validation, the preflight refusing bad
// mate specs before the editor is touched, and the ack round-trip settling
// the response with the transform's true outcome.
let server: http.Server;
let baseUrl: string;

let relayed: any[];
let delivered: boolean;
let currentCode: string;
let currentFileName: string;
// Tangent fixtures: what resolveContactPick / synthesizeApplyFeature answer.
let contactPickResult: any;
let synthesizeResult: any;
// Picked-side fixtures: what resolveMatePick / suggestConnectorFrames answer,
// whether the kernel answers them at all, and the options each synthesis took.
let matePickResult: any;
let framesResult: any;
let matePicks: boolean;
let synthesisOptions: any[];

const ASSEMBLY_CODE = [
  `import { insert, mate } from 'fluidcad/core';`,
  `import { arm } from './arm.part.js';`,
  `import { base } from './base.part.js';`,
  ``,
  `const arm1 = insert(arm());`,
  `const base1 = insert(base()).grounded();`,
  ``,
  `mate('revolute', arm1.connectors.hinge, base1.connectors.hinge).limits(0, 90);`,
  ``,
  `const pivot = connector('pivot', [0, 0, 20]).rotate('y', 90);`,
  ``,
].join('\n');

const fakeServer = {
  getCurrentCode: () => currentCode,
  getCurrentFileName: () => currentFileName,
  getParamDefinitions: () => [],
  resolveContactPick: () => contactPickResult,
  synthesizeApplyFeature: (_refs: unknown, _feature: unknown, _value: unknown, _chains: unknown, options: unknown) => {
    synthesisOptions.push(options);
    return synthesizeResult;
  },
  hasMatePicks: () => matePicks,
  resolveMatePick: () => matePickResult,
  suggestConnectorFrames: () => framesResult,
};

async function postMate(body: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/assembly-mate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function postRoundTrip(code: string, spec: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${baseUrl}/api/code/apply-feature`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, spec }),
  });
  return { status: res.status, body: await res.json() };
}

async function untilRelayed(): Promise<any> {
  for (let i = 0; i < 100; i++) {
    if (relayed.length > 0) {
      return relayed[0];
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('nothing was relayed to the extension');
}

const CREATE_BODY = {
  filePath: '/ws/m.assembly.js',
  create: {
    type: 'fastened',
    connectorA: { instanceLine: 5, connectorName: 'tip' },
    connectorB: { instanceLine: 6, connectorName: 'slot' },
  },
};

describe('assembly-mate route', () => {
  beforeAll(async () => {
    const sendFn = (msg: any) => {
      relayed.push(msg);
      return delivered;
    };
    const dispatcher = new FeatureEditDispatcher(fakeServer as any, sendFn, { ackTimeoutMs: 300 });

    const app = express();
    app.use(express.json());
    app.use('/api', createAssemblyMateRouter(fakeServer as any, dispatcher));
    // The settle endpoint the host round-trips through — must share the dispatcher.
    app.use('/api', createApplyFeatureRouter(fakeServer as any, sendFn, { dispatcher }));

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    relayed = [];
    delivered = true;
    currentCode = ASSEMBLY_CODE;
    currentFileName = '/ws/m.assembly.js';
    contactPickResult = null;
    synthesizeResult = null;
    matePickResult = null;
    framesResult = null;
    matePicks = true;
    synthesisOptions = [];
  });

  it('rejects a malformed body', async () => {
    const missingSide = await postMate({
      filePath: '/ws/m.assembly.js',
      create: { type: 'fastened', connectorA: { instanceLine: 5, connectorName: 'tip' } },
    });
    expect(missingSide.status).toBe(400);
    const bothModes = await postMate({ ...CREATE_BODY, edit: { ...CREATE_BODY.create, sourceLine: 8 } });
    expect(bothModes.status).toBe(400);
    const neitherMode = await postMate({ filePath: '/ws/m.assembly.js' });
    expect(neitherMode.status).toBe(400);
    const badType = await postMate({
      ...CREATE_BODY,
      create: { ...CREATE_BODY.create, type: 'spherical' },
    });
    expect(badType.status).toBe(400);
    expect(relayed).toEqual([]);
  });

  it('accepts an assembly-connector side and round-trips the binding', async () => {
    const applied = postMate({
      filePath: '/ws/m.assembly.js',
      create: {
        type: 'revolute',
        frameA: { connectorLine: 10, connectorName: 'pivot' },
        connectorB: { instanceLine: 5, connectorName: 'tip' },
      },
    });
    const msg = await untilRelayed();
    expect(msg.spec.assemblyMate.create).toMatchObject({ frameA: { connectorLine: 10, connectorName: 'pivot' } });

    const roundTrip = await postRoundTrip(ASSEMBLY_CODE, msg.spec);
    expect(roundTrip.body.error).toBeUndefined();
    expect(roundTrip.body.newCode).toContain(`mate('revolute', pivot, arm1.connectors.tip);`);
    expect(roundTrip.body.newCode).not.toMatch(/\borigin\b/);

    const { status, body } = await applied;
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true });
  });

  it('carries a connector copy\'s slot through the wire and rejects a bad one', async () => {
    const bad = await postMate({
      ...CREATE_BODY,
      create: { ...CREATE_BODY.create, connectorA: { instanceLine: 5, connectorName: 'tip', slot: -1 } },
    });
    expect(bad.status).toBe(400);
    expect(relayed).toEqual([]);

    const applied = postMate({
      ...CREATE_BODY,
      create: { ...CREATE_BODY.create, connectorA: { instanceLine: 5, connectorName: 'tip', slot: 2 } },
    });
    const msg = await untilRelayed();
    expect(msg.spec.assemblyMate.create.connectorA).toEqual({ instanceLine: 5, connectorName: 'tip', slot: 2 });
    const roundTrip = await postRoundTrip(ASSEMBLY_CODE, msg.spec);
    expect(roundTrip.body.error).toBeUndefined();
    expect(roundTrip.body.newCode).toContain(`mate('fastened', arm1.connectors.tip.instance(2), base1.connectors.slot);`);
    const { status, body } = await applied;
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true });
  });

  it('carries an assembly connector copy\'s slot on a frame side and rejects a bad one', async () => {
    const bad = await postMate({
      filePath: '/ws/m.assembly.js',
      create: {
        type: 'revolute',
        frameA: { connectorLine: 10, connectorName: 'pivot', slot: 1.5 },
        connectorB: { instanceLine: 5, connectorName: 'tip' },
      },
    });
    expect(bad.status).toBe(400);
    expect(relayed).toEqual([]);

    const applied = postMate({
      filePath: '/ws/m.assembly.js',
      create: {
        type: 'revolute',
        frameA: { connectorLine: 10, connectorName: 'pivot', slot: 1 },
        connectorB: { instanceLine: 5, connectorName: 'tip' },
      },
    });
    const msg = await untilRelayed();
    expect(msg.spec.assemblyMate.create.frameA).toEqual({ connectorLine: 10, connectorName: 'pivot', slot: 1 });
    const roundTrip = await postRoundTrip(ASSEMBLY_CODE, msg.spec);
    expect(roundTrip.body.error).toBeUndefined();
    expect(roundTrip.body.newCode).toContain(`mate('revolute', pivot.instance(1), arm1.connectors.tip);`);
    expect((await applied).status).toBe(200);
  });

  it('rejects malformed assembly-connector sides at the wire', async () => {
    const bothFrames = await postMate({
      filePath: '/ws/m.assembly.js',
      create: {
        type: 'fastened',
        frameA: { connectorLine: 10, connectorName: 'pivot' },
        frameB: { connectorLine: 10, connectorName: 'pivot' },
      },
    });
    expect(bothFrames.status).toBe(400);
    const badLine = await postMate({
      filePath: '/ws/m.assembly.js',
      create: {
        type: 'fastened',
        frameA: { connectorLine: 0, connectorName: 'pivot' },
        connectorB: { instanceLine: 5, connectorName: 'tip' },
      },
    });
    expect(badLine.status).toBe(400);
    const legacyAxis = await postMate({
      filePath: '/ws/m.assembly.js',
      create: {
        type: 'fastened',
        frameA: { axis: 'z' },
        connectorB: { instanceLine: 5, connectorName: 'tip' },
      },
    });
    expect(legacyAxis.status).toBe(400);
    const frameAndConnector = await postMate({
      filePath: '/ws/m.assembly.js',
      create: {
        type: 'fastened',
        connectorA: { instanceLine: 5, connectorName: 'tip' },
        frameA: { connectorLine: 10, connectorName: 'pivot' },
        connectorB: { instanceLine: 6, connectorName: 'slot' },
      },
    });
    expect(frameAndConnector.status).toBe(400);
    expect(relayed).toEqual([]);
  });

  describe('occurrence-aware sides (viaParts)', () => {
    it('rejects malformed viaParts entries at the wire', async () => {
      const badKeys = await postMate({
        ...CREATE_BODY,
        create: {
          ...CREATE_BODY.create,
          connectorA: { instanceLine: 5, connectorName: 'tip', viaParts: [{ keys: [1] }] },
        },
      });
      expect(badKeys.status).toBe(400);
      const bothKinds = await postMate({
        ...CREATE_BODY,
        create: {
          ...CREATE_BODY.create,
          connectorA: {
            instanceLine: 5, connectorName: 'tip',
            viaParts: [{ keys: ['a'], createFrom: { filePath: '/ws/x.assembly.js', insertLine: 3 } }],
          },
        },
      });
      expect(bothKinds.status).toBe(400);
      expect(relayed).toEqual([]);
    });

    it('writes a resolved keys chain as a .parts deref off the occurrence binding', async () => {
      const applied = postMate({
        filePath: '/ws/m.assembly.js',
        create: {
          type: 'revolute',
          connectorA: { instanceLine: 5, connectorName: 'c2', viaParts: [{ keys: ['rodCap1'] }] },
          connectorB: { instanceLine: 6, connectorName: 'c2' },
        },
      });
      const msg = await untilRelayed();
      const roundTrip = await postRoundTrip(ASSEMBLY_CODE, msg.spec);
      expect(roundTrip.body.error).toBeUndefined();
      expect(roundTrip.body.newCode).toContain(
        `mate('revolute', arm1.parts.rodCap1.connectors.c2, base1.connectors.c2);`,
      );
      const { status, body } = await applied;
      expect(status).toBe(200);
      expect(body).toMatchObject({ success: true });
    });

    it('sequences a sub-assembly export create before the mate dispatch', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'fluidcad-mate-'));
      const pistonPath = join(dir, 'piston.assembly.js');
      const pistonCode = [
        `import { insert, assembly } from 'fluidcad/core';`,
        ``,
        `export const piston = assembly('piston', () => {`,
        `  const rodCap1 = insert(rodCap());`,
        `});`,
        ``,
      ].join('\n');
      writeFileSync(pistonPath, pistonCode);
      try {
        const applied = postMate({
          filePath: '/ws/m.assembly.js',
          create: {
            type: 'revolute',
            connectorA: {
              instanceLine: 5, connectorName: 'c2',
              viaParts: [{ createFrom: { filePath: pistonPath, insertLine: 4 } }],
            },
            connectorB: { instanceLine: 6, connectorName: 'c2' },
          },
        });
        // First relay: the export edit against the sub-assembly file.
        const exportMsg = await untilRelayed();
        expect(exportMsg.spec.assemblyExport).toEqual({ insertLine: 4 });
        expect(exportMsg.spec.filePath).toBe(pistonPath);
        const exportTrip = await postRoundTrip(pistonCode, exportMsg.spec);
        expect(exportTrip.body.error).toBeUndefined();
        expect(exportTrip.body.newCode).toContain('return { rodCap1 };');
        // Second relay: the mate referencing the freshly exported key.
        let mateMsg: any;
        for (let i = 0; i < 100 && !mateMsg; i++) {
          mateMsg = relayed.find(m => m.spec.assemblyMate);
          if (!mateMsg) await new Promise(r => setTimeout(r, 5));
        }
        expect(mateMsg.spec.assemblyMate.create.connectorA.viaParts).toEqual([['rodCap1']]);
        const mateTrip = await postRoundTrip(ASSEMBLY_CODE, mateMsg.spec);
        expect(mateTrip.body.newCode).toContain(
          `mate('revolute', arm1.parts.rodCap1.connectors.c2, base1.connectors.c2);`,
        );
        const { status, body } = await applied;
        expect(status).toBe(200);
        expect(body).toMatchObject({ success: true });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('a missing sub-assembly file surfaces a 422 before anything dispatches', async () => {
      const { status, body } = await postMate({
        filePath: '/ws/m.assembly.js',
        create: {
          type: 'revolute',
          connectorA: {
            instanceLine: 5, connectorName: 'c2',
            viaParts: [{ createFrom: { filePath: '/nowhere/piston.assembly.js', insertLine: 4 } }],
          },
          connectorB: { instanceLine: 6, connectorName: 'c2' },
        },
      });
      expect(status).toBe(422);
      expect(body.reason).toContain('piston.assembly.js');
      expect(relayed).toEqual([]);
    });
  });

  it('refuses when the current file is not an assembly', async () => {
    currentFileName = '/ws/m.fluid.js';
    const { status, body } = await postMate({ ...CREATE_BODY, filePath: '/ws/m.fluid.js' });
    expect(status).toBe(422);
    expect(body.reason).toContain('assembly');
    expect(relayed).toEqual([]);
  });

  it("refuses another file's mate (sub-assembly)", async () => {
    const { status, body } = await postMate({ ...CREATE_BODY, filePath: '/ws/sub.assembly.js' });
    expect(status).toBe(422);
    expect(body.reason).toContain('sub.assembly.js');
    expect(relayed).toEqual([]);
  });

  it('preflight refuses an unresolvable instance line before any dispatch', async () => {
    const { status, body } = await postMate({
      ...CREATE_BODY,
      create: {
        ...CREATE_BODY.create,
        connectorA: { instanceLine: 8, connectorName: 'tip' },
      },
    });
    expect(status).toBe(422);
    expect(body.success).toBe(false);
    expect(body.reason).toContain('not an insert()');
    expect(relayed).toEqual([]);
  });

  it('preflight refuses invalid options before any dispatch', async () => {
    const { status, body } = await postMate({
      ...CREATE_BODY,
      create: { ...CREATE_BODY.create, type: 'planar', options: { offset: [3, 0, 0] } },
    });
    expect(status).toBe(422);
    expect(body.reason).toContain('along Z');
    expect(relayed).toEqual([]);
  });

  it('answers success once the editor round-trip confirms the create', async () => {
    const applied = postMate({
      ...CREATE_BODY,
      create: { ...CREATE_BODY.create, options: { flip: true, rotate: 15 } },
    });
    const msg = await untilRelayed();
    expect(msg.type).toBe('apply-feature-edit');
    expect(typeof msg.spec.editId).toBe('string');
    expect(msg.spec.assemblyMate.create).toMatchObject({ type: 'fastened' });

    const roundTrip = await postRoundTrip(ASSEMBLY_CODE, msg.spec);
    expect(roundTrip.body.error).toBeUndefined();
    expect(roundTrip.body.newCode).toContain(
      `mate('fastened', arm1.connectors.tip, base1.connectors.slot).flip().rotate(15);`,
    );

    const { status, body } = await applied;
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true });
  });

  it('answers success once the editor round-trip confirms the edit', async () => {
    const applied = postMate({
      filePath: '/ws/m.assembly.js',
      edit: {
        sourceLine: 8,
        type: 'slider',
        connectorA: { instanceLine: 5, connectorName: 'hinge' },
        connectorB: { instanceLine: 6, connectorName: 'hinge' },
        options: { limits: [0, 40] },
      },
    });
    const msg = await untilRelayed();
    const roundTrip = await postRoundTrip(ASSEMBLY_CODE, msg.spec);
    expect(roundTrip.body.error).toBeUndefined();
    expect(roundTrip.body.newCode).toContain(
      `mate('slider', arm1.connectors.hinge, base1.connectors.hinge).limits(0, 40);`,
    );
    expect(roundTrip.body.newCode).not.toContain(`limits(0, 90)`);

    const { status, body } = await applied;
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true });
  });

  it('reports a timeout when the editor never round-trips', async () => {
    const { status, body } = await postMate(CREATE_BODY);
    expect(status).toBe(504);
    expect(body.success).toBe(false);
    expect(body.reason).toContain('did not apply the edit');
  });

  it('keeps the legacy immediate success when no host process is attached', async () => {
    delivered = false;
    const { status, body } = await postMate(CREATE_BODY);
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true });
  });

  // Tangent mates (17-mate-tangent §7.2/§7.3): geometry sides, the classify
  // route, and the find-or-create sequencing incl. mid-sequence failure.
  describe('tangent', () => {
    const PLANE_SEED = {
      form: 'plane', point: [0, 0, 10], dir: [0, 0, 1], xDir: [1, 0, 0], convex: true,
    };

    it('matched exposures ride straight to the mate statement', async () => {
      const applied = postMate({
        filePath: '/ws/m.assembly.js',
        create: {
          type: 'tangent',
          geometryA: { instanceLine: 5, exposeName: 'profile' },
          geometryB: { instanceLine: 6, exposeName: 'tip' },
          options: { propagate: false },
        },
      });
      const msg = await untilRelayed();
      expect(msg.spec.assemblyMate.create).toMatchObject({ type: 'tangent' });
      expect(msg.spec.assemblyMate.exposeCreates).toBeUndefined();
      const roundTrip = await postRoundTrip(ASSEMBLY_CODE, msg.spec);
      expect(roundTrip.body.error).toBeUndefined();
      expect(roundTrip.body.newCode).toContain(
        `mate('tangent', arm1.features.profile, base1.features.tip).noPropagate();`,
      );
      const { status, body } = await applied;
      expect(status).toBe(200);
      expect(body).toMatchObject({ success: true });
    });

    it('rejects mixed side kinds at validation', async () => {
      const { status } = await postMate({
        filePath: '/ws/m.assembly.js',
        create: {
          type: 'tangent',
          connectorA: { instanceLine: 5, connectorName: 'tip' },
          connectorB: { instanceLine: 6, connectorName: 'tip' },
        },
      });
      expect(status).toBe(400);
      expect(relayed).toEqual([]);
    });

    it('refuses an unsupported surface form with the pointed message', async () => {
      contactPickResult = {
        ok: true,
        donor: {
          partName: 'Arm', filePath: '/ws/arm.part.js', line: 3, column: 0,
          matched: null, existingNames: [],
        },
        seed: null,
        chain: [],
      };
      const { status, body } = await postMate({
        filePath: '/ws/m.assembly.js',
        create: {
          type: 'tangent',
          geometryA: { instanceLine: 5, pick: { shapeId: 's1', sub: { type: 'face', index: 0 } } },
          geometryB: { instanceLine: 6, exposeName: 'tip' },
        },
      });
      expect(status).toBe(422);
      expect(body.reason).toContain("isn't supported yet");
      expect(relayed).toEqual([]);
    });

    it('sequences a cross-file expose create before the mate dispatch', async () => {
      contactPickResult = {
        ok: true,
        donor: {
          partName: 'Arm', filePath: '/ws/arm.part.js', line: 3, column: 0,
          matched: null, existingNames: ['g1'],
        },
        seed: PLANE_SEED,
        chain: [PLANE_SEED],
      };
      synthesizeResult = {
        ok: true,
        spec: {
          feature: 'expose',
          filePath: '/ws/arm.part.js',
          expose: { name: 'g2', part: { line: 3, column: 24 } },
          producers: [{ line: 4, column: 2, featureType: 'extrude', nameHint: 'e', bind: true }],
          parts: [{ producer: 0, accessor: 'endFaces', indices: [0], filterArgs: null }],
          imports: [],
        },
      };
      const applied = postMate({
        filePath: '/ws/m.assembly.js',
        create: {
          type: 'tangent',
          geometryA: { instanceLine: 5, pick: { shapeId: 's1', sub: { type: 'face', index: 0 } } },
          geometryB: { instanceLine: 6, exposeName: 'tip' },
        },
      });
      // First relay: the donor-file expose spec (dispatcher.send).
      const exposeMsg = await untilRelayed();
      expect(exposeMsg.spec.feature).toBe('expose');
      expect(exposeMsg.spec.filePath).toBe('/ws/arm.part.js');
      const donorCode = [
        `import { part, sketch, extrude } from 'fluidcad/core';`,
        ``,
        `export const arm = () => part('Arm', () => {`,
        `  const e = extrude(10)`,
        `});`,
      ].join('\n');
      const exposeTrip = await postRoundTrip(donorCode, exposeMsg.spec);
      expect(exposeTrip.body.error).toBeUndefined();
      expect(exposeTrip.body.newCode).toContain(`expose('g2', e.endFaces(0))`);
      // Second relay: the mate spec against the assembly file, referencing
      // the freshly allocated name.
      let mateMsg: any;
      for (let i = 0; i < 100 && !mateMsg; i++) {
        mateMsg = relayed.find(m => m.spec.assemblyMate);
        if (!mateMsg) await new Promise(r => setTimeout(r, 5));
      }
      expect(mateMsg.spec.assemblyMate.create.geometryA.exposeName).toBe('g2');
      const mateTrip = await postRoundTrip(ASSEMBLY_CODE, mateMsg.spec);
      expect(mateTrip.body.newCode).toContain(
        `mate('tangent', arm1.features.g2, base1.features.tip);`,
      );
      const { status, body } = await applied;
      expect(status).toBe(200);
      expect(body).toMatchObject({ success: true });
    });

    it('a failing cross-file create surfaces a 422 naming the exposure', async () => {
      contactPickResult = {
        ok: true,
        donor: {
          partName: 'Arm', filePath: '/ws/arm.part.js', line: 3, column: 0,
          matched: null, existingNames: [],
        },
        seed: PLANE_SEED,
        chain: [PLANE_SEED],
      };
      synthesizeResult = {
        ok: true,
        spec: {
          feature: 'expose',
          filePath: '/ws/arm.part.js',
          expose: { name: 'g1', part: { line: 3, column: 24 } },
          producers: [{ line: 4, column: 2, featureType: 'extrude', nameHint: 'e', bind: true }],
          parts: [{ producer: 0, accessor: 'endFaces', indices: [0], filterArgs: null }],
          imports: [],
        },
      };
      const applied = postMate({
        filePath: '/ws/m.assembly.js',
        create: {
          type: 'tangent',
          geometryA: { instanceLine: 5, pick: { shapeId: 's1', sub: { type: 'face', index: 0 } } },
          geometryB: { instanceLine: 6, exposeName: 'tip' },
        },
      });
      const exposeMsg = await untilRelayed();
      // Ack the expose against code with no part() at the addressed line —
      // the transform fails and dispatcher.send reports the error.
      const exposeTrip = await postRoundTrip(`const nothing = 1;\n`, exposeMsg.spec);
      expect(exposeTrip.body.error).toBeDefined();
      const { status, body } = await applied;
      expect(status).toBe(422);
      expect(body.reason).toContain(`expose('g1')`);
      expect(body.reason).toContain('arm.part.js');
    });

    it('classify-contact resolves a pick and 422s a failed attribution', async () => {
      contactPickResult = {
        ok: true,
        donor: {
          partName: 'Arm', filePath: '/ws/arm.part.js', line: 3, column: 0,
          matched: 'g1', existingNames: ['g1'],
        },
        seed: PLANE_SEED,
        chain: [PLANE_SEED],
      };
      const okRes = await fetch(`${baseUrl}/api/classify-contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pick: { shapeId: 's1', sub: { type: 'face', index: 0 } } }),
      });
      expect(okRes.status).toBe(200);
      const okBody = await okRes.json();
      expect(okBody.donor.matched).toBe('g1');
      expect(okBody.seed.form).toBe('plane');

      contactPickResult = { ok: false, reason: 'pick does not resolve' };
      const badRes = await fetch(`${baseUrl}/api/classify-contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pick: { shapeId: 's1', sub: { type: 'face', index: 0 } } }),
      });
      expect(badRes.status).toBe(422);
    });
  });

  // A side picked on the model where no connector stands: Apply takes the
  // connector already on the anchor, or makes one — in the part's own file
  // for a part of the project, on the definition in the assembly file for a
  // part the project cannot edit.
  describe('picked connector sides', () => {
    const TOP_FACE = { shapeId: 's1', sub: { type: 'face', index: 2 } };
    const FRAME = {
      origin: { x: 0, y: 0, z: 10 }, xDirection: { x: 1, y: 0, z: 0 },
      yDirection: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 },
    };
    const anchors = (existing?: { name: string; slot?: number }) => ({
      ok: true,
      inPart: true,
      defaultName: 'c1',
      filePath: '/ws/arm.part.js',
      anchors: [{ anchor: { kind: 'center' }, suffix: '.center()', frame: FRAME, hoverPoint: FRAME.origin, ...(existing ? { existing } : {}) }],
    });
    const armPart = (extra: Record<string, unknown> = {}) => ({
      ok: true,
      part: {
        partName: 'Arm', filePath: '/ws/arm.part.js', line: 3, column: 0,
        connectorNames: ['hinge'], generated: false, foreignUnit: false, ...extra,
      },
    });
    const pickedBody = (side: Record<string, unknown> = {}) => ({
      filePath: '/ws/m.assembly.js',
      create: {
        type: 'fastened',
        connectorA: { instanceLine: 5, pick: TOP_FACE, anchor: { kind: 'center' }, ...side },
        connectorB: { instanceLine: 6, connectorName: 'slot' },
      },
    });
    const untilMate = async (): Promise<any> => {
      for (let i = 0; i < 100; i++) {
        const found = relayed.find(m => m.spec.assemblyMate);
        if (found) {
          return found;
        }
        await new Promise(r => setTimeout(r, 5));
      }
      throw new Error('no mate spec was relayed');
    };

    it('takes the connector already standing on the anchor and writes nothing else', async () => {
      matePickResult = armPart();
      framesResult = anchors({ name: 'hinge' });
      const applied = postMate(pickedBody());
      const msg = await untilRelayed();
      expect(msg.spec.assemblyMate.create.connectorA).toEqual({ instanceLine: 5, connectorName: 'hinge' });
      expect(msg.spec.assemblyMate.connectorCreates).toBeUndefined();
      expect(synthesisOptions).toEqual([]);
      const trip = await postRoundTrip(ASSEMBLY_CODE, msg.spec);
      expect(trip.body.newCode).toContain(`mate('fastened', arm1.connectors.hinge, base1.connectors.slot);`);
      expect((await applied).status).toBe(200);
    });

    it('takes a copy standing on the anchor by its slot', async () => {
      matePickResult = armPart();
      framesResult = anchors({ name: 'hinge', slot: 3 });
      const applied = postMate(pickedBody());
      const msg = await untilRelayed();
      const trip = await postRoundTrip(ASSEMBLY_CODE, msg.spec);
      expect(trip.body.newCode).toContain(`mate('fastened', arm1.connectors.hinge.instance(3), base1.connectors.slot);`);
      expect((await applied).status).toBe(200);
    });

    it("writes an implicit connector into another file's part before the mate", async () => {
      matePickResult = armPart({ connectorNames: ['hinge', 'c1'] });
      framesResult = anchors();
      synthesizeResult = {
        ok: true,
        args: 'e.endFaces(0).center()',
        spec: {
          feature: 'connector',
          filePath: '/ws/arm.part.js',
          connector: { name: 'c2', part: { line: 3, column: 24 }, anchor: { kind: 'center' } },
          producers: [{ line: 4, column: 2, featureType: 'extrude', nameHint: 'e', bind: true }],
          parts: [{ producer: 0, accessor: 'endFaces', indices: [0], filterArgs: null }],
          imports: [],
        },
      };
      const applied = postMate(pickedBody());
      // First relay: the part-file connector, named past the names taken.
      const connectorMsg = await untilRelayed();
      expect(connectorMsg.spec.feature).toBe('connector');
      expect(connectorMsg.spec.filePath).toBe('/ws/arm.part.js');
      expect(connectorMsg.spec.connector).toMatchObject({ name: 'c2', implicit: true });
      const partCode = [
        `import { part, sketch, extrude } from 'fluidcad/core';`,
        ``,
        `export const arm = () => part('Arm', () => {`,
        `  const e = extrude(10)`,
        `});`,
      ].join('\n');
      const partTrip = await postRoundTrip(partCode, connectorMsg.spec);
      expect(partTrip.body.error).toBeUndefined();
      expect(partTrip.body.newCode).toContain(`connector('c2', e.endFaces(0).center()).implicit()`);
      // Second relay: the mate, naming the connector just made.
      const mateMsg = await untilMate();
      expect(mateMsg.spec.assemblyMate.create.connectorA).toEqual({ instanceLine: 5, connectorName: 'c2' });
      const mateTrip = await postRoundTrip(ASSEMBLY_CODE, mateMsg.spec);
      expect(mateTrip.body.newCode).toContain(`mate('fastened', arm1.connectors.c2, base1.connectors.slot);`);
      const { status, body } = await applied;
      expect(status).toBe(200);
      expect(body).toMatchObject({ success: true });
    });

    it('names the part-file connector when its write fails', async () => {
      matePickResult = armPart();
      framesResult = anchors();
      synthesizeResult = {
        ok: true,
        args: 'e.endFaces(0).center()',
        spec: {
          feature: 'connector',
          filePath: '/ws/arm.part.js',
          connector: { name: 'c1', part: { line: 3, column: 24 }, anchor: { kind: 'center' } },
          producers: [{ line: 4, column: 2, featureType: 'extrude', nameHint: 'e', bind: true }],
          parts: [{ producer: 0, accessor: 'endFaces', indices: [0], filterArgs: null }],
          imports: [],
        },
      };
      const applied = postMate(pickedBody());
      const connectorMsg = await untilRelayed();
      const failed = await postRoundTrip(`const nothing = 1;\n`, connectorMsg.spec);
      expect(failed.body.error).toBeDefined();
      const { status, body } = await applied;
      expect(status).toBe(422);
      expect(body.reason).toContain(`connector 'c1'`);
      expect(body.reason).toContain('arm.part.js');
      expect(relayed.some(m => m.spec.assemblyMate)).toBe(false);
    });

    // A package's part inserted by name, as a project imports one.
    const NAMED_ASSEMBLY = [
      `import { insert, mate } from 'fluidcad/core';`,
      `import { bearing } from '@acme/bearings';`,
      `import { base } from './base.part.js';`,
      ``,
      `const b1 = insert(bearing);`,
      `const base1 = insert(base).grounded();`,
      `const b2 = insert(bearing, { Bore: 12 });`,
      ``,
    ].join('\n');
    const declaredSynthesis = () => ({
      ok: true,
      args: `select(face().planar().onPlane('xy', 10)).center()`,
      spec: { feature: 'connector', filePath: '/lib/@acme/bearings/1.0.0/parts/bearing.part.js', producers: [], parts: [], imports: [] },
    });

    it('declares the connector in the assembly file for a part it cannot edit', async () => {
      currentCode = NAMED_ASSEMBLY;
      matePickResult = armPart({ partName: 'Bearing', generated: true, connectorNames: [] });
      framesResult = anchors();
      synthesizeResult = declaredSynthesis();
      const applied = postMate(pickedBody());
      const msg = await untilRelayed();
      // One relay only, to the assembly file: the declaration rides the mate.
      expect(msg.spec.filePath).toBe('/ws/m.assembly.js');
      expect(msg.spec.assemblyMate.connectorCreates).toHaveLength(1);
      expect(msg.spec.assemblyMate.connectorCreates[0].declaredConnector).toEqual({
        insertLine: 5,
        name: 'c1',
        source: `select(face().planar().onPlane('xy', 10)).center()`,
      });
      // The selector was asked for with no statement bindable.
      expect(synthesisOptions).toHaveLength(1);
      expect(synthesisOptions[0].bindable({ line: 4 })).toBe(false);

      const trip = await postRoundTrip(NAMED_ASSEMBLY, msg.spec);
      expect(trip.body.error).toBeUndefined();
      const lines: string[] = trip.body.newCode.split('\n');
      const declared = lines.indexOf(`connector(bearing, 'c1', () => select(face().planar().onPlane('xy', 10)).center()).implicit();`);
      const firstInsert = lines.indexOf(`const b1 = insert(bearing);`);
      // Before the part's first insert, and the mate names it on the instance.
      expect(declared).toBeGreaterThan(-1);
      expect(firstInsert).toBe(declared + 1);
      expect(trip.body.newCode).toContain(`mate('fastened', b1.connectors.c1, base1.connectors.slot);`);
      // Everything the statement calls is imported.
      expect(lines[0]).toContain('connector');
      expect(lines[0]).toContain('select');
      expect(trip.body.newCode).toContain(`from 'fluidcad/filters'`);
      expect((await applied).status).toBe(200);
    });

    it('declares before the first insert of the definition, whichever instance was picked', async () => {
      currentCode = NAMED_ASSEMBLY;
      matePickResult = armPart({ partName: 'Bearing', generated: true, connectorNames: [] });
      framesResult = anchors();
      synthesizeResult = declaredSynthesis();
      const applied = postMate(pickedBody({ instanceLine: 7 }));
      const msg = await untilRelayed();
      const trip = await postRoundTrip(NAMED_ASSEMBLY, msg.spec);
      expect(trip.body.error).toBeUndefined();
      const lines: string[] = trip.body.newCode.split('\n');
      const declared = lines.findIndex(line => line.startsWith(`connector(bearing, 'c1'`));
      expect(lines[declared + 1]).toBe(`const b1 = insert(bearing);`);
      expect(trip.body.newCode).toContain(`mate('fastened', b2.connectors.c1, base1.connectors.slot);`);
      expect((await applied).status).toBe(200);
    });

    it('shares one declaration between two sides picking the same anchor of one part', async () => {
      currentCode = NAMED_ASSEMBLY;
      matePickResult = armPart({ partName: 'Bearing', generated: true, connectorNames: [] });
      framesResult = anchors();
      synthesizeResult = declaredSynthesis();
      const applied = postMate({
        filePath: '/ws/m.assembly.js',
        create: {
          type: 'fastened',
          connectorA: { instanceLine: 5, pick: TOP_FACE, anchor: { kind: 'center' } },
          connectorB: { instanceLine: 7, pick: TOP_FACE, anchor: { kind: 'center' } },
        },
      });
      const msg = await untilRelayed();
      expect(msg.spec.assemblyMate.connectorCreates).toHaveLength(1);
      const trip = await postRoundTrip(NAMED_ASSEMBLY, msg.spec);
      expect(trip.body.error).toBeUndefined();
      expect(trip.body.newCode.match(/connector\(bearing, /g)).toHaveLength(1);
      expect(trip.body.newCode).toContain(`mate('fastened', b1.connectors.c1, b2.connectors.c1);`);
      expect((await applied).status).toBe(200);
    });

    it('refuses to declare on a part that is inserted by a call, not by name', async () => {
      // ASSEMBLY_CODE inserts `arm()`: there is no definition to name.
      matePickResult = armPart({ generated: true });
      framesResult = anchors();
      synthesizeResult = declaredSynthesis();
      const { status, body } = await postMate(pickedBody());
      expect(status).toBe(422);
      expect(body.reason).toContain('not inserted by name');
      expect(relayed).toEqual([]);
    });

    it('refuses a part no selector names without its own statements', async () => {
      matePickResult = armPart({ generated: true });
      framesResult = anchors();
      synthesizeResult = {
        ok: true,
        args: `select(face().onPlane({{r0}})).center()`,
        spec: { feature: 'connector', filePath: '/ws/arm.part.js', producers: [], parts: [], imports: [] },
      };
      const { status, body } = await postMate(pickedBody());
      expect(status).toBe(422);
      expect(body.reason).toContain("without the part's own statements");
      expect(relayed).toEqual([]);
    });

    it('refuses a read-only part reached through a sub-assembly, a replica, or another unit', async () => {
      framesResult = anchors();
      matePickResult = armPart({ generated: true });
      const nested = await postMate(pickedBody({ viaParts: [{ keys: ['arm'] }] }));
      expect(nested.status).toBe(422);
      expect(nested.body.reason).toContain('inserted by a sub-assembly');

      const replica = await postMate(pickedBody({ replicaRow: 1 }));
      expect(replica.status).toBe(422);
      expect(replica.body.reason).toContain('replicate()');

      matePickResult = armPart({ generated: true, foreignUnit: true });
      const foreign = await postMate(pickedBody());
      expect(foreign.status).toBe(422);
      expect(foreign.body.reason).toContain('another unit');
      expect(relayed).toEqual([]);
    });

    it('refuses when the kernel predates picked connectors, or the pick resolves to no part', async () => {
      matePicks = false;
      const old = await postMate(pickedBody());
      expect(old.status).toBe(422);
      expect(old.body.reason).toContain('predates mate connectors picked on the model');

      matePicks = true;
      matePickResult = { ok: false, reason: 'the picked geometry lies outside any part()' };
      const outside = await postMate(pickedBody());
      expect(outside.status).toBe(422);
      expect(outside.body.reason).toContain('outside any part()');
      expect(relayed).toEqual([]);
    });

    it('rejects a picked side with a bad anchor, or on a tangent mate', async () => {
      const offset = await postMate(pickedBody({ anchor: { kind: 'offset', mode: 'relative', value: 0.3 } }));
      expect(offset.status).toBe(400);
      const none = await postMate(pickedBody({ anchor: undefined }));
      expect(none.status).toBe(400);
      const tangent = await postMate({
        filePath: '/ws/m.assembly.js',
        create: {
          type: 'tangent',
          connectorA: { instanceLine: 5, pick: TOP_FACE, anchor: { kind: 'center' } },
          connectorB: { instanceLine: 6, pick: TOP_FACE, anchor: { kind: 'center' } },
        },
      });
      expect(tangent.status).toBe(400);
      expect(relayed).toEqual([]);
    });
  });

  // The pen-button endpoints: property read from the part file, write through
  // the dispatcher (cross-file spec — the preflight self-skips).
  describe('part-connector routes', () => {
  const PART_CODE = [
    `import { part, connector, extrude } from 'fluidcad/core';`,
    ``,
    `export const arm = () => part('arm', () => {`,
    `  const body = extrude(s, 10);`,
    `  connector('hinge', body.endFaces(0).center()).offset(0, 0, 2).rotate('x', 90);`,
    `});`,
  ].join('\n');

  async function post(path: string, body: unknown): Promise<{ status: number; body: any }> {
    const res = await fetch(`${baseUrl}/api/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  it('reads dialog-editable properties from the current buffer', async () => {
    currentFileName = '/ws/arm.part.js';
    currentCode = PART_CODE;
    const { status, body } = await post('part-connector-properties', {
      filePath: '/ws/arm.part.js',
      sourceLine: 5,
    });
    expect(status).toBe(200);
    expect(body).toEqual({
      name: 'hinge',
      rotate: { axis: 'x', angle: 90 },
      offset: [0, 0, 2],
    });
  });

  it('404s an unreadable file and 422s a non-connector line', async () => {
    const unreadable = await post('part-connector-properties', {
      filePath: '/nope/missing.part.js',
      sourceLine: 5,
    });
    expect(unreadable.status).toBe(404);

    currentFileName = '/ws/arm.part.js';
    currentCode = PART_CODE;
    const wrongLine = await post('part-connector-properties', {
      filePath: '/ws/arm.part.js',
      sourceLine: 4,
    });
    expect(wrongLine.status).toBe(422);
  });

  it('round-trips a cross-file property write through the dispatcher', async () => {
    const applied = post('part-connector-props', {
      filePath: '/ws/arm.part.js',
      sourceLine: 5,
      name: 'pivot',
      rotate: null,
      offset: [0, 0, 5],
    });
    const msg = await untilRelayed();
    expect(msg.spec.filePath).toBe('/ws/arm.part.js');
    expect(msg.spec.connectorProps).toMatchObject({ sourceLine: 5, name: 'pivot' });

    const roundTrip = await postRoundTrip(PART_CODE, msg.spec);
    expect(roundTrip.body.error).toBeUndefined();
    expect(roundTrip.body.newCode).toContain(
      `connector('pivot', body.endFaces(0).center()).offset(0, 0, 5);`,
    );

    const { status, body } = await applied;
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true });
  });

  it('rejects malformed write bodies', async () => {
    const badRotate = await post('part-connector-props', {
      filePath: '/ws/arm.part.js', sourceLine: 5, name: 'x', rotate: { axis: 'q', angle: 1 }, offset: null,
    });
    expect(badRotate.status).toBe(400);
    const badOffset = await post('part-connector-props', {
      filePath: '/ws/arm.part.js', sourceLine: 5, name: 'x', rotate: null, offset: [1, 2],
    });
    expect(badOffset.status).toBe(400);
  });
});
});
