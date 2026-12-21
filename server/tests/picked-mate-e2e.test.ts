// End to end, against the real kernel: an assembly is rendered, a face of
// each of two parts is picked for a mate, the route's picked-side step turns
// the picks into connectors (kernel synthesis), the transform writes them
// with the mate into the source, and the EDITED source is executed and
// solved — the mate has to hold on the faces that were picked.

import { describe, it, expect } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import { getSceneManager } from '../../lib/scene-manager.js';
import * as core from '../../lib/core/index.js';
import * as filters from '../../lib/filters/index.js';
import * as math from '../../lib/math/index.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import part from '../../lib/core/part.js';
import insert from '../../lib/core/insert.js';
import connector from '../../lib/core/connector.js';
import { line } from '../../lib/core/2d/index.js';
import { AssemblyScene } from '../../lib/rendering/assembly-scene.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import { Part } from '../../lib/features/part.js';
import { Explorer } from '../../lib/oc/explorer.js';
import { EdgeOps } from '../../lib/oc/edge-ops.js';
import { synthesizeApplyFeature } from '../../lib/selection/explain.js';
import { suggestConnectorFrames } from '../../lib/selection/connector-anchors.js';
import { resolveMatePick } from '../../lib/selection/mate-pick.js';
import type { PickRef } from '../../lib/selection/types.js';
import {
  applyFeatureEdit,
  makeProducerBindable,
  makeProducerNamer,
  type ApplyFeatureEditSpec,
} from '../src/apply-feature-edit/index.ts';
import { makePickedSidePreparer, type PreparedPickedSides } from '../src/assembly-picked-sides.ts';
import { removeStatementWithAssemblySweep } from '../src/assembly-delete-sweep.ts';

const FILE = '/ws/rig.assembly.js';

/** A rectangle from the origin corner, as four exact lines. */
function drawRect(w: number, h: number): void {
  line([0, 0], [w, 0]);
  line([w, 0], [w, h]);
  line([w, h], [0, h]);
  line([0, h], [0, 0]);
}
const rectSrc = (w: number, h: number) =>
  `line([0, 0], [${w}, 0]); line([${w}, 0], [${w}, ${h}]); line([${w}, ${h}], [0, ${h}]); line([0, ${h}], [0, 0])`;

// Parts and assembly in one file, so the edited text can be executed whole.
const CODE = [
  `import { part, sketch, line, extrude, insert } from 'fluidcad/core'`,   // 1
  ``,                                                                       // 2
  `export const plate = part('Plate', () => {`,                             // 3
  `  sketch('xy', () => { ${rectSrc(100, 60)} })`,                          // 4
  `  extrude(10)`,                                                          // 5
  `})`,                                                                     // 6
  ``,                                                                       // 7
  `export const block = part('Block', () => {`,                             // 8
  `  sketch('xy', () => { ${rectSrc(20, 20)} })`,                           // 9
  `  extrude(30)`,                                                          // 10
  `})`,                                                                     // 11
  ``,                                                                       // 12
  `const plate1 = insert(plate).grounded();`,                               // 13
  `const block1 = insert(block).translate(200, 0, 50);`,                    // 14
  ``,
].join('\n');

const locate = (obj: unknown, lineNo: number, column: number) =>
  (obj as SceneObject).setSourceLocation({ filePath: FILE, line: lineNo, column });

/**
 * The model of CODE, built in-process and stamped with the lines it occupies
 * there. `withLid` gives the plate a connector of its own on its top face,
 * as a part that an earlier mate (or its author) already put one on.
 */
function buildRendered(withLid = false): { scene: AssemblyScene; plateTop: PickRef; blockBottom: PickRef } {
  getSceneManager().startAssemblyScene();
  const plateDef = part('Plate', () => {
    sketch('xy', () => { drawRect(100, 60); });
    const body = extrude(10);
    locate(body, 5, 2);
    if (withLid) {
      connector('lid', body.endFaces().center());
    }
  });
  (plateDef as any).setSourceLocation({ filePath: FILE, line: 3, column: 21 });
  const blockDef = part('Block', () => {
    sketch('xy', () => { drawRect(20, 20); });
    locate(extrude(30), 10, 2);
  });
  (blockDef as any).setSourceLocation({ filePath: FILE, line: 8, column: 21 });
  const plate1 = insert(plateDef as never) as any;
  plate1.grounded();
  plate1.record.sourceLocation = { filePath: FILE, line: 13, column: 0 };
  const block1 = insert(blockDef as never) as any;
  block1.translate(200, 0, 50);
  block1.record.sourceLocation = { filePath: FILE, line: 14, column: 0 };
  const scene = render() as AssemblyScene;

  const faceAt = (owner: Part, z: number): PickRef => {
    const solid = owner.getShapes().find(s => s.getType() === 'solid')!;
    let found: PickRef | null = null;
    Explorer.findFacesWrapped(solid).forEach((f, index) => {
      const mids = f.getEdges().map(e => EdgeOps.getEdgeMidPoint(e));
      if (mids.length > 0 && mids.every(m => Math.abs(m.z - z) < 1e-6)) {
        found = { shapeId: solid.id, sub: { type: 'face', index } };
      }
    });
    expect(found).not.toBeNull();
    return found!;
  };
  return {
    scene,
    plateTop: faceAt(plate1.record.part, 10),
    blockBottom: faceAt(block1.record.part, 0),
  };
}

/** The slice of the server the picked-side step reads, answered by the kernel over `scene`. */
function kernelServer(scene: AssemblyScene) {
  return {
    hasMatePicks: () => true,
    resolveMatePick: (pick: PickRef) => resolveMatePick(scene, pick),
    suggestConnectorFrames: (pick: PickRef) => suggestConnectorFrames(scene, pick, 'connector'),
    synthesizeApplyFeature: (picks: PickRef[], feature: 'connector', value: string, _chains: unknown[], options: any) =>
      synthesizeApplyFeature(scene, picks, feature, value, [], options),
  };
}

async function prepare(scene: AssemblyScene, readOnly: boolean, sides: unknown[]): Promise<PreparedPickedSides> {
  const preparer = makePickedSidePreparer(
    kernelServer(scene) as any,
    { isReadOnly: () => readOnly } as any,
    async () => ({ namer: await makeProducerNamer(CODE), bindable: await makeProducerBindable(CODE) }),
  );
  const prepared = await preparer(FILE, sides as any);
  if ('status' in prepared) {
    throw new Error(`refused: ${JSON.stringify(prepared.body)}`);
  }
  return prepared;
}

function mateSpec(prepared: PreparedPickedSides): ApplyFeatureEditSpec {
  return {
    feature: 'sketch',
    filePath: FILE,
    producers: [],
    parts: [],
    imports: [],
    assemblyMate: {
      create: { type: 'fastened', connectorA: prepared.sides[0] as any, connectorB: prepared.sides[1] as any },
      ...(prepared.connectorCreates.length > 0 ? { connectorCreates: prepared.connectorCreates } : {}),
    },
  };
}

const IMPORT_LINE_RE = /^\s*import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\s*$/gm;

/** Execute an assembly source string against the real runtime, and render it. */
function runAssembly(source: string): AssemblyScene {
  getSceneManager().startAssemblyScene();
  const globals: Record<string, unknown> = { ...core, ...filters, ...math };
  const names = Object.keys(globals);
  const body = source.replace(IMPORT_LINE_RE, '').replace(/^export\s+/gm, '');
  new Function(...names, `"use strict";\n${body}`)(...names.map(n => globals[n]));
  return render() as AssemblyScene;
}

function errorsOf(scene: AssemblyScene): string[] {
  return scene.getAllSceneObjects()
    .filter(o => o.getError())
    .map(o => `${o.getUniqueType()}: ${o.getError()}`);
}

/** The block sits on the plate's top face, face to face, and the mate holds. */
function expectSeated(scene: AssemblyScene): void {
  expect(errorsOf(scene)).toEqual([]);
  const [mate] = scene.getMates();
  expect(mate.type).toBe('fastened');
  // Plate top centre and block bottom centre, in each part's own space.
  const a = mate.connectorA!.connector.getFrame();
  const b = mate.connectorB!.connector.getFrame();
  expect([a.origin.x, a.origin.y, a.origin.z].map(v => Math.round(v * 1e6) / 1e6)).toEqual([50, 30, 10]);
  expect(a.normal.z).toBeCloseTo(1, 9);
  expect([b.origin.x, b.origin.y, b.origin.z].map(v => Math.round(v * 1e6) / 1e6)).toEqual([10, 10, 0]);
  expect(b.normal.z).toBeCloseTo(-1, 9);
  expect(mate.connectorA!.connector.isImplicit()).toBe(true);
  expect(mate.connectorB!.connector.isImplicit()).toBe(true);

  const solution = scene.getSolution();
  expect(solution.status).toBe('okay');
  expect(solution.posesSource).toBe('solved');
  expect(solution.dof).toBe(0);
  // The block's bottom centre, carried by the block's solved pose, landed on
  // the plate's top centre — and its bottom face now looks down onto it. The
  // pose may turn the block about Z to line the two frames' X axes up.
  const block = solution.poses[1];
  const centre = placed(block, { x: 10, y: 10, z: 0 });
  expect(centre.x).toBeCloseTo(50, 6);
  expect(centre.y).toBeCloseTo(30, 6);
  expect(centre.z).toBeCloseTo(10, 6);
  const down = rotated(block.quaternion, { x: b.normal.x, y: b.normal.y, z: b.normal.z });
  expect(down.z).toBeCloseTo(-1, 6);
  // The grounded plate did not move.
  expect(solution.poses[0].position).toMatchObject({ x: 0, y: 0, z: 0 });
}

type V = { x: number; y: number; z: number };

/** `v` turned by the unit quaternion `q`. */
function rotated(q: { x: number; y: number; z: number; w: number }, v: V): V {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

/** A point of a part's own space, where the instance's pose puts it. */
function placed(pose: { position: V; quaternion: { x: number; y: number; z: number; w: number } }, local: V): V {
  const turned = rotated(pose.quaternion, local);
  return { x: pose.position.x + turned.x, y: pose.position.y + turned.y, z: pose.position.z + turned.z };
}

describe('a mate picked on two faces, end to end', () => {
  setupOC();

  it("writes each connector into its part's body and mates on them", async () => {
    const { scene, plateTop, blockBottom } = buildRendered();
    const prepared = await prepare(scene, false, [
      { instanceLine: 13, pick: plateTop, anchor: { kind: 'center' } },
      { instanceLine: 14, pick: blockBottom, anchor: { kind: 'center' } },
    ]);
    expect(prepared.sides).toEqual([
      { instanceLine: 13, connectorName: 'c1' },
      { instanceLine: 14, connectorName: 'c1' },
    ]);
    expect(prepared.connectorCreates).toHaveLength(2);
    expect(prepared.crossFileCreates).toEqual([]);

    const edited = await applyFeatureEdit(CODE, mateSpec(prepared));
    expect(edited.error).toBeUndefined();
    // Each selector reads its part's own extrude, bound to a name for it:
    // the lineage form, with no geometry constant in it.
    expect(edited.newCode).toContain(`  const e = extrude(10)\n  connector('c1', e.endFaces().center()).implicit()`);
    expect(edited.newCode).toContain(`  const e2 = extrude(30)\n  connector('c1', e2.startFaces().center()).implicit()`);
    expect(edited.newCode).toContain(`mate('fastened', plate1.connectors.c1, block1.connectors.c1);`);

    const rerun = runAssembly(edited.newCode);
    expectSeated(rerun);
  });

  it('declares each connector in the assembly for parts it cannot edit, with selectors that stand alone', async () => {
    const { scene, plateTop, blockBottom } = buildRendered();
    const prepared = await prepare(scene, true, [
      { instanceLine: 13, pick: plateTop, anchor: { kind: 'center' } },
      { instanceLine: 14, pick: blockBottom, anchor: { kind: 'center' } },
    ]);
    expect(prepared.connectorCreates.map(c => c.declaredConnector?.insertLine)).toEqual([13, 14]);

    const edited = await applyFeatureEdit(CODE, mateSpec(prepared));
    expect(edited.error).toBeUndefined();
    const lines = edited.newCode.split('\n');
    const plateDeclared = lines.findIndex(l => l.startsWith(`connector(plate, 'c1', () => select(`));
    const blockDeclared = lines.findIndex(l => l.startsWith(`connector(block, 'c1', () => select(`));
    expect(plateDeclared).toBeGreaterThan(-1);
    expect(blockDeclared).toBeGreaterThan(-1);
    // Neither part's body was touched.
    expect(edited.newCode).toContain(CODE.split('\n').slice(2, 11).join('\n'));
    // Each declaration stands directly before its part's first insert.
    expect(lines[plateDeclared + 1]).toBe(`const plate1 = insert(plate).grounded();`);
    expect(lines[blockDeclared + 1]).toBe(`const block1 = insert(block).translate(200, 0, 50);`);
    expect(edited.newCode).not.toMatch(/\be\./);

    const rerun = runAssembly(edited.newCode);
    expectSeated(rerun);

    // Deleting the mate takes both declarations with it.
    const mateLine = lines.findIndex(l => l.startsWith(`mate('fastened'`)) + 1;
    const removed = await removeStatementWithAssemblySweep(edited.newCode, mateLine);
    expect(removed.newCode).not.toContain(`mate(`);
    expect(removed.newCode).not.toContain(`connector(`);
    expect(errorsOf(runAssembly(removed.newCode))).toEqual([]);
  });

  it('takes the connector already standing on a picked face, and makes only the other', async () => {
    const { scene, plateTop, blockBottom } = buildRendered(true);
    const prepared = await prepare(scene, false, [
      { instanceLine: 13, pick: plateTop, anchor: { kind: 'center' } },
      { instanceLine: 14, pick: blockBottom, anchor: { kind: 'center' } },
    ]);
    expect(prepared.sides).toEqual([
      { instanceLine: 13, connectorName: 'lid' },
      { instanceLine: 14, connectorName: 'c1' },
    ]);
    expect(prepared.connectorCreates).toHaveLength(1);
    expect(prepared.connectorCreates[0].connector).toMatchObject({ name: 'c1', implicit: true });
  });
});
