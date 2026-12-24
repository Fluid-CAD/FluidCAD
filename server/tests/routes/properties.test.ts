import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from '../fixtures/express.ts';
import http from 'http';
import { FluidCadServer } from '../../src/fluidcad-server/index.ts';
import { LocalSceneHost } from '../../src/host/local-scene-host.ts';
import { createPropertiesRouter } from '../../src/routes/properties.ts';
import { createMeasureRouter } from '../../src/routes/measure.ts';

let server: http.Server;
let baseUrl: string;
let lastMeasureRefs: unknown[] = [];
/** The user's Settings → Materials list: one id the project already holds (the project wins), one it does not. */
const GLOBAL = {
  'alloy-steel': { name: 'Global Alloy Steel', density: 9 },
  'acme-pla': { name: 'ACME PLA+', density: 1.27, densityUnit: 'kg/m³' as const },
};

/**
 * The property and measure routes answer in the document's unit and say
 * which one: every response carries `unit` beside the engine's (historically
 * mm-named) fields. The engine is stubbed — what's under test is the routes'
 * merge, not the kernel's numbers.
 */
describe('properties + measure routes — unit field', () => {
  beforeAll(async () => {
    const engine = {
      getSceneUnit: () => 'in',
      getProjectMaterials: () => ({ 'fluidcad-pla': { name: 'House PLA', density: 1.3 }, 'alloy-steel': { name: 'Alloy Steel', density: 7.7 } }),
      getPartProperties: (partId: string) =>
        partId === 'part-1'
          ? { partId, name: 'Bracket', shapeIds: ['s1'], solidCount: 1, volumeMm3: 2, surfaceAreaMm2: 3, centroid: { x: 0, y: 0, z: 0 }, material: null }
          : null,
      getShapeProperties: (shapeId: string) =>
        shapeId === 'sh-1' ? { volumeMm3: 12, surfaceAreaMm2: 34, centroid: { x: 0, y: 0, z: 0 } } : null,
      getFaceProperties: () => ({ surfaceType: 'plane', areaMm2: 5 }),
      getShapeOwners: (shapeId: string, sub: { type: string; index: number }) => shapeId === 'sh-1' ? [{ id: 'h1', type: 'hole', uniqueType: 'hole', name: `Hole ${sub.type} ${sub.index}` }] : null,
      getEdgeProperties: () => ({ curveType: 'line', length: 7 }),
      measure: (refs: unknown[]) => {
        lastMeasureRefs = refs;
        return { entities: [], primary: 'totalArea', primaryLabel: 'Area', totalArea: 5 };
      },
      // The route measures through the entity resolver (index refs pass
      // straight through; filter entities are covered in resolve-selection.test.ts).
      measureEntities(entities: unknown[]) {
        return { ok: true, result: this.measure(entities) };
      },
    } as unknown as FluidCadServer;

    const app = express();
    app.use(express.json());
    app.use('/api', createPropertiesRouter(engine, { loadGlobalMaterials: async () => GLOBAL }));
    app.use('/api', createMeasureRouter(engine));
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('shape/face/edge properties carry the document unit beside the mm-named fields', async () => {
    const shape = await (await fetch(`${baseUrl}/api/shape-properties?shapeId=sh-1`)).json() as any;
    expect(shape).toEqual({ volumeMm3: 12, surfaceAreaMm2: 34, centroid: { x: 0, y: 0, z: 0 }, unit: 'in' });

    const face = await (await fetch(`${baseUrl}/api/face-properties?shapeId=sh-1&faceIndex=0`)).json() as any;
    expect(face).toEqual({ surfaceType: 'plane', areaMm2: 5, unit: 'in' });

    const edge = await (await fetch(`${baseUrl}/api/edge-properties?shapeId=sh-1&edgeIndex=0`)).json() as any;
    expect(edge).toEqual({ curveType: 'line', length: 7, unit: 'in' });
  });

  it('GET /api/shape-owners names the features that made a face or an edge, and refuses a malformed ask', async () => {
    const owners = await (await fetch(`${baseUrl}/api/shape-owners?shapeId=sh-1&kind=face&index=2`)).json() as any;
    expect(owners).toEqual({ owners: [{ id: 'h1', type: 'hole', uniqueType: 'hole', name: 'Hole face 2' }] });
    expect((await fetch(`${baseUrl}/api/shape-owners?shapeId=sh-9&kind=edge&index=0`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/api/shape-owners?shapeId=sh-1&kind=vertex&index=0`)).status).toBe(400);
    expect((await fetch(`${baseUrl}/api/shape-owners?shapeId=sh-1&kind=face`)).status).toBe(400);
  });

  it('GET /api/materials merges the project map over the built-ins with ids and a source flag', async () => {
    const list = await (await fetch(`${baseUrl}/api/materials`)).json() as any[];
    const pla = list.find((m) => m.id === 'fluidcad-pla');
    // A project entry reusing a built-in id replaces it in place.
    expect(pla).toEqual({ id: 'fluidcad-pla', name: 'House PLA', density: 1.3, densityUnit: 'g/cm³', source: 'project' });
    expect(list.filter((m) => m.id === 'fluidcad-pla')).toHaveLength(1);
    expect(list.find((m) => m.id === 'fluidcad-steel-1020')).toEqual({ id: 'fluidcad-steel-1020', name: 'Steel (AISI 1020)', density: 7.87, densityUnit: 'g/cm³', source: 'builtin' });
    // The project map follows the built-ins; the user's global list comes
    // last, only the ids the project does not hold (the project's own
    // alloy-steel wins over the global one with the same id).
    expect(list[list.length - 2]).toEqual({ id: 'alloy-steel', name: 'Alloy Steel', density: 7.7, densityUnit: 'g/cm³', source: 'project' });
    expect(list[list.length - 1]).toEqual({ id: 'acme-pla', name: 'ACME PLA+', density: 1.27, densityUnit: 'kg/m³', source: 'global' });
    expect(list.filter((m) => m.id === 'alloy-steel')).toHaveLength(1);
    for (const material of list) {
      expect(Object.keys(material).sort()).toEqual(['density', 'densityUnit', 'id', 'name', 'source']);
    }
  });

  it('GET /api/part-properties carries the document unit, 400s without a partId and 404s an unknown one', async () => {
    const part = await (await fetch(`${baseUrl}/api/part-properties?partId=part-1`)).json() as any;
    expect(part).toEqual({
      partId: 'part-1', name: 'Bracket', shapeIds: ['s1'], solidCount: 1,
      volumeMm3: 2, surfaceAreaMm2: 3, centroid: { x: 0, y: 0, z: 0 }, material: null, unit: 'in',
    });
    expect((await fetch(`${baseUrl}/api/part-properties`)).status).toBe(400);
    expect((await fetch(`${baseUrl}/api/part-properties?partId=nope`)).status).toBe(404);
  });

  it('a missing shape is still a 404 without a unit', async () => {
    const res = await fetch(`${baseUrl}/api/shape-properties?shapeId=nope`);
    expect(res.status).toBe(404);
    expect(((await res.json()) as any).unit).toBeUndefined();
  });

  it('POST /api/measure carries the document unit', async () => {
    const res = await fetch(`${baseUrl}/api/measure`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entities: [{ shapeId: 'sh-1', kind: 'face', index: 0 }] }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.unit).toBe('in');
    expect(body.primary).toBe('totalArea');
  });

  it('POST /api/measure forwards assembly instance ids and poses untouched', async () => {
    const pose = { position: { x: 1, y: 2, z: 3 }, quaternion: { x: 0, y: 0, z: 0.7071, w: 0.7071 } };
    const entities = [
      { shapeId: 'sh-1', kind: 'face', index: 0, instanceId: 'inst-0' },
      { shapeId: 'sh-1', kind: 'face', index: 0, instanceId: 'inst-1', pose },
    ];
    const res = await fetch(`${baseUrl}/api/measure`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entities }),
    });
    expect(res.status).toBe(200);
    expect(lastMeasureRefs).toEqual(entities);
  });

  it('POST /api/measure rejects a malformed instance id or pose', async () => {
    const post = (entities: unknown) => fetch(`${baseUrl}/api/measure`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entities }),
    });
    expect((await post([{ shapeId: 'sh-1', kind: 'face', index: 0, instanceId: '' }])).status).toBe(400);
    expect((await post([{ shapeId: 'sh-1', kind: 'face', index: 0, instanceId: 7 }])).status).toBe(400);
    const zeroQuat = { position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 0 } };
    expect((await post([{ shapeId: 'sh-1', kind: 'face', index: 0, instanceId: 'inst-0', pose: zeroQuat }])).status).toBe(400);
    const nanPos = { position: { x: 'a', y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 } };
    expect((await post([{ shapeId: 'sh-1', kind: 'face', index: 0, instanceId: 'inst-0', pose: nanPos }])).status).toBe(400);
    const noQuat = { position: { x: 0, y: 0, z: 0 } };
    expect((await post([{ shapeId: 'sh-1', kind: 'face', index: 0, instanceId: 'inst-0', pose: noQuat }])).status).toBe(400);
  });
});

describe('FluidCadServer.getSceneUnit()', () => {
  it('is mm before any scene exists', () => {
    expect(new FluidCadServer(new LocalSceneHost()).getSceneUnit()).toBe('mm');
  });

  it('reads the current scene\'s unit, and mm for an engine whose scenes have none', () => {
    const fluidCadServer = new FluidCadServer(new LocalSceneHost());
    fluidCadServer._setSceneForTesting('/ws/inch.part.js', { unit: 'in' });
    expect(fluidCadServer.getSceneUnit()).toBe('in');
    fluidCadServer._setSceneForTesting('/ws/old.part.js', {});
    expect(fluidCadServer.getSceneUnit()).toBe('mm');
  });
});
