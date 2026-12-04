// The sweep in surface mode — `sweep(path, …).surface()` — written, read
// back and edited by the server: the statement from a sketch, a curve
// picked whole, picked edges, entities of a sketch and several of these,
// along a wire statement and along picked edges, with its extend chains;
// what a surface refuses, in the engine's words; its parse; an edit from a
// solid to a surface and back; the statements no dialog shows; and the
// preview request. The transform is exercised on code alone; the routes on
// a fake host, then on a scene the real engine built.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import sweep from '../../lib/core/sweep.js';
import curve from '../../lib/core/curve.js';
import { circle, line } from '../../lib/core/2d/index.js';
import type { SceneObject } from '../../lib/common/scene-object.js';
import type { Scene } from '../../lib/rendering/scene.js';
import { ExtrudeBase } from '../../lib/features/extrude-base.js';
import { Sweep } from '../../lib/features/sweep.js';
import { SweepSurface } from '../../lib/features/sweep-surface.js';
import { SurfaceMode } from '../../lib/features/surface-mode.js';
import { UnfillableProfile } from '../../lib/features/unfillable-profile.js';
import {
  applyFeatureEdit,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type FeatureStatementEditTarget,
  type OperandPick,
} from '../src/apply-feature-edit/index.ts';
import { CurveProfile } from '../src/routes/apply-feature/curve-profile.ts';
import { SurfaceRequests } from '../src/routes/apply-feature/validate/surface.ts';
import {
  buildErrors,
  buildSays as buildSaysOf,
  builtSurfaces as builtSurfacesOf,
  edgeBetween,
  engineSays,
  locatedIn,
  post,
  ProfileFeatureRoutes,
  reach,
  runFluid,
  said,
} from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/model.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];
type SweepOptions = NonNullable<ApplyFeatureEditSpec['sweep']>;
type SweepEdit = NonNullable<FeatureStatementEditTarget['sweep']>;

const solid = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'extrude', nameHint: 'e', bind: true });
/** A sketch or a curve picked whole as a profile, as the routes send one: hint `c`. */
const wire = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'wire', nameHint: 'c', bind: true });
/** A wire statement as the path, as the routes send one: hint `p`. */
const pathProducer = (line: number, column = 10): Producer =>
  ({ line, column, featureType: 'wire', nameHint: 'p', bind: true });
const sketchProducer = (line: number, bind: boolean): Producer =>
  ({ line, column: 0, featureType: 'sketch', nameHint: 's', bind });
/** `<producer>.<accessor>(<indices>)`. */
const bucket = (producer: number, accessor: string, ...indices: number[]): Part =>
  ({ producer, accessor, indices: indices.length > 0 ? indices : null, filterArgs: null });
const whole = (producer: number): OperandPick => ({ kind: 'producer', producer });
const selector = (part: number): OperandPick => ({ kind: 'selector', part });

/**
 * A cylinder `e` (line 4), a sketch `s` (line 5), a bridge `br` (line 6), a
 * path `p` (line 7), a bridge no variable names (line 8) and an open sketch,
 * the last one drawn (line 9).
 */
const CODE = src(
  `import { sketch, circle, line, extrude, bridge, plane, sweep } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { circle([0, 0], 20) })`,
  `const e = extrude(20)`,
  `const s = sketch(plane('xz', 30), () => { line([5, 5], [15, 15]) })`,
  `const br = bridge(e.endEdges(0).end(), s.start())`,
  `const p = sketch('yz', () => { line([0, 0], [0, 50]) })`,
  `bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')`,
  `sketch('xy', () => { line([10, 0], [20, 10]); line([20, 10], [30, 0]) })`,
);

/** The options of a surface sweep along the path statement, as a dialog sends them. */
const SURFACE: SweepOptions = {
  op: 'new', surface: true, thin: null, profile: 'implicit', path: { kind: 'sketch', producer: 0 },
};

/** A create spec over {@link CODE}: along `p`, the last sketch consumed implicitly unless the producers say otherwise. */
function createSpec(
  options: Partial<SweepOptions> = {},
  producers: Producer[] = [pathProducer(7), sketchProducer(9, false)],
  parts: Part[] = [],
): ApplyFeatureEditSpec {
  return { feature: 'sweep', filePath: FILE, sweep: { ...SURFACE, ...options }, producers, parts, imports: [] };
}

/** The statement a create spec appends to {@link CODE}, its name chain left off. */
async function created(spec: ApplyFeatureEditSpec): Promise<string> {
  const result = await applyFeatureEdit(CODE, spec);
  expect(result.error).toBeUndefined();
  const lines = result.newCode.trimEnd().split('\n');
  const last = lines[lines.length - 1];
  expect(last.endsWith(`.name('Sweep 1')`), last).toBe(true);
  return last.slice(0, -`.name('Sweep 1')`.length);
}

describe('writing a surface sweep', () => {
  it('writes sweep(…).surface() from the last sketch, named as any sweep', async () => {
    expect(await created(createSpec())).toBe(`sweep(p).surface()`);
  });

  it('writes a sketch bound by its variable after the path', async () => {
    expect(await created(createSpec({ profile: { producer: 1 } }, [pathProducer(7), sketchProducer(5, true)]))).toBe(`sweep(p, s).surface()`);
  });

  it('writes a curve picked whole by its variable, where the engine reads it as the profile', async () => {
    expect(await created(createSpec({ profile: 'curves', profilePicks: [whole(1)] }, [pathProducer(7), wire(6, 11)]))).toBe(`sweep(p, br).surface()`);
  });

  it('gives a curve no variable names its const', async () => {
    const result = await applyFeatureEdit(CODE, createSpec({ profile: 'curves', profilePicks: [whole(1)] }, [pathProducer(7), wire(8, 0)]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst c = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')\n`);
    expect(result.newCode).toContain(`\nsweep(p, c).surface().name('Sweep 1')\n`);
  });

  it('writes picked edges by their selector after the path', async () => {
    const edges = createSpec({ profile: 'curves', profilePicks: [selector(0)] }, [pathProducer(7), solid(4, 10)], [bucket(1, 'endEdges', 0)]);
    expect(await created(edges)).toBe(`sweep(p, e.endEdges(0)).surface()`);
  });

  it('writes several picks one argument each, in pick order', async () => {
    const several = createSpec(
      { profile: 'curves', profilePicks: [whole(1), whole(2), selector(0)] },
      [pathProducer(7), wire(5, 10), wire(6, 11), solid(4, 10)],
      [bucket(3, 'endEdges', 0)],
    );
    expect(await created(several)).toBe(`sweep(p, s, br, e.endEdges(0)).surface()`);
  });

  it('writes the extend chains before .surface(), a number or an expression', async () => {
    expect(await created(createSpec({ extendEnd: 5 }))).toBe(`sweep(p).extend('end', 5).surface()`);
    expect(await created(createSpec({ extendStart: 3, extendEnd: 'lead * 2' })))
      .toBe(`sweep(p).extend('start', 3).extend('end', lead * 2).surface()`);
    expect(await created(createSpec({ extendStart: null, extendEnd: null }))).toBe(`sweep(p).surface()`);
  });

  it('writes a picked path as the first selector part, picked edges of the profile a later one', async () => {
    const pickedPath = createSpec({ path: { kind: 'selector' } }, [solid(4, 10), sketchProducer(9, false)], [bucket(0, 'sideEdges', 1)]);
    expect(await created(pickedPath)).toBe(`sweep(e.sideEdges(1)).surface()`);
    const both = createSpec(
      { path: { kind: 'selector' }, profile: 'curves', profilePicks: [selector(1)], extendEnd: 5 },
      [solid(4, 10)],
      [bucket(0, 'sideEdges', 1), bucket(0, 'endEdges', 0)],
    );
    expect(await created(both)).toBe(`sweep(e.sideEdges(1), e.endEdges(0)).extend('end', 5).surface()`);
  });

  it('never writes thin walls, regions or an operation beside .surface()', async () => {
    expect(await created(createSpec({ op: 'remove', thin: [2, 1], regions: ['r1'] }))).toBe(`sweep(p).surface()`);
    expect(await created(createSpec({ op: 'add', thin: [1], extendEnd: 5 }))).toBe(`sweep(p).extend('end', 5).surface()`);
  });

  it('writes a solid as it did before the flag, absent or false', async () => {
    const { surface: _surface, ...solidOptions } = SURFACE;
    const asSolid = (options: Partial<SweepOptions>): ApplyFeatureEditSpec =>
      ({ ...createSpec(), sweep: { ...solidOptions, op: 'add', ...options } as SweepOptions });
    expect(await created(asSolid({ thin: [2] }))).toBe(`sweep(p).thin(2)`);
    expect(await created(asSolid({ surface: false, op: 'new', regions: ['r1'], extendEnd: 5 })))
      .toBe(`sweep(p).region('r1').extend('end', 5).new()`);
    expect(await created(asSolid({ op: 'remove' }))).toBe(`sweep(p).remove()`);
  });

  it('refuses a spec no dialog sends: a scope for a surface, curves for a solid, a pick that is no curve, edges standing for the path', async () => {
    const malformed = 'malformed sweep edit spec';
    const curvesOf = (pick: OperandPick): Partial<SweepOptions> => ({ profile: 'curves', profilePicks: [pick] });
    const refusals: [ApplyFeatureEditSpec, string][] = [
      [createSpec({ scope: [2] }, [pathProducer(7), sketchProducer(9, false), solid(4, 10)]), `${malformed}: a surface is a body of its own and takes no scope`],
      [createSpec({ surface: false, ...curvesOf(whole(1)) }, [pathProducer(7), wire(6, 11)]), `${malformed}: curves are the profile of a surface only`],
      [createSpec(curvesOf(whole(1)), [pathProducer(7), solid(4, 10)]),
        `${malformed}: the profile takes curves and edges: a pick references a statement that is neither`],
      [createSpec(curvesOf(selector(0)), [pathProducer(7), solid(4, 10)], [bucket(1, 'endFaces')]),
        `${malformed}: the profile takes curves and edges, not a face`],
      [createSpec({ profile: 'curves' }, [pathProducer(7), wire(6, 11)]), `${malformed}: the profile must be a list of picks`],
      [createSpec({ path: { kind: 'selector' }, ...curvesOf(selector(0)) }, [solid(4, 10)], [bucket(0, 'endEdges', 0)]), malformed],
      [createSpec(curvesOf(selector(0)), [pathProducer(7), solid(4, 10)], [bucket(1, 'endEdges', 0), bucket(1, 'sideEdges', 1)]), malformed],
      [createSpec({ path: { kind: 'selector' } }, [solid(4, 10), sketchProducer(9, false)], [bucket(0, 'sideEdges', 1), bucket(0, 'endEdges', 0)]), malformed],
      [createSpec({ surface: 1 as never }), malformed],
      [createSpec({ extendEnd: -1 }), malformed],
      [createSpec({}, [solid(4, 10), sketchProducer(9, false)]), malformed],
      [createSpec({ profile: { producer: 1 } }, [pathProducer(7), wire(6, 11)]), malformed],
    ];
    for (const [spec, error] of refusals) {
      const result = await applyFeatureEdit(CODE, spec);
      expect(result, JSON.stringify(spec.sweep)).toEqual({ newCode: CODE, error });
    }
  });
});

// ---------------------------------------------------------------------------
// Reading it back.

/**
 * {@link CODE} with the surface sweeps a dialog writes on lines 10 and up:
 * the ones the dialog shows, then the ones it leaves to the source.
 */
const WRITTEN = src(
  ...CODE.trimEnd().split('\n'),
  `sweep(p).surface().name('Sweep 1')`,                                              // 10
  `const skin = sweep(p, br).extend('start', 3).extend('end', lead).surface().name('Skin').color('red')`, // 11
  `sweep(e.sideEdges(1), e.endEdges()).surface()`,                                   // 12
  `sweep(p, select(edge().onPlane('xy', 20))).new().surface()`,                      // 13
  `sweep(p, s).surface().extend('end', 5)`,                                          // 14
  `sweep(p).surface(true)`,                                                          // 15
  `sweep(p).thin(1).surface()`,                                                      // 16
  `sweep(p).region('r1').surface()`,                                                 // 17
  `sweep(p).surface().remove()`,                                                     // 18
  `sweep(p).surface().scope(e)`,                                                     // 19
  `sweep(p).surface().add()`,                                                        // 20
  `sweep(p).add().surface()`,                                                        // 21
  `sweep(p).surface().surface()`,                                                    // 22
  `sweep(p).surface().draft(2)`,                                                     // 23
  `sweep(p).surface().endOffset(1)`,                                                 // 24
);

describe('reading a surface sweep back', () => {
  /** The reading of a plain sweep along `p`, which every case below differs from by a few fields. */
  const plain = {
    feature: 'sweep', thin: null, extendStart: null, extendEnd: null, pathText: 'p', profileText: null,
    scopeTexts: [], scopeRefs: [], regions: [],
  };

  it('reads sweep(…).surface() as a surface, a body of its own, up to the chain', async () => {
    expect(await parseFeatureStatement(WRITTEN, 10)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true },
      statement: `sweep(p).surface()`,
    });
  });

  it('reads the path, the extend chains and the profile a surface is given as written: a curve, edges, a selection', async () => {
    expect(await parseFeatureStatement(WRITTEN, 11)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true, extendStart: 3, extendEnd: 'lead', profileText: 'br' },
      statement: `sweep(p, br).extend('start', 3).extend('end', lead).surface()`,
    });
    expect(await parseFeatureStatement(WRITTEN, 12)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true, pathText: 'e.sideEdges(1)', profileText: 'e.endEdges()' },
      statement: `sweep(e.sideEdges(1), e.endEdges()).surface()`,
    });
    expect(await parseFeatureStatement(WRITTEN, 13)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true, profileText: `select(edge().onPlane('xy', 20))` },
      statement: `sweep(p, select(edge().onPlane('xy', 20))).new().surface()`,
    });
  });

  it('reads several profiles of a surface one by one, entities of a sketch among them, and leaves a solid given several to the source', async () => {
    const several = src(
      ...CODE.trimEnd().split('\n'),
      `sweep(p, s, br, e.endEdges()).extend('end', 5).surface()`,
      `sweep(p, s.geometries.l1, s.geometries.sp1).surface()`,
      `sweep(p, s.geometries.l1).surface()`,
      `sweep(p, s, br)`,
    );
    expect(await parseFeatureStatement(several, 10)).toMatchObject({
      ok: true,
      parsed: { surface: true, pathText: 'p', extendEnd: 5, profileText: 's, br, e.endEdges()', profileTexts: ['s', 'br', 'e.endEdges()'] },
      statement: `sweep(p, s, br, e.endEdges()).extend('end', 5).surface()`,
    });
    expect(await parseFeatureStatement(several, 11)).toMatchObject({
      ok: true,
      parsed: { profileText: 's.geometries.l1, s.geometries.sp1', profileTexts: ['s.geometries.l1', 's.geometries.sp1'] },
    });
    const one = await parseFeatureStatement(several, 12);
    expect(one).toMatchObject({ ok: true, parsed: { surface: true, profileText: 's.geometries.l1' } });
    expect(one.ok && 'profileTexts' in one.parsed).toBe(false);
    expect(await parseFeatureStatement(several, 13)).toEqual({ ok: false, reason: 'the sweep has more arguments than the dialog understands' });
  });

  it('reads .surface() wherever it stands among the chains a dialog edits', async () => {
    expect(await parseFeatureStatement(WRITTEN, 14)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true, extendEnd: 5, profileText: 's' },
      statement: `sweep(p, s).surface().extend('end', 5)`,
    });
  });

  it('carries no surface field on a solid, so its reading is what it was', async () => {
    const code = src(...CODE.trimEnd().split('\n'), `sweep(p, s).extend('end', 5).thin(2).remove()`, `sweep(p, s).endOffset(1)`);
    const parsed = await parseFeatureStatement(code, 10);
    expect(parsed).toEqual({
      ok: true,
      parsed: { ...plain, op: 'remove', extendEnd: 5, thin: [2], profileText: 's' },
      statement: `sweep(p, s).extend('end', 5).thin(2).remove()`,
    });
    expect(parsed.ok && 'surface' in parsed.parsed).toBe(false);
    // A call the dialog does not edit trails a solid's statement as it always did.
    expect(await parseFeatureStatement(code, 11)).toMatchObject({ ok: true, parsed: { op: 'add', profileText: 's' }, statement: 'sweep(p, s)' });
  });

  it('leaves to the source a statement that chains .surface() beside what a surface refuses, with the reasons an extrude gives', async () => {
    const reasons: [number, string][] = [
      [15, 'the .surface() chain takes no arguments — edit the statement in the source'],
      [16, 'a surface sweep() cannot chain .thin() — edit it in the source'],
      [17, 'a surface sweep() cannot chain .region() — edit it in the source'],
      [18, 'a surface sweep() cannot chain .remove() — edit it in the source'],
      [19, 'a surface sweep() cannot chain .scope() — edit it in the source'],
      [20, 'a surface sweep() cannot chain .add() — edit it in the source'],
      [21, 'a .surface() chain follows other calls the dialog cannot edit — edit the statement in the source instead'],
      [22, 'the statement chains .surface() twice'],
      [23, 'a surface sweep() cannot chain .draft() — edit it in the source'],
      [24, 'a surface sweep() cannot chain .endOffset() — edit it in the source'],
    ];
    for (const [line, reason] of reasons) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({ ok: false, reason });
    }
  });

  it('refuses an edit of such a statement with the same reason, and writes nothing', async () => {
    const spec: ApplyFeatureEditSpec = {
      feature: 'sweep', filePath: FILE, producers: [], parts: [], imports: [],
      edit: { line: 16, column: 0, sweep: { op: 'new', surface: true, thin: null } },
    };
    const result = await applyFeatureEdit(WRITTEN, spec);
    expect(result).toEqual({ newCode: WRITTEN, error: 'a surface sweep() cannot chain .thin() — edit it in the source' });
  });
});

// ---------------------------------------------------------------------------
// Editing it.

/** The options of a solid sweep that adds, as a dialog sends them. */
const SOLID: SweepEdit = { op: 'add', thin: null };

/** An edit of the sweep statement on `line` of `code`. */
function editSpec(line: number, sweepEdit: SweepEdit, producers: Producer[] = [], parts: Part[] = []): ApplyFeatureEditSpec {
  return { feature: 'sweep', filePath: FILE, producers, parts, imports: [], edit: { line, column: 0, sweep: sweepEdit } };
}

/** {@link CODE} with `statement` on line 10; answers that statement after `spec` is applied. */
async function edited(statement: string, sweepEdit: SweepEdit, producers: Producer[] = [], parts: Part[] = []): Promise<string> {
  const code = `${CODE}${statement}\n`;
  const result = await applyFeatureEdit(code, editSpec(10, sweepEdit, producers, parts));
  expect(result.error).toBeUndefined();
  const lines = result.newCode.split('\n');
  expect(lines.slice(1, 3)).toEqual(code.split('\n').slice(1, 3));
  return lines.find(text => text.includes('sweep(') && !text.startsWith('import'))!;
}

describe('editing between a solid and a surface', () => {
  const toSurface: SweepEdit = { ...SOLID, op: 'new', surface: true };

  it('turns a solid into a surface: thin, regions, the operation and the scope go, the rest stays', async () => {
    const statement = `const rail = sweep(p, s).region('r1').extend('end', 5).thin(2).remove().scope(e).name('Rail').color('red') // the rail`;
    expect(await edited(statement, { ...toSurface, extendEnd: 5 }))
      .toBe(`const rail = sweep(p, s).extend('end', 5).surface().name('Rail').color('red') // the rail`);
  });

  it('drops them whatever the edit still holds: the statement written is a surface\'s', async () => {
    const statement = `const rail = sweep(p, s).thin(2).new().scope(e).name('Rail')`;
    const loaded: SweepEdit = { ...toSurface, op: 'remove', thin: [2], regions: ['r1'] };
    expect(await edited(statement, loaded)).toBe(`const rail = sweep(p, s).surface().name('Rail')`);
  });

  it('turns a surface back into a solid: .surface() goes and the solid options sent are written', async () => {
    const statement = `const rail = sweep(p, s).extend('start', 3).surface().name('Rail').color('red') // the rail`;
    expect(await edited(statement, { ...SOLID, extendStart: 3, thin: [1, 2] }))
      .toBe(`const rail = sweep(p, s).extend('start', 3).thin(1, 2).name('Rail').color('red') // the rail`);
    expect(await edited(statement, { ...SOLID, op: 'new', surface: false }))
      .toBe(`const rail = sweep(p, s).new().name('Rail').color('red') // the rail`);
    expect(await edited(statement, { ...SOLID, op: 'remove' }))
      .toBe(`const rail = sweep(p, s).remove().name('Rail').color('red') // the rail`);
  });

  it('changes the extend amounts and keeps the path and the profile arguments as written, whatever they are', async () => {
    expect(await edited(`sweep(p, e.endEdges( 0 )).surface().name('Sweep 1')`, { ...toSurface, extendStart: 2 }))
      .toBe(`sweep(p, e.endEdges( 0 )).extend('start', 2).surface().name('Sweep 1')`);
    expect(await edited(`sweep(e.sideEdges( 1 ), select(edge().onPlane('xy', 20))).extend('end', 5).surface()`, toSurface))
      .toBe(`sweep(e.sideEdges( 1 ), select(edge().onPlane('xy', 20))).surface()`);
    expect(await edited(`sweep(p, s, br).surface()`, { ...toSurface, extendStart: 'lead', extendEnd: 4 }))
      .toBe(`sweep(p, s, br).extend('start', lead).extend('end', 4).surface()`);
    expect(await edited(`sweep(p).surface().extend('end', 5)`, { ...toSurface, extendEnd: 6 })).toBe(`sweep(p).extend('end', 6).surface()`);
  });

  it('writes nothing new for an edit that leaves a surface as it is', async () => {
    const statement = `sweep(p, br).extend('end', 5).surface().name('Skin')`;
    expect(await edited(statement, { ...toSurface, extendEnd: 5 })).toBe(statement);
  });

  it('re-sources the profile from a sketch to a curve, to picked edges, and back to a sketch; and the path beside picked edges', async () => {
    const curves = (...picks: SweepEditPick[]): SweepEdit => ({ ...toSurface, profile: { kind: 'curves', picks } });

    expect(await edited(`sweep(p, s).surface()`, curves(whole(0)), [wire(6, 11)])).toBe(`sweep(p, br).surface()`);
    expect(await edited(`sweep(p).surface()`, curves(whole(0)), [wire(6, 11)])).toBe(`sweep(p, br).surface()`);
    expect(await edited(`sweep(p, br).surface()`, curves(selector(0)), [solid(4, 10)], [bucket(0, 'endEdges', 0)]))
      .toBe(`sweep(p, e.endEdges(0)).surface()`);
    expect(await edited(`sweep(p, e.endEdges(0)).surface()`, { ...toSurface, profile: { kind: 'sketch', producer: 0 } }, [sketchProducer(5, true)]))
      .toBe(`sweep(p, s).surface()`);
    // A re-picked path is the first part, the re-picked edges the next.
    expect(await edited(
      `sweep(p, br).surface()`,
      { ...curves(selector(1)), path: { kind: 'selector' } },
      [solid(4, 10)],
      [bucket(0, 'sideEdges', 1), bucket(0, 'endEdges', 0)],
    )).toBe(`sweep(e.sideEdges(1), e.endEdges(0)).surface()`);
    // A path statement takes no part: the edges are the first.
    expect(await edited(
      `sweep(e.sideEdges(1), br).surface()`,
      { ...curves(selector(0)), path: { kind: 'sketch', producer: 1 } },
      [solid(4, 10), pathProducer(7)],
      [bucket(0, 'endEdges', 0)],
    )).toBe(`sweep(p, e.endEdges(0)).surface()`);
  });

  it('re-sources the profile to several picks and keeps arguments of the statement among them, as written', async () => {
    const picks: SweepEditPick[] = [{ kind: 'verbatim', sourceIndex: 1 }, whole(0), selector(0), { kind: 'verbatim', sourceIndex: 0 }];
    expect(await edited(
      `sweep(p, s, e.startEdges( 0 )).surface()`,
      { ...toSurface, profile: { kind: 'curves', picks } },
      [wire(6, 11), solid(4, 10)],
      [bucket(1, 'endEdges', 0)],
    )).toBe(`sweep(p, e.startEdges( 0 ), br, e.endEdges(0), s).surface()`);
  });

  it('binds a re-picked curve no variable names', async () => {
    const code = `${CODE}sweep(p, s).surface()\n`;
    const spec = editSpec(10, { ...toSurface, profile: { kind: 'curves', picks: [whole(0)] } }, [wire(8, 0)]);
    const result = await applyFeatureEdit(code, spec);

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst c = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')\n`);
    expect(result.newCode).toContain(`\nsweep(p, c).surface()\n`);
  });

  it('refuses an edit no dialog sends: a scope for a surface, curves for a solid, a pick that is no curve, edges standing for the path', async () => {
    const malformed = 'malformed sweep edit spec';
    const code = `${CODE}sweep(p, s)\n`;
    const refusals: [SweepEdit, { producers: Producer[]; parts: Part[] }, string][] = [
      [{ ...toSurface, scope: [{ kind: 'verbatim', sourceIndex: 0 }] }, { producers: [], parts: [] },
        `${malformed}: a surface is a body of its own and takes no scope`],
      [{ ...SOLID, profile: { kind: 'curves', picks: [whole(0)] } }, { producers: [wire(6, 11)], parts: [] },
        `${malformed}: curves are the profile of a surface only`],
      [{ ...toSurface, profile: { kind: 'curves', picks: [selector(0)] } }, { producers: [solid(4, 10)], parts: [bucket(0, 'endFaces')] },
        `${malformed}: the profile takes curves and edges, not a face`],
      [{ ...toSurface, profile: { kind: 'curves', picks: [whole(0)] } }, { producers: [solid(4, 10)], parts: [] },
        `${malformed}: the profile takes curves and edges: a pick references a statement that is neither`],
      [{ ...toSurface, profile: { kind: 'curves', picks: [{ kind: 'verbatim', sourceIndex: 1 }] } }, { producers: [], parts: [] },
        `${malformed}: the profile keeps an argument the statement does not have`],
      [{ ...toSurface, path: { kind: 'selector' }, profile: { kind: 'curves', picks: [selector(0)] } },
        { producers: [solid(4, 10)], parts: [bucket(0, 'endEdges', 0)] }, `${malformed}: a selector path is exactly one part`],
      [{ ...toSurface, profile: { kind: 'curves', picks: [whole(0)] } }, { producers: [wire(6, 11), solid(4, 10)], parts: [bucket(1, 'endEdges')] },
        `${malformed}: selector parts without a re-sourced path`],
      [{ ...toSurface, surface: 1 as never }, { producers: [], parts: [] }, malformed],
      [{ ...toSurface, extendEnd: 0 }, { producers: [], parts: [] }, malformed],
    ];
    for (const [sweepEdit, { producers, parts }, error] of refusals) {
      const result = await applyFeatureEdit(code, editSpec(10, sweepEdit, producers, parts));
      expect(result, JSON.stringify(sweepEdit)).toEqual({ newCode: code, error });
    }
  });
});

/** One pick of an edited profile: a curve operand's, or an argument of the statement kept as written. */
type SweepEditPick = OperandPick | { kind: 'verbatim'; sourceIndex: number };

// ---------------------------------------------------------------------------
// The words of a refusal: the engine's, which the routes say unchanged.

/** The engine's refusal of one chained call beside `.surface()` on a sweep. */
const refusedCall = (call: 'thin' | 'region' | 'add' | 'remove' | 'scope'): string =>
  engineSays(() => SurfaceMode.refuseSolidCalls(new Set([call]), 'sweep'));

const NO_FACE_REFUSAL = 'sweep: the source has no face to sweep.';
const SAME_STATEMENT = 'the profile and path must be different sketches';

describe("the engine's words for what a surface sweep refuses", () => {
  it('are the texts the routes answer with', () => {
    expect(refusedCall('thin')).toBe('sweep: .thin() does not apply to a surface.');
    expect(refusedCall('region')).toBe('sweep: .region() does not apply to a surface.');
    expect(refusedCall('add')).toBe('sweep: a surface is always a separate body; remove .add().');
    expect(refusedCall('remove')).toBe('sweep: a surface is always a separate body; remove .remove().');
    expect(refusedCall('scope')).toBe('sweep: a surface is always a separate body; remove .scope().');
    expect(said(UnfillableProfile.noFace(SweepSurface.NAME, false))).toBe(NO_FACE_REFUSAL);
    expect(engineSays(() => SweepSurface.refuseSolidValues({ thin: true, region: true }))).toBe(refusedCall('thin'));
  });

  it('are read by the helper every profile feature asks, by its name and what the request holds', () => {
    const request = (options: Partial<Parameters<typeof SurfaceRequests.kindRefusal>[1]>) => SurfaceRequests.kindRefusal(
      'sweep',
      { surface: true, curvesProfile: false, op: 'new', thin: null, ...options },
      () => UnfillableProfile.noFace('sweep', false),
    );
    expect(request({})).toBeNull();
    expect(request({ curvesProfile: true })).toBeNull();
    expect(request({ thin: [1] })).toBe(refusedCall('thin'));
    expect(request({ op: 'add', scope: 1, regions: 2 })).toBe(refusedCall('region'));
    expect(request({ op: 'remove', scope: 1 })).toBe(refusedCall('remove'));
    expect(request({ surface: false, curvesProfile: true })).toBe(NO_FACE_REFUSAL);
    expect(request({ surface: false, op: 'add', thin: [1], scope: 1 })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The routes over a fake host.

const routes = new ProfileFeatureRoutes(FILE);

/**
 * A fake of the engine's pick synthesis, as it merges: the picks of one call
 * become one selector of the cylinder on line 4 — a picked path
 * `e.sideEdges(i)`, picked profile edges `e.endEdges(i, j)`.
 */
const fakeServer = routes.fakeHost((picks, feature) => {
  const indices = picks.map(pick => pick.sub.index);
  const accessor = feature === 'sweep' ? 'sideEdges' : 'endEdges';
  return { producers: [solid(4, 10)], parts: [bucket(0, accessor, ...indices)], args: `e.${accessor}(${indices.join(', ')})` };
});

const serve = (host: unknown) => routes.serve(host);
const written = (base: string, code: string) => routes.written(base, code);
const previewed = (base: string, body: Record<string, unknown>) => routes.previewed(base, body);

const at = (line: number, column = 0, filePath = FILE) => ({ filePath, line, column });
const statement = (line: number, column: number) => ({ kind: 'statement', ...at(line, column) });
const edgePick = (index: number, shapeId = 'body') => ({ kind: 'edge', shapeId, index });
const entityPick = (sketchLine: number, line: number, column = 0) => ({ kind: 'sketch-entity', sketch: at(sketchLine, column), entity: at(line, 2) });
const pathEdges = (indices: number[], shapeId = 'body') =>
  ({ kind: 'edges', entities: indices.map(index => ({ shapeId, sub: { type: 'edge', index } })) });
const sketchAt = (line: number, mode: 'active' | 'bound') => ({ mode, ...at(line) });
const curves = (...picks: unknown[]) => ({ mode: 'curves', picks });
const target = (line: number) => at(line);
/** The path statement `p` of {@link CODE}. */
const P = { kind: 'sketch', ...at(7, 10) };

/** A create request for a surface along `p` from the last sketch, as the dialog sends it. */
const SURFACE_REQUEST = { feature: 'sweep', op: 'new', surface: true, thin: null as null, path: P, profile: sketchAt(9, 'active') };

beforeEach(() => {
  routes.reset(CODE);
});

afterEach(async () => {
  await routes.close();
});

describe('the routes', () => {
  it('writes a surface from the active sketch and from a bound one, without synthesis', async () => {
    const base = await serve(fakeServer);

    expect(await previewed(base, SURFACE_REQUEST)).toBe(`sweep(p).surface()`);
    expect(await previewed(base, { ...SURFACE_REQUEST, profile: sketchAt(5, 'bound') })).toBe(`sweep(p, s).surface()`);
    expect(await previewed(base, { ...SURFACE_REQUEST, extendStart: 3, extendEnd: 'lead' }))
      .toBe(`sweep(p).extend('start', 3).extend('end', lead).surface()`);

    expect((await post(`${base}/apply-feature`, SURFACE_REQUEST)).status).toBe(200);
    expect(routes.relayed[0].spec.sweep).toMatchObject({
      op: 'new', surface: true, profile: 'implicit', path: { kind: 'sketch', producer: 0 }, scope: [],
    });
    expect(routes.relayed[0].spec.producers).toEqual([pathProducer(7), sketchProducer(9, false)]);
    expect(await written(base, CODE)).toBe(`${CODE}sweep(p).surface().name('Sweep 1')\n`);
    expect(routes.synthesized).toEqual([]);
  });

  it('writes a curve picked whole by its variable after the path, with its extend chains', async () => {
    const base = await serve(fakeServer);
    const request = { ...SURFACE_REQUEST, profile: curves(statement(6, 11)) };

    expect(await previewed(base, request)).toBe(`sweep(p, br).surface()`);
    expect(await previewed(base, { ...request, extendEnd: 5 })).toBe(`sweep(p, br).extend('end', 5).surface()`);

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'sweep',
      sweep: { surface: true, profile: 'curves', profilePicks: [{ kind: 'producer', producer: 1 }], path: { kind: 'sketch', producer: 0 } },
      producers: [pathProducer(7), wire(6, 11)],
      parts: [],
    });
    expect('regionPicks' in routes.relayed[0].spec.sweep).toBe(false);
    expect(await written(base, CODE)).toBe(`${CODE}sweep(p, br).surface().name('Sweep 1')\n`);
    expect(routes.synthesized).toEqual([]);
  });

  it('gives a curve no variable names its const, and takes a sketch picked the same way', async () => {
    const base = await serve(fakeServer);

    const unnamed = { ...SURFACE_REQUEST, profile: curves(statement(8, 0)) };
    expect(await previewed(base, unnamed)).toBe(`sweep(p, c).surface()`);
    expect((await post(`${base}/apply-feature`, unnamed)).status).toBe(200);
    const newCode = await written(base, CODE);
    expect(newCode).toContain(`\nconst c = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')\n`);
    expect(newCode).toContain(`\nsweep(p, c).surface().name('Sweep 1')\n`);

    expect(await previewed(base, { ...SURFACE_REQUEST, profile: curves(statement(5, 10)) })).toBe(`sweep(p, s).surface()`);
  });

  it('synthesizes picked edges together into the one argument after the path', async () => {
    const base = await serve(fakeServer);
    const request = { ...SURFACE_REQUEST, profile: curves(edgePick(1), edgePick(3)) };

    expect(await previewed(base, request)).toBe(`sweep(p, e.endEdges(1, 3)).surface()`);
    expect(routes.synthesized.map(call => [call.picks.map(pick => pick.sub), call.feature])).toEqual([
      [[{ type: 'edge', index: 1 }, { type: 'edge', index: 3 }], 'curve'],
    ]);

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      sweep: { surface: true, profile: 'curves', profilePicks: [{ kind: 'selector', part: 0 }] },
      producers: [pathProducer(7), solid(4, 10)],
      parts: [bucket(1, 'endEdges', 1, 3)],
    });
    expect(await written(base, CODE)).toBe(`${CODE}sweep(p, e.endEdges(1, 3)).surface().name('Sweep 1')\n`);
  });

  it('takes a picked path beside every profile: synthesized first, with its tangent chains, and answered as args', async () => {
    const base = await serve(fakeServer);
    const seed = { shapeId: 'body', sub: { type: 'edge', index: 2 } };
    const chains = [{ seed, members: [seed] }];

    const active = await post(`${base}/apply-feature`, { ...SURFACE_REQUEST, path: { ...pathEdges([2]), chains }, preview: true });
    expect(active).toEqual({ status: 200, body: { success: true, preview: `sweep(e.sideEdges(2)).surface()`, args: 'e.sideEdges(2)' } });
    expect(routes.synthesized.map(call => [call.feature, call.chains])).toEqual([['sweep', chains]]);

    const picked = { ...SURFACE_REQUEST, path: pathEdges([2]), profile: curves(edgePick(1)), extendEnd: 5 };
    expect(await previewed(base, picked)).toBe(`sweep(e.sideEdges(2), e.endEdges(1)).extend('end', 5).surface()`);
    routes.synthesized = [];
    expect((await post(`${base}/apply-feature`, picked)).status).toBe(200);
    expect(routes.synthesized.map(call => call.feature)).toEqual(['sweep', 'curve']);
    expect(routes.relayed[0].spec).toMatchObject({
      sweep: { surface: true, path: { kind: 'selector' }, profile: 'curves', profilePicks: [{ kind: 'selector', part: 1 }] },
      producers: [solid(4, 10)],
      parts: [bucket(0, 'sideEdges', 2), bucket(0, 'endEdges', 1)],
    });
    expect(await written(base, CODE)).toBe(`${CODE}sweep(e.sideEdges(2), e.endEdges(1)).extend('end', 5).surface().name('Sweep 1')\n`);

    expect(await previewed(base, { ...SURFACE_REQUEST, path: pathEdges([2]), profile: curves(statement(6, 11)) }))
      .toBe(`sweep(e.sideEdges(2), br).surface()`);
  });

  it('writes several picks one argument each, in pick order: a curve and a sketch, a curve and edges, edges two selectors name', async () => {
    const base = await serve(fakeServer);
    const two = { ...SURFACE_REQUEST, profile: curves(statement(6, 11), statement(5, 10)) };
    expect(await previewed(base, two)).toBe(`sweep(p, br, s).surface()`);
    expect(await previewed(base, { ...SURFACE_REQUEST, profile: curves(statement(6, 11), edgePick(1), statement(5, 10), edgePick(3)) }))
      .toBe(`sweep(p, br, e.endEdges(1, 3), s).surface()`);

    expect((await post(`${base}/apply-feature`, two)).status).toBe(200);
    expect(routes.relayed[0].spec.sweep).toMatchObject({
      surface: true, profile: 'curves', profilePicks: [{ kind: 'producer', producer: 1 }, { kind: 'producer', producer: 2 }],
    });
    expect(await written(base, CODE)).toBe(`${CODE}sweep(p, br, s).surface().name('Sweep 1')\n`);
    await routes.close();

    // Edges of two buckets come back from the engine as two selectors.
    const twoBuckets = {
      ...fakeServer,
      synthesizeApplyFeature: () => ({
        ok: true,
        spec: { filePath: FILE, producers: [solid(4, 10)], parts: [bucket(0, 'endEdges', 0), bucket(0, 'sideEdges', 1)], imports: [] },
      }),
    };
    const other = await serve(twoBuckets);
    expect(await previewed(other, { ...SURFACE_REQUEST, profile: curves(edgePick(0), edgePick(5)) }))
      .toBe(`sweep(p, e.endEdges(0), e.sideEdges(1)).surface()`);
    // The same two selectors standing for the path are one argument too many.
    expect(await post(`${other}/apply-feature`, { ...SURFACE_REQUEST, path: pathEdges([0, 5]) })).toEqual({
      status: 422,
      body: { success: false, reason: 'the picked edges must form a single selection — use "Select with tangents" or pick edges of one feature' },
    });
  });

  it("passes on the engine's refusal of a pick, a scene that is not rendered, and picks of another file", async () => {
    const refusing = { ...fakeServer, synthesizeApplyFeature: () => ({ ok: false, reason: 'curve takes edges — pick edges only', pick: { shapeId: 'body' } }) };
    const base = await serve(refusing);
    expect(await post(`${base}/apply-feature`, { ...SURFACE_REQUEST, profile: curves(edgePick(1)) }))
      .toEqual({ status: 422, body: { success: false, reason: 'curve takes edges — pick edges only', pick: { shapeId: 'body' } } });
    await routes.close();

    const unrendered = await serve({ ...fakeServer, synthesizeApplyFeature: (): null => null });
    expect(await post(`${unrendered}/apply-feature`, { ...SURFACE_REQUEST, path: pathEdges([1]) }))
      .toEqual({ status: 404, body: { success: false, reason: 'No rendered scene' } });
    await routes.close();

    const elsewhere = await serve({
      ...fakeServer,
      synthesizeApplyFeature: () => ({ ok: true, spec: { filePath: '/ws/other.fluid.js', producers: [solid(4, 10)], parts: [bucket(0, 'endEdges', 0)], imports: [] } }),
    });
    expect(await post(`${elsewhere}/apply-feature`, { ...SURFACE_REQUEST, path: pathEdges([1]) }))
      .toEqual({ status: 422, body: { success: false, reason: 'the path edges and the profile sketch come from different files' } });
    expect(await post(`${elsewhere}/apply-feature`, { ...SURFACE_REQUEST, path: pathEdges([1]), profile: curves(statement(6, 11)) }))
      .toEqual({ status: 422, body: { success: false, reason: 'the path edges and the profile come from different files' } });
    expect(await post(`${elsewhere}/apply-feature`, { ...SURFACE_REQUEST, profile: curves(edgePick(1)) }))
      .toEqual({ status: 422, body: { success: false, reason: CurveProfile.CROSS_FILE } });
  });

  it("refuses a surface together with what a surface cannot carry, in the engine's words, before anything is written", async () => {
    const base = await serve(fakeServer);
    const scope = [at(4, 10)];
    const refusals: [Record<string, unknown>, string][] = [
      [{ thin: [2] }, refusedCall('thin')],
      [{ thin: [1, 2] }, refusedCall('thin')],
      [{ regions: [{ name: 'r1' }] }, refusedCall('region')],
      [{ op: 'add' }, refusedCall('add')],
      [{ op: 'remove' }, refusedCall('remove')],
      [{ scope }, refusedCall('scope')],
      [{ op: 'add', scope, profile: curves(statement(6, 11)) }, refusedCall('add')],
      // The build's order: what shapes the solid, then what places it.
      [{ op: 'add', scope, thin: [2], regions: [{ name: 'r1' }] }, refusedCall('thin')],
      [{ op: 'remove', scope, regions: [{ name: 'r1' }] }, refusedCall('region')],
    ];
    for (const [options, error] of refusals) {
      const result = await post(`${base}/apply-feature`, { ...SURFACE_REQUEST, ...options });
      expect(result, JSON.stringify(options)).toEqual({ status: 400, body: { error } });
    }
    expect(routes.synthesized).toEqual([]);
    expect(routes.relayed).toEqual([]);
  });

  it('takes the options a surface keeps', async () => {
    const base = await serve(fakeServer);
    expect(await previewed(base, { ...SURFACE_REQUEST, scope: [], regions: [], extendStart: null, extendEnd: 2.5 }))
      .toBe(`sweep(p).extend('end', 2.5).surface()`);
    const { thin: _thin, ...thinLess } = SURFACE_REQUEST;
    expect(await previewed(base, thinLess)).toBe(`sweep(p).surface()`);
  });

  it('refuses curves as the profile of a solid, a path that is the profile, a malformed flag, amounts, picks and path', async () => {
    const base = await serve(fakeServer);
    const solidRequest = { feature: 'sweep', op: 'add', path: P, profile: curves(statement(6, 11)) };
    const elsewhere = { kind: 'sketch', ...at(7, 10, '/ws/other.fluid.js') };
    const refusals: [Record<string, unknown>, string | RegExp][] = [
      [solidRequest, NO_FACE_REFUSAL],
      [{ ...solidRequest, surface: false }, NO_FACE_REFUSAL],
      [{ ...solidRequest, op: 'new' }, NO_FACE_REFUSAL],
      [{ ...solidRequest, op: 'remove' }, NO_FACE_REFUSAL],
      [{ ...SURFACE_REQUEST, profile: curves(statement(7, 10)) }, SAME_STATEMENT],
      [{ ...SURFACE_REQUEST, profile: curves(statement(6, 11), entityPick(7, 7, 10)) }, SAME_STATEMENT],
      [{ ...SURFACE_REQUEST, path: { kind: 'sketch', ...at(9) } }, SAME_STATEMENT],
      [{ ...SURFACE_REQUEST, path: elsewhere }, 'the profile and path sketches live in different files'],
      [{ ...SURFACE_REQUEST, path: elsewhere, profile: curves(statement(6, 11)) }, 'the profile and the path live in different files'],
      [{ ...SURFACE_REQUEST, surface: 'yes' }, 'surface must be a boolean'],
      [{ ...SURFACE_REQUEST, extendEnd: 0 }, 'extendEnd must be a positive number or expression'],
      [{ ...SURFACE_REQUEST, profile: curves() }, /^profile\.picks must be a non-empty list of picks/],
      [{ ...SURFACE_REQUEST, profile: { mode: 'curves' } }, /^profile\.picks must be a non-empty list of picks/],
      [{ ...SURFACE_REQUEST, profile: curves({ kind: 'face', shapeId: 'body', index: 0 }) }, 'profile.picks takes curves and edges, not a face'],
      [{ ...SURFACE_REQUEST, profile: curves({ kind: 'edge', shapeId: 'body' }) }, 'profile.picks holds a edge pick without its {shapeId, index}'],
      [{ ...SURFACE_REQUEST, profile: { mode: 'face', entity: { shapeId: 'body', sub: { type: 'face', index: 0 } } } }, CurveProfile.REQUEST_SHAPE],
      [{ ...SURFACE_REQUEST, path: { kind: 'wire', ...at(7, 10) } }, 'path must be {kind: "sketch", filePath, line} or {kind: "edges", entities}'],
      [{ ...SURFACE_REQUEST, path: { kind: 'edges', entities: [] } }, 'path entities must be a non-empty array of {shapeId, sub:{type, index}} picks'],
    ];
    for (const [body, error] of refusals) {
      const result = await post(`${base}/apply-feature`, body);
      expect(result.status, JSON.stringify(body)).toBe(400);
      if (typeof error === 'string') {
        expect(result.body, JSON.stringify(body)).toEqual({ error });
      } else {
        expect(result.body.error).toMatch(error);
      }
    }
    expect(CurveProfile.REQUEST_SHAPE)
      .toBe(`profile must be {mode: "active"|"bound", filePath, line} of the sketch, or {mode: "curves", picks} of a surface's curve or edges`);
    expect(routes.synthesized).toEqual([]);
    expect(routes.relayed).toEqual([]);
  });

  it('writes a solid as before the flag, which the spec then does not carry', async () => {
    const base = await serve(fakeServer);
    const solidRequest = { feature: 'sweep', op: 'remove', thin: [2], extendEnd: 5, path: P, profile: sketchAt(5, 'bound') };

    for (const surface of [undefined, false, null]) {
      routes.relayed = [];
      const request = { ...solidRequest, ...(surface === undefined ? {} : { surface }) };
      expect(await previewed(base, request)).toBe(`sweep(p, s).extend('end', 5).thin(2).remove()`);
      expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
      expect('surface' in routes.relayed[0].spec.sweep).toBe(false);
      expect('profilePicks' in routes.relayed[0].spec.sweep).toBe(false);
      expect(routes.relayed[0].spec.sweep).toMatchObject({ profile: { producer: 1 }, regionPicks: [], regionSketch: { line: 5, column: 0 } });
    }
    expect(await previewed(base, { ...solidRequest, op: 'add', thin: null, scope: [at(4, 10)] })).toBe(`sweep(p, s).extend('end', 5).scope(e)`);
  });

  describe('sketch entities as the profile', () => {
    setupOC();

    /** A path `p` (line 3), and a sketch no variable names (line 4) with an L of two lines (5, 6) and a line apart (7). */
    const ENTITIES = src(
      `import { sketch, line, sweep } from 'fluidcad/core'`,
      ``,
      `const p = sketch('xz', () => { line([0, 0], [0, 50]) })`,
      `sketch('xy', () => {`,
      `  line([10, 0], [20, 0])`,
      `  const up = line([20, 0], [20, 10])`,
      `  line([40, 0], [50, 0])`,
      `})`,
    );
    const along = { kind: 'sketch', ...at(3, 10) };
    const request = { feature: 'sweep', op: 'new', surface: true, thin: null as null, path: along };

    it('exports each entity from its sketch, names the export after the path, and the engine builds what is written', async () => {
      routes.currentCode = ENTITIES;
      const base = await serve(fakeServer);
      const entities = { ...request, profile: curves(entityPick(4, 5), entityPick(4, 6)), extendEnd: 5 };

      expect(await previewed(base, entities)).toBe(`sweep(p, s.geometries.l1, s.geometries.up).extend('end', 5).surface()`);
      expect(routes.relayed).toEqual([]);
      expect((await post(`${base}/apply-feature`, entities)).status).toBe(200);
      expect(routes.relayed[0].spec).toMatchObject({
        feature: 'sweep',
        producers: [pathProducer(3), { line: 4, column: 0, featureType: 'sketch', bind: true }],
        sweep: {
          surface: true, profile: 'curves',
          profilePicks: [{ kind: 'sketch', producer: 1, target: { line: 5 } }, { kind: 'sketch', producer: 1, target: { line: 6 } }],
        },
      });
      const newCode = await written(base, ENTITIES);
      expect(newCode).toContain(`const s = sketch('xy', () => {\n  const l1 = line([10, 0], [20, 0])\n  const up = line([20, 0], [20, 10])`);
      expect(newCode).toContain(`  return { l1, up };\n})`);
      expect(newCode).toContain(`\nsweep(p, s.geometries.l1, s.geometries.up).extend('end', 5).surface().name('Sweep 1')\n`);
      const [swept] = builtSurfacesOf(newCode, Sweep);
      // The L alone, one surface carried 50 up the path and 5 past its end: the line apart stays out.
      expect(swept.getShapes()).toHaveLength(1);
      expect(reach(swept.getShapes(), 'X')).toEqual([10, 20]);
      expect(reach(swept.getShapes(), 'Z')).toEqual([0, 55]);
    });

    it('edits a statement to entities beside an argument it keeps, and refuses an entity that cannot be exported', async () => {
      const editedCode = src(...ENTITIES.trimEnd().split('\n'), `const skin = sweep(p).surface().name('Skin') // the skin`);
      routes.currentCode = editedCode;
      const base = await serve(fakeServer);
      const edit = { ...request, edit: at(9, 13), path: undefined as undefined, profile: curves(entityPick(4, 7), entityPick(4, 5)) };

      // Each export is named as it is picked: the line apart first.
      expect(await previewed(base, edit)).toBe(`sweep(p, s.geometries.l1, s.geometries.l2).surface()`);
      expect((await post(`${base}/apply-feature`, edit)).status).toBe(200);
      const newCode = await written(base, editedCode);
      expect(newCode).toContain(`  const l2 = line([10, 0], [20, 0])\n`);
      expect(newCode).toContain(`  const l1 = line([40, 0], [50, 0])\n`);
      expect(newCode).toContain(`\nconst skin = sweep(p, s.geometries.l1, s.geometries.l2).surface().name('Skin') // the skin\n`);
      expect(buildErrors(newCode)).toEqual([]);
      expect(builtSurfacesOf(newCode, Sweep)[0].getShapes()).toHaveLength(2);

      routes.relayed = [];
      // Line 9 is the sweep itself: no entity statement of the sketch.
      const lost = await post(`${base}/apply-feature`, { ...request, profile: curves(entityPick(4, 9)), preview: true });
      expect(lost.status).toBe(422);
      expect(lost.body.success).toBe(false);
      expect(routes.relayed).toEqual([]);
    });
  });

  describe('editing', () => {
    /** {@link CODE} with the statements the edits below rewrite on lines 10 and up. */
    const EDITED = src(
      ...CODE.trimEnd().split('\n'),
      `const rail = sweep(p, s).region('r1').extend('end', 5).thin(2).remove().scope(e).name('Rail').color('red') // the rail`, // 10
      `const skin = sweep(p, br).extend('start', 3).surface().name('Skin').color('blue') // the skin`, // 11
      `sweep(p).thin(1).surface()`,                                                   // 12
      `sweep(p, s, br).surface()`,                                                    // 13
    );
    /** An edit of the statement on `line`: a surface along its own path unless `options` say otherwise. */
    const edit = (line: number, options: Record<string, unknown> = {}) =>
      ({ feature: 'sweep', edit: target(line), op: 'new', surface: true, ...options });

    beforeEach(() => {
      routes.currentCode = EDITED;
    });

    it('turns a solid into a surface: thin, regions, the operation and the scope go; the path, the profile, the extend chain, comments, name, chains and the binding stay', async () => {
      const base = await serve(fakeServer);
      const request = edit(10, { extendEnd: 5 });

      expect(await previewed(base, request)).toBe(`sweep(p, s).extend('end', 5).surface()`);
      expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.sweep).toMatchObject({ op: 'new', surface: true, extendStart: null, extendEnd: 5, regionPicks: [] });
      expect(await written(base, EDITED)).toBe(EDITED.replace(
        `const rail = sweep(p, s).region('r1').extend('end', 5).thin(2).remove().scope(e).name('Rail').color('red') // the rail`,
        `const rail = sweep(p, s).extend('end', 5).surface().name('Rail').color('red') // the rail`,
      ));
    });

    it('turns a surface back into a solid: .surface() goes, the solid options sent are written', async () => {
      const base = await serve(fakeServer);
      const back = { feature: 'sweep', edit: target(11), op: 'add', extendStart: 3, thin: [1] };

      expect(await previewed(base, back)).toBe(`sweep(p, br).extend('start', 3).thin(1)`);
      expect(await previewed(base, { ...back, surface: false, op: 'new', thin: null })).toBe(`sweep(p, br).extend('start', 3).new()`);
      expect(await previewed(base, { ...back, op: 'remove', thin: null })).toBe(`sweep(p, br).extend('start', 3).remove()`);

      expect((await post(`${base}/apply-feature`, back)).status).toBe(200);
      expect('surface' in routes.relayed[0].spec.edit.sweep).toBe(false);
      expect(await written(base, EDITED)).toBe(EDITED.replace(
        `const skin = sweep(p, br).extend('start', 3).surface().name('Skin').color('blue') // the skin`,
        `const skin = sweep(p, br).extend('start', 3).thin(1).name('Skin').color('blue') // the skin`,
      ));
    });

    it('changes only the extend amounts of a surface: the arguments stay as written, and an unchanged edit writes nothing', async () => {
      const base = await serve(fakeServer);

      expect(await previewed(base, edit(11, { extendStart: 4, extendEnd: 'lead' }))).toBe(`sweep(p, br).extend('start', 4).extend('end', lead).surface()`);
      expect(await previewed(base, edit(11))).toBe(`sweep(p, br).surface()`);

      const same = edit(11, { extendStart: 3, expectedStatement: `sweep(p, br).extend('start', 3).surface()` });
      expect((await post(`${base}/apply-feature`, same)).status).toBe(200);
      expect(await written(base, EDITED)).toBe(EDITED);
    });

    it('re-sources the profile to a curve, to picked edges against the scene before the statement, and to a sketch, and the path beside the edges', async () => {
      const base = await serve(fakeServer);
      const before = { index: 7, type: 'sweep', line: 11, column: 13 };

      expect(await previewed(base, edit(11, { profile: curves(statement(8, 0)) }))).toBe(`sweep(p, c).surface()`);
      // A sketch travels as the path's does, or as every profile dialog sends one.
      expect(await previewed(base, edit(11, { profile: { kind: 'sketch', ...at(5) } }))).toBe(`sweep(p, s).surface()`);
      expect(await previewed(base, edit(11, { profile: sketchAt(5, 'bound') }))).toBe(`sweep(p, s).surface()`);
      expect(routes.synthesized).toEqual([]);

      const edges = edit(11, { profile: curves(edgePick(2), edgePick(4)) });
      expect(await post(`${base}/apply-feature`, edges))
        .toEqual({ status: 400, body: { error: 'before is required when an edit re-picks geometry' } });
      expect(await previewed(base, { ...edges, before })).toBe(`sweep(p, e.endEdges(2, 4)).surface()`);
      expect(routes.synthesized.map(call => [call.picks.map(pick => pick.sub.index), call.feature, call.before])).toEqual([[[2, 4], 'curve', before]]);

      expect((await post(`${base}/apply-feature`, { ...edges, before })).status).toBe(200);
      expect(routes.relayed[0].spec.edit.sweep.profile).toEqual({ kind: 'curves', picks: [{ kind: 'selector', part: 0 }] });
      expect(await written(base, EDITED)).toContain(`\nconst skin = sweep(p, e.endEdges(2, 4)).surface().name('Skin').color('blue') // the skin\n`);

      // A re-picked path is synthesized first, whatever the order: the first part.
      routes.relayed = [];
      const both = { ...edges, before, path: pathEdges([3]) };
      expect(await previewed(base, both)).toBe(`sweep(e.sideEdges(3), e.endEdges(2, 4)).surface()`);
      expect((await post(`${base}/apply-feature`, both)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.sweep).toMatchObject({
        path: { kind: 'selector' }, profile: { kind: 'curves', picks: [{ kind: 'selector', part: 1 }] },
      });

      // The path alone, to another wire statement: the profile stays as written.
      expect(await previewed(base, edit(11, { path: { kind: 'sketch', ...at(5, 10) } }))).toBe(`sweep(s, br).surface()`);
    });

    it("refuses an edit to a surface together with what a surface cannot carry, in the engine's words, and a path that is the profile", async () => {
      const base = await serve(fakeServer);
      const refusals: [Record<string, unknown>, string][] = [
        [{ thin: [2] }, refusedCall('thin')],
        [{ regions: [{ name: 'r1' }] }, refusedCall('region')],
        [{ op: 'add' }, refusedCall('add')],
        [{ op: 'remove' }, refusedCall('remove')],
        [{ scope: [{ kind: 'verbatim', sourceIndex: 0 }] }, refusedCall('scope')],
        [{ surface: 'yes' }, 'surface must be a boolean'],
        [{ extendStart: -1 }, 'extendStart must be a positive number or expression'],
        [{ path: P, profile: curves(statement(7, 10)) }, SAME_STATEMENT],
        [{ path: P, profile: { kind: 'sketch', ...at(7, 10) } }, SAME_STATEMENT],
        [{ profile: { mode: 'face' } },
          `an edited sweep profile must be {kind: "sketch", filePath, line} of the sketch, or {mode: "curves", picks} of a surface's curve or edges`],
      ];
      for (const [options, error] of refusals) {
        expect(await post(`${base}/apply-feature`, edit(10, options)), JSON.stringify(options)).toEqual({ status: 400, body: { error } });
      }
      const solidCurves = { feature: 'sweep', edit: target(10), op: 'add', profile: curves(statement(6, 11)) };
      expect(await post(`${base}/apply-feature`, solidCurves)).toEqual({ status: 400, body: { error: NO_FACE_REFUSAL } });
      expect(routes.relayed).toEqual([]);
    });

    it('re-sources the profile to several picks, keeps arguments of the statement among them, and refuses a statement the dialog cannot show', async () => {
      const base = await serve(fakeServer);

      expect(await previewed(base, edit(11, { profile: curves(statement(6, 11), statement(5, 10)) }))).toBe(`sweep(p, br, s).surface()`);
      expect(await previewed(base, edit(13, { profile: curves({ kind: 'verbatim', sourceIndex: 1 }, statement(8, 0), { kind: 'verbatim', sourceIndex: 0 }) })))
        .toBe(`sweep(p, br, c, s).surface()`);
      expect(await post(`${base}/apply-feature`, edit(11, { profile: curves({ kind: 'verbatim', sourceIndex: 1 }) }))).toMatchObject({
        status: 422, body: { success: false, reason: 'malformed sweep edit spec: the profile keeps an argument the statement does not have' },
      });

      const unreadable = 'a surface sweep() cannot chain .thin() — edit it in the source';
      expect(await post(`${base}/apply-feature`, edit(12))).toEqual({ status: 422, body: { success: false, reason: unreadable } });
      expect(await post(`${base}/feature/parse`, { line: 12, filePath: FILE })).toEqual({ status: 422, body: { error: unreadable } });
      expect(routes.relayed).toEqual([]);
    });

    it('drops the region chain with the declarations it alone named, whether or not the edit says which regions', async () => {
      const code = src(
        `import { sketch, circle, line, sweep, region, far } from 'fluidcad/core'`,
        ``,
        `const s = sketch('xy', () => {`,
        `  const a = circle([40, 0], 10)`,
        `  const b = circle([45, 0], 10)`,
        `  region('lens', a, b)`,
        `  region('right', far(a), b)`,
        `})`,
        `const p = sketch('xz', () => { line([0, 0], [0, 50]) })`,
        `sweep(p, s).region('lens', 'right').name('Sweep 1')`,
        `sweep(p, s).region('right').name('Sweep 2')`,
      );
      routes.currentCode = code;
      const base = await serve(fakeServer);

      for (const regions of [undefined, []]) {
        routes.relayed = [];
        const request = { ...edit(10, { regionSketch: at(3, 10) }), ...(regions ? { regions } : {}) };
        expect(await previewed(base, request)).toBe(`sweep(p, s).surface()`);
        expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
        const newCode = await written(base, code);
        expect(newCode).toContain(`\nsweep(p, s).surface().name('Sweep 1')\n`);
        expect(newCode).not.toContain(`region('lens'`);
        // Another statement still names it.
        expect(newCode).toContain(`  region('right', far(a), b)\n`);
        expect(newCode).toContain(`\nsweep(p, s).region('right').name('Sweep 2')\n`);
      }
    });

    it('reads a surface statement for the dialog: the flag, a body of its own, the path, the extend amounts and the profile as written', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/feature/parse`, { line: 11, filePath: FILE })).toEqual({
        status: 200,
        body: {
          ok: true,
          parsed: {
            feature: 'sweep', op: 'new', surface: true, thin: null, extendStart: 3, extendEnd: null,
            pathText: 'p', profileText: 'br', scopeTexts: [], scopeRefs: [], regions: [],
          },
          statement: `sweep(p, br).extend('start', 3).surface()`,
        },
      });
      const several = await post(`${base}/feature/parse`, { line: 13, filePath: FILE });
      expect(several.body.parsed).toMatchObject({ surface: true, profileText: 's, br', profileTexts: ['s', 'br'] });
      const solidRow = await post(`${base}/feature/parse`, { line: 10, filePath: FILE });
      expect(solidRow.body.parsed).toMatchObject({ feature: 'sweep', op: 'remove', regions: ['r1'], extendEnd: 5 });
      expect('surface' in solidRow.body.parsed).toBe(false);
    });
  });

  describe('the preview', () => {
    const along = { kind: 'wire', filePath: FILE, line: 7 };
    const ghost = { feature: 'sweep', op: 'new', surface: true, thin: null as null, path: along, profile: { filePath: FILE, line: 9 } };

    it('hands the engine the flag with the path and the extend amounts, and answers its surfaces', async () => {
      const base = await serve(fakeServer);
      const result = await post(`${base}/feature-ghost`, { ...ghost, extendEnd: 5 });

      expect(result).toEqual({ status: 200, body: { success: true, solids: [{ kind: 'surface', meshes: [] }] } });
      expect(routes.received).toEqual({
        feature: 'sweep', op: 'new', surface: true, thin: null, extendStart: null, extendEnd: 5,
        profile: { filePath: FILE, line: 9 }, path: along,
      });
    });

    it('hands it picked edges, and statements beside edges, as the profile, in the order sent, beside any path', async () => {
      const base = await serve(fakeServer);
      const edges = [{ shapeId: 's1', index: 4 }, { shapeId: 's1', index: 0 }, { shapeId: 's2', index: 7 }];
      const path = { kind: 'edges', entities: [{ shapeId: 's1', index: 2 }] };
      expect((await post(`${base}/feature-ghost`, { ...ghost, path, profile: { kind: 'edges', edges } })).status).toBe(200);
      expect(routes.received).toMatchObject({ feature: 'sweep', surface: true, path, profile: { kind: 'edges', edges } });

      const several = { kind: 'curves', statements: [{ filePath: FILE, line: 5 }, { filePath: FILE, line: 6 }], edges: edges.slice(0, 1) };
      expect((await post(`${base}/feature-ghost`, { ...ghost, profile: several })).status).toBe(200);
      expect(routes.received).toMatchObject({ feature: 'sweep', surface: true, path: along, profile: several });
    });

    it('asks for a solid without the flag: absent, false and null alike', async () => {
      const base = await serve(fakeServer);
      for (const surface of [undefined, false, null]) {
        routes.received = undefined;
        await post(`${base}/feature-ghost`, { ...ghost, op: 'add', surface });
        expect(routes.received).toMatchObject({ feature: 'sweep', op: 'add' });
        expect('surface' in (routes.received as object)).toBe(false);
      }
    });

    it("passes on the engine's refusal marked for the user, and an unmarked one", async () => {
      const corner = 'sweep: a surface cannot be swept around a sharp corner yet.';
      const marked = { ...fakeServer, featureGhost: async () => ({ status: 422, reason: corner, surface: true }) };
      const base = await serve(marked);
      expect(await post(`${base}/feature-ghost`, ghost)).toEqual({ status: 422, body: { success: false, reason: corner, surface: true } });
      await routes.close();

      const unmarked = { ...fakeServer, featureGhost: async () => ({ status: 422, reason: 'Those picks are not in the rendered scene.' }) };
      const other = await serve(unmarked);
      expect(await post(`${other}/feature-ghost`, { ...ghost, profile: { kind: 'edges', edges: [{ shapeId: 'gone', index: 0 }] } }))
        .toEqual({ status: 422, body: { success: false, reason: 'Those picks are not in the rendered scene.' } });
    });

    it('leaves what a surface refuses to the engine: thin offsets and regions', async () => {
      const base = await serve(fakeServer);
      await post(`${base}/feature-ghost`, { ...ghost, thin: [1], regions: [{ name: 'r1' }] });
      expect(routes.received).toMatchObject({ surface: true, thin: [1], regions: [{ name: 'r1' }] });
    });

    it('sends no regions when the request has none, so the engine reads no .region()', async () => {
      const base = await serve(fakeServer);
      await post(`${base}/feature-ghost`, ghost);
      expect((routes.received as { regions?: unknown }).regions).toBeUndefined();
    });

    it('refuses a malformed flag, a malformed edge profile, a face, which is an extrude\'s profile alone, and a missing path', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/feature-ghost`, { ...ghost, surface: 'yes' }))
        .toEqual({ status: 400, body: { success: false, reason: 'Invalid surface flag' } });
      for (const edges of [[], undefined, 'e1', [{ shapeId: 's1' }], [{ shapeId: '', index: 0 }], [{ shapeId: 's1', index: -1 }], [null]]) {
        expect(await post(`${base}/feature-ghost`, { ...ghost, profile: { kind: 'edges', edges } }), JSON.stringify(edges))
          .toEqual({ status: 400, body: { success: false, reason: 'Invalid profile reference' } });
      }
      expect(await post(`${base}/feature-ghost`, { ...ghost, profile: { kind: 'curves', statements: [], edges: [] } }))
        .toEqual({ status: 400, body: { success: false, reason: 'Invalid profile reference' } });
      expect(await post(`${base}/feature-ghost`, { ...ghost, profile: { kind: 'face', shapeId: 's1', index: 0 } }))
        .toEqual({ status: 400, body: { success: false, reason: 'Invalid profile reference' } });
      expect(await post(`${base}/feature-ghost`, { ...ghost, path: undefined }))
        .toEqual({ status: 400, body: { success: false, reason: 'Invalid path reference' } });
      expect(routes.received).toBeUndefined();
    });
  });
});

// ---------------------------------------------------------------------------
// The routes over a scene the real engine built.

const located = locatedIn(FILE);

describe('through the real engine', () => {
  setupOC();

  /**
   * The code the scene below mirrors: a 40 × 20 × 5 block `e` (line 4); a
   * straight path `p` up Z from the origin (line 5); an L `k` (line 6),
   * joined into the curve `c` (line 7); a path `q` with a sharp corner
   * (line 8); a circle `s` 5 across (line 9); and an open V, the last sketch drawn
   * (line 10). The profiles are on the XY plane, the paths on XZ.
   */
  const STAGED = [
    `import { sketch, extrude, sweep, line, circle, curve } from 'fluidcad/core'`,
    ``,
    `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
    `const e = extrude(5)`,
    `const p = sketch('xz', () => { line([0, 0], [0, 50]) })`,
    `const k = sketch('xy', () => { line([50, 0], [50, 10]); line([50, 10], [60, 10]) })`,
    `const c = curve(k)`,
    `const q = sketch('xz', () => { line([0, 0], [0, 20]); line([0, 20], [20, 20]) })`,
    `const s = sketch('xy', () => { circle([20, 0], 5) })`,
    `sketch('xy', () => { line([10, 0], [20, 10]); line([20, 10], [30, 0]) })`,
  ];

  /** Builds {@link STAGED}; with `skinStatement`, a surface sweep along `p` on line 11 too: of the block's bottom edges, of `s` and `c` together, or of the curve `c`. */
  function stage(skinStatement?: string) {
    located(sketch('xy', () => {
      line([0, 0], [40, 0]);
      line([40, 0], [40, 20]);
      line([40, 20], [0, 20]);
      line([0, 20], [0, 0]);
    }), 3, 0);
    const e = located(extrude(5), 4, 10);
    const p = located(sketch('xz', () => {
      line([0, 0], [0, 50]);
    }), 5, 10);
    const k = located(sketch('xy', () => {
      line([50, 0], [50, 10]);
      line([50, 10], [60, 10]);
    }), 6, 10);
    const c = located(curve(k as never), 7, 10);
    located(sketch('xz', () => {
      line([0, 0], [0, 20]);
      line([0, 20], [20, 20]);
    }), 8, 10);
    const s = located(sketch('xy', () => {
      circle([20, 0], 5);
    }), 9, 10);
    located(sketch('xy', () => {
      line([10, 0], [20, 10]);
      line([20, 10], [30, 0]);
    }), 10, 0);
    let skin: SceneObject | null = null;
    if (skinStatement !== undefined) {
      const profiles = skinStatement.includes('e.startEdges()')
        ? [(e as any).startEdges()]
        : skinStatement.includes('s, c') ? [s, c] : [c];
      skin = located((sweep as any)(p, ...profiles).surface() as SceneObject, 11, 13);
    }
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const body = (e as unknown as SceneObject).getShapes().find(shape => shape.isSolid())!;
    return {
      scene,
      code: src(...STAGED, ...(skinStatement !== undefined ? [skinStatement] : [])),
      skin,
      body,
      front: edgeBetween(body, [0, 0, 0], [40, 0, 0]),
      right: edgeBetween(body, [40, 0, 0], [40, 20, 0]),
      back: edgeBetween(body, [40, 20, 0], [0, 20, 0]),
      left: edgeBetween(body, [0, 20, 0], [0, 0, 0]),
      upright: edgeBetween(body, [0, 0, 0], [0, 0, 5]),
    };
  }

  /** The fake host's half that reads the scene: synthesis, preview and sources from the engine. */
  const engineHost = (scene: Scene, code: string) => routes.engineHost(fakeServer, scene, code);

  /** The sweeps in surface mode the code builds, in statement order, with every object checked to build without an error. */
  const builtSurfaces = (code: string) => builtSurfacesOf(code, Sweep);

  /** Creates through the routes, writes the code, builds it: the statement written and the surface sweep it built. */
  const createAndBuild = (base: string, code: string, request: Record<string, unknown>) =>
    routes.createAndBuild(base, code, request, Sweep, 'Sweep 1');

  const along = { kind: 'sketch', ...at(5, 10) };
  const request = (options: Record<string, unknown>) => ({ feature: 'sweep', op: 'new', surface: true, thin: null, path: along, ...options });

  it('builds the surface the active sketch leaves along the path, as far as the path runs and its extend chains say', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));
    const profile = sketchAt(10, 'active');

    // The V, 10 to 30 along X, carried 50 up the Z axis.
    const plain = await createAndBuild(base, code, request({ profile }));
    expect(plain.text).toBe(`sweep(p).surface()`);
    expect(plain.shapes).toHaveLength(1);
    expect(plain.surface.getState('side-faces')).toHaveLength(2);
    expect(plain.surface.getState('start-edges')).toHaveLength(2);
    expect(reach(plain.shapes, 'X')).toEqual([10, 30]);
    expect(reach(plain.shapes, 'Y')).toEqual([0, 10]);
    expect(reach(plain.shapes, 'Z')).toEqual([0, 50]);

    const longer = await createAndBuild(base, code, request({ profile, extendEnd: 5 }));
    expect(longer.text).toBe(`sweep(p).extend('end', 5).surface()`);
    expect(reach(longer.shapes, 'Z')).toEqual([0, 55]);

    const both = await createAndBuild(base, code, request({ profile, extendStart: 3, extendEnd: 5 }));
    expect(both.text).toBe(`sweep(p).extend('start', 3).extend('end', 5).surface()`);
    expect(reach(both.shapes, 'Z')).toEqual([-3, 55]);
  });

  it('builds the surface a bound sketch, a curve picked whole and both together leave: the profiles after the path', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));

    // A closed circle leaves a tube wall, open at both ends.
    const bound = await createAndBuild(base, code, request({ profile: sketchAt(9, 'bound') }));
    expect(bound.text).toBe(`sweep(p, s).surface()`);
    expect(bound.shapes).toHaveLength(1);
    expect(reach(bound.shapes, 'X')).toEqual([17.5, 22.5]);
    expect(reach(bound.shapes, 'Z')).toEqual([0, 50]);

    const whole = await createAndBuild(base, code, request({ profile: curves(statement(7, 10)) }));
    expect(whole.text).toBe(`sweep(p, c).surface()`);
    expect(whole.surface.getState('side-faces')).toHaveLength(2);
    expect(reach(whole.shapes, 'X')).toEqual([50, 60]);

    // Two profiles apart: one surface each, in one statement.
    const two = await createAndBuild(base, code, request({ profile: curves(statement(9, 10), statement(7, 10)) }));
    expect(two.text).toBe(`sweep(p, s, c).surface()`);
    expect(two.shapes).toHaveLength(2);
    expect(reach(two.shapes, 'X')).toEqual([17.5, 60]);

    // A sketch no variable names, picked the way a curve is, gains its const.
    expect(await previewed(base, request({ profile: curves(statement(10, 0)) }))).toBe(`sweep(p, c2).surface()`);
  });

  it('builds the surface picked edges of a body leave, written as the selector the engine names them by, alone and beside a sketch', async () => {
    const { scene, code, body, front, right, back, left } = stage();
    const base = await serve(engineHost(scene, code));
    const edge = (index: number) => ({ kind: 'edge', shapeId: body.id, index });

    // The block's bottom loop carried up the path: four walls, no caps.
    const loop = await createAndBuild(base, code, request({ profile: curves(edge(front), edge(right), edge(back), edge(left)) }));
    expect(loop.text).toBe(`sweep(p, e.startEdges()).surface()`);
    expect(loop.shapes).toHaveLength(1);
    expect(loop.surface.getState('side-faces')).toHaveLength(4);
    expect(reach(loop.shapes, 'X')).toEqual([0, 40]);
    expect(reach(loop.shapes, 'Y')).toEqual([0, 20]);
    expect(reach(loop.shapes, 'Z')).toEqual([0, 50]);

    const corner = await createAndBuild(base, code, request({ profile: curves(edge(back), edge(left)) }));
    expect(corner.text).toMatch(/^sweep\(p, e\.startEdges\(.+\)\)\.surface\(\)$/);
    expect(corner.surface.getState('side-faces')).toHaveLength(2);

    const beside = await createAndBuild(base, code, request({ profile: curves(statement(9, 10), edge(back)) }));
    expect(beside.text).toMatch(/^sweep\(p, s, e\.startEdges\(.+\)\)\.surface\(\)$/);
    expect(beside.shapes).toHaveLength(2);
  });

  it('builds along picked edges, written as their selector, and along them with picked edges as the profile', async () => {
    const { scene, code, body, back, upright } = stage();
    const base = await serve(engineHost(scene, code));
    const pickedPath = { kind: 'edges', entities: [{ shapeId: body.id, sub: { type: 'edge', index: upright } }] };
    const height = (shapes: Parameters<typeof reach>[0]) => {
      const [low, high] = reach(shapes, 'Z');
      return high - low;
    };

    // The block's upright edge at the origin runs 5 along Z.
    const alongEdge = await createAndBuild(base, code, request({ path: pickedPath, profile: sketchAt(10, 'active') }));
    expect(alongEdge.text).toMatch(/^sweep\(e\.sideEdges\(.+\)\)\.surface\(\)$/);
    expect(height(alongEdge.shapes)).toBe(5);
    expect(reach(alongEdge.shapes, 'X')).toEqual([10, 30]);

    const both = await createAndBuild(base, code, request({ path: pickedPath, extendEnd: 5, profile: curves({ kind: 'edge', shapeId: body.id, index: back }) }));
    expect(both.text).toMatch(/^sweep\(e\.sideEdges\(.+\), e\.startEdges\(.+\)\)\.extend\('end', 5\)\.surface\(\)$/);
    expect(both.shapes).toHaveLength(1);
    expect(reach(both.shapes, 'Y')).toEqual([20, 20]);
    expect(height(both.shapes)).toBe(10);
  });

  it('says of each refused request what the build says of the statement it would have written', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));
    const profile = sketchAt(10, 'active');
    /** What the build says of {@link STAGED} with `statementText` after it. */
    const buildSays = (statementText: string): string => buildSaysOf(src(...STAGED, statementText));
    const cases: [Record<string, unknown>, string][] = [
      [{ thin: [1] }, `sweep(p).thin(1).surface()`],
      [{ regions: [{ name: 'r1' }] }, `sweep(p).region('r1').surface()`],
      [{ op: 'add' }, `sweep(p).add().surface()`],
      [{ op: 'remove' }, `sweep(p).remove().surface()`],
      [{ scope: [at(4, 10)] }, `sweep(p).surface().scope(e)`],
      [{ surface: false, op: 'add', profile: curves(statement(7, 10)) }, `sweep(p, c)`],
    ];
    for (const [options, statementText] of cases) {
      const refused = await post(`${base}/apply-feature`, request({ profile, ...options }));
      expect(refused.status, statementText).toBe(400);
      expect(refused.body.error, statementText).toBe(buildSays(statementText));
    }
    expect(routes.relayed).toEqual([]);
  });

  it('previews the surfaces the build makes, from a sketch, a curve, picked edges and several, and says what it refuses', async () => {
    const { scene, code, body, back, upright } = stage();
    const base = await serve(engineHost(scene, code));
    const wirePath = (line: number) => ({ kind: 'wire', filePath: FILE, line });
    const ghost = (options: Record<string, unknown>) =>
      post(`${base}/feature-ghost`, { feature: 'sweep', op: 'new', surface: true, thin: null, path: wirePath(5), ...options });
    const kinds = (result: { body: any }) => result.body.solids.map((solid: { kind: string }) => solid.kind);
    const backEdge = { shapeId: body.id, index: back };

    const active = await ghost({ profile: { filePath: FILE, line: 10 } });
    expect(active.status, JSON.stringify(active.body)).toBe(200);
    expect(kinds(active)).toEqual(['surface']);

    const whole = await ghost({ profile: { filePath: FILE, line: 7 }, extendStart: 3, extendEnd: 5 });
    expect(kinds(whole)).toEqual(['surface']);

    const edges = await ghost({ path: { kind: 'edges', entities: [{ shapeId: body.id, index: upright }] }, profile: { kind: 'edges', edges: [backEdge] } });
    expect(edges.status, JSON.stringify(edges.body)).toBe(200);
    expect(kinds(edges)).toEqual(['surface']);

    const several = await ghost({ profile: { kind: 'curves', statements: [{ filePath: FILE, line: 9 }, { filePath: FILE, line: 7 }], edges: [backEdge] } });
    expect(several.status, JSON.stringify(several.body)).toBe(200);
    expect(kinds(several)).toEqual(['surface', 'surface', 'surface']);

    expect(await ghost({ profile: { filePath: FILE, line: 10 }, thin: [1] }))
      .toEqual({ status: 422, body: { success: false, surface: true, reason: refusedCall('thin') } });
    expect(await ghost({ profile: { filePath: FILE, line: 10 }, regions: [] }))
      .toEqual({ status: 422, body: { success: false, surface: true, reason: refusedCall('region') } });
    expect(await ghost({ path: wirePath(8), profile: { filePath: FILE, line: 10 } }))
      .toEqual({ status: 422, body: { success: false, surface: true, reason: 'sweep: a surface cannot be swept around a sharp corner yet.' } });

    // Picks the scene no longer holds say nothing to the user.
    const gone = await ghost({ profile: { kind: 'edges', edges: [{ shapeId: 'gone', index: 0 }] } });
    expect(gone.body).toEqual({ success: false, reason: 'Those picks are not in the rendered scene.' });

    // A solid asked of curves or of an open sketch is told why there is none.
    const solidGhost = (profile: unknown) => post(`${base}/feature-ghost`, { feature: 'sweep', op: 'add', thin: null, path: wirePath(5), profile });
    expect(await solidGhost({ kind: 'edges', edges: [backEdge] }))
      .toEqual({ status: 422, body: { success: false, surface: true, reason: NO_FACE_REFUSAL } });
    expect(await solidGhost({ filePath: FILE, line: 10 })).toEqual({
      status: 422,
      body: { success: false, surface: true, reason: said(UnfillableProfile.open('sweep')) },
    });
    expect(said(UnfillableProfile.open('sweep'))).toBe('sweep: the profile is open, so it encloses nothing to fill.');
  });

  it('writes a path with a sharp corner as asked, and the build says why it makes no surface', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));
    const cornered = request({ path: { kind: 'sketch', ...at(8, 10) }, profile: sketchAt(10, 'active') });

    expect(await previewed(base, cornered)).toBe(`sweep(q).surface()`);
    expect((await post(`${base}/apply-feature`, cornered)).status).toBe(200);
    expect(buildSaysOf(await written(base, code))).toBe('sweep: a surface cannot be swept around a sharp corner yet.');
  });

  it('edits a solid into a surface and back, each statement built by the engine', async () => {
    const WALL = `const wall = sweep(p, s).extend('end', 5).thin(1).new().name('Wall') // a pipe along the path`;
    const code = src(...STAGED, WALL);
    routes.currentCode = code;
    const base = await serve(fakeServer);
    const solids = runFluid(code);
    expect(solids.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    expect(solids.getAllSceneObjects().filter(obj => obj instanceof ExtrudeBase && obj.isSurface())).toEqual([]);

    const toSurface = { feature: 'sweep', edit: target(11), op: 'new', surface: true, extendEnd: 5 };
    expect(await previewed(base, toSurface)).toBe(`sweep(p, s).extend('end', 5).surface()`);
    expect((await post(`${base}/apply-feature`, toSurface)).status).toBe(200);
    const surfaceCode = await written(base, code);
    expect(surfaceCode).toBe(code.replace(WALL, `const wall = sweep(p, s).extend('end', 5).surface().name('Wall') // a pipe along the path`));
    const [wall] = builtSurfaces(surfaceCode);
    expect(wall.getName()).toBe('Wall');
    expect(reach(wall.getShapes(), 'Z')).toEqual([0, 55]);

    routes.currentCode = surfaceCode;
    routes.relayed = [];
    const parsed = await post(`${base}/feature/parse`, { line: 11, filePath: FILE });
    expect(parsed.body).toMatchObject({
      ok: true, parsed: { op: 'new', surface: true, thin: null, extendEnd: 5, pathText: 'p', profileText: 's' },
      statement: `sweep(p, s).extend('end', 5).surface()`,
    });

    const toSolid = {
      feature: 'sweep', edit: target(11), expectedStatement: `sweep(p, s).extend('end', 5).surface()`, op: 'new', extendEnd: 5, thin: [1],
    };
    expect(await previewed(base, toSolid)).toBe(`sweep(p, s).extend('end', 5).thin(1).new()`);
    expect((await post(`${base}/apply-feature`, toSolid)).status).toBe(200);
    const solidCode = await written(base, surfaceCode);
    expect(solidCode).toBe(code);
    expect(builtSurfaces(solidCode)).toEqual([]);
  });

  it('reads the path and the profile of a surface back from the scene and re-picks it: fewer edges, then a curve along another path', async () => {
    const SKIN = `const skin = sweep(p, e.startEdges()).surface().name('Skin')`;
    const { scene, code, body, front, right, back, left, upright, skin } = stage(SKIN);
    const base = await serve(engineHost(scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(skin!), type: 'sweep', line: 11, column: 13 };

    const parsed = await post(`${base}/feature/parse`, { line: 11, filePath: FILE });
    expect(parsed.body).toMatchObject({
      ok: true, parsed: { op: 'new', surface: true, pathText: 'p', profileText: 'e.startEdges()' },
      statement: `sweep(p, e.startEdges()).surface()`,
    });

    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.status).toBe(200);
    expect(sources.body).toMatchObject({
      ok: true, feature: 'sweep', profile: { kind: 'entities' }, path: { kind: 'sketch', filePath: FILE, line: 5, column: 10 },
    });
    const picked = sources.body.profile.entities as { shapeId: string; sub: { type: string; index: number } }[];
    expect(picked.map(entity => entity.shapeId)).toEqual([body.id, body.id, body.id, body.id]);
    expect(picked.map(entity => entity.sub.type)).toEqual(['edge', 'edge', 'edge', 'edge']);
    expect(picked.map(entity => entity.sub.index).sort((a, b) => a - b)).toEqual([front, right, back, left].sort((a, b) => a - b));

    // The dialog's chips, sent back as picks: the same edges write the same accessor.
    const asPicks = picked.map(entity => ({ kind: 'edge', shapeId: entity.shapeId, index: entity.sub.index }));
    const edit = (profile: unknown, options: Record<string, unknown> = {}) => ({
      feature: 'sweep', edit: target(11), expectedStatement: `sweep(p, e.startEdges()).surface()`, before,
      op: 'new', surface: true, profile, ...options,
    });
    expect(await previewed(base, edit(curves(...asPicks)))).toBe(`sweep(p, e.startEdges()).surface()`);

    const fewer = edit(curves(asPicks.find(pick => pick.index === back), asPicks.find(pick => pick.index === left)), { extendEnd: 5 });
    const fewerText = await previewed(base, fewer);
    expect(fewerText).toMatch(/^sweep\(p, e\.startEdges\(.+\)\)\.extend\('end', 5\)\.surface\(\)$/);
    expect((await post(`${base}/apply-feature`, fewer)).status).toBe(200);
    const fewerCode = await written(base, code);
    expect(fewerCode).toBe(code.replace(SKIN, `const skin = ${fewerText}.name('Skin')`));
    const [corner] = builtSurfaces(fewerCode);
    expect(corner.getShapes()).toHaveLength(1);
    expect(reach(corner.getShapes(), 'Z')).toEqual([0, 55]);

    routes.relayed = [];
    const pickedPath = { kind: 'edges', entities: [{ shapeId: body.id, sub: { type: 'edge', index: upright } }] };
    const toCurve = edit(curves(statement(7, 10)), { path: pickedPath });
    const curveText = await previewed(base, toCurve);
    expect(curveText).toMatch(/^sweep\(e\.sideEdges\(.+\), c\)\.surface\(\)$/);
    expect((await post(`${base}/apply-feature`, toCurve)).status).toBe(200);
    const curveCode = await written(base, code);
    expect(curveCode).toContain(`\nconst skin = ${curveText}.name('Skin')\n`);
    const [short] = builtSurfaces(curveCode);
    expect(reach(short.getShapes(), 'X')).toEqual([50, 60]);
  });

  it('reads several profiles back one slot each', async () => {
    const { scene, code, skin } = stage(`const skin = sweep(p, s, c).surface().name('Skin')`);
    const base = await serve(engineHost(scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(skin!), type: 'sweep', line: 11, column: 13 };

    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.body).toMatchObject({
      ok: true, feature: 'sweep',
      path: { kind: 'sketch', filePath: FILE, line: 5, column: 10 },
      profiles: [{ kind: 'sketch', filePath: FILE, line: 9, column: 10 }, { kind: 'sketch', filePath: FILE, line: 7, column: 10 }],
    });
  });

  it('reads a curve picked whole back as its statement', async () => {
    const { scene, code, skin } = stage(`const skin = sweep(p, c).surface().name('Skin')`);
    const base = await serve(engineHost(scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(skin!), type: 'sweep', line: 11, column: 13 };

    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.body).toMatchObject({
      ok: true, feature: 'sweep',
      path: { kind: 'sketch', filePath: FILE, line: 5, column: 10 }, profile: { kind: 'sketch', filePath: FILE, line: 7, column: 10 },
    });
  });
});
