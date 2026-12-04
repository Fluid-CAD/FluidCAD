// The split of surfaces — `split(cut, ...targets).keep(side)` with a surface
// among its targets (the dialog's Face tab), cut at a plane, by another surface or along a curve
// lying on it — written, read back and edited by the server: the cut named
// once, in `plane` for a plane or a sketched edge and in `cut` for a surface
// or a curve (a whole object by its variable, faces or edges of one body by
// their one selector); its parse into the dialog's values and what the
// engine's sources say the cut was built as; an edit switching the cut
// between kinds and sending only what changed; the refusals; the preview
// request with the warning it answers. The transform is exercised on code
// alone; the routes on a fake server, then on a scene the real engine built.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import plane from '../../lib/core/plane.js';
import split from '../../lib/core/split.js';
import { circle, line, project } from '../../lib/core/2d/index.js';
import { edge } from '../../lib/filters/index.js';
import { Explorer } from '../../lib/oc/explorer.js';
import { ShapeMeasure } from '../../lib/oc/shape-measure.js';
import { ShapeProps } from '../../lib/oc/props.js';
import { SplitOps } from '../../lib/oc/split-ops.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import { Shape } from '../../lib/common/shape.js';
import { Split } from '../../lib/features/split.js';
import { Scene } from '../../lib/rendering/scene.js';
import {
  applyFeatureEdit,
  editableKindOf,
  FeatureCallees,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type OperandPick,
} from '../src/apply-feature-edit/index.ts';
import { decomposeChain } from '../src/apply-feature-edit/ast/chain.ts';
import { displayTypeOf, OPTION_MEMBERS } from '../src/apply-feature-edit/parse/parsed-statement.ts';
import { findEditableCallAt, getJavaScriptParser, splitLines } from '../src/code-editor/index.ts';
import { FeatureNames } from '../src/feature-names.ts';
import { SplitCutInputs } from '../src/routes/apply-feature/split-cut-inputs.ts';
import { edgeBetween, engineSays, locatedIn, post, ProfileFeatureRoutes, reach, round, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/model.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];
type SplitOptions = NonNullable<ApplyFeatureEditSpec['split']>;
type SplitEdit = NonNullable<NonNullable<ApplyFeatureEditSpec['edit']>['split']>;

const surface = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'surface', nameHint: 's', bind: true });
const curve = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'wire', nameHint: 'c', bind: true });
const body = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'extrude', nameHint: 'e', bind: true });
const target = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'feature', nameHint: 'f', bind: true });
/** `<producer>.<accessor>(<indices>)`. */
const bucket = (producer: number, accessor: string, ...indices: number[]): Part =>
  ({ producer, accessor, indices: indices.length > 0 ? indices : null, filterArgs: null });
const whole = (producer: number): OperandPick => ({ kind: 'producer', producer });
const selector = (part: number): OperandPick => ({ kind: 'selector', part });

const BOX = `line([12, -20], [16, -20]); line([16, -20], [16, 0]); line([16, 0], [12, 0]); line([12, 0], [12, -20])`;

/**
 * A 40 × 20 plate `p` lying on XY, x from -20 to 20 and y from -20 to 0
 * (line 4); a line thrown down onto it across it at x = -10, `pc` (line 6),
 * and one at x = 15 that stops inside it, `pc2` (line 8); a wall `w`
 * standing through it at x = 5 (line 10); a 4 × 20 × 5 block `b` sitting on
 * it from x = 12, its bottom edges on the plate's rims (line 12); and a rod
 * `rod` of radius 10 standing through it about the origin (line 14).
 */
const CODE = src(
  `import { sketch, line, circle, extrude, plane, project } from 'fluidcad/core'`,
  ``,
  `sketch('xz', () => { line([-20, 0], [20, 0]) })`,
  `const p = extrude(20).surface()`,
  `const sk = sketch(plane('xy', 30), () => { line([-10, -30], [-10, 30]) })`,
  `const pc = project(sk, p)`,
  `const sk2 = sketch(plane('xy', 30), () => { line([15, -30], [15, -10]) })`,
  `const pc2 = project(sk2, p)`,
  `sketch(plane('xy', -5), () => { line([5, -30], [5, 10]) })`,
  `const w = extrude(10).surface()`,
  `sketch('xy', () => { ${BOX} })`,
  `const b = extrude(5)`,
  `sketch(plane('xy', -5), () => { circle([0, 0], 20) })`,
  `const rod = extrude(10).new()`,
);

/** The import line once the split is written into {@link CODE}. */
const IMPORTS = `import { split, sketch, line, circle, extrude, plane, project } from 'fluidcad/core'`;

/** A create spec over {@link CODE}: the plate split, by the wall unless `split` says otherwise. */
function createSpec(split: Partial<SplitOptions>, producers: Producer[] = [surface(10, 10), target(4, 10)], parts: Part[] = []): ApplyFeatureEditSpec {
  return {
    feature: 'split',
    filePath: FILE,
    split: { cut: whole(0), keep: 'both', targets: [{ producer: 1 }], ...split },
    producers,
    parts,
    imports: [],
  };
}

/** The statement the create spec writes into {@link CODE}, its imports and name checked. */
async function writes(spec: ApplyFeatureEditSpec): Promise<string> {
  const result = await applyFeatureEdit(CODE, spec);
  expect(result.error).toBeUndefined();
  expect(result.newCode.startsWith(`${IMPORTS}\n`)).toBe(true);
  return result.newCode.split('\n').at(-2)!;
}

describe('writing a split of a surface', () => {
  it('writes split(w, p) for a surface cut by its variable, a surface target bound as a feature', async () => {
    const result = await applyFeatureEdit(CODE, createSpec({}));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(src(IMPORTS, ...CODE.split('\n').slice(1, -1), `split(w, p).name('Split 1')`));
  });

  it('writes a curve cut by its variable, and the side kept', async () => {
    expect(await writes(createSpec({ keep: 'front' }, [curve(6, 11), target(4, 10)])))
      .toBe(`split(pc, p).keep('front').name('Split 1')`);
  });

  it('writes faces or edges of one body by their selector', async () => {
    expect(await writes(createSpec({ cut: selector(0) }, [body(14, 12), target(4, 10)], [bucket(0, 'sideFaces')])))
      .toBe(`split(rod.sideFaces(), p).name('Split 1')`);
    expect(await writes(createSpec({ cut: selector(0), keep: 'back' }, [body(12, 10), target(4, 10)], [bucket(0, 'startEdges', 3)])))
      .toBe(`split(b.startEdges(3), p).keep('back').name('Split 1')`);
  });

  it('writes a select(…) cut in place: a root argument runs before the split', async () => {
    const global: Part = { producer: null, accessor: '', indices: null, filterArgs: 'face().cylinder()' };
    const spec = createSpec({ cut: selector(0), targets: [{ producer: 0 }] }, [target(4, 10)], [global]);
    const result = await applyFeatureEdit(CODE, { ...spec, imports: ['select', 'face'] });
    expect(result.error).toBeUndefined();
    expect(result.newCode.split('\n').slice(-3, -1)).toEqual([`const rod = extrude(10).new()`, `split(select(face().cylinder()), p).name('Split 1')`]);
  });

  it('refuses a cut named twice, a cut that is no surface or curve, a part no pick writes and an unbound cut', async () => {
    const refusals: ApplyFeatureEditSpec[] = [
      createSpec({ plane: { kind: 'standard', plane: 'yz' } }),
      createSpec({}, [target(10, 10), target(4, 10)]),
      createSpec({}, [surface(10, 10), target(4, 10)], [bucket(1, 'sideFaces')]),
      createSpec({}, [{ ...surface(10, 10), bind: false }, target(4, 10)]),
      createSpec({ cut: selector(1) }, [body(14, 12), target(4, 10)], [bucket(0, 'sideFaces')]),
      createSpec({ cut: undefined }),
    ];
    for (const spec of refusals) {
      const result = await applyFeatureEdit(CODE, spec);
      expect(result.error, JSON.stringify([spec.split, spec.producers, spec.parts])).toBe('malformed split edit spec');
      expect(result.newCode).toBe(CODE);
    }
  });
});

/**
 * {@link CODE} with three splits of the plate: at a plane keeping the back
 * (line 15), by the wall (16), along the curve keeping the front (17) —
 * written in the deprecated `{ keep }` form, which an edit rewrites as the
 * `.keep()` chain.
 */
const WRITTEN = src(
  IMPORTS,
  ...CODE.split('\n').slice(1, -1),
  `split('yz', p).keep('back').name('Split 1')`,
  `split(w, p).name('Split 2')`,
  `split(pc, { keep: 'front' }, p).name('Split 3')`,
);

const withLine = (line: number, text: string) => WRITTEN.split('\n').map((own, i) => i === line - 1 ? text : own).join('\n');

/** An edit of the split statement on `line` of {@link WRITTEN}. */
function editSpec(line: number, split: SplitEdit, producers: Producer[] = [], parts: Part[] = []): ApplyFeatureEditSpec {
  return { feature: 'split', filePath: FILE, producers, parts, imports: [], edit: { line, column: 0, split } };
}

describe('reading a split of a surface back', () => {
  it('reads each cut as written — a plane, a surface, a curve — with its keep and its targets', async () => {
    const parsedAt = async (line: number) => (await parseFeatureStatement(WRITTEN, line) as { parsed: unknown }).parsed;
    const ref = [{ line: 4, column: 10 }];
    expect(await parsedAt(15)).toEqual({ feature: 'split', planeText: `'yz'`, keep: 'back', targetTexts: ['p'], targetRefs: ref });
    expect(await parsedAt(16)).toEqual({ feature: 'split', planeText: 'w', keep: 'both', targetTexts: ['p'], targetRefs: ref });
    expect(await parsedAt(17)).toEqual({ feature: 'split', planeText: 'pc', keep: 'front', targetTexts: ['p'], targetRefs: ref });
  });
});

describe('editing a split of a surface', () => {
  async function edited(spec: ApplyFeatureEditSpec): Promise<string> {
    const result = await applyFeatureEdit(WRITTEN, spec);
    expect(result.error).toBeUndefined();
    return result.newCode;
  }

  it('switches a plane cut to a surface, the keep and the targets left out kept as written', async () => {
    expect(await edited(editSpec(15, { cut: whole(0) }, [surface(10, 10)])))
      .toBe(withLine(15, `split(w, p).keep('back').name('Split 1')`));
  });

  it('switches a surface cut to a plane, and to a curve with the side kept', async () => {
    expect(await edited(editSpec(16, { plane: { kind: 'standard', plane: 'xz' } })))
      .toBe(withLine(16, `split('xz', p).name('Split 2')`));
    expect(await edited(editSpec(16, { cut: whole(0), keep: 'front' }, [curve(6, 11)])))
      .toBe(withLine(16, `split(pc, p).keep('front').name('Split 2')`));
  });

  it('re-picks the cut as faces of a body, by their selector', async () => {
    expect(await edited(editSpec(17, { cut: selector(0) }, [body(14, 12)], [bucket(0, 'sideFaces')])))
      .toBe(withLine(17, `split(rod.sideFaces(), p).keep('front').name('Split 3')`));
  });

  it('changes the targets alone, the cut and the keep as written', async () => {
    expect(await edited(editSpec(17, { targets: [{ kind: 'verbatim', sourceIndex: 0 }, { kind: 'feature', producer: 0 }] }, [target(10, 10)])))
      .toBe(withLine(17, `split(pc, p, w).keep('front').name('Split 3')`));
  });

  it('refuses a cut named twice, a cut that is no surface or curve and a part no pick writes', async () => {
    const refusals: [ApplyFeatureEditSpec, string][] = [
      [editSpec(16, { plane: { kind: 'standard', plane: 'yz' }, cut: whole(0) }, [surface(10, 10)]),
        'malformed split edit spec: the cut is named as a plane and as a surface or curve'],
      [editSpec(16, { cut: whole(0) }, [target(10, 10)]), 'malformed split edit spec: bad cut'],
      [editSpec(16, { cut: whole(0) }, [surface(10, 10)], [bucket(0, 'sideFaces')]),
        'malformed split edit spec: a selector part belongs to no input'],
    ];
    for (const [spec, error] of refusals) {
      const result = await applyFeatureEdit(WRITTEN, spec);
      expect(result.error, JSON.stringify(spec.edit)).toBe(error);
      expect(result.newCode).toBe(WRITTEN);
    }
  });
});

describe('the split among the tools', () => {
  it('is the split kind, edits the .keep() chain and is named Split n', async () => {
    const tree = (await getJavaScriptParser()).parse(WRITTEN);
    const call = findEditableCallAt(tree, splitLines(WRITTEN), 16)!;
    expect(editableKindOf(decomposeChain(call)!, call)).toBe('split');
    expect([...OPTION_MEMBERS.split]).toEqual(['keep']);
    expect(displayTypeOf('split', 'split')).toBe('Split');
    expect(FeatureNames.chainFor(tree, 'split', undefined, 'split')).toBe(`.name('Split 4')`);
  });

  it('binds as a repeat target and as a surface, never as a curve or a solid with bucket accessors', async () => {
    const tree = (await getJavaScriptParser()).parse(WRITTEN);
    const call = findEditableCallAt(tree, splitLines(WRITTEN), 16)!;
    const callees = FeatureCallees.BUILT_IN;
    for (const featureType of ['feature', 'surface']) {
      expect(callees.binds({ featureType, line: 16 }, call), featureType).toBe(true);
    }
    expect(callees.binds({ featureType: 'wire', line: 16 }, call)).toBe(false);
    expect(callees.produces('extrude', 'split')).toBe(false);
  });

  it('reads a cut row as a curve of edges, a surface of faces, and a statement as what the scene says it left', () => {
    const answers = new Map<number, { curve: boolean; surface: boolean }>([
      [6, { curve: true, surface: false }],
      [10, { curve: false, surface: true }],
      [12, { curve: true, surface: true }],
    ]);
    const callees = FeatureCallees.BUILT_IN.over({ at: site => answers.get(site.line) ?? null });
    const statement = (line: number) => [{ kind: 'statement' as const, filePath: FILE, line, column: 0 }];
    expect(SplitCutInputs.kindOf([{ kind: 'edge', shapeId: 'b', index: 0 }], callees)).toBe('curve');
    expect(SplitCutInputs.kindOf([{ kind: 'face', shapeId: 'b', index: 0 }], callees)).toBe('surface');
    expect([6, 10, 12, 20].map(line => SplitCutInputs.kindOf(statement(line), callees))).toEqual(['curve', 'surface', 'surface', 'surface']);
    expect(SplitCutInputs.kindOf(statement(6), FeatureCallees.BUILT_IN)).toBe('surface');
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake server.

const routes = new ProfileFeatureRoutes(FILE);

/**
 * The fake engine host: picks synthesize one part per body they lie on —
 * `rod.sideFaces(<i>…)` for faces, `b.startEdges(<i>…)` for edges — the
 * body's statement by its shape id (`rod` line 14, `b` line 12).
 */
const fakeServer = routes.fakeHost(picks => {
  const bodies = [...new Set(picks.map(pick => pick.shapeId))];
  return {
    producers: bodies.map(id => id === 'rod' ? body(14, 12) : body(12, 10)),
    parts: bodies.map((id, i) => bucket(i, picks[0].sub.type === 'face' ? 'sideFaces' : 'startEdges',
      ...picks.filter(pick => pick.shapeId === id).map(pick => pick.sub.index))),
  };
});

const serve = (host: unknown) => routes.serve(host);

const statement = (line: number, column: number) => ({ kind: 'statement', filePath: FILE, line, column });
const edgePick = (index: number, shapeId = 'b') => ({ kind: 'edge', shapeId, index });
const facePick = (index: number, shapeId = 'rod') => ({ kind: 'face', shapeId, index });
const at = (line: number, column: number) => ({ filePath: FILE, line, column });

/** A create request over {@link CODE}: the plate — the Face tab's target, by its statement — cut by `cut`. */
const request = (cut: unknown[], fields: Record<string, unknown> = {}) => ({
  feature: 'split', filePath: FILE, mode: 'face', targets: [statement(4, 10)], cut, ...fields,
});

beforeEach(() => {
  routes.reset(CODE);
});

afterAll(async () => {
  await routes.close();
});

describe('the routes', () => {
  it('writes a whole surface by its variable without synthesis, the cut row bound as a surface', async () => {
    const base = await serve(fakeServer);

    const preview = await post(`${base}/apply-feature`, { ...request([statement(10, 10)]), preview: true });
    expect(preview).toEqual({ status: 200, body: { success: true, preview: 'split(w, p)' } });
    expect(routes.relayed).toEqual([]);

    expect((await post(`${base}/apply-feature`, request([statement(10, 10)], { keep: 'back' }))).status).toBe(200);
    const spec = routes.relayed[0].spec;
    expect(spec.split).toEqual({ cut: { kind: 'producer', producer: 0 }, keep: 'back', targets: [{ kind: 'producer', producer: 1 }] });
    expect(spec.producers).toEqual([surface(10, 10), surface(4, 10)]);
    expect(routes.synthesized).toEqual([]);
    expect(await routes.written(base, CODE)).toContain(`\nsplit(w, p).keep('back').name('Split 1')\n`);
  });

  it('synthesizes the faces or the edges picked together under the split kind, into the one selector the cut is', async () => {
    const base = await serve(fakeServer);
    expect(await routes.previewed(base, request([facePick(2), facePick(3)]))).toBe('split(rod.sideFaces(2, 3), p)');
    expect(await routes.previewed(base, request([edgePick(1)], { keep: 'front' }))).toBe(`split(b.startEdges(1), p).keep('front')`);
    expect(routes.synthesized.map(call => [call.feature, call.picks.length])).toEqual([['split', 2], ['split', 1]]);
  });

  it('refuses picks that come to more than one object: faces of two bodies', async () => {
    const base = await serve(fakeServer);
    expect(await post(`${base}/apply-feature`, request([facePick(0, 'rod'), facePick(1, 'b')])))
      .toEqual({ status: 422, body: { success: false, reason: SplitCutInputs.NOT_ONE } });
    expect(routes.relayed).toEqual([]);
  });

  it('refuses a cut named twice, malformed picks and a cut from another file before anything is synthesized', async () => {
    const base = await serve(fakeServer);
    const refused = async (body: Record<string, unknown>) => (await post(`${base}/apply-feature`, body)).body.error;
    expect(await refused(request([statement(10, 10)], { plane: { kind: 'standard', plane: 'yz' } })))
      .toBe('a split names its cut once: plane for a plane or a sketched edge, or cut for a surface or a curve');
    expect(await refused(request([]))).toMatch(/^cut must be a non-empty list of picks/);
    expect(await refused(request([statement(10, 10), statement(6, 11)])))
      .toBe('cut holds one surface or curve whole, or faces or edges of one body — not several objects');
    expect(await refused(request([statement(10, 10), facePick(0)])))
      .toBe('cut holds one surface or curve whole, or faces or edges of one body — not several objects');
    expect(await refused(request([facePick(0), edgePick(1)]))).toBe('cut takes curves and edges, not a face');
    expect(await refused(request([{ kind: 'vertex', shapeId: 'b', index: 0 }]))).toBe('cut takes surfaces and faces, not a vertex');
    expect(await refused(request([{ kind: 'sketch-entity', sketch: at(5, 11), entity: at(5, 43) }])))
      .toBe('cut takes a surface or a curve, or faces or edges — a sketched edge is the plane {kind: "sketchEdge"}');
    expect(await refused(request([{ ...statement(10, 10), filePath: '/ws/other.fluid.js' }])))
      .toBe('the split cut and the statement live in different files');
    expect(await refused({ feature: 'split', filePath: FILE, targets: [at(4, 10)] })).toContain('plane must be');
    expect(routes.relayed).toEqual([]);
    expect(routes.synthesized).toEqual([]);
  });

  describe('an edit', () => {
    const edit = (line: number, fields: Record<string, unknown> = {}) => ({ feature: 'split', edit: at(line, 0), ...fields });

    beforeEach(() => {
      routes.reset(WRITTEN);
    });

    it('switches the cut to a surface, sending only what changed: the keep and the targets stay as written', async () => {
      const base = await serve(fakeServer);
      const body = edit(15, { cut: [statement(10, 10)] });
      expect(await routes.previewed(base, body)).toBe(`split(w, p).keep('back')`);
      expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.split).toEqual({ plane: { kind: 'keep' }, cut: { kind: 'producer', producer: 0 } });
      expect(await routes.written(base, WRITTEN)).toBe(withLine(15, `split(w, p).keep('back').name('Split 1')`));
    });

    it('switches a surface cut to a plane, and the keep alone', async () => {
      const base = await serve(fakeServer);
      expect(await routes.previewed(base, edit(16, { plane: { kind: 'standard', plane: 'yz' } }))).toBe(`split('yz', p)`);
      expect(await routes.previewed(base, edit(16, { keep: 'front' }))).toBe(`split(w, p).keep('front')`);
      // The deprecated object is rewritten as the chain, whatever the edit changed.
      expect(await routes.previewed(base, edit(17, { plane: { kind: 'keep' }, targets: [] }))).toBe(`split(pc).keep('front')`);
    });

    it('re-picks faces against the scene before the statement, which asks a boundary', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/apply-feature`, edit(16, { cut: [facePick(0)] })))
        .toEqual({ status: 400, body: { error: 'before is required when an edit re-picks geometry' } });

      const before = { index: 15, type: 'split', line: 16, column: 0 };
      expect(await routes.previewed(base, edit(16, { cut: [facePick(0)], before }))).toBe('split(rod.sideFaces(0), p)');
      expect(routes.synthesized.map(call => [call.feature, call.before])).toEqual([['split', before]]);
      expect(await post(`${base}/apply-feature`, edit(16, { cut: [facePick(0, 'rod'), facePick(1, 'b')], before })))
        .toEqual({ status: 422, body: { success: false, reason: SplitCutInputs.NOT_ONE } });
    });

    it('refuses a cut named twice and a cut from another file', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/apply-feature`, edit(16, { cut: [statement(6, 11)], plane: { kind: 'standard', plane: 'yz' } })))
        .toEqual({ status: 400, body: { error: 'a split names its cut once: plane for a plane or a sketched edge, or cut for a surface or a curve' } });
      expect(await post(`${base}/apply-feature`, edit(16, { cut: [{ ...statement(6, 11), filePath: '/ws/other.fluid.js' }] })))
        .toEqual({ status: 400, body: { error: 'the split cut and the statement live in different files' } });
      expect(routes.relayed).toEqual([]);
    });
  });

  describe('the preview', () => {
    const plate = { kind: 'statement', filePath: FILE, line: 4 };
    const ghost = (fields: Record<string, unknown>) => ({ feature: 'split', keep: 'both', mode: 'face', targets: [plate], ...fields });

    it('hands the engine the cut row in place of a plane, read as the build reads its cut', async () => {
      const base = await serve(fakeServer);
      const cut = [{ kind: 'statement', filePath: FILE, line: 10 }];
      expect((await post(`${base}/feature-ghost`, ghost({ cut, exclude: { filePath: FILE, line: 16 } }))).status).toBe(200);
      expect(routes.received).toEqual({
        feature: 'split', keep: 'both', targets: [plate], cut, exclude: { filePath: FILE, line: 16 },
      });

      await post(`${base}/feature-ghost`, ghost({ cut: [edgePick(1), edgePick(2)], keep: 'front' }));
      expect(routes.received).toMatchObject({ keep: 'front', cut: [edgePick(1), edgePick(2)] });
      expect(routes.received).not.toHaveProperty('plane');
    });

    it('refuses a cut named twice, faces with edges, an empty or malformed row', async () => {
      const base = await serve(fakeServer);
      for (const fields of [
        { cut: [facePick(0)], plane: { kind: 'standard', plane: 'yz' } },
        { cut: [facePick(0), edgePick(1)] },
        { cut: [] },
        { cut: [{ kind: 'statement', filePath: FILE }] },
        { cut: [{ kind: 'vertex', shapeId: 'b', index: 0 }] },
      ]) {
        const result = await post(`${base}/feature-ghost`, ghost(fields));
        expect(result.status, JSON.stringify(fields)).toBe(400);
        expect(result.body.success).toBe(false);
      }
      expect(routes.received).toBeUndefined();
    });
  });
});

// ---------------------------------------------------------------------------
// Through the real engine.

const located = locatedIn(FILE);

/** The area of the shapes, to four decimals. */
const areaOf = (shapes: Shape[]) => round(+shapes.reduce((sum, shape) => sum + ShapeProps.surfaceArea(shape.getShape()), 0).toFixed(4));

describe('through the real engine', () => {
  setupOC();

  /**
   * Builds {@link CODE} — with `applied`, the split it makes on line 15 too,
   * from the objects the lines before built.
   */
  function stage(applied?: (built: Record<'p' | 'pc' | 'w' | 'b' | 'rod', any>) => unknown) {
    located(sketch('xz', () => {
      line([-20, 0], [20, 0]);
    }), 3, 0);
    const p = located((extrude(20) as any).surface(), 4, 10);
    const sk = located(sketch(plane('xy', 30), () => {
      line([-10, -30], [-10, 30]);
    }), 5, 11);
    const pc = located(project(sk as any, p), 6, 11);
    const sk2 = located(sketch(plane('xy', 30), () => {
      line([15, -30], [15, -10]);
    }), 7, 12);
    located(project(sk2 as any, p), 8, 12);
    located(sketch(plane('xy', -5), () => {
      line([5, -30], [5, 10]);
    }), 9, 0);
    const w = located((extrude(10) as any).surface(), 10, 10);
    located(sketch('xy', () => {
      line([12, -20], [16, -20]);
      line([16, -20], [16, 0]);
      line([16, 0], [12, 0]);
      line([12, 0], [12, -20]);
    }), 11, 0);
    const b = located(extrude(5), 12, 10);
    located(sketch(plane('xy', -5), () => {
      circle([0, 0], 20);
    }), 13, 0);
    const rod = located((extrude(10) as any).new(), 14, 12);
    const sp = applied ? located(applied({ p, pc, w, b, rod }) as SceneObject, 15, 0) : null;
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const box = (b as unknown as SceneObject).getShapes()[0];
    const rodSolid = (rod as unknown as SceneObject).getShapes()[0];
    return {
      scene, sp,
      /** The block's bottom edge across the plate at x = 12. */
      boxEdge: { kind: 'edge', shapeId: box.id, index: edgeBetween(box, [12, -20, 0], [12, 0, 0]) },
      /** The rod's round wall. */
      rodWall: {
        kind: 'face', shapeId: rodSolid.id,
        index: Explorer.findFacesWrapped(rodSolid).findIndex(face => Math.abs(ShapeMeasure.centerOfMass(face).z) < 1e-6),
      },
    };
  }

  /** The fake host's half that reads the scene: synthesis, preview and sources from the engine. */
  const engineHost = (scene: Scene, code: string) => routes.engineHost(fakeServer, scene, code);

  /** The scene `code` builds and its splits, every object checked to build without an error. */
  function built(code: string): { scene: Scene; splits: Split[] } {
    const scene = runFluid(code);
    const objects = scene.getAllSceneObjects();
    expect(objects.map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    return { scene, splits: objects.filter((obj): obj is Split => obj instanceof Split) };
  }

  /** Creates through the routes and writes the code: the statement written, previewed first, the split it builds and its pieces, every one a surface. */
  async function create(base: string, body: Record<string, unknown>) {
    routes.relayed = [];
    const text = await routes.previewed(base, body);
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const newCode = await routes.written(base, CODE);
    expect(newCode, newCode).toContain(`\n${text}.name('Split 1')\n`);
    const { splits } = built(newCode);
    expect(splits).toHaveLength(1);
    const pieces = splits[0].getShapes();
    expect(pieces.every(shape => shape.isSheet())).toBe(true);
    return { text, split: splits[0], pieces };
  }

  /** Each piece's reach along X and its area, in the split's order. */
  const piecesOf = (pieces: Shape[]) => pieces.map(piece => ({ x: reach([piece], 'X'), area: areaOf([piece]) }));

  it('cuts a surface target at a plane into two surfaces', async () => {
    const { scene } = stage();
    const base = await serve(engineHost(scene, CODE));

    const { text, split: sp, pieces } = await create(base, { feature: 'split', filePath: FILE, mode: 'face', targets: [statement(4, 10)], plane: { kind: 'standard', plane: 'yz' } });
    expect(text).toBe(`split('yz', p)`);
    expect(sp.getCutKind()).toBe('plane');
    expect(piecesOf(pieces)).toEqual([{ x: [0, 20], area: 400 }, { x: [-20, 0], area: 400 }]);
  });

  it('cuts it by a surface named by its variable, which stays', async () => {
    const { scene } = stage();
    const base = await serve(engineHost(scene, CODE));

    const { text, split: sp, pieces } = await create(base, request([statement(10, 10)]));
    expect(text).toBe('split(w, p)');
    expect(sp.getCutKind()).toBe('surface');
    expect(piecesOf(pieces).sort((a, b) => a.x[0] - b.x[0])).toEqual([{ x: [-20, 5], area: 500 }, { x: [5, 20], area: 300 }]);
    const wall = (sp.cut as SceneObject).getShapes();
    expect(wall.map(shape => shape.isSheet())).toEqual([true]);
  });

  it('trims it along a curve projected onto it, keeping the front: to the right of the curve', async () => {
    const { scene } = stage();
    const base = await serve(engineHost(scene, CODE));

    const { text, split: sp, pieces } = await create(base, request([statement(6, 11)], { keep: 'front' }));
    expect(text).toBe(`split(pc, p).keep('front')`);
    expect(sp.getCutKind()).toBe('curve');
    expect(piecesOf(pieces)).toEqual([{ x: [-10, 20], area: 600 }]);
  });

  it('cuts it by the faces of a solid picked in the viewport, written as their selector in place', async () => {
    const { scene, rodWall } = stage();
    const base = await serve(engineHost(scene, CODE));

    const { text, split: sp, pieces } = await create(base, request([rodWall]));
    expect(text).toBe('split(rod.sideFaces(), p)');
    expect(sp.getCutKind()).toBe('surface');
    expect(pieces.map(piece => areaOf([piece])).sort((a, b) => a - b)).toEqual([round(+(50 * Math.PI).toFixed(4)), round(+(800 - 50 * Math.PI).toFixed(4))]);
  });

  it('trims it along an edge of a solid lying on it, picked in the viewport', async () => {
    const { scene, boxEdge } = stage();
    const base = await serve(engineHost(scene, CODE));

    const { text, split: sp, pieces } = await create(base, request([boxEdge]));
    expect(text).toBe(`split(b.startEdges(edge().nearest('x')), p)`);
    expect(sp.getCutKind()).toBe('curve');
    expect(piecesOf(pieces).sort((a, b) => a.x[0] - b.x[0])).toEqual([{ x: [-20, 12], area: 640 }, { x: [12, 20], area: 160 }]);
  });

  it('warns on the row and in the preview when the cut divides none of the surfaces', async () => {
    const { scene } = stage();
    const base = await serve(engineHost(scene, CODE));

    const ghost = await post(`${base}/feature-ghost`, {
      feature: 'split', keep: 'both', mode: 'face', targets: [{ kind: 'statement', filePath: FILE, line: 4 }], cut: [{ kind: 'statement', filePath: FILE, line: 8 }],
    });
    expect(ghost.status).toBe(200);
    expect(ghost.body.warnings).toEqual([Split.NOT_DIVIDED]);

    routes.relayed = [];
    const body = request([statement(8, 12)]);
    expect(await routes.previewed(base, body)).toBe('split(pc2, p)');
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const { scene: after, splits } = built(await routes.written(base, CODE));
    expect(splits[0].getShapes()).toEqual([]);
    // The row carries the warning, where the timeline reads it.
    expect(after.getRenderedObject(splits[0])!.object.warnings).toEqual([Split.NOT_DIVIDED]);
  });

  it('refuses in the preview a surface given a solid, in the build\'s words', async () => {
    const { scene } = stage();
    const base = await serve(engineHost(scene, CODE));

    const result = await post(`${base}/feature-ghost`, {
      feature: 'split', keep: 'both', targets: [{ filePath: FILE, line: 12 }], cut: [{ kind: 'statement', filePath: FILE, line: 10 }],
    });
    expect(result).toEqual({ status: 422, body: { success: false, reason: engineSays(() => { throw SplitOps.solidRefusal('surface'); }), surface: true } });
    expect(result.body.reason).toBe('split: a surface cuts surfaces, not solids.');
  });

  describe('an applied split', () => {
    /** The split on line 15 built and its code, the parse and the sources the edit dialog opens on. */
    async function opened(statement: string, applied: Parameters<typeof stage>[0]) {
      const staged = stage(applied);
      const code = src(...CODE.split('\n').slice(0, -1), `${statement}.name('Split 1')`).replace('{ sketch', '{ split, sketch');
      const base = await serve(engineHost(staged.scene, code));
      const before = { index: staged.scene.getTimelineObjects().indexOf(staged.sp!), type: 'split', line: 15, column: 0 };
      const parsed = (await post(`${base}/feature/parse`, { line: 15, filePath: FILE })).body;
      const sources = (await post(`${base}/feature/sources`, { before })).body;
      return { ...staged, code, base, before, parsed, sources };
    }

    /** Edits the split on line 15 of `code` through the routes and writes it: the statement written, previewed first, and what it builds. */
    async function editAndBuild(base: string, code: string, fields: Record<string, unknown>) {
      routes.relayed = [];
      const body = { feature: 'split', edit: at(15, 0), ...fields };
      const text = await routes.previewed(base, body);
      expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
      const newCode = await routes.written(base, code);
      expect(newCode).toContain(`\n${text}.name('Split 1')\n`);
      return { text, pieces: built(newCode).splits[0].getShapes() };
    }

    it('opens a plane cut as written, a plane, and switches it to a surface and to a curve keeping one side', async () => {
      const { code, base, parsed, sources } = await opened(`split('yz', p)`, ({ p }) => split('yz', p));
      expect(parsed.parsed).toEqual({ feature: 'split', planeText: `'yz'`, keep: 'both', targetTexts: ['p'], targetRefs: [{ line: 4, column: 10 }] });
      expect(sources).toMatchObject({
        ok: true, feature: 'split', mode: 'face', keep: 'both', plane: { kind: 'opaque' }, cutKind: 'plane', targets: [{ kind: 'sketch', filePath: FILE, line: 4 }],
      });

      const bySurface = await editAndBuild(base, code, { cut: [statement(10, 10)] });
      expect(bySurface.text).toBe('split(w, p)');
      expect(bySurface.pieces).toHaveLength(2);

      const byCurve = await editAndBuild(base, code, { cut: [statement(6, 11)], keep: 'back' });
      expect(byCurve.text).toBe(`split(pc, p).keep('back')`);
      expect(piecesOf(byCurve.pieces)).toEqual([{ x: [-20, -10], area: 200 }]);
    });

    it('opens a surface cut by its statement written with the deprecated { keep }, and switches it to a plane, the keep rewritten as the chain', async () => {
      const { code, base, parsed, sources } = await opened(`split(w, { keep: 'back' }, p)`, ({ p, w }) => split(w, { keep: 'back' }, p));
      expect(parsed.parsed).toMatchObject({ planeText: 'w', keep: 'back' });
      expect(sources).toMatchObject({ mode: 'face', keep: 'back', plane: { kind: 'sketch', filePath: FILE, line: 10 }, cutKind: 'surface' });

      const byPlane = await editAndBuild(base, code, { plane: { kind: 'standard', plane: 'yz' } });
      expect(byPlane.text).toBe(`split('yz', p).keep('back')`);
      expect(piecesOf(byPlane.pieces)).toEqual([{ x: [-20, 0], area: 400 }]);
    });

    it('opens a curve cut by its statement, a curve, and re-picks it as faces of a solid against the scene before it', async () => {
      const { code, base, before, parsed, sources, rodWall } = await opened(`split(pc, p).keep('front')`, ({ p, pc }) => split(pc, p).keep('front'));
      expect(parsed.parsed).toMatchObject({ planeText: 'pc', keep: 'front' });
      expect(sources).toMatchObject({ mode: 'face', keep: 'front', plane: { kind: 'sketch', filePath: FILE, line: 6 }, cutKind: 'curve' });

      const byFaces = await editAndBuild(base, code, { cut: [rodWall], keep: 'both', before });
      expect(byFaces.text).toBe('split(rod.sideFaces(), p)');
      expect(byFaces.pieces).toHaveLength(2);
    });

    it('opens a cut by picked faces as the entities they name, a surface', async () => {
      const { sources } = await opened('split(rod.sideFaces(), p)', ({ p, rod }) => split(rod.sideFaces(), p));
      expect(sources).toMatchObject({ cutKind: 'surface', plane: { kind: 'entities' } });
    });

    it('opens a cut by a picked edge as the entity it names, a curve', async () => {
      const { sources } = await opened(`split(b.startEdges(edge().nearest('x')), p)`, ({ p, b }) => split(b.startEdges(edge().nearest('x')), p));
      expect(sources).toMatchObject({ cutKind: 'curve', plane: { kind: 'entities' } });
    });
  });
});
