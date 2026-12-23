// The offset surface — `offset(distance, ...faces)` outside a sketch —
// written, read back and edited by the server: the statement from its
// distance and its row of surface picks, each an argument of its own; its
// parse into the dialog's values, a statement of no faces (the select before
// it) included; an edit of either with everything else kept as written; a
// distance of zero, which copies the faces, taken everywhere; the refusals;
// the two other forms the callee shares (the sketch offset, the offset
// curve) told apart in kind, name and binding; the old face offset's routes
// refused; and the preview request. The transform is exercised on code
// alone; the routes on a fake server, then on a scene the real engine
// built; and a model written for the old meaning, through the render route
// over a project.

import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest';
import express from './fixtures/express.ts';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import offset from '../../lib/core/2d/offset.js';
import { line } from '../../lib/core/2d/index.js';
import { Explorer } from '../../lib/oc/explorer.js';
import { ShapeMeasure } from '../../lib/oc/shape-measure.js';
import { ShapeProps } from '../../lib/oc/props.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import { Shape } from '../../lib/common/shape.js';
import { OffsetSurface } from '../../lib/features/offset-surface.js';
import { Scene } from '../../lib/rendering/scene.js';
import {
  applyFeatureEdit,
  editableKindOf,
  FeatureCallees,
  parseFeatureStatement,
  placementOf,
  type ApplyFeatureEditSpec,
  type OperandPick,
} from '../src/apply-feature-edit/index.ts';
import { decomposeChain } from '../src/apply-feature-edit/ast/chain.ts';
import { displayTypeOf } from '../src/apply-feature-edit/parse/parsed-statement.ts';
import { findEditableCallAt, getJavaScriptParser, splitLines, type TSNode } from '../src/code-editor/index.ts';
import { FeatureNames } from '../src/feature-names.ts';
import { FluidCadServer } from '../src/fluidcad-server/index.ts';
import { projectHost, type ProjectSceneHost } from './fixtures/project-host.ts';
import { createRenderRouter, type RenderOutcome } from '../src/routes/render.ts';
import { locatedIn, post, ProfileFeatureRoutes, reach, round, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/model.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];

const solid = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'extrude', nameHint: 'e', bind: true });
const surface = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'surface', nameHint: 's', bind: true });
/** `<producer>.<accessor>(<indices>)`. */
const bucket = (producer: number, accessor: string, ...indices: number[]): Part =>
  ({ producer, accessor, indices: indices.length > 0 ? indices : null, filterArgs: null });
const whole = (producer: number): OperandPick => ({ kind: 'producer', producer });
const selector = (part: number): OperandPick => ({ kind: 'selector', part });
const kept = (sourceIndex: number) => ({ kind: 'verbatim' as const, sourceIndex });

/**
 * A 40 × 20 × 10 block `b` (line 4), a wall surface `s` (line 6), a loaded
 * surface `wing` (line 7) and a parameter `d` (line 8).
 */
const CODE = src(
  `import { sketch, line, extrude, load, param } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
  `const b = extrude(10)`,
  `sketch('xy', () => { line([0, 30], [20, 30]) })`,
  `const s = extrude(10).surface()`,
  `const wing = load('wing.step')`,
  `const d = param('D', 2)`,
);

/** The import line once the offset is written into {@link CODE}. */
const IMPORTS = `import { offset, sketch, line, extrude, load, param } from 'fluidcad/core'`;

/** A create spec over {@link CODE}. */
function createSpec(
  offsetSurface: Partial<NonNullable<ApplyFeatureEditSpec['offsetSurface']>>,
  producers: Producer[],
  parts: Part[] = [],
): ApplyFeatureEditSpec {
  return {
    feature: 'offset-surface',
    filePath: FILE,
    offsetSurface: { distance: 2, faces: [whole(0)], ...offsetSurface },
    producers,
    parts,
    imports: [],
  };
}

/** An edit of the offset surface statement on `line`. */
function editSpec(
  line: number,
  offsetSurface: NonNullable<ApplyFeatureEditSpec['edit']>['offsetSurface'],
  producers: Producer[] = [],
  parts: Part[] = [],
): ApplyFeatureEditSpec {
  return {
    feature: 'offset-surface', filePath: FILE, producers, parts, imports: [],
    edit: { line, column: 0, offsetSurface },
  };
}

/** The statement the create spec writes into {@link CODE}, its imports and name checked. */
async function writes(spec: ApplyFeatureEditSpec): Promise<string> {
  const result = await applyFeatureEdit(CODE, spec);
  expect(result.error).toBeUndefined();
  expect(result.newCode.startsWith(`${IMPORTS}\n`)).toBe(true);
  return result.newCode.split('\n').at(-2)!;
}

describe('writing an offset surface', () => {
  it('writes offset(2, b.sideFaces()) for faces of a solid, named and imported', async () => {
    const result = await applyFeatureEdit(CODE, createSpec({ faces: [selector(0)] }, [solid(4, 10)], [bucket(0, 'sideFaces')]));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      IMPORTS,
      ``,
      `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
      `const b = extrude(10)`,
      `sketch('xy', () => { line([0, 30], [20, 30]) })`,
      `const s = extrude(10).surface()`,
      `const wing = load('wing.step')`,
      `const d = param('D', 2)`,
      `offset(2, b.sideFaces()).name('Offset Surface 1')`,
    ));
  });

  it('writes a surface picked whole by its variable', async () => {
    expect(await writes(createSpec({}, [surface(6, 10)]))).toBe(`offset(2, s).name('Offset Surface 1')`);
  });

  it('writes several picks as several arguments, in pick order, a pick given twice once', async () => {
    const spec = createSpec(
      { distance: -1.5, faces: [whole(1), selector(0), whole(2), whole(1)] },
      [solid(4, 10), surface(6, 10), surface(7, 13)],
      [bucket(0, 'endFaces')],
    );
    expect(await writes(spec)).toBe(`offset(-1.5, s, b.endFaces(), wing).name('Offset Surface 1')`);
  });

  it('writes a distance of zero, a copy of the faces, and a parameter or an expression as written', async () => {
    for (const distance of [0, 'd', 'd / 2', '-d']) {
      expect(await writes(createSpec({ distance }, [surface(6, 10)])), String(distance)).toBe(`offset(${distance}, s).name('Offset Surface 1')`);
    }
  });

  it('numbers its name past the offset surfaces the file already names', async () => {
    const result = await applyFeatureEdit(CODE + `offset(1, wing).name('Offset Surface 4')\n`, createSpec({}, [surface(6, 10)]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\noffset(2, s).name('Offset Surface 5')\n`);
  });

  it('refuses an edge among the faces, an empty row, a bad distance and a part no pick writes', async () => {
    const refusals: [ApplyFeatureEditSpec, string][] = [
      [createSpec({ faces: [selector(0)] }, [solid(4, 10)], [bucket(0, 'endEdges')]),
        'malformed offset surface edit spec: the faces row takes surfaces and faces, not an edge'],
      [createSpec({ faces: [] }, []), 'offset: the faces row is empty — pick faces or a surface for it'],
      [createSpec({ distance: Number.NaN }, [surface(6, 10)]), 'malformed offset surface edit spec: distance must be a number or expression'],
      [createSpec({ distance: 'a, b' }, [surface(6, 10)]), 'malformed offset surface edit spec: distance must be a number or expression'],
      [createSpec({ faces: [selector(0)] }, [solid(4, 10)], [bucket(0, 'sideFaces'), bucket(0, 'endFaces')]),
        'malformed offset surface edit spec: every selector part belongs to exactly one pick'],
      [{ ...createSpec({}, [surface(6, 10)]), offsetSurface: undefined }, 'malformed offset surface edit spec'],
    ];
    for (const [spec, error] of refusals) {
      const result = await applyFeatureEdit(CODE, spec);
      expect(result.error, JSON.stringify(spec.offsetSurface)).toBe(error);
      expect(result.newCode).toBe(CODE);
    }
  });

  it('is bound as os when a later statement takes its face', async () => {
    const code = CODE + `offset(2, s).name('Offset Surface 1')\n`;
    const result = await applyFeatureEdit(code, {
      feature: 'sketch',
      filePath: FILE,
      producers: [{ line: 9, column: 0, featureType: 'offset-surface', nameHint: 'os', bind: true }],
      parts: [bucket(0, 'faces', 0)],
      imports: [],
    });

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst os = offset(2, s).name('Offset Surface 1')\n`);
    expect(result.newCode).toContain(`sketch(os.faces(0), () => {`);
  });
});

/**
 * {@link CODE} with offsets from line 9 on: two surfaces, named (9); a
 * parameter over a list and a face selector (10); faces of the block at
 * zero (11); the selection before it (12, 13); a chain the dialog does not
 * edit (14); the forms no dialog shows (15 to 17); the sketch offset (19)
 * and the offset curve (21).
 */
const WRITTEN = src(
  `import { offset, sketch, line, extrude, load, param, select } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
  `const b = extrude(10)`,
  `sketch('xy', () => { line([0, 30], [20, 30]) })`,
  `const s = extrude(10).surface()`,
  `const wing = load('wing.step')`,
  `const d = param('D', 2)`,
  `offset(2, s, wing).name('Offset Surface 1')`,
  `const os = offset(d / 2, [s, wing], b.sideFaces(0))`,
  `offset(0, b.endFaces())`,
  `select(face().onPlane('xy'))`,
  `offset(1.50)`,
  `offset(2, s).close()`,
  `offset(2, ...faces)`,
  `offset(2, [])`,
  `offset()`,
  `sketch('xy', () => {`,
  `  offset(2)`,
  `})`,
  `offset(3, b.endEdges(), { on: b.sideFaces() })`,
);

/** A parsed offset surface over {@link WRITTEN}, `offset(2, s)` filled in. */
function parsedOffset(fields: Record<string, unknown>) {
  return {
    feature: 'offset-surface',
    distance: 2,
    distanceArg: '2',
    facesTexts: ['s'],
    facesRefs: [{ line: 6, column: 10 }],
    facesArg: 's',
    ...fields,
  };
}

/** {@link WRITTEN} with line `line` replaced by `text`. */
const withLine = (line: number, text: string) => {
  const lines = WRITTEN.split('\n');
  lines[line - 1] = text;
  return lines.join('\n');
};

describe('reading an offset surface back', () => {
  it('reads the distance and each face argument, with the statement each variable names, the name left out', async () => {
    expect(await parseFeatureStatement(WRITTEN, 9)).toEqual({
      ok: true,
      parsed: parsedOffset({
        facesTexts: ['s', 'wing'], facesRefs: [{ line: 6, column: 10 }, { line: 7, column: 13 }], facesArg: 's, wing',
      }),
      statement: 'offset(2, s, wing)',
    });
  });

  it("reads a list's elements beside a face selector, and an expression distance as written", async () => {
    expect(await parseFeatureStatement(WRITTEN, 10)).toEqual({
      ok: true,
      parsed: parsedOffset({
        distance: 'd / 2',
        distanceArg: 'd / 2',
        facesTexts: ['s', 'wing', 'b.sideFaces(0)'],
        facesRefs: [{ line: 6, column: 10 }, { line: 7, column: 13 }, null],
        facesArg: '[s, wing], b.sideFaces(0)',
      }),
      statement: 'offset(d / 2, [s, wing], b.sideFaces(0))',
    });
  });

  it('reads a distance of zero', async () => {
    expect(await parseFeatureStatement(WRITTEN, 11)).toMatchObject({
      ok: true, parsed: parsedOffset({ distance: 0, distanceArg: '0', facesTexts: ['b.endFaces()'], facesRefs: [null], facesArg: 'b.endFaces()' }),
    });
  });

  it('reads a statement of no faces, the select before it, with empty lists', async () => {
    expect(await parseFeatureStatement(WRITTEN, 13)).toEqual({
      ok: true,
      parsed: parsedOffset({ distance: 1.5, distanceArg: '1.50', facesTexts: [], facesRefs: [], facesArg: '' }),
      statement: 'offset(1.50)',
    });
  });

  it('keeps a chain the dialog does not edit after the call, for the build to say what it makes of it', async () => {
    expect(await parseFeatureStatement(WRITTEN, 14)).toMatchObject({ ok: true, parsed: parsedOffset({}), statement: 'offset(2, s)' });
  });

  it('reads back each statement the create path writes', async () => {
    const forms: [ApplyFeatureEditSpec, Record<string, unknown>][] = [
      [createSpec({}, [surface(6, 10)]), {}],
      [createSpec({ distance: 0, faces: [selector(0)] }, [solid(4, 10)], [bucket(0, 'sideFaces')]),
        { distance: 0, distanceArg: '0', facesTexts: ['b.sideFaces()'], facesRefs: [null], facesArg: 'b.sideFaces()' }],
      [createSpec({ faces: [whole(0), whole(1)] }, [surface(6, 10), surface(7, 13)]),
        { facesTexts: ['s', 'wing'], facesRefs: [{ line: 6, column: 10 }, { line: 7, column: 13 }], facesArg: 's, wing' }],
    ];
    for (const [spec, fields] of forms) {
      const written = await applyFeatureEdit(CODE, spec);
      expect(written.error).toBeUndefined();
      const parsed = await parseFeatureStatement(written.newCode, 9);
      expect(parsed, JSON.stringify(spec.offsetSurface)).toMatchObject({ ok: true, parsed: parsedOffset(fields) });
    }
  });

  it('refuses a spread among the faces, an empty list and a missing distance', async () => {
    expect(await parseFeatureStatement(WRITTEN, 15)).toEqual({
      ok: false, reason: 'offset() spreads a list into its faces, so they cannot be shown one by one — edit it in the source',
    });
    for (const line of [16, 17]) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({
        ok: false, reason: 'offset() takes the distance and the faces as its arguments — edit it in the source',
      });
    }
  });
});

describe('editing an offset surface', () => {
  it('changes the distance alone, the faces and the name left as written', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(9, { distance: 3 }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(withLine(9, `offset(3, s, wing).name('Offset Surface 1')`));

    const listed = await applyFeatureEdit(WRITTEN, editSpec(10, { distance: '-d' }));
    expect(listed.error).toBeUndefined();
    expect(listed.newCode).toBe(withLine(10, `const os = offset(-d, [s, wing], b.sideFaces(0))`));
  });

  it('takes a distance of zero on an edit, and keeps one the edit leaves', async () => {
    const zero = await applyFeatureEdit(WRITTEN, editSpec(9, { distance: 0 }));
    expect(zero.error).toBeUndefined();
    expect(zero.newCode).toBe(withLine(9, `offset(0, s, wing).name('Offset Surface 1')`));

    const left = await applyFeatureEdit(WRITTEN, editSpec(11, { faces: { kind: 'picks', picks: [kept(0), whole(0)] } }, [surface(6, 10)]));
    expect(left.error).toBeUndefined();
    expect(left.newCode).toBe(withLine(11, `offset(0, b.endFaces(), s)`));
  });

  it('writes nothing new for an edit that leaves everything, a list given back whole too', async () => {
    expect((await applyFeatureEdit(WRITTEN, editSpec(9, {}))).newCode).toBe(WRITTEN);
    const same = await applyFeatureEdit(WRITTEN, editSpec(10, { faces: { kind: 'picks', picks: [kept(0), kept(1), kept(2)] } }));
    expect(same.newCode).toBe(WRITTEN);
  });

  it('adds a face beside the ones kept, takes one off, and writes the elements of a list it changes each as an argument', async () => {
    const added = await applyFeatureEdit(WRITTEN, editSpec(
      9, { faces: { kind: 'picks', picks: [kept(0), kept(1), selector(0)] } }, [solid(4, 10)], [bucket(0, 'endFaces')],
    ));
    expect(added.error).toBeUndefined();
    expect(added.newCode).toBe(withLine(9, `offset(2, s, wing, b.endFaces()).name('Offset Surface 1')`));

    const removed = await applyFeatureEdit(WRITTEN, editSpec(10, { faces: { kind: 'picks', picks: [kept(0), kept(2)] } }));
    expect(removed.error).toBeUndefined();
    expect(removed.newCode).toBe(withLine(10, `const os = offset(d / 2, s, b.sideFaces(0))`));
  });

  it('keeps the select before a statement of no faces while the faces are kept, and writes the faces an edit gives it', async () => {
    const distance = await applyFeatureEdit(WRITTEN, editSpec(13, { distance: 2 }));
    expect(distance.error).toBeUndefined();
    expect(distance.newCode).toBe(withLine(13, `offset(2)`));

    const keep = await applyFeatureEdit(WRITTEN, editSpec(13, { faces: { kind: 'keep' } }));
    expect(keep.newCode).toBe(WRITTEN);

    const given = await applyFeatureEdit(WRITTEN, editSpec(13, { faces: { kind: 'picks', picks: [whole(0)] } }, [surface(6, 10)]));
    expect(given.error).toBeUndefined();
    expect(given.newCode).toBe(withLine(13, `offset(1.50, s)`));
  });

  it('refuses an edge among the faces, an emptied row, a statement the dialog cannot show and another form of offset', async () => {
    const edge = await applyFeatureEdit(WRITTEN, editSpec(9, { faces: { kind: 'picks', picks: [selector(0)] } }, [solid(4, 10)], [bucket(0, 'endEdges')]));
    expect(edge.error).toBe('malformed offset surface edit spec: the faces row takes surfaces and faces, not an edge');

    const empty = await applyFeatureEdit(WRITTEN, editSpec(9, { faces: { kind: 'picks', picks: [] } }));
    expect(empty.error).toBe('offset: the faces row is empty — pick faces or a surface for it');

    const shown = await applyFeatureEdit(WRITTEN, editSpec(15, { distance: 3 }));
    expect(shown.error).toBe('offset() spreads a list into its faces, so they cannot be shown one by one — edit it in the source');

    const curve = await applyFeatureEdit(WRITTEN, editSpec(21, { distance: 3 }));
    expect(curve.error).toBe('the statement at line 21 is a offset-curve, expected a offset-surface — is the file in sync with the last render?');
    const inSketch = await applyFeatureEdit(WRITTEN, { ...editSpec(19, { distance: 3 }), edit: { line: 19, column: 2, offsetSurface: { distance: 3 } } });
    expect(inSketch.error).toBe('the statement at line 19 is a offset, expected a offset-surface — is the file in sync with the last render?');
    for (const result of [edge, empty, shown, curve, inSketch]) {
      expect(result.newCode).toBe(WRITTEN);
    }
  });
});

describe('the forms of offset, as the offset surface reads them', () => {
  /** The statement call on `line` of {@link WRITTEN}. */
  async function callAt(line: number): Promise<TSNode> {
    const tree = (await getJavaScriptParser()).parse(WRITTEN);
    return findEditableCallAt(tree, splitLines(WRITTEN), line)!;
  }

  it('is the offset surface outside a sketch without { on }, the offset curve with it and the sketch offset in a sketch', async () => {
    const read = async (line: number) => {
      const call = await callAt(line);
      const chain = decomposeChain(call)!;
      return [editableKindOf(chain, call), placementOf(chain, call)];
    };
    expect(await read(9)).toEqual(['offset-surface', 'part']);
    expect(await read(13)).toEqual(['offset-surface', 'part']);
    expect(await read(21)).toEqual(['offset-curve', 'part']);
    expect(await read(19)).toEqual(['offset', 'sketch']);
  });

  it('names an offset surface Offset Surface n and nothing else by it', async () => {
    const tree = (await getJavaScriptParser()).parse(WRITTEN);
    expect(displayTypeOf('offset', 'offset-surface')).toBe('Offset Surface');
    expect(FeatureNames.chainFor(tree, 'offset', undefined, 'offset-surface')).toBe(`.name('Offset Surface 2')`);
    expect(FeatureNames.chainFor(tree, 'offset', undefined, 'offset-curve')).toBe(`.name('Offset Curve 1')`);
  });

  it('binds an offset surface producer, a repeat target and a surface to the offset surface alone, never as a curve', async () => {
    const callees = FeatureCallees.BUILT_IN;
    const [surfaceCall, curveCall, inSketch] = [await callAt(9), await callAt(21), await callAt(19)];
    expect(callees.produces('offset-surface', 'offset')).toBe(true);
    for (const featureType of ['offset-surface', 'feature', 'surface']) {
      expect(callees.binds({ featureType, line: 9 }, surfaceCall), featureType).toBe(true);
      expect(callees.binds({ featureType, line: 19 }, inSketch), `${featureType} in a sketch`).toBe(false);
    }
    expect(callees.binds({ featureType: 'offset-surface', line: 21 }, curveCall)).toBe(false);
    expect(callees.binds({ featureType: 'wire', line: 9 }, surfaceCall)).toBe(false);
    // A helix producer never binds an offset: it has none of its accessors.
    expect(callees.produces('helix', 'offset')).toBe(false);
  });

  it('refuses a stale offset surface producer whose line holds the offset curve, where it would bind .faces()', async () => {
    const stale = await applyFeatureEdit(WRITTEN, {
      feature: 'sketch',
      filePath: FILE,
      producers: [{ line: 21, column: 0, featureType: 'offset-surface', nameHint: 'os', bind: true }],
      parts: [bucket(0, 'faces', 0)],
      imports: [],
    });
    expect(stale.error).toBe('the call at line 21 is offset(), expected a offset-surface()-producing call');
    expect(stale.newCode).toBe(WRITTEN);
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake server.

const routes = new ProfileFeatureRoutes(FILE);

/**
 * The fake engine host: a pick on the block's faces synthesizes as
 * `b.sideFaces(<index>)`, one part per pick.
 */
const fakeServer = routes.fakeHost(picks => ({
  producers: [{ line: 4, column: 10, featureType: 'extrude', nameHint: 'e', bind: true }],
  parts: picks.map(pick => ({ producer: 0, accessor: 'sideFaces', indices: [pick.sub.index], filterArgs: null })),
}));

const serve = (host: unknown) => routes.serve(host);

const statement = (line: number, column: number) => ({ kind: 'statement', filePath: FILE, line, column });
const facePick = (index: number) => ({ kind: 'face', shapeId: 'b1', index });
const at = (line: number, column: number) => ({ filePath: FILE, line, column });

/** A create request over {@link CODE}: the wall `s` offset by 2. */
const request = (fields: Record<string, unknown> = {}) => ({
  feature: 'offset-surface',
  distance: 2,
  faces: [statement(6, 10)],
  ...fields,
});

beforeEach(() => {
  routes.reset(CODE);
});

afterAll(async () => {
  await routes.close();
});

describe('the routes', () => {
  it('writes a surface picked whole without synthesis, bound under its name', async () => {
    const base = await serve(fakeServer);

    const preview = await post(`${base}/apply-feature`, { ...request(), preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: 'offset(2, s)' } });
    expect(routes.relayed).toEqual([]);

    expect((await post(`${base}/apply-feature`, request())).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'offset-surface',
      offsetSurface: { distance: 2, faces: [{ kind: 'producer', producer: 0 }] },
      producers: [{ line: 6, column: 10, featureType: 'surface', nameHint: 's', bind: true }],
      parts: [],
    });
    expect(routes.synthesized).toEqual([]);
    expect(await routes.written(base, CODE)).toContain(`\noffset(2, s).name('Offset Surface 1')\n`);
  });

  it('writes several surfaces as several arguments, and a distance of zero', async () => {
    const base = await serve(fakeServer);
    expect(await routes.previewed(base, request({ faces: [statement(6, 10), statement(7, 13)] }))).toBe('offset(2, s, wing)');
    expect(await routes.previewed(base, request({ distance: 0 }))).toBe('offset(0, s)');
    expect(await routes.previewed(base, request({ distance: '-d' }))).toBe('offset(-d, s)');
  });

  it('synthesizes picked faces of a solid together under the offset surface kind, each selector an argument of its own', async () => {
    const base = await serve(fakeServer);
    const body = request({ faces: [facePick(0), statement(6, 10), facePick(2)] });

    expect(await routes.previewed(base, body)).toBe('offset(2, b.sideFaces(0), b.sideFaces(2), s)');
    expect(routes.synthesized.map(call => [call.feature, call.picks])).toEqual([
      ['offset-surface', [{ shapeId: 'b1', sub: { type: 'face', index: 0 } }, { shapeId: 'b1', sub: { type: 'face', index: 2 } }]],
    ]);

    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    expect(routes.relayed[0].spec.offsetSurface).toEqual({
      distance: 2,
      faces: [{ kind: 'selector', part: 0 }, { kind: 'selector', part: 1 }, { kind: 'producer', producer: 1 }],
    });
  });

  it('writes a variable the distance field declares', async () => {
    const base = await serve(fakeServer);
    expect((await post(`${base}/apply-feature`, request({ distance: 'gap', newVariables: [{ name: 'gap', initializer: '3' }] }))).status).toBe(200);
    expect(await routes.written(base, CODE)).toContain(`\nconst gap = 3\noffset(gap, s).name('Offset Surface 1')\n`);
  });

  it('refuses malformed fields and faces from another file before anything is synthesized', async () => {
    const base = await serve(fakeServer);
    const refusals: [Record<string, unknown>, string | RegExp][] = [
      [request({ distance: undefined }), 'distance must be a number or expression'],
      [request({ distance: 'a, b' }), 'distance must be a number or expression'],
      [request({ faces: [] }), /^faces must be a non-empty list of picks/],
      [request({ faces: undefined }), /^faces must be a non-empty list of picks/],
      [request({ faces: [{ kind: 'edge', shapeId: 'b1', index: 0 }] }), 'faces takes surfaces and faces, not an edge'],
    ];
    for (const [body, error] of refusals) {
      const result = await post(`${base}/apply-feature`, body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      if (typeof error === 'string') {
        expect(result.body).toEqual({ error });
      } else {
        expect(result.body.error).toMatch(error);
      }
    }
    const elsewhere = { kind: 'statement', filePath: '/ws/other.fluid.js', line: 3, column: 0 };
    expect(await post(`${base}/apply-feature`, request({ faces: [statement(6, 10), elsewhere] })))
      .toEqual({ status: 422, body: { success: false, reason: 'the faces come from different files' } });
    expect(routes.relayed).toEqual([]);
    expect(routes.synthesized).toEqual([]);
  });

  it("refuses the old face offset's route: a select→apply offset of picked faces, and an extrude of a bound offset outline", async () => {
    const base = await serve(fakeServer);
    const old = await post(`${base}/apply-feature`, {
      feature: 'offset', value: 5, entities: [{ shapeId: 'b1', sub: { type: 'face', index: 0 } }],
    });
    expect(old.status).toBe(400);
    expect(old.body.error).toMatch(/^feature must be "fillet", "chamfer", "shell", "sketch", /);
    expect(old.body.error).not.toContain('"offset"');

    const outline = await post(`${base}/apply-feature`, {
      feature: 'extrude', op: 'new', distance: 5, profile: { mode: 'bound', feature: 'offset', ...at(9, 0) },
    });
    expect(outline.status).toBe(400);
    expect(outline.body.error).toMatch(/^profile must be \{mode: "active"\|"bound", filePath, line\} of the sketch, /);
    expect(routes.relayed).toEqual([]);
    expect(routes.synthesized).toEqual([]);
  });

  describe('an edit', () => {
    const edit = (line: number, fields: Record<string, unknown> = {}) => ({
      feature: 'offset-surface',
      edit: at(line, 0),
      ...fields,
    });

    beforeEach(() => {
      routes.reset(WRITTEN);
    });

    it('changes the distance alone without a boundary, leaving the faces as written', async () => {
      const base = await serve(fakeServer);
      const body = edit(9, { expectedStatement: 'offset(2, s, wing)', distance: 0 });

      expect(await routes.previewed(base, body)).toBe('offset(0, s, wing)');
      expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.offsetSurface).toEqual({ distance: 0 });
      expect(await routes.written(base, WRITTEN)).toBe(withLine(9, `offset(0, s, wing).name('Offset Surface 1')`));
    });

    it('adds a surface by its statement beside the faces kept, and keeps a statement of none as it is', async () => {
      const base = await serve(fakeServer);
      const body = edit(10, { faces: [kept(2), statement(6, 10)] });
      expect(await routes.previewed(base, body)).toBe('offset(d / 2, b.sideFaces(0), s)');
      expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.offsetSurface).toEqual({
        faces: { kind: 'picks', picks: [{ kind: 'verbatim', sourceIndex: 2 }, { kind: 'producer', producer: 0 }] },
      });

      expect(await routes.previewed(base, edit(13, { distance: 3, faces: { kind: 'keep' } }))).toBe('offset(3)');
    });

    it('re-picks faces against the scene before the statement, which asks a boundary', async () => {
      const base = await serve(fakeServer);
      const unbounded = await post(`${base}/apply-feature`, edit(9, { faces: [facePick(3)] }));
      expect(unbounded).toEqual({ status: 400, body: { error: 'before is required when an edit re-picks geometry' } });

      const before = { index: 4, type: 'offset-surface', line: 9, column: 0 };
      expect(await routes.previewed(base, edit(9, { faces: [facePick(3)], before }))).toBe('offset(2, b.sideFaces(3))');
      expect(routes.synthesized.map(call => [call.feature, call.before])).toEqual([['offset-surface', before]]);
    });

    it('refuses a bad distance, an edge pick and a statement the dialog cannot show', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/apply-feature`, edit(9, { distance: 'a, b' })))
        .toEqual({ status: 400, body: { error: 'distance must be a number or expression' } });
      expect(await post(`${base}/apply-feature`, edit(9, { faces: [{ kind: 'edge', shapeId: 'b1', index: 0 }] })))
        .toEqual({ status: 400, body: { error: 'faces takes surfaces and faces, not an edge' } });

      const reason = 'offset() spreads a list into its faces, so they cannot be shown one by one — edit it in the source';
      expect(await post(`${base}/apply-feature`, edit(15, { distance: 3 }))).toEqual({ status: 422, body: { success: false, reason } });
      expect(await post(`${base}/feature/parse`, { line: 15, filePath: FILE })).toEqual({ status: 422, body: { error: reason } });
      expect(routes.relayed).toEqual([]);
    });
  });

  describe('the preview', () => {
    it('hands the engine the faces in pick order and the distance resolved, zero too', async () => {
      const base = await serve(fakeServer);
      const result = await post(`${base}/feature-ghost`, {
        feature: 'offset-surface',
        distance: '1 + 2',
        faces: [statement(6, 10), facePick(2)],
      });
      expect(result).toEqual({ status: 200, body: { success: true, solids: [{ kind: 'surface', meshes: [] }] } });
      expect(routes.received).toEqual({
        feature: 'offset-surface',
        distance: 3,
        faces: [{ kind: 'statement', filePath: FILE, line: 6 }, { kind: 'face', shapeId: 'b1', index: 2 }],
      });

      expect((await post(`${base}/feature-ghost`, { feature: 'offset-surface', distance: 0, faces: [statement(6, 10)] })).status).toBe(200);
      expect(routes.received).toMatchObject({ distance: 0 });
    });

    it("names an edit's own statement, so the engine reads the faces as they were before it", async () => {
      const base = await serve(fakeServer);
      await post(`${base}/feature-ghost`, {
        feature: 'offset-surface', distance: 2, faces: [statement(6, 10)], exclude: { filePath: FILE, line: 9 },
      });
      expect(routes.received).toMatchObject({ exclude: { filePath: FILE, line: 9 } });
    });

    it('refuses a preview with no distance, an empty or edge pick, or a malformed exclude', async () => {
      const base = await serve(fakeServer);
      const ghost = (fields: Record<string, unknown>) => ({ feature: 'offset-surface', distance: 2, faces: [statement(6, 10)], ...fields });
      for (const [body, reason] of [
        [ghost({ distance: undefined }), 'Invalid offset distance'],
        [ghost({ distance: true }), 'Invalid dimension'],
        [ghost({ faces: [] }), 'Invalid offset faces'],
        [ghost({ faces: undefined }), 'Invalid offset faces'],
        [ghost({ faces: [{ kind: 'edge', shapeId: 'b1', index: 0 }] }), 'Invalid offset faces'],
        [ghost({ exclude: { line: 9 } }), 'Invalid exclude reference'],
      ] as const) {
        expect(await post(`${base}/feature-ghost`, body), JSON.stringify(body)).toEqual({ status: 400, body: { success: false, reason } });
      }
      expect(routes.received).toBeUndefined();
    });
  });
});

// ---------------------------------------------------------------------------
// The routes over a scene the real engine built.

const located = locatedIn(FILE);

/** The area of the shapes, to six decimals. */
const areaOf = (shapes: Shape[]) => round(shapes.reduce((sum, shape) => sum + ShapeProps.getProperties(shape.getShape()).surfaceAreaMm2, 0));

describe('through the real engine', () => {
  setupOC();

  /**
   * The code the scene below mirrors: a 40 × 20 × 10 block `b` (line 4) and
   * a 20 × 10 wall surface `s` standing along y = 30 (line 6).
   */
  const STAGED = [
    `import { sketch, line, extrude } from 'fluidcad/core'`,
    ``,
    `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
    `const b = extrude(10)`,
    `sketch('xy', () => { line([0, 30], [20, 30]) })`,
    `const s = extrude(10).surface()`,
  ];

  /** The statement {@link stage} writes on line 7 when asked, as the code holds it. */
  const APPLIED = `offset(2, s).name('Offset Surface 1')`;

  /** Builds {@link STAGED} — with `applied`, the offset of the wall on line 7 too. */
  function stage(applied = false) {
    located(sketch('xy', () => {
      line([0, 0], [40, 0]);
      line([40, 0], [40, 20]);
      line([40, 20], [0, 20]);
      line([0, 20], [0, 0]);
    }), 3, 0);
    const b = located(extrude(10), 4, 10);
    located(sketch('xy', () => {
      line([0, 30], [20, 30]);
    }), 5, 0);
    const s = located((extrude(10) as any).surface(), 6, 10);
    const os = applied ? located(offset(2, s) as unknown as SceneObject, 7, 0) : null;
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const body = (b as unknown as SceneObject).getShapes().find(shape => shape.isSolid())!;
    const code = applied
      ? src(STAGED[0].replace('{ sketch', '{ offset, sketch'), ...STAGED.slice(1), APPLIED)
      : src(...STAGED);
    return { scene, code, body, os, top: faceAt(body, 'z', 10), front: faceAt(body, 'y', 0) };
  }

  /** The index among the body's faces of the flat one whose centre lies at `value` along `axis`. */
  function faceAt(body: Shape, axis: 'x' | 'y' | 'z', value: number): number {
    return Explorer.findFacesWrapped(body).findIndex(face => Math.abs(ShapeMeasure.centerOfMass(face)[axis] - value) < 1e-6);
  }

  /** The fake host's half that reads the scene: synthesis, preview and sources from the engine. */
  const engineHost = (scene: Scene, code: string) => routes.engineHost(fakeServer, scene, code);

  /** The offset surfaces `code` builds, every object checked to build without an error. */
  function built(code: string): OffsetSurface[] {
    const objects = runFluid(code).getAllSceneObjects();
    expect(objects.map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    return objects.filter((obj): obj is OffsetSurface => obj instanceof OffsetSurface);
  }

  /** Creates through the routes and writes the code: the statement written, previewed first, and the new code. */
  async function create(base: string, code: string, body: Record<string, unknown>): Promise<{ text: string; newCode: string }> {
    routes.relayed = [];
    const text = await routes.previewed(base, body);
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toContain(`\n${text}.name('Offset Surface 1')\n`);
    return { text, newCode };
  }

  it('offsets the picked top face of the block 2 up into a surface, the block left as it is', async () => {
    const { scene, code, body, top } = stage();
    const base = await serve(engineHost(scene, code));

    const { text, newCode } = await create(base, code, request({ faces: [{ kind: 'face', shapeId: body.id, index: top }] }));
    expect(text).toBe('offset(2, b.endFaces())');
    const [os] = built(newCode);
    expect(os.getName()).toBe('Offset Surface 1');
    const sheet = os.getShapes();
    expect(sheet.every(shape => shape.isSheet())).toBe(true);
    expect(areaOf(sheet)).toBe(800);
    expect([reach(sheet, 'X'), reach(sheet, 'Y'), reach(sheet, 'Z')]).toEqual([[0, 40], [0, 20], [12, 12]]);
  });

  it('copies the wall picked whole where it stands at a distance of zero, and offsets two faces as two arguments', async () => {
    const { scene, code, body, top, front } = stage();
    const base = await serve(engineHost(scene, code));

    const copy = await create(base, code, request({ distance: 0 }));
    expect(copy.text).toBe('offset(0, s)');
    const copied = built(copy.newCode)[0].getShapes();
    expect(areaOf(copied)).toBe(200);
    expect(reach(copied, 'Y')).toEqual([30, 30]);

    const two = await create(base, code, request({
      distance: 1,
      faces: [{ kind: 'face', shapeId: body.id, index: top }, statement(6, 10), { kind: 'face', shapeId: body.id, index: front }],
    }));
    expect(two.text).toBe(`offset(1, b.endFaces(), b.sideFaces(face().onPlane('xz')), s)`);
    // The top and the front meet again at their edge, each grown by 1
    // toward it: 40 × 21 and 40 × 11, beside the wall's copy.
    expect(areaOf(built(two.newCode)[0].getShapes())).toBe(40 * 21 + 40 * 11 + 200);
  });

  it('reads an applied offset back with its sources, then edits its distance, the surface as written', async () => {
    const { scene, code, os } = stage(true);
    const base = await serve(engineHost(scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(os!), type: 'offset-surface', line: 7, column: 0 };

    const parsed = await post(`${base}/feature/parse`, { line: 7, filePath: FILE });
    expect(parsed.body).toEqual({ ok: true, parsed: parsedOffset({}), statement: 'offset(2, s)' });

    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources).toEqual({
      status: 200,
      body: { ok: true, feature: 'offset-surface', faces: [{ kind: 'sketch', filePath: FILE, line: 6, column: 10 }] },
    });

    const edit = { feature: 'offset-surface', edit: at(7, 0), expectedStatement: 'offset(2, s)', distance: -3 };
    expect(await routes.previewed(base, edit)).toBe('offset(-3, s)');
    expect((await post(`${base}/apply-feature`, edit)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toBe(code.replace(APPLIED, `offset(-3, s).name('Offset Surface 1')`));
    const moved = built(newCode)[0].getShapes();
    expect(areaOf(moved)).toBe(200);
    expect(Math.abs(reach(moved, 'Y')[0] - 30)).toBe(3);
  });

  describe('the preview', () => {
    const ghost = (fields: Record<string, unknown>) => ({ feature: 'offset-surface', distance: 2, faces: [statement(6, 10)], ...fields });
    const kinds = (body: { solids: { kind: string }[] }) => body.solids.map(solid => solid.kind);

    it('draws the offset as a surface, of a surface picked whole and of picked faces', async () => {
      const { scene, code, body, top } = stage();
      const base = await serve(engineHost(scene, code));

      const whole = await post(`${base}/feature-ghost`, ghost({}));
      expect(whole.status, JSON.stringify(whole.body)).toBe(200);
      expect(kinds(whole.body)).toEqual(['surface']);

      const faces = await post(`${base}/feature-ghost`, ghost({ distance: 0, faces: [{ kind: 'face', shapeId: body.id, index: top }] }));
      expect(faces.status, JSON.stringify(faces.body)).toBe(200);
      expect(kinds(faces.body)).toEqual(['surface']);
    });

    it("reads the faces as of an edited statement's own call site, and draws nothing for a pick the scene no longer holds", async () => {
      const { scene, code } = stage(true);
      const base = await serve(engineHost(scene, code));

      const excluded = await post(`${base}/feature-ghost`, ghost({ distance: 3, exclude: { filePath: FILE, line: 7 } }));
      expect(excluded.status, JSON.stringify(excluded.body)).toBe(200);
      expect(kinds(excluded.body)).toEqual(['surface']);

      const stale = await post(`${base}/feature-ghost`, ghost({ faces: [{ kind: 'face', shapeId: 'gone', index: 0 }] }));
      expect(stale).toEqual({ status: 422, body: { success: false, reason: 'Those picks are not in the rendered scene.' } });
    });
  });
});

// ---------------------------------------------------------------------------
// A model written for the old meaning, through the render route over a
// project: the build fails on the extrude, in the transitional guard's
// words, the rest of the model built.

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const table = vi.spyOn(console, 'table').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    return await fn();
  } finally {
    log.mockRestore();
    table.mockRestore();
    warn.mockRestore();
  }
}

describe('an old model through the render route', () => {
  let root: string;
  let host: ProjectSceneHost;
  let base: string;
  let server: http.Server;

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fluidcad-offset-outline-')).replace(/\\/g, '/');
    fs.writeFileSync(path.join(root, 'init.js'), `import { init } from 'fluidcad'\n\nexport default await init()\n`);
    host = projectHost();
    const fluidCad = new FluidCadServer(host);
    await quietly(() => fluidCad.init(root));
    // The route as the app mounts it, its outcome read as the app reads a render's.
    const app = express();
    app.use(express.json());
    app.use('/api', createRenderRouter(async (fileName, code): Promise<RenderOutcome> => {
      const data = await quietly(() => fluidCad.updateLiveCode(fileName, code));
      if (!data) {
        return { state: 'no-scene-manager', version: 1, durationMs: 0 };
      }
      return data.objectErrors.length > 0
        ? { state: 'build-error', version: 1, absPath: data.absPath, durationMs: 0, objectErrors: data.objectErrors }
        : { state: 'rendered', version: 1, absPath: data.absPath, durationMs: 0 };
    }));
    server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await host?.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('fails the extrude of an offset of the top face with the sketch that gives the old outline, the block built', async () => {
    const file = `${root}/rim.fluid.js`;
    const code = src(
      `import { sketch, line, extrude, offset } from 'fluidcad/core';`,
      `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) });`,
      `const body = extrude(10);`,
      `const rim = offset(3, body.endFaces());`,
      `extrude(5, rim);`,
    );
    fs.writeFileSync(file, code);

    const outcome = await post(`${base}/render`, { filePath: file, code });
    expect(outcome.status).toBe(200);
    expect(outcome.body.state).toBe('build-error');
    expect(outcome.body.objectErrors).toHaveLength(1);
    // The second extrude's row, and it alone: the block and the offset built.
    const [error] = outcome.body.objectErrors;
    expect(error).toMatchObject({ name: 'Extrude 2', uniqueKind: expect.stringContaining('extrude'), sourceLocation: { filePath: file } });
    expect(error.message).toContain('offset(distance, faces) now makes an offset surface, not an outline to extrude.');
    expect(error.message).toContain('sketch(face, () => { offset(d, project(face).guide()) }), then extrude.');
  });
});
