import { describe, it, expect } from 'vitest';
import {
  applyFeatureEdit,
  type ApplyFeatureEditSpec,
} from '../src/apply-feature-edit/index.ts';

// A mate whose sides were picked on the model: the connectors it needs are
// made in the same transform as the mate — a part of the assembly's own
// file takes an implicit connector in its body, a part the file cannot edit
// takes a declaration — and every line the later edits and the mate address
// is carried across the edits before them.

const CODE = [
  `import { sketch, circle, extrude, part, insert, mate, connector } from 'fluidcad/core'`,
  ``,
  `export const cam = part('Cam', () => {`,
  `  sketch('xy', () => { circle([0, 0], 100) })`,
  `  const e = extrude(30)`,
  `})`,
  ``,
  `export const fol = part('Follower', () => {`,
  `  sketch('xy', () => { circle([0, 0], 20) })`,
  `  const f = extrude(10)`,
  `})`,
  ``,
  `const pivot = connector('pivot', [0, 0, 20]);`,
  `const cam1 = insert(cam);`,
  `const fol1 = insert(fol);`,
  ``,
].join('\n');

/** An implicit connector on the end face of the extrude at `line`, in the part at `partLine`. */
function connectorSpec(name: string, partLine: number, line: number, hint: string): ApplyFeatureEditSpec {
  return {
    feature: 'connector',
    filePath: '/ws/rig.assembly.js',
    connector: { name, part: { line: partLine, column: 19 }, anchor: { kind: 'center' }, implicit: true },
    producers: [{ line, column: 12, featureType: 'extrude', nameHint: hint, bind: true }],
    parts: [{ producer: 0, accessor: 'endFaces', indices: [0], filterArgs: null }],
    imports: [],
  };
}

function declaredSpec(insertLine: number, name: string): ApplyFeatureEditSpec {
  return {
    feature: 'sketch',
    filePath: '/ws/rig.assembly.js',
    producers: [],
    parts: [],
    imports: [],
    declaredConnector: { insertLine, name, source: `select(face().planar()).center()` },
  };
}

function mateSpec(assemblyMate: NonNullable<ApplyFeatureEditSpec['assemblyMate']>): ApplyFeatureEditSpec {
  return {
    feature: 'sketch',
    filePath: '/ws/rig.assembly.js',
    producers: [],
    parts: [],
    imports: [],
    assemblyMate,
  };
}

describe('picked mate sides — same-file connector fold', () => {
  it('writes an implicit connector into the part, then the mate on it', async () => {
    const result = await applyFeatureEdit(CODE, mateSpec({
      create: {
        type: 'fastened',
        connectorA: { instanceLine: 14, connectorName: 'c1' },
        connectorB: { instanceLine: 15, connectorName: 'base' },
      },
      connectorCreates: [connectorSpec('c1', 3, 5, 'e')],
    }));
    expect(result.error).toBeUndefined();
    const lines = result.newCode.split('\n');
    const made = lines.findIndex(l => l.includes(`connector('c1', e.endFaces(0).center()).implicit()`));
    expect(made).toBeGreaterThan(lines.findIndex(l => l.includes('const e = extrude(30)')));
    expect(made).toBeLessThan(lines.findIndex(l => l.includes(`part('Follower'`)));
    expect(result.newCode).toContain(`mate('fastened', cam1.connectors.c1, fol1.connectors.base);`);
  });

  it('carries the second connector and the mate across the first, in two parts of one file', async () => {
    // Both specs address the file as the render saw it. The first adds a row
    // in Cam's body, above everything the second and the mate point at.
    const result = await applyFeatureEdit(CODE, mateSpec({
      create: {
        type: 'revolute',
        connectorA: { instanceLine: 14, connectorName: 'c1' },
        connectorB: { instanceLine: 15, connectorName: 'c1' },
      },
      connectorCreates: [connectorSpec('c1', 3, 5, 'e'), connectorSpec('c1', 8, 10, 'f')],
    }));
    expect(result.error).toBeUndefined();
    const lines = result.newCode.split('\n');
    const inCam = lines.findIndex(l => l.includes(`connector('c1', e.endFaces(0).center()).implicit()`));
    const inFollower = lines.findIndex(l => l.includes(`connector('c1', f.endFaces(0).center()).implicit()`));
    const follower = lines.findIndex(l => l.includes(`part('Follower'`));
    expect(inCam).toBeGreaterThan(-1);
    expect(inCam).toBeLessThan(follower);
    expect(inFollower).toBeGreaterThan(follower);
    expect(result.newCode).toContain(`mate('revolute', cam1.connectors.c1, fol1.connectors.c1);`);
  });

  it('relocates an assembly connector side across the edit', async () => {
    const result = await applyFeatureEdit(CODE, mateSpec({
      create: {
        type: 'revolute',
        frameA: { connectorLine: 13, connectorName: 'pivot' },
        connectorB: { instanceLine: 14, connectorName: 'c1' },
      },
      connectorCreates: [connectorSpec('c1', 3, 5, 'e')],
    }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`mate('revolute', pivot, cam1.connectors.c1);`);
  });

  it('declares on a definition before its first insert, after a part-file connector', async () => {
    const result = await applyFeatureEdit(CODE, mateSpec({
      create: {
        type: 'fastened',
        connectorA: { instanceLine: 14, connectorName: 'c1' },
        connectorB: { instanceLine: 15, connectorName: 'c2' },
      },
      // The declaration names line 15 as the render saw it; the connector
      // written first moves that insert down a row.
      connectorCreates: [connectorSpec('c1', 3, 5, 'e'), declaredSpec(15, 'c2')],
    }));
    expect(result.error).toBeUndefined();
    const lines = result.newCode.split('\n');
    const declared = lines.findIndex(l => l.startsWith(`connector(fol, 'c2', () => select(face().planar()).center()).implicit();`));
    expect(declared).toBeGreaterThan(-1);
    expect(lines[declared + 1]).toBe(`const fol1 = insert(fol);`);
    expect(result.newCode).toContain(`mate('fastened', cam1.connectors.c1, fol1.connectors.c2);`);
    expect(result.newCode).toContain(`from 'fluidcad/filters'`);
  });

  it('relocates an edited mate statement too', async () => {
    const withMate = `${CODE}mate('fastened', cam1.connectors.old, fol1.connectors.base);\n`;
    const result = await applyFeatureEdit(withMate, mateSpec({
      edit: {
        sourceLine: 16,
        type: 'fastened',
        connectorA: { instanceLine: 14, connectorName: 'c1' },
        connectorB: { instanceLine: 15, connectorName: 'base' },
      },
      connectorCreates: [connectorSpec('c1', 3, 5, 'e')],
    }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`mate('fastened', cam1.connectors.c1, fol1.connectors.base);`);
    expect(result.newCode).not.toContain('connectors.old');
    expect(result.newCode.match(/mate\(/g)).toHaveLength(1);
  });

  it('refuses a create that is not a connector', async () => {
    const result = await applyFeatureEdit(CODE, mateSpec({
      create: {
        type: 'fastened',
        connectorA: { instanceLine: 14, connectorName: 'c1' },
        connectorB: { instanceLine: 15, connectorName: 'base' },
      },
      connectorCreates: [{ ...connectorSpec('c1', 3, 5, 'e'), feature: 'extrude' }],
    }));
    expect(result.error).toMatch(/connectorCreates must be connector specs/);
  });

  it('leaves the document untouched when a connector cannot be written', async () => {
    const result = await applyFeatureEdit(CODE, mateSpec({
      create: {
        type: 'fastened',
        connectorA: { instanceLine: 14, connectorName: 'c1' },
        connectorB: { instanceLine: 15, connectorName: 'base' },
      },
      connectorCreates: [connectorSpec('c1', 2, 5, 'e')],
    }));
    expect(result.error).toBeDefined();
    expect(result.newCode).toBe(CODE);
  });
});

describe('declared connector edit', () => {
  const ASSEMBLY = [
    `import { insert } from 'fluidcad/core';`,
    `import { bearing } from '@acme/bearings';`,
    ``,
    `export const rig = assembly('Rig', () => {`,
    `  const inner = insert(bearing);`,
    `  return { inner };`,
    `});`,
    `const outer = insert(bearing);`,
    ``,
  ].join('\n');

  it('lands at the top level, before the statement holding the first insert', async () => {
    const result = await applyFeatureEdit(ASSEMBLY, declaredSpec(8, 'seat'));
    expect(result.error).toBeUndefined();
    const lines = result.newCode.split('\n');
    const declared = lines.findIndex(l => l.startsWith(`connector(bearing, 'seat'`));
    expect(lines[declared + 1]).toBe(`export const rig = assembly('Rig', () => {`);
    // The file's import takes what the statement calls, each new name put first.
    expect(lines[0]).toBe(`import { select, connector, insert } from 'fluidcad/core';`);
  });

  it('refuses a bad name, a source with an unbound reference, and a line that is no insert', async () => {
    expect((await applyFeatureEdit(ASSEMBLY, declaredSpec(8, 'not a name'))).error).toMatch(/not a valid connector name/);
    const unbound = { ...declaredSpec(8, 'seat') };
    unbound.declaredConnector = { insertLine: 8, name: 'seat', source: 'select(face().onPlane({{r0}}))' };
    expect((await applyFeatureEdit(ASSEMBLY, unbound)).error).toMatch(/not an expression this file can hold/);
    expect((await applyFeatureEdit(ASSEMBLY, declaredSpec(2, 'seat'))).error).toMatch(/no insert\(\) statement found on line 2/);
  });
});

describe('connector properties edit of an implicit connector', () => {
  const PART = [
    `export const arm = part('Arm', () => {`,
    `  const e = extrude(10)`,
    `  connector('c1', e.endFaces(0).center()).implicit()`,
    `  connector('lid', e.endFaces(0).center())`,
    `})`,
  ].join('\n');
  const props = (sourceLine: number): ApplyFeatureEditSpec => ({
    feature: 'sketch',
    filePath: '/ws/arm.part.js',
    producers: [],
    parts: [],
    imports: [],
    connectorProps: { sourceLine, name: 'seat', rotate: { axis: 'x', angle: 90 }, offset: [0, 0, 5] },
  });

  it('keeps the mark, last in the chain', async () => {
    const result = await applyFeatureEdit(PART, props(3));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`connector('seat', e.endFaces(0).center()).offset(0, 0, 5).rotate('x', 90).implicit()`);
  });

  it('adds none to a connector the part declares', async () => {
    const result = await applyFeatureEdit(PART, props(4));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`connector('seat', e.endFaces(0).center()).offset(0, 0, 5).rotate('x', 90)\n`);
  });
});
