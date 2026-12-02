// The delete face — `deleteFace(...faces)` — written, read back and edited
// by the server: the statement from its row of face picks, each selector an
// argument of its own, then `.mode('cap' | 'open')`, nothing at heal; its
// parse into the dialog's values, a statement of no faces (the select before
// it) and one bound to `df` included; an edit of the faces or the mode with
// everything else kept as written, heal dropping the chain; the refusals;
// and the preview request. The transform is exercised on code alone; the
// routes on a fake server, then on a scene the real engine built.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import fillet from '../../lib/core/fillet.js';
import select from '../../lib/core/select.js';
import deleteFace from '../../lib/core/delete-face.js';
import { line } from '../../lib/core/2d/index.js';
import { edge, face } from '../../lib/filters/index.js';
import { Explorer } from '../../lib/oc/explorer.js';
import { SurfaceClassifier } from '../../lib/oc/surface-classifier.js';
import { ShapeMeasure } from '../../lib/oc/shape-measure.js';
import { ShapeProps } from '../../lib/oc/props.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import type { Face } from '../../lib/common/face.js';
import { Shape } from '../../lib/common/shape.js';
import { DeleteFace } from '../../lib/features/delete-face.js';
import { Scene } from '../../lib/rendering/scene.js';
import {
  applyFeatureEdit,
  FeatureCallees,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type OperandPick,
} from '../src/apply-feature-edit/index.ts';
import { displayTypeOf } from '../src/apply-feature-edit/parse/parsed-statement.ts';
import { post, ProfileFeatureRoutes, locatedIn, round, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/model.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];

const solid = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'extrude', nameHint: 'e', bind: true });
/** `<producer>.<accessor>(<indices>)`. */
const bucket = (producer: number, accessor: string, ...indices: number[]): Part =>
  ({ producer, accessor, indices: indices.length > 0 ? indices : null, filterArgs: null });
const selector = (part: number): OperandPick => ({ kind: 'selector', part });
const kept = (sourceIndex: number) => ({ kind: 'verbatim' as const, sourceIndex });

/** A 40 × 20 × 10 block `b` (line 4). */
const CODE = src(
  `import { sketch, line, extrude, select } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
  `const b = extrude(10)`,
);

/** The import line once the delete face is written into {@link CODE}. */
const IMPORTS = `import { deleteFace, sketch, line, extrude, select } from 'fluidcad/core'`;

/** A create spec over {@link CODE}: the top of the block, healed unless `deleteFace` says otherwise. */
function createSpec(
  deleteFace: Partial<NonNullable<ApplyFeatureEditSpec['deleteFace']>>,
  parts: Part[] = [bucket(0, 'endFaces')],
  producers: Producer[] = [solid(4, 10)],
): ApplyFeatureEditSpec {
  return {
    feature: 'delete-face',
    filePath: FILE,
    deleteFace: { mode: 'heal', faces: [selector(0)], ...deleteFace },
    producers,
    parts,
    imports: [],
  };
}

/** An edit of the delete face statement on `line`. */
function editSpec(
  line: number,
  deleteFace: NonNullable<ApplyFeatureEditSpec['edit']>['deleteFace'],
  producers: Producer[] = [],
  parts: Part[] = [],
): ApplyFeatureEditSpec {
  return {
    feature: 'delete-face', filePath: FILE, producers, parts, imports: [],
    edit: { line, column: 0, deleteFace },
  };
}

/** The statement the create spec writes into {@link CODE}, its imports and name checked. */
async function writes(spec: ApplyFeatureEditSpec): Promise<string> {
  const result = await applyFeatureEdit(CODE, spec);
  expect(result.error).toBeUndefined();
  expect(result.newCode.startsWith(`${IMPORTS}\n`)).toBe(true);
  return result.newCode.split('\n').at(-2)!;
}

describe('writing a delete face', () => {
  it('writes deleteFace(b.endFaces()) at heal, no .mode(), named and imported', async () => {
    const result = await applyFeatureEdit(CODE, createSpec({}));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(
      IMPORTS,
      ``,
      `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
      `const b = extrude(10)`,
      `deleteFace(b.endFaces()).name('Delete Face 1')`,
    ));
  });

  it('writes .mode() at cap and open, before the name', async () => {
    expect(await writes(createSpec({ mode: 'cap' }))).toBe(`deleteFace(b.endFaces()).mode('cap').name('Delete Face 1')`);
    expect(await writes(createSpec({ mode: 'open' }))).toBe(`deleteFace(b.endFaces()).mode('open').name('Delete Face 1')`);
  });

  it('writes several selectors as several arguments, in pick order, a pick given twice once', async () => {
    const spec = createSpec(
      { mode: 'open', faces: [selector(1), selector(0), selector(1)] },
      [bucket(0, 'sideFaces', 0), bucket(0, 'endFaces')],
    );
    expect(await writes(spec)).toBe(`deleteFace(b.endFaces(), b.sideFaces(0)).mode('open').name('Delete Face 1')`);
  });

  it('numbers its name past the delete faces the file already names', async () => {
    const result = await applyFeatureEdit(CODE + `deleteFace(b.startFaces()).name('Delete Face 3')\n`, createSpec({}));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\ndeleteFace(b.endFaces()).name('Delete Face 4')\n`);
  });

  it('refuses an edge among the faces, an empty row, a mode outside the three, a part no pick writes and no payload', async () => {
    const refusals: [ApplyFeatureEditSpec, string][] = [
      [createSpec({}, [bucket(0, 'endEdges')]), 'malformed delete face edit spec: the faces row takes surfaces and faces, not an edge'],
      [createSpec({ faces: [] }, []), 'deleteFace: the faces row is empty — pick faces for it'],
      [createSpec({ mode: 'melt' as never }), 'malformed delete face edit spec'],
      [createSpec({}, [bucket(0, 'endFaces'), bucket(0, 'startFaces')]), 'malformed delete face edit spec: every selector part belongs to exactly one pick'],
      [{ ...createSpec({}), deleteFace: undefined }, 'malformed delete face edit spec'],
    ];
    for (const [spec, error] of refusals) {
      const result = await applyFeatureEdit(CODE, spec);
      expect(result.error, JSON.stringify(spec.deleteFace)).toBe(error);
      expect(result.newCode).toBe(CODE);
    }
  });

  it('is bound as df when a later statement takes its cap, and named Delete Face n', async () => {
    const code = CODE + `deleteFace(b.endFaces()).mode('cap').name('Delete Face 1')\n`;
    const result = await applyFeatureEdit(code, {
      feature: 'sketch',
      filePath: FILE,
      producers: [{ line: 5, column: 0, featureType: 'delete-face', nameHint: 'df', bind: true }],
      parts: [bucket(0, 'capFaces')],
      imports: [],
    });
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst df = deleteFace(b.endFaces()).mode('cap').name('Delete Face 1')\n`);
    expect(result.newCode).toContain(`sketch(df.capFaces(), () => {`);
    expect(displayTypeOf('deleteFace', 'delete-face')).toBe('Delete Face');
  });

  it('binds a delete face producer, a repeat target and a surface to deleteFace(), and a delete face producer to nothing else', async () => {
    const callees = FeatureCallees.BUILT_IN;
    expect(callees.produces('delete-face', 'deleteFace')).toBe(true);
    expect(callees.produces('feature', 'deleteFace')).toBe(true);
    expect(callees.produces('surface', 'deleteFace')).toBe(true);
    expect(callees.produces('delete-face', 'fillet')).toBe(false);
    expect(callees.produces('extrude', 'deleteFace')).toBe(false);
  });
});

/**
 * {@link CODE} with delete faces from line 5 on: the top, named (5); a list
 * among the faces at cap, bound to `df` (6); the cap opened (7); the select
 * before a statement of no faces (8, 9); a variable naming a selection
 * (10, 11); then the forms the dialog does not show (12 to 18).
 */
const WRITTEN = src(
  `import { deleteFace, sketch, line, extrude, select } from 'fluidcad/core'`,
  `import { face } from 'fluidcad/filters'`,
  `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
  `const b = extrude(10)`,
  `deleteFace(b.endFaces()).name('Delete Face 1')`,
  `const df = deleteFace(b.sideFaces(0), [b.sideFaces(1), b.startFaces()]).mode('cap')`,
  `deleteFace(df.capFaces()).mode('open')`,
  `select(face().onPlane('xy', 10))`,
  `deleteFace().mode("cap")`,
  `const top = select(face().onPlane('xy', 0))`,
  `deleteFace(top)`,
  `deleteFace(b.endFaces()).mode('melt')`,
  `deleteFace(b.endFaces()).mode()`,
  `deleteFace(b.endFaces()).mode('cap', 'open')`,
  `deleteFace(b.endFaces()).name('x').mode('cap')`,
  `deleteFace(...faces)`,
  `deleteFace([])`,
  `deleteFace(b.endFaces()).mode(m)`,
);

/** A parsed delete face over {@link WRITTEN}, `deleteFace(b.endFaces())` filled in. */
function parsedDeleteFace(fields: Record<string, unknown>) {
  return {
    feature: 'delete-face',
    mode: 'heal',
    facesTexts: ['b.endFaces()'],
    facesRefs: [null],
    facesArg: 'b.endFaces()',
    ...fields,
  };
}

/** {@link WRITTEN} with line `line` replaced by `text`. */
const withLine = (line: number, text: string) => {
  const lines = WRITTEN.split('\n');
  lines[line - 1] = text;
  return lines.join('\n');
};

describe('reading a delete face back', () => {
  it('reads the faces at heal, the name left out', async () => {
    expect(await parseFeatureStatement(WRITTEN, 5)).toEqual({
      ok: true, parsed: parsedDeleteFace({}), statement: 'deleteFace(b.endFaces())',
    });
  });

  it("reads a list's elements beside a face selector, and the mode of a statement bound to df", async () => {
    expect(await parseFeatureStatement(WRITTEN, 6)).toEqual({
      ok: true,
      parsed: parsedDeleteFace({
        mode: 'cap',
        facesTexts: ['b.sideFaces(0)', 'b.sideFaces(1)', 'b.startFaces()'],
        facesRefs: [null, null, null],
        facesArg: 'b.sideFaces(0), [b.sideFaces(1), b.startFaces()]',
      }),
      statement: `deleteFace(b.sideFaces(0), [b.sideFaces(1), b.startFaces()]).mode('cap')`,
    });
  });

  it("reads faces named through df's caps at open", async () => {
    expect(await parseFeatureStatement(WRITTEN, 7)).toEqual({
      ok: true,
      parsed: parsedDeleteFace({ mode: 'open', facesTexts: ['df.capFaces()'], facesArg: 'df.capFaces()' }),
      statement: `deleteFace(df.capFaces()).mode('open')`,
    });
  });

  it('reads a statement of no faces, the select before it, with empty lists, and a mode in double quotes', async () => {
    expect(await parseFeatureStatement(WRITTEN, 9)).toEqual({
      ok: true,
      parsed: parsedDeleteFace({ mode: 'cap', facesTexts: [], facesRefs: [], facesArg: '' }),
      statement: `deleteFace().mode("cap")`,
    });
  });

  it('reads a variable among the faces with the statement it names', async () => {
    expect(await parseFeatureStatement(WRITTEN, 11)).toEqual({
      ok: true,
      parsed: parsedDeleteFace({ facesTexts: ['top'], facesRefs: [{ line: 10, column: 12 }], facesArg: 'top' }),
      statement: 'deleteFace(top)',
    });
  });

  it('reads back each statement the create path writes', async () => {
    const forms: [ApplyFeatureEditSpec, Record<string, unknown>][] = [
      [createSpec({}), {}],
      [createSpec({ mode: 'cap' }), { mode: 'cap' }],
      [createSpec({ mode: 'open', faces: [selector(0), selector(1)] }, [bucket(0, 'endFaces'), bucket(0, 'sideFaces', 0)]),
        { mode: 'open', facesTexts: ['b.endFaces()', 'b.sideFaces(0)'], facesRefs: [null, null], facesArg: 'b.endFaces(), b.sideFaces(0)' }],
    ];
    for (const [spec, fields] of forms) {
      const written = await applyFeatureEdit(CODE, spec);
      expect(written.error).toBeUndefined();
      const parsed = await parseFeatureStatement(written.newCode, 5);
      expect(parsed, JSON.stringify(spec.deleteFace)).toMatchObject({ ok: true, parsed: parsedDeleteFace(fields) });
    }
  });

  it('refuses a mode it does not know, a .mode() of no or two arguments or of a variable, and a .mode() after .name()', async () => {
    const notAMode = `the .mode() argument is not 'heal' or 'cap' or 'open' — edit it in the source`;
    for (const line of [12, 13, 14, 18]) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({ ok: false, reason: notAMode });
    }
    expect(await parseFeatureStatement(WRITTEN, 15)).toEqual({
      ok: false, reason: 'a .mode() chain follows other calls the dialog cannot edit — edit the statement in the source instead',
    });
  });

  it('refuses a spread among the faces and an empty list', async () => {
    expect(await parseFeatureStatement(WRITTEN, 16)).toEqual({
      ok: false, reason: 'deleteFace() spreads a list into its faces, so they cannot be shown one by one — edit it in the source',
    });
    expect(await parseFeatureStatement(WRITTEN, 17)).toEqual({
      ok: false, reason: 'deleteFace() takes the faces as its arguments — edit it in the source',
    });
  });
});

describe('editing a delete face', () => {
  it('changes the mode alone, the faces and the name left as written', async () => {
    const result = await applyFeatureEdit(WRITTEN, editSpec(5, { mode: 'open' }));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(withLine(5, `deleteFace(b.endFaces()).mode('open').name('Delete Face 1')`));
  });

  it('drops the .mode() chain at heal, the faces left as written, a list too', async () => {
    const opened = await applyFeatureEdit(WRITTEN, editSpec(7, { mode: 'heal' }));
    expect(opened.error).toBeUndefined();
    expect(opened.newCode).toBe(withLine(7, `deleteFace(df.capFaces())`));

    const capped = await applyFeatureEdit(WRITTEN, editSpec(6, { mode: 'heal' }));
    expect(capped.error).toBeUndefined();
    expect(capped.newCode).toBe(withLine(6, `const df = deleteFace(b.sideFaces(0), [b.sideFaces(1), b.startFaces()])`));
  });

  it('writes nothing new for an edit that leaves everything, a list given back whole too', async () => {
    expect((await applyFeatureEdit(WRITTEN, editSpec(5, {}))).newCode).toBe(WRITTEN);
    expect((await applyFeatureEdit(WRITTEN, editSpec(6, { mode: 'cap' }))).newCode).toBe(WRITTEN);
    const same = await applyFeatureEdit(WRITTEN, editSpec(6, { faces: { kind: 'picks', picks: [kept(0), kept(1), kept(2)] } }));
    expect(same.newCode).toBe(WRITTEN);
  });

  it('adds a face beside the ones kept, takes one off, and writes the elements of a list it changes each as an argument', async () => {
    const added = await applyFeatureEdit(WRITTEN, editSpec(
      5, { faces: { kind: 'picks', picks: [kept(0), selector(0)] } }, [solid(4, 10)], [bucket(0, 'sideFaces', 2)],
    ));
    expect(added.error).toBeUndefined();
    expect(added.newCode).toBe(withLine(5, `deleteFace(b.endFaces(), b.sideFaces(2)).name('Delete Face 1')`));

    const removed = await applyFeatureEdit(WRITTEN, editSpec(6, { faces: { kind: 'picks', picks: [kept(0), kept(2)] } }));
    expect(removed.error).toBeUndefined();
    expect(removed.newCode).toBe(withLine(6, `const df = deleteFace(b.sideFaces(0), b.startFaces()).mode('cap')`));
  });

  it('keeps the select before a statement of no faces while the faces are kept, and writes the faces an edit gives it', async () => {
    const open = await applyFeatureEdit(WRITTEN, editSpec(9, { mode: 'open' }));
    expect(open.error).toBeUndefined();
    expect(open.newCode).toBe(withLine(9, `deleteFace().mode('open')`));

    const heal = await applyFeatureEdit(WRITTEN, editSpec(9, { mode: 'heal', faces: { kind: 'keep' } }));
    expect(heal.newCode).toBe(withLine(9, `deleteFace()`));

    const given = await applyFeatureEdit(WRITTEN, editSpec(9, { faces: { kind: 'picks', picks: [selector(0)] } }, [solid(4, 10)], [bucket(0, 'endFaces')]));
    expect(given.error).toBeUndefined();
    // The mode is written again from the edit's values, in the quotes every statement the dialog writes takes.
    expect(given.newCode).toBe(withLine(9, `deleteFace(b.endFaces()).mode('cap')`));
  });

  it('refuses an edge among the faces, an emptied row, a mode outside the three and a statement the dialog cannot show', async () => {
    const edge = await applyFeatureEdit(WRITTEN, editSpec(5, { faces: { kind: 'picks', picks: [selector(0)] } }, [solid(4, 10)], [bucket(0, 'endEdges')]));
    expect(edge.error).toBe('malformed delete face edit spec: the faces row takes surfaces and faces, not an edge');

    const empty = await applyFeatureEdit(WRITTEN, editSpec(5, { faces: { kind: 'picks', picks: [] } }));
    expect(empty.error).toBe('deleteFace: the faces row is empty — pick faces for it');

    const melt = await applyFeatureEdit(WRITTEN, editSpec(5, { mode: 'melt' as never }));
    expect(melt.error).toBe('malformed delete face edit spec: bad mode');

    const shown = await applyFeatureEdit(WRITTEN, editSpec(16, { mode: 'cap' }));
    expect(shown.error).toBe('deleteFace() spreads a list into its faces, so they cannot be shown one by one — edit it in the source');

    const after = await applyFeatureEdit(WRITTEN, editSpec(15, { mode: 'open' }));
    expect(after.error).toBe('a .mode() chain follows other calls the dialog cannot edit — edit the statement in the source instead');
    for (const result of [edge, empty, melt, shown, after]) {
      expect(result.newCode).toBe(WRITTEN);
    }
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

const facePick = (index: number, shapeId = 'b1') => ({ kind: 'face', shapeId, index });
const at = (line: number, column: number) => ({ filePath: FILE, line, column });

/** A create request over {@link CODE}: two side faces of the block, healed. */
const request = (fields: Record<string, unknown> = {}) => ({
  feature: 'delete-face',
  faces: [facePick(0), facePick(2)],
  ...fields,
});

beforeEach(() => {
  routes.reset(CODE);
});

afterAll(async () => {
  await routes.close();
});

describe('the routes', () => {
  it('synthesizes the picked faces together under the delete face kind, each selector an argument of its own, heal written as nothing', async () => {
    const base = await serve(fakeServer);

    const preview = await post(`${base}/apply-feature`, { ...request(), preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: 'deleteFace(b.sideFaces(0), b.sideFaces(2))' } });
    expect(routes.relayed).toEqual([]);
    expect(routes.synthesized.map(call => [call.feature, call.picks])).toEqual([
      ['delete-face', [{ shapeId: 'b1', sub: { type: 'face', index: 0 } }, { shapeId: 'b1', sub: { type: 'face', index: 2 } }]],
    ]);

    expect((await post(`${base}/apply-feature`, request())).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'delete-face',
      deleteFace: { mode: 'heal', faces: [{ kind: 'selector', part: 0 }, { kind: 'selector', part: 1 }] },
      producers: [{ line: 4, column: 10, featureType: 'extrude', nameHint: 'e', bind: true }],
    });
    expect(await routes.written(base, CODE)).toContain(`\ndeleteFace(b.sideFaces(0), b.sideFaces(2)).name('Delete Face 1')\n`);
  });

  it('writes .mode() at cap and open, and reads an absent or null mode as heal', async () => {
    const base = await serve(fakeServer);
    expect(await routes.previewed(base, request({ mode: 'cap' }))).toBe(`deleteFace(b.sideFaces(0), b.sideFaces(2)).mode('cap')`);
    expect(await routes.previewed(base, request({ mode: 'open' }))).toBe(`deleteFace(b.sideFaces(0), b.sideFaces(2)).mode('open')`);
    expect(await routes.previewed(base, request({ mode: 'heal' }))).toBe('deleteFace(b.sideFaces(0), b.sideFaces(2))');
    expect(await routes.previewed(base, request({ mode: null }))).toBe('deleteFace(b.sideFaces(0), b.sideFaces(2))');
  });

  it('refuses a mode outside the three, no faces, an edge and faces from another file before anything is synthesized', async () => {
    const base = await serve(fakeServer);
    const refusals: [Record<string, unknown>, string | RegExp][] = [
      [request({ mode: 'melt' }), 'mode must be "heal" or "cap" or "open"'],
      [request({ mode: 2 }), 'mode must be "heal" or "cap" or "open"'],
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
    const here = { kind: 'statement', filePath: FILE, line: 4, column: 10 };
    const elsewhere = { kind: 'statement', filePath: '/ws/other.fluid.js', line: 3, column: 0 };
    expect(await post(`${base}/apply-feature`, request({ faces: [here, elsewhere] })))
      .toEqual({ status: 422, body: { success: false, reason: 'the faces come from different files' } });
    expect(routes.relayed).toEqual([]);
    expect(routes.synthesized).toEqual([]);
  });

  describe('an edit', () => {
    const edit = (line: number, fields: Record<string, unknown> = {}) => ({
      feature: 'delete-face',
      edit: at(line, 0),
      ...fields,
    });

    beforeEach(() => {
      routes.reset(WRITTEN);
    });

    it('changes the mode alone without a boundary, leaving the faces as written; heal drops the chain', async () => {
      const base = await serve(fakeServer);
      const body = edit(7, { expectedStatement: `deleteFace(df.capFaces()).mode('open')`, mode: 'heal' });

      expect(await routes.previewed(base, body)).toBe('deleteFace(df.capFaces())');
      expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.deleteFace).toEqual({ mode: 'heal' });
      expect(await routes.written(base, WRITTEN)).toBe(withLine(7, 'deleteFace(df.capFaces())'));

      expect(await routes.previewed(base, edit(5, { mode: 'cap' }))).toBe(`deleteFace(b.endFaces()).mode('cap')`);
      expect(await routes.previewed(base, edit(9, { mode: 'open', faces: { kind: 'keep' } }))).toBe(`deleteFace().mode('open')`);
      expect(routes.synthesized).toEqual([]);
    });

    it('re-picks faces against the scene before the statement, which asks a boundary, beside the faces kept', async () => {
      const base = await serve(fakeServer);
      const unbounded = await post(`${base}/apply-feature`, edit(5, { faces: [kept(0), facePick(3)] }));
      expect(unbounded).toEqual({ status: 400, body: { error: 'before is required when an edit re-picks geometry' } });

      const before = { index: 3, type: 'delete-face', line: 5, column: 0 };
      expect(await routes.previewed(base, edit(5, { faces: [kept(0), facePick(3)], before }))).toBe('deleteFace(b.endFaces(), b.sideFaces(3))');
      expect(routes.synthesized.map(call => [call.feature, call.before])).toEqual([['delete-face', before]]);

      expect((await post(`${base}/apply-feature`, edit(5, { faces: [kept(0), facePick(3)], before, mode: 'open' }))).status).toBe(200);
      expect(routes.relayed[0].spec.edit.deleteFace).toEqual({
        mode: 'open',
        faces: { kind: 'picks', picks: [{ kind: 'verbatim', sourceIndex: 0 }, { kind: 'selector', part: 0 }] },
      });
    });

    it('refuses a mode outside the three, an emptied row, an edge pick and a statement the dialog cannot show', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/apply-feature`, edit(5, { mode: 'melt' })))
        .toEqual({ status: 400, body: { error: 'mode must be "heal" or "cap" or "open"' } });
      const emptied = await post(`${base}/apply-feature`, edit(5, { faces: [] }));
      expect(emptied.status).toBe(400);
      expect(emptied.body.error).toMatch(/^faces must be a non-empty list of picks/);
      expect(await post(`${base}/apply-feature`, edit(5, { faces: [{ kind: 'edge', shapeId: 'b1', index: 0 }] })))
        .toEqual({ status: 400, body: { error: 'faces takes surfaces and faces, not an edge' } });

      const reason = `the .mode() argument is not 'heal' or 'cap' or 'open' — edit it in the source`;
      expect(await post(`${base}/apply-feature`, edit(12, { mode: 'cap' }))).toEqual({ status: 422, body: { success: false, reason } });
      expect(await post(`${base}/feature/parse`, { line: 12, filePath: FILE })).toEqual({ status: 422, body: { error: reason } });
      expect(routes.relayed).toEqual([]);
    });
  });

  describe('the preview', () => {
    const ghost = (fields: Record<string, unknown>) => ({ feature: 'delete-face', faces: [facePick(2)], ...fields });

    it('hands the engine the faces in pick order and the mode, heal when absent, an empty row too', async () => {
      const base = await serve(fakeServer);
      const result = await post(`${base}/feature-ghost`, ghost({ faces: [facePick(2), { kind: 'statement', filePath: FILE, line: 4, column: 10 }], mode: 'cap' }));
      expect(result).toEqual({ status: 200, body: { success: true, solids: [{ kind: 'surface', meshes: [] }] } });
      expect(routes.received).toEqual({
        feature: 'delete-face',
        faces: [{ kind: 'face', shapeId: 'b1', index: 2 }, { kind: 'statement', filePath: FILE, line: 4 }],
        mode: 'cap',
      });

      await post(`${base}/feature-ghost`, ghost({}));
      expect(routes.received).toEqual({ feature: 'delete-face', faces: [{ kind: 'face', shapeId: 'b1', index: 2 }], mode: 'heal' });
      await post(`${base}/feature-ghost`, ghost({ faces: [], mode: 'open' }));
      expect(routes.received).toEqual({ feature: 'delete-face', faces: [], mode: 'open' });
    });

    it("names an edit's own statement, so the engine reads the bodies as they were before it", async () => {
      const base = await serve(fakeServer);
      await post(`${base}/feature-ghost`, ghost({ exclude: { filePath: FILE, line: 5 } }));
      expect(routes.received).toMatchObject({ exclude: { filePath: FILE, line: 5 } });
    });

    it('refuses an edge pick, a mode outside the three and a malformed exclude', async () => {
      const base = await serve(fakeServer);
      for (const [body, reason] of [
        [ghost({ faces: [{ kind: 'edge', shapeId: 'b1', index: 0 }] }), 'Invalid delete face picks'],
        [ghost({ faces: 'top' }), 'Invalid delete face picks'],
        [ghost({ mode: 'melt' }), 'Invalid delete face mode'],
        [ghost({ exclude: { line: 5 } }), 'Invalid exclude reference'],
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

/** The volume of the shapes, to six decimals. */
const volumeOf = (shapes: Shape[]) => round(shapes.reduce((sum, shape) => sum + ShapeProps.getProperties(shape.getShape()).volumeMm3, 0));

describe('through the real engine', () => {
  setupOC();

  /**
   * The code the scene below mirrors: a 40 × 20 × 10 block `b` (line 5)
   * and, with `filleted`, its top edges rounded by 2 (line 6).
   */
  const staged = (filleted: boolean) => [
    `import { sketch, line, extrude, fillet, select } from 'fluidcad/core'`,
    `import { edge } from 'fluidcad/filters'`,
    ``,
    `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
    `const b = extrude(10)`,
    ...(filleted ? [`fillet(2, select(edge().onPlane('xy', 10)))`] : []),
  ];

  /**
   * Builds the block — rounded with `filleted` — and, with `applied`, that
   * statement on the next line too, as the code holds it.
   */
  function stage(options: { filleted?: boolean; applied?: string; build?: (b: SceneObject) => unknown } = {}) {
    const filleted = options.filleted ?? false;
    located(sketch('xy', () => {
      line([0, 0], [40, 0]);
      line([40, 0], [40, 20]);
      line([40, 20], [0, 20]);
      line([0, 20], [0, 0]);
    }), 4, 0);
    const b = located(extrude(10), 5, 10) as unknown as SceneObject;
    const rounded = filleted ? located(fillet(2, select(edge().onPlane('xy', 10))), 6, 0) as unknown as SceneObject : null;
    const lines = staged(filleted);
    const applied = options.applied && options.build ? located(options.build(b) as SceneObject, lines.length + 1, 0) : null;
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const holder = applied ?? rounded ?? b;
    const body = holder.getShapes().find(shape => shape.isSolid()) ?? holder.getShapes()[0];
    const code = options.applied
      ? src(lines[0].replace('{ sketch', '{ deleteFace, sketch'), ...lines.slice(1), options.applied)
      : src(...lines);
    return { scene, code, body, applied };
  }

  /** The picks of the faces of `body` that `take` accepts, by their index among its faces. */
  function facePicks(body: Shape, take: (f: Face) => boolean) {
    const faces = Explorer.findFacesWrapped(body);
    const picks = faces.flatMap((f, index) => take(f) ? [{ kind: 'face', shapeId: body.id, index }] : []);
    faces.forEach(f => f.dispose());
    return picks;
  }

  /** The picks of the faces of `body` whose centre `on` accepts. */
  const facesWhere = (body: Shape, on: (centre: { x: number; y: number; z: number }) => boolean) =>
    facePicks(body, f => on(ShapeMeasure.centerOfMass(f)));

  /** The picks of the faces of `body` that are not flat: a fillet's rounds. */
  const rounds = (body: Shape) => facePicks(body, f => SurfaceClassifier.classify(f).kind !== 'plane');

  /** The fake host's half that reads the scene: synthesis, preview and sources from the engine. */
  const engineHost = (scene: Scene, code: string) => routes.engineHost(fakeServer, scene, code);

  /** The delete faces `code` builds, every object checked to build without an error. */
  function built(code: string): DeleteFace[] {
    const objects = runFluid(code).getAllSceneObjects();
    expect(objects.map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    return objects.filter((obj): obj is DeleteFace => obj instanceof DeleteFace);
  }

  /** Creates through the routes and writes the code: the statement written, previewed first, and the new code. */
  async function create(base: string, code: string, body: Record<string, unknown>): Promise<{ text: string; newCode: string }> {
    routes.relayed = [];
    const text = await routes.previewed(base, body);
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toContain(`\n${text}.name('Delete Face 1')\n`);
    return { text, newCode };
  }

  it('heals the picked rounds of a filleted block: deleteFace(select(face()…)), the plain block again', async () => {
    const { scene, code, body } = stage({ filleted: true });
    const base = await serve(engineHost(scene, code));
    const picks = rounds(body);
    expect(picks).toHaveLength(4);

    const { text, newCode } = await create(base, code, request({ faces: picks }));
    expect(text).toBe('deleteFace(select(face().cylinderCurve()))');
    expect(text).not.toContain('.mode(');
    const [df] = built(newCode);
    expect(df.getName()).toBe('Delete Face 1');
    const [solid] = df.getShapes();
    expect(solid.isSolid()).toBe(true);
    expect(Explorer.findFacesWrapped(solid)).toHaveLength(6);
    expect(volumeOf([solid])).toBe(8000);
  });

  it('opens the block along its four side faces: deleteFace(b.sideFaces()).mode(\'open\'), two sheets left', async () => {
    const { scene, code, body } = stage();
    const base = await serve(engineHost(scene, code));

    const sides = facesWhere(body, at => Math.abs(at.z - 5) < 1e-6);
    expect(sides).toHaveLength(4);
    const { text, newCode } = await create(base, code, request({ faces: sides, mode: 'open' }));
    expect(text).toBe(`deleteFace(b.sideFaces()).mode('open')`);
    const shapes = built(newCode)[0].getShapes();
    expect(shapes.map(shape => shape.isSheet())).toEqual([true, true]);
  });

  it("caps the block's top again: deleteFace(b.endFaces()).mode('cap'), the same volume, one cap", async () => {
    const { scene, code, body } = stage();
    const base = await serve(engineHost(scene, code));

    const { text, newCode } = await create(base, code, request({ faces: facesWhere(body, at => Math.abs(at.z - 10) < 1e-6), mode: 'cap' }));
    expect(text).toBe(`deleteFace(b.endFaces()).mode('cap')`);
    const [df] = built(newCode);
    expect(volumeOf(df.getShapes())).toBe(8000);
    expect(df.getState(DeleteFace.CAP_FACES_KEY)).toHaveLength(1);
  });

  it('reads an applied delete face back with its sources, then heals it, the chain gone and the faces as written', async () => {
    const applied = `deleteFace(select(face().notPlanar())).mode('open')`;
    const { scene, code, applied: df } = stage({
      filleted: true,
      applied,
      build: () => (deleteFace(select(face().notPlanar())) as unknown as DeleteFace).mode('open'),
    });
    const base = await serve(engineHost(scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(df!), type: 'delete-face', line: 7, column: 0 };

    const parsed = await post(`${base}/feature/parse`, { line: 7, filePath: FILE });
    expect(parsed.body).toEqual({
      ok: true,
      parsed: parsedDeleteFace({ mode: 'open', facesTexts: ['select(face().notPlanar())'], facesArg: 'select(face().notPlanar())' }),
      statement: applied,
    });

    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.status).toBe(200);
    expect(sources.body).toMatchObject({ ok: true, feature: 'delete-face', faces: [{ kind: 'entities' }] });
    expect(sources.body.faces).toHaveLength(1);
    expect(sources.body.faces[0].entities).toHaveLength(4);

    const edit = { feature: 'delete-face', edit: at(7, 0), expectedStatement: applied, mode: 'heal' };
    expect(await routes.previewed(base, edit)).toBe('deleteFace(select(face().notPlanar()))');
    expect((await post(`${base}/apply-feature`, edit)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toBe(code.replace(applied, 'deleteFace(select(face().notPlanar()))'));
    const [healed] = built(newCode);
    expect(Explorer.findFacesWrapped(healed.getShapes()[0])).toHaveLength(6);
  });

  describe('the preview', () => {
    const kinds = (body: { solids: { kind: string }[] }) => body.solids.map(solid => solid.kind);

    it('draws the faces to delete, then the cap or the rim by mode, and nothing for no faces', async () => {
      const { scene, code, body } = stage();
      const base = await serve(engineHost(scene, code));
      const top = facesWhere(body, at => Math.abs(at.z - 10) < 1e-6);

      const cap = await post(`${base}/feature-ghost`, { feature: 'delete-face', faces: top, mode: 'cap' });
      expect(cap.status, JSON.stringify(cap.body)).toBe(200);
      expect(kinds(cap.body)).toEqual(['remove', 'surface']);
      expect(cap.body).not.toHaveProperty('approximate');

      const open = await post(`${base}/feature-ghost`, { feature: 'delete-face', faces: top, mode: 'open' });
      expect(kinds(open.body)).toEqual(['remove', 'wire', 'wire', 'wire', 'wire']);

      const none = await post(`${base}/feature-ghost`, { feature: 'delete-face', faces: [] });
      expect(none).toEqual({ status: 200, body: { success: true, solids: [] } });
    });

    it('heals the rounds of a filleted block, drawing each face to delete', async () => {
      const { scene, code, body } = stage({ filleted: true });
      const base = await serve(engineHost(scene, code));

      const whole = await post(`${base}/feature-ghost`, { feature: 'delete-face', faces: rounds(body) });
      expect(whole.status, JSON.stringify(whole.body)).toBe(200);
      // One body per face to delete, the four rounds.
      expect(kinds(whole.body)).toEqual(['remove', 'remove', 'remove', 'remove']);
      expect(whole.body).not.toHaveProperty('approximate');
    });

    it('draws a heal the build refuses — one side of a block, its neighbours never meeting — as the face with the refusal beside it', async () => {
      const { scene, code, body } = stage();
      const base = await serve(engineHost(scene, code));

      const side = await post(`${base}/feature-ghost`, { feature: 'delete-face', faces: facesWhere(body, at => Math.abs(at.x - 40) < 1e-6) });
      expect(side.status, JSON.stringify(side.body)).toBe(200);
      expect(kinds(side.body)).toEqual(['remove']);
      expect(side.body.approximate).toBe(
        'deleteFace: the neighbouring faces cannot be extended to close the gap (the selected face, around (40, 10, 5), could not be removed).',
      );
    });

    it("reads the faces as of an edited statement's own call site, and refuses a pick the scene no longer holds", async () => {
      const applied = `deleteFace(b.endFaces()).mode('open')`;
      const { scene, code } = stage({
        applied,
        build: b => (deleteFace((b as unknown as { endFaces(): never }).endFaces()) as unknown as DeleteFace).mode('open'),
      });
      const base = await serve(engineHost(scene, code));
      const block = { kind: 'statement', filePath: FILE, line: 5, column: 10 };

      // The block picked whole, read as it was before the statement that
      // opened it: the six faces of a solid, which the build refuses to
      // take all of — the refusal beside them.
      const excluded = await post(`${base}/feature-ghost`, {
        feature: 'delete-face', faces: [block], mode: 'cap', exclude: { filePath: FILE, line: 6 },
      });
      expect(excluded.status, JSON.stringify(excluded.body)).toBe(200);
      expect(kinds(excluded.body)).toEqual(['remove', 'remove', 'remove', 'remove', 'remove', 'remove']);
      expect(excluded.body.approximate).toBe('deleteFace: that would remove all of the solid from line 5; use remove().');

      const stale = await post(`${base}/feature-ghost`, { feature: 'delete-face', faces: [facePick(0, 'gone')], mode: 'cap' });
      expect(stale).toEqual({ status: 422, body: { success: false, reason: 'Those picks are not in the rendered scene.' } });
    });
  });
});
