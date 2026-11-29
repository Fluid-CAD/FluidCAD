// The revolve in surface mode — `revolve(…).surface()` — written, read back
// and edited by the server: the statement from a sketch, a curve picked
// whole and picked edges, one-way and symmetric, about a world axis, an
// axis statement and a picked edge; what a surface refuses, in the engine's
// words; its parse; an edit from a solid to a surface and back; the
// statements no dialog shows; and the preview request. The transform is
// exercised on code alone; the routes on a fake host, then on a scene the
// real engine built.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import revolve from '../../lib/core/revolve.js';
import curve from '../../lib/core/curve.js';
import { line } from '../../lib/core/2d/index.js';
import type { SceneObject } from '../../lib/common/scene-object.js';
import type { Scene } from '../../lib/rendering/scene.js';
import { ExtrudeBase } from '../../lib/features/extrude-base.js';
import { Revolve } from '../../lib/features/revolve.js';
import { RevolveSurface } from '../../lib/features/revolve-surface.js';
import { SurfaceMode } from '../../lib/features/surface-mode.js';
import { UnfillableProfile } from '../../lib/features/unfillable-profile.js';
import {
  applyFeatureEdit,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type FeatureStatementEditTarget,
  type OperandPick,
} from '../src/apply-feature-edit/index.ts';
import { SurfaceRequests } from '../src/routes/apply-feature/validate/surface.ts';
import {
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
type RevolveOptions = NonNullable<ApplyFeatureEditSpec['revolve']>;
type RevolveEdit = NonNullable<FeatureStatementEditTarget['revolve']>;

const solid = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'extrude', nameHint: 'e', bind: true });
/** A sketch or a curve picked whole, as the routes send one: hint `c`. */
const wire = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'wire', nameHint: 'c', bind: true });
const sketchProducer = (line: number, bind: boolean): Producer =>
  ({ line, column: 0, featureType: 'sketch', nameHint: 's', bind });
const axisProducer = (line: number): Producer =>
  ({ line, column: 10, featureType: 'axis', nameHint: 'a', bind: true });
/** `<producer>.<accessor>(<indices>)`. */
const bucket = (producer: number, accessor: string, ...indices: number[]): Part =>
  ({ producer, accessor, indices: indices.length > 0 ? indices : null, filterArgs: null });
const whole = (producer: number): OperandPick => ({ kind: 'producer', producer });
const selector = (part: number): OperandPick => ({ kind: 'selector', part });

/**
 * A cylinder `e` (line 4), a sketch `s` (line 5), a bridge `br` (line 6), an
 * axis `a` (line 7), a bridge no variable names (line 8) and an open sketch,
 * the last one drawn (line 9).
 */
const CODE = src(
  `import { sketch, circle, line, extrude, bridge, plane, revolve, axis } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { circle([0, 0], 20) })`,
  `const e = extrude(20)`,
  `const s = sketch(plane('xz', 30), () => { line([5, 5], [15, 15]) })`,
  `const br = bridge(e.endEdges(0).end(), s.start())`,
  `const a = axis('z')`,
  `bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')`,
  `sketch('xz', () => { line([10, 0], [20, 10]); line([20, 10], [10, 20]) })`,
);

/** The options of a surface revolve a half turn about Z, as a dialog sends them. */
const SURFACE: RevolveOptions = {
  op: 'new', surface: true, angle: 180, symmetric: false, thin: null, profile: 'implicit',
  axis: { kind: 'standard', axis: 'z' },
};

/** A create spec over {@link CODE}: the last sketch consumed implicitly unless the producers say otherwise. */
function createSpec(
  options: Partial<RevolveOptions> = {},
  producers: Producer[] = [sketchProducer(9, false)],
  parts: Part[] = [],
): ApplyFeatureEditSpec {
  return { feature: 'revolve', filePath: FILE, revolve: { ...SURFACE, ...options }, producers, parts, imports: [] };
}

/** The statement a create spec appends to {@link CODE}, its name chain left off. */
async function created(spec: ApplyFeatureEditSpec): Promise<string> {
  const result = await applyFeatureEdit(CODE, spec);
  expect(result.error).toBeUndefined();
  const lines = result.newCode.trimEnd().split('\n');
  const last = lines[lines.length - 1];
  expect(last.endsWith(`.name('Revolve 1')`), last).toBe(true);
  return last.slice(0, -`.name('Revolve 1')`.length);
}

describe('writing a surface revolve', () => {
  it('writes revolve(…).surface() from the last sketch, named as any revolve', async () => {
    expect(await created(createSpec())).toBe(`revolve('z', 180).surface()`);
    expect(await created(createSpec({ angle: 360 }))).toBe(`revolve('z').surface()`);
    expect(await created(createSpec({ angle: -90 }))).toBe(`revolve('z', -90).surface()`);
  });

  it('writes a sketch bound by its variable after the axis and the angle', async () => {
    expect(await created(createSpec({ profile: 'bound' }, [sketchProducer(5, true)]))).toBe(`revolve('z', 180, s).surface()`);
  });

  it('writes a curve picked whole by its variable, where the engine reads it as the profile, the angle at 360 or not', async () => {
    expect(await created(createSpec({ profile: 'curves', profilePicks: [whole(0)] }, [wire(6, 11)]))).toBe(`revolve('z', 180, br).surface()`);
    expect(await created(createSpec({ angle: 360, profile: 'curves', profilePicks: [whole(0)] }, [wire(6, 11)]))).toBe(`revolve('z', br).surface()`);
  });

  it('gives a curve no variable names its const', async () => {
    const result = await applyFeatureEdit(CODE, createSpec({ profile: 'curves', profilePicks: [whole(0)] }, [wire(8, 0)]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst c = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')\n`);
    expect(result.newCode).toContain(`\nrevolve('z', 180, c).surface().name('Revolve 1')\n`);
  });

  it('writes picked edges by their selector after the axis and the angle', async () => {
    const edges = createSpec({ profile: 'curves', profilePicks: [selector(0)] }, [solid(4, 10)], [bucket(0, 'endEdges', 0)]);
    expect(await created(edges)).toBe(`revolve('z', 180, e.endEdges(0)).surface()`);
    const full = createSpec({ angle: 360, profile: 'curves', profilePicks: [selector(0)] }, [solid(4, 10)], [bucket(0, 'endEdges', 0)]);
    expect(await created(full)).toBe(`revolve('z', e.endEdges(0)).surface()`);
  });

  it('writes a symmetric turn, an expression angle and every axis form', async () => {
    expect(await created(createSpec({ symmetric: true, angle: 90 }))).toBe(`revolve('z', 90).symmetric().surface()`);
    expect(await created(createSpec({ angle: 'turn / 2' }))).toBe(`revolve('z', turn / 2).surface()`);
    expect(await created(createSpec({ axis: { kind: 'axis', producer: 1 } }, [sketchProducer(9, false), axisProducer(7)])))
      .toBe(`revolve(a, 180).surface()`);
    // A picked axis is the first selector part; picked edges of the profile a later one.
    const pickedAxis = createSpec(
      { axis: { kind: 'selector' }, profile: 'curves', profilePicks: [selector(1)] },
      [solid(4, 10)],
      [bucket(0, 'sideEdges', 1), bucket(0, 'endEdges', 0)],
    );
    expect(await created(pickedAxis)).toBe(`revolve(axis(e.sideEdges(1)), 180, e.endEdges(0)).surface()`);
  });

  it('never writes thin walls, regions or an operation beside .surface()', async () => {
    expect(await created(createSpec({ op: 'remove', thin: [2, 1], regions: ['r1'] }))).toBe(`revolve('z', 180).surface()`);
    expect(await created(createSpec({ op: 'add', thin: [1] }))).toBe(`revolve('z', 180).surface()`);
  });

  it('writes a solid as it did before the flag, absent or false', async () => {
    const { surface: _surface, ...solidOptions } = SURFACE;
    const asSolid = (options: Partial<RevolveOptions>): ApplyFeatureEditSpec =>
      ({ ...createSpec(), revolve: { ...solidOptions, op: 'add', ...options } as RevolveOptions });
    expect(await created(asSolid({ thin: [2] }))).toBe(`revolve('z', 180).thin(2)`);
    expect(await created(asSolid({ surface: false, op: 'new', regions: ['r1'], symmetric: true })))
      .toBe(`revolve('z', 180).region('r1').symmetric().new()`);
    expect(await created(asSolid({ op: 'remove', angle: 360 }))).toBe(`revolve('z').remove()`);
  });

  it('refuses a spec no dialog sends: a scope for a surface, curves for a solid, a pick that is no curve, edges standing for the axis', async () => {
    const malformed = 'malformed revolve edit spec';
    const refusals: [ApplyFeatureEditSpec, string][] = [
      [createSpec({ scope: [1] }, [sketchProducer(9, false), solid(4, 10)]), `${malformed}: a surface is a body of its own and takes no scope`],
      [createSpec({ surface: false, profile: 'curves', profilePicks: [whole(0)] }, [wire(6, 11)]), `${malformed}: curves are the profile of a surface only`],
      [createSpec({ profile: 'curves', profilePicks: [whole(0)] }, [solid(4, 10)]),
        `${malformed}: the profile takes curves and edges: a pick references a statement that is neither`],
      [createSpec({ profile: 'curves', profilePicks: [selector(0)] }, [solid(4, 10)], [bucket(0, 'endFaces')]),
        `${malformed}: the profile takes curves and edges, not a face`],
      [createSpec({ axis: { kind: 'selector' }, profile: 'curves', profilePicks: [selector(0)] }, [solid(4, 10)], [bucket(0, 'endEdges', 0)]), malformed],
      [createSpec({ profile: 'curves', profilePicks: [selector(0)] }, [solid(4, 10)], [bucket(0, 'endEdges', 0), bucket(0, 'sideEdges', 1)]), malformed],
      [createSpec({ surface: 1 as never }), malformed],
      [createSpec({}, [wire(6, 11)]), malformed],
    ];
    for (const [spec, error] of refusals) {
      const result = await applyFeatureEdit(CODE, spec);
      expect(result, JSON.stringify(spec.revolve)).toEqual({ newCode: CODE, error });
    }
  });
});

// ---------------------------------------------------------------------------
// Reading it back.

/**
 * {@link CODE} with the surface revolves a dialog writes on lines 10 and up:
 * the ones the dialog shows, then the ones it leaves to the source.
 */
const WRITTEN = src(
  ...CODE.trimEnd().split('\n'),
  `revolve('z', 180).surface().name('Revolve 1')`,                                   // 10
  `const wall = revolve(a, 90, br).symmetric().surface().name('Wall').color('red')`, // 11
  `revolve('z', e.endEdges()).surface()`,                                            // 12
  `revolve(axis(e.sideEdges(1)), 45, select(edge().onPlane('xy', 20))).new().surface()`, // 13
  `revolve('z', 120, s).surface().symmetric()`,                                      // 14
  `revolve('z').surface(true)`,                                                      // 15
  `revolve('z').thin(1).surface()`,                                                  // 16
  `revolve('z').region('r1').surface()`,                                             // 17
  `revolve('z').surface().remove()`,                                                 // 18
  `revolve('z').surface().scope(e)`,                                                 // 19
  `revolve('z').surface().add()`,                                                    // 20
  `revolve('z').add().surface()`,                                                    // 21
  `revolve('z').surface().surface()`,                                                // 22
  `revolve('z', 90).surface().draft(2)`,                                             // 23
);

describe('reading a surface revolve back', () => {
  /** The reading of a plain half-turn revolve about Z, which every case below differs from by a few fields. */
  const plain = {
    feature: 'revolve', angle: 180, symmetric: false, thin: null, axisText: `'z'`, profileText: null,
    scopeTexts: [], scopeRefs: [], regions: [],
  };

  it('reads revolve(…).surface() as a surface, a body of its own, up to the chain', async () => {
    expect(await parseFeatureStatement(WRITTEN, 10)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true },
      statement: `revolve('z', 180).surface()`,
    });
  });

  it('reads the axis and the profile a surface is given as written: a curve, edges, a selection', async () => {
    expect(await parseFeatureStatement(WRITTEN, 11)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true, angle: 90, symmetric: true, axisText: 'a', profileText: 'br' },
      statement: 'revolve(a, 90, br).symmetric().surface()',
    });
    expect(await parseFeatureStatement(WRITTEN, 12)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true, angle: null, profileText: 'e.endEdges()' },
      statement: `revolve('z', e.endEdges()).surface()`,
    });
    expect(await parseFeatureStatement(WRITTEN, 13)).toEqual({
      ok: true,
      parsed: {
        ...plain, op: 'new', surface: true, angle: 45, axisText: 'axis(e.sideEdges(1))',
        profileText: `select(edge().onPlane('xy', 20))`,
      },
      statement: `revolve(axis(e.sideEdges(1)), 45, select(edge().onPlane('xy', 20))).new().surface()`,
    });
  });

  it('reads several profiles of a surface one by one, with the angle and without, and leaves a solid given several to the source', async () => {
    const several = src(...CODE.trimEnd().split('\n'), `revolve('z', 180, s, br, e.endEdges()).surface()`, `revolve(a, br, s).surface()`, `revolve('z', 180, s, br)`);
    expect(await parseFeatureStatement(several, 10)).toMatchObject({
      ok: true,
      parsed: { surface: true, angle: 180, axisText: `'z'`, profileText: 's, br, e.endEdges()', profileTexts: ['s', 'br', 'e.endEdges()'] },
      statement: `revolve('z', 180, s, br, e.endEdges()).surface()`,
    });
    expect(await parseFeatureStatement(several, 11)).toMatchObject({
      ok: true, parsed: { angle: null, axisText: 'a', profileText: 'br, s', profileTexts: ['br', 's'] },
    });
    expect(await parseFeatureStatement(several, 12)).toEqual({ ok: false, reason: 'the revolve has more arguments than the dialog understands' });
  });

  it('reads .surface() wherever it stands among the chains a dialog edits', async () => {
    expect(await parseFeatureStatement(WRITTEN, 14)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true, angle: 120, symmetric: true, profileText: 's' },
      statement: `revolve('z', 120, s).surface().symmetric()`,
    });
  });

  it('carries no surface field on a solid, so its reading is what it was', async () => {
    const code = src(...CODE.trimEnd().split('\n'), `revolve('z', 90, s).thin(2).remove()`);
    const parsed = await parseFeatureStatement(code, 10);
    expect(parsed).toEqual({
      ok: true,
      parsed: { ...plain, op: 'remove', angle: 90, thin: [2], profileText: 's' },
      statement: `revolve('z', 90, s).thin(2).remove()`,
    });
    expect(parsed.ok && 'surface' in parsed.parsed).toBe(false);
  });

  it('leaves to the source a statement that chains .surface() beside what a surface refuses, with the reasons an extrude gives', async () => {
    const reasons: [number, string][] = [
      [15, 'the .surface() chain takes no arguments — edit the statement in the source'],
      [16, 'a surface revolve() cannot chain .thin() — edit it in the source'],
      [17, 'a surface revolve() cannot chain .region() — edit it in the source'],
      [18, 'a surface revolve() cannot chain .remove() — edit it in the source'],
      [19, 'a surface revolve() cannot chain .scope() — edit it in the source'],
      [20, 'a surface revolve() cannot chain .add() — edit it in the source'],
      [21, 'a .surface() chain follows other calls the dialog cannot edit — edit the statement in the source instead'],
      [22, 'the statement chains .surface() twice'],
      [23, 'a surface revolve() cannot chain .draft() — edit it in the source'],
    ];
    for (const [line, reason] of reasons) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({ ok: false, reason });
    }
  });

  it('refuses an edit of such a statement with the same reason, and writes nothing', async () => {
    const spec: ApplyFeatureEditSpec = {
      feature: 'revolve', filePath: FILE, producers: [], parts: [], imports: [],
      edit: { line: 16, column: 0, revolve: { op: 'new', surface: true, angle: 90, symmetric: false, thin: null } },
    };
    const result = await applyFeatureEdit(WRITTEN, spec);
    expect(result).toEqual({ newCode: WRITTEN, error: 'a surface revolve() cannot chain .thin() — edit it in the source' });
  });
});

// ---------------------------------------------------------------------------
// Editing it.

/** The options of a solid revolve a half turn that adds, as a dialog sends them. */
const SOLID: RevolveEdit = { op: 'add', angle: 180, symmetric: false, thin: null };

/** An edit of the revolve statement on `line` of `code`. */
function editSpec(line: number, revolveEdit: RevolveEdit, producers: Producer[] = [], parts: Part[] = []): ApplyFeatureEditSpec {
  return { feature: 'revolve', filePath: FILE, producers, parts, imports: [], edit: { line, column: 0, revolve: revolveEdit } };
}

/** {@link CODE} with `statement` on line 10; answers that statement after `spec` is applied. */
async function edited(statement: string, revolveEdit: RevolveEdit, producers: Producer[] = [], parts: Part[] = []): Promise<string> {
  const code = `${CODE}${statement}\n`;
  const result = await applyFeatureEdit(code, editSpec(10, revolveEdit, producers, parts));
  expect(result.error).toBeUndefined();
  const lines = result.newCode.split('\n');
  expect(lines.slice(1, 3)).toEqual(code.split('\n').slice(1, 3));
  return lines.find(text => text.includes('revolve(') && !text.startsWith('import'))!;
}

describe('editing between a solid and a surface', () => {
  const toSurface: RevolveEdit = { ...SOLID, op: 'new', surface: true };

  it('turns a solid into a surface: thin, regions, the operation and the scope go, the rest stays', async () => {
    const statement = `const wall = revolve(a, 90, s).region('r1').symmetric().thin(2).remove().scope(e).name('Wall').color('red') // the wall`;
    expect(await edited(statement, { ...toSurface, angle: 90, symmetric: true }))
      .toBe(`const wall = revolve(a, 90, s).symmetric().surface().name('Wall').color('red') // the wall`);
  });

  it('drops them whatever the edit still holds: the statement written is a surface\'s', async () => {
    const statement = `const wall = revolve('z', 180, s).thin(2).new().scope(e).name('Wall')`;
    const loaded: RevolveEdit = { ...toSurface, op: 'remove', thin: [2], regions: ['r1'] };
    expect(await edited(statement, loaded)).toBe(`const wall = revolve('z', 180, s).surface().name('Wall')`);
  });

  it('turns a surface back into a solid: .surface() goes and the solid options sent are written', async () => {
    const statement = `const wall = revolve('z', 90, s).symmetric().surface().name('Wall').color('red') // the wall`;
    expect(await edited(statement, { ...SOLID, angle: 90, symmetric: true, thin: [1, 2] }))
      .toBe(`const wall = revolve('z', 90, s).symmetric().thin(1, 2).name('Wall').color('red') // the wall`);
    expect(await edited(statement, { ...SOLID, angle: 90, op: 'new', surface: false }))
      .toBe(`const wall = revolve('z', 90, s).new().name('Wall').color('red') // the wall`);
    expect(await edited(statement, { ...SOLID, angle: 90, op: 'remove' }))
      .toBe(`const wall = revolve('z', 90, s).remove().name('Wall').color('red') // the wall`);
  });

  it('changes the angle and keeps the profile argument as written, whatever it is', async () => {
    expect(await edited(`revolve('z', 180, e.endEdges( 0 )).surface().name('Revolve 1')`, { ...toSurface, angle: 90 }))
      .toBe(`revolve('z', 90, e.endEdges( 0 )).surface().name('Revolve 1')`);
    expect(await edited(`revolve('z', 180, select(edge().onPlane('xy', 20))).surface()`, { ...toSurface, angle: 360 }))
      .toBe(`revolve('z', select(edge().onPlane('xy', 20))).surface()`);
    expect(await edited(`revolve(a, br).surface()`, { ...toSurface, angle: 45, symmetric: true }))
      .toBe(`revolve(a, 45, br).symmetric().surface()`);
    expect(await edited(`revolve('z').surface()`, { ...toSurface, angle: -30 })).toBe(`revolve('z', -30).surface()`);
  });

  it('writes nothing new for an edit that leaves a surface as it is', async () => {
    const statement = `revolve(a, 90, br).symmetric().surface().name('Wall')`;
    expect(await edited(statement, { ...toSurface, angle: 90, symmetric: true })).toBe(statement);
  });

  it('re-sources the profile from a sketch to a curve, to picked edges, and back to a sketch; and the axis beside picked edges', async () => {
    const curves = (pick: OperandPick): RevolveEdit => ({ ...toSurface, profile: { kind: 'curves', picks: [pick] } });

    expect(await edited(`revolve('z', 180, s).surface()`, curves(whole(0)), [wire(6, 11)])).toBe(`revolve('z', 180, br).surface()`);
    expect(await edited(`revolve('z', 180).surface()`, curves(whole(0)), [wire(6, 11)])).toBe(`revolve('z', 180, br).surface()`);
    expect(await edited(`revolve('z', 180, br).surface()`, curves(selector(0)), [solid(4, 10)], [bucket(0, 'endEdges', 0)]))
      .toBe(`revolve('z', 180, e.endEdges(0)).surface()`);
    expect(await edited(`revolve('z', 180, e.endEdges(0)).surface()`, { ...toSurface, profile: { kind: 'sketch', producer: 0 } }, [sketchProducer(5, true)]))
      .toBe(`revolve('z', 180, s).surface()`);
    // A re-picked axis is the first part, the re-picked edges the next.
    expect(await edited(
      `revolve('z', 180, br).surface()`,
      { ...curves(selector(1)), axis: { kind: 'selector' } },
      [solid(4, 10)],
      [bucket(0, 'sideEdges', 1), bucket(0, 'endEdges', 0)],
    )).toBe(`revolve(axis(e.sideEdges(1)), 180, e.endEdges(0)).surface()`);
  });

  it('binds a re-picked curve no variable names', async () => {
    const code = `${CODE}revolve('z', 180, s).surface()\n`;
    const spec = editSpec(10, { ...toSurface, profile: { kind: 'curves', picks: [whole(0)] } }, [wire(8, 0)]);
    const result = await applyFeatureEdit(code, spec);

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst c = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')\n`);
    expect(result.newCode).toContain(`\nrevolve('z', 180, c).surface()\n`);
  });

  it('refuses an edit no dialog sends: a scope for a surface, curves for a solid, a pick that is no curve, edges standing for the axis', async () => {
    const malformed = 'malformed revolve edit spec';
    const code = `${CODE}revolve('z', 180, s)\n`;
    const refusals: [RevolveEdit, { producers: Producer[]; parts: Part[] }, string][] = [
      [{ ...toSurface, scope: [{ kind: 'verbatim', sourceIndex: 0 }] }, { producers: [], parts: [] },
        `${malformed}: a surface is a body of its own and takes no scope`],
      [{ ...SOLID, profile: { kind: 'curves', picks: [whole(0)] } }, { producers: [wire(6, 11)], parts: [] },
        `${malformed}: curves are the profile of a surface only`],
      [{ ...toSurface, profile: { kind: 'curves', picks: [selector(0)] } }, { producers: [solid(4, 10)], parts: [bucket(0, 'endFaces')] },
        `${malformed}: the profile takes curves and edges, not a face`],
      [{ ...toSurface, profile: { kind: 'curves', picks: [whole(0)] } }, { producers: [solid(4, 10)], parts: [] },
        `${malformed}: the profile takes curves and edges: a pick references a statement that is neither`],
      [{ ...toSurface, axis: { kind: 'selector' }, profile: { kind: 'curves', picks: [selector(0)] } },
        { producers: [solid(4, 10)], parts: [bucket(0, 'endEdges', 0)] }, `${malformed}: a re-picked axis is exactly one part`],
      [{ ...toSurface, profile: { kind: 'curves', picks: [whole(0)] } }, { producers: [wire(6, 11), solid(4, 10)], parts: [bucket(1, 'endEdges')] },
        `${malformed}: selector parts without a re-sourced axis`],
      [{ ...toSurface, surface: 1 as never }, { producers: [], parts: [] }, malformed],
    ];
    for (const [revolveEdit, { producers, parts }, error] of refusals) {
      const result = await applyFeatureEdit(code, editSpec(10, revolveEdit, producers, parts));
      expect(result, JSON.stringify(revolveEdit)).toEqual({ newCode: code, error });
    }
  });
});

// ---------------------------------------------------------------------------
// The words of a refusal: the engine's, which the routes say unchanged.

/** The engine's refusal of one chained call beside `.surface()` on a revolve. */
const refusedCall = (call: 'thin' | 'region' | 'add' | 'remove' | 'scope'): string =>
  engineSays(() => SurfaceMode.refuseSolidCalls(new Set([call]), 'revolve'));

const NO_FACE_REFUSAL = 'revolve: the source has no face to revolve.';

describe("the engine's words for what a surface revolve refuses", () => {
  it('are the texts the routes answer with', () => {
    expect(refusedCall('thin')).toBe('revolve: .thin() does not apply to a surface.');
    expect(refusedCall('region')).toBe('revolve: .region() does not apply to a surface.');
    expect(refusedCall('add')).toBe('revolve: a surface is always a separate body; remove .add().');
    expect(refusedCall('remove')).toBe('revolve: a surface is always a separate body; remove .remove().');
    expect(refusedCall('scope')).toBe('revolve: a surface is always a separate body; remove .scope().');
    expect(said(UnfillableProfile.noFace(RevolveSurface.NAME, false))).toBe(NO_FACE_REFUSAL);
    expect(engineSays(() => RevolveSurface.refuseSolidValues({ thin: true, region: true }))).toBe(refusedCall('thin'));
  });

  it('are read by the helper every profile feature asks, by its name and what the request holds', () => {
    const request = (options: Partial<Parameters<typeof SurfaceRequests.kindRefusal>[1]>) => SurfaceRequests.kindRefusal(
      'revolve',
      { surface: true, curvesProfile: false, op: 'new', thin: null, ...options },
      () => UnfillableProfile.noFace('revolve', false),
    );
    expect(request({})).toBeNull();
    expect(request({ curvesProfile: true })).toBeNull();
    expect(request({ thin: [1] })).toBe(refusedCall('thin'));
    // What shapes the solid is named before what places it, whatever the order given.
    expect(request({ op: 'add', scope: 1, regions: 2 })).toBe(refusedCall('region'));
    expect(request({ op: 'remove', scope: 1 })).toBe(refusedCall('remove'));
    expect(request({ surface: false, curvesProfile: true })).toBe(NO_FACE_REFUSAL);
    expect(request({ surface: false, op: 'add', thin: [1], scope: 1 })).toBeNull();
    expect(SurfaceRequests.picked({ scope: [{}, {}], regions: 'r1' })).toEqual({ scope: 2, regions: 0 });
  });
});

// ---------------------------------------------------------------------------
// The routes over a fake host.

const routes = new ProfileFeatureRoutes(FILE);

/**
 * A fake of the engine's pick synthesis, as it merges: the picks of one call
 * become one selector of the cylinder on line 4 — a picked axis
 * `e.sideEdges(i)`, picked profile edges `e.endEdges(i, j)`.
 */
const fakeServer = routes.fakeHost((picks, feature) => {
  const indices = picks.map(pick => pick.sub.index);
  const accessor = feature === 'revolve' ? 'sideEdges' : 'endEdges';
  return { producers: [solid(4, 10)], parts: [bucket(0, accessor, ...indices)], args: `e.${accessor}(${indices.join(', ')})` };
});

const serve = (host: unknown) => routes.serve(host);
const written = (base: string, code: string) => routes.written(base, code);
const previewed = (base: string, body: Record<string, unknown>) => routes.previewed(base, body);

const statement = (line: number, column: number) => ({ kind: 'statement', filePath: FILE, line, column });
const edgePick = (index: number, shapeId = 'body') => ({ kind: 'edge', shapeId, index });
const axisEdge = (index: number) => ({ kind: 'edge', entity: { shapeId: 'body', sub: { type: 'edge', index } } });
const sketchAt = (line: number, mode: 'active' | 'bound') => ({ mode, filePath: FILE, line, column: 0 });
const curves = (...picks: unknown[]) => ({ mode: 'curves', picks });
const target = (line: number) => ({ filePath: FILE, line, column: 0 });
const Z = { kind: 'standard', axis: 'z' };

/** A create request for a surface a half turn about Z from the last sketch, as the dialog sends it. */
const SURFACE_REQUEST = { feature: 'revolve', op: 'new', surface: true, angle: 180, axis: Z, profile: sketchAt(9, 'active') };

beforeEach(() => {
  routes.reset(CODE);
});

afterEach(async () => {
  await routes.close();
});

describe('the routes', () => {
  it('writes a surface from the active sketch and from a bound one, without synthesis', async () => {
    const base = await serve(fakeServer);

    expect(await previewed(base, SURFACE_REQUEST)).toBe(`revolve('z', 180).surface()`);
    expect(await previewed(base, { ...SURFACE_REQUEST, angle: 360 })).toBe(`revolve('z').surface()`);
    expect(await previewed(base, { ...SURFACE_REQUEST, profile: sketchAt(5, 'bound') })).toBe(`revolve('z', 180, s).surface()`);
    expect(await previewed(base, { ...SURFACE_REQUEST, angle: 90, symmetric: true })).toBe(`revolve('z', 90).symmetric().surface()`);

    expect((await post(`${base}/apply-feature`, SURFACE_REQUEST)).status).toBe(200);
    expect(routes.relayed[0].spec.revolve).toMatchObject({ op: 'new', surface: true, angle: 180, profile: 'implicit', scope: [] });
    expect(routes.relayed[0].spec.producers).toEqual([sketchProducer(9, false)]);
    expect(await written(base, CODE)).toBe(`${CODE}revolve('z', 180).surface().name('Revolve 1')\n`);
    expect(routes.synthesized).toEqual([]);
  });

  it('writes a curve picked whole by its variable after the axis and the angle, one-way, full and symmetric', async () => {
    const base = await serve(fakeServer);
    const request = { ...SURFACE_REQUEST, profile: curves(statement(6, 11)) };

    expect(await previewed(base, request)).toBe(`revolve('z', 180, br).surface()`);
    expect(await previewed(base, { ...request, angle: 360 })).toBe(`revolve('z', br).surface()`);
    expect(await previewed(base, { ...request, angle: 90, symmetric: true })).toBe(`revolve('z', 90, br).symmetric().surface()`);

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'revolve',
      revolve: { surface: true, profile: 'curves', profilePicks: [{ kind: 'producer', producer: 0 }], axis: Z },
      producers: [wire(6, 11)],
      parts: [],
    });
    expect('regionPicks' in routes.relayed[0].spec.revolve).toBe(false);
    expect(await written(base, CODE)).toBe(`${CODE}revolve('z', 180, br).surface().name('Revolve 1')\n`);
    expect(routes.synthesized).toEqual([]);
  });

  it('gives a curve no variable names its const, and takes a sketch picked the same way', async () => {
    const base = await serve(fakeServer);

    const unnamed = { ...SURFACE_REQUEST, profile: curves(statement(8, 0)) };
    expect(await previewed(base, unnamed)).toBe(`revolve('z', 180, c).surface()`);
    expect((await post(`${base}/apply-feature`, unnamed)).status).toBe(200);
    const newCode = await written(base, CODE);
    expect(newCode).toContain(`\nconst c = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')\n`);
    expect(newCode).toContain(`\nrevolve('z', 180, c).surface().name('Revolve 1')\n`);

    expect(await previewed(base, { ...SURFACE_REQUEST, profile: curves(statement(5, 10)) })).toBe(`revolve('z', 180, s).surface()`);
  });

  it('synthesizes picked edges together into the one argument after the axis and the angle', async () => {
    const base = await serve(fakeServer);
    const request = { ...SURFACE_REQUEST, profile: curves(edgePick(1), edgePick(3)) };

    expect(await previewed(base, request)).toBe(`revolve('z', 180, e.endEdges(1, 3)).surface()`);
    expect(await previewed(base, { ...request, angle: 360 })).toBe(`revolve('z', e.endEdges(1, 3)).surface()`);
    expect(routes.synthesized.map(call => [call.picks.map(pick => pick.sub), call.feature])).toEqual(Array.from({ length: 2 }, () => [
      [{ type: 'edge', index: 1 }, { type: 'edge', index: 3 }], 'curve',
    ]));

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      revolve: { surface: true, profile: 'curves', profilePicks: [{ kind: 'selector', part: 0 }] },
      producers: [solid(4, 10)],
      parts: [bucket(0, 'endEdges', 1, 3)],
    });
    expect(await written(base, CODE)).toBe(`${CODE}revolve('z', 180, e.endEdges(1, 3)).surface().name('Revolve 1')\n`);
  });

  it('takes every axis form beside curves: an axis statement, and a picked edge synthesized before the profile', async () => {
    const base = await serve(fakeServer);
    const axisStatement = { kind: 'axis', filePath: FILE, line: 7, column: 10 };

    expect(await previewed(base, { ...SURFACE_REQUEST, axis: axisStatement, profile: curves(statement(6, 11)) }))
      .toBe(`revolve(a, 180, br).surface()`);

    const picked = { ...SURFACE_REQUEST, axis: axisEdge(2), profile: curves(edgePick(1)) };
    expect(await previewed(base, picked)).toBe(`revolve(axis(e.sideEdges(2)), 180, e.endEdges(1)).surface()`);
    routes.synthesized = [];
    expect((await post(`${base}/apply-feature`, picked)).status).toBe(200);
    expect(routes.synthesized.map(call => call.feature)).toEqual(['revolve', 'curve']);
    expect(routes.relayed[0].spec).toMatchObject({
      revolve: { surface: true, axis: { kind: 'selector' }, profile: 'curves', profilePicks: [{ kind: 'selector', part: 1 }] },
      producers: [solid(4, 10)],
      parts: [bucket(0, 'sideEdges', 2), bucket(0, 'endEdges', 1)],
      imports: ['axis'],
    });
    expect(await written(base, CODE)).toBe(`${CODE}revolve(axis(e.sideEdges(2)), 180, e.endEdges(1)).surface().name('Revolve 1')\n`);

    expect(await post(`${base}/apply-feature`, { ...SURFACE_REQUEST, axis: { ...axisStatement, filePath: '/ws/other.fluid.js' }, profile: curves(statement(6, 11)) }))
      .toEqual({ status: 400, body: { error: 'the axis and the profile live in different files' } });
  });

  it('writes several picks one argument each, in pick order: a curve and a sketch, a curve and edges, edges two selectors name', async () => {
    const base = await serve(fakeServer);
    const two = { ...SURFACE_REQUEST, profile: curves(statement(6, 11), statement(5, 10)) };
    const twoText = await previewed(base, two);
    expect(twoText).toMatch(/^revolve\('z', (\d+, )?br, s\)\.surface\(\)$/);
    expect(await previewed(base, { ...SURFACE_REQUEST, profile: curves(statement(6, 11), edgePick(1), statement(5, 10), edgePick(3)) }))
      .toBe(twoText.replace('br, s', 'br, e.endEdges(1, 3), s'));

    expect((await post(`${base}/apply-feature`, two)).status).toBe(200);
    expect(routes.relayed[0].spec.revolve).toMatchObject({
      surface: true, profile: 'curves', profilePicks: [{ kind: 'producer', producer: 0 }, { kind: 'producer', producer: 1 }],
    });
    expect(await written(base, CODE)).toBe(`${CODE}${twoText}.name('Revolve 1')\n`);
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
      .toBe(twoText.replace('br, s', 'e.endEdges(0), e.sideEdges(1)'));
  });

  it("passes on the engine's refusal of a pick, and a scene that is not rendered", async () => {
    const refusing = { ...fakeServer, synthesizeApplyFeature: () => ({ ok: false, reason: 'curve takes edges — pick edges only', pick: { shapeId: 'body' } }) };
    const base = await serve(refusing);
    expect(await post(`${base}/apply-feature`, { ...SURFACE_REQUEST, profile: curves(edgePick(1)) }))
      .toEqual({ status: 422, body: { success: false, reason: 'curve takes edges — pick edges only', pick: { shapeId: 'body' } } });
    await routes.close();

    const unrendered = await serve({ ...fakeServer, synthesizeApplyFeature: (): null => null });
    expect(await post(`${unrendered}/apply-feature`, { ...SURFACE_REQUEST, profile: curves(edgePick(1)) }))
      .toEqual({ status: 404, body: { success: false, reason: 'No rendered scene' } });
  });

  it("refuses a surface together with what a surface cannot carry, in the engine's words, before anything is written", async () => {
    const base = await serve(fakeServer);
    const scope = [{ filePath: FILE, line: 4, column: 10 }];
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
    expect(await previewed(base, { ...SURFACE_REQUEST, thin: null, scope: [], regions: [], symmetric: true }))
      .toBe(`revolve('z', 180).symmetric().surface()`);
    expect(await previewed(base, { ...SURFACE_REQUEST, angle: -45 })).toBe(`revolve('z', -45).surface()`);
    expect(await previewed(base, { ...SURFACE_REQUEST, angle: 'turn / 2' })).toBe(`revolve('z', turn / 2).surface()`);
  });

  it('refuses curves as the profile of a solid, a zero angle, a malformed flag and malformed picks', async () => {
    const base = await serve(fakeServer);
    const solidRequest = { feature: 'revolve', op: 'add', angle: 180, axis: Z, profile: curves(statement(6, 11)) };
    const refusals: [Record<string, unknown>, string | RegExp][] = [
      [solidRequest, NO_FACE_REFUSAL],
      [{ ...solidRequest, surface: false }, NO_FACE_REFUSAL],
      [{ ...solidRequest, op: 'new' }, NO_FACE_REFUSAL],
      [{ ...solidRequest, op: 'remove' }, NO_FACE_REFUSAL],
      [{ ...SURFACE_REQUEST, angle: 0 }, 'angle must be a nonzero sweep angle in degrees'],
      [{ ...SURFACE_REQUEST, surface: 'yes' }, 'surface must be a boolean'],
      [{ ...SURFACE_REQUEST, profile: curves() }, /^profile\.picks must be a non-empty list of picks/],
      [{ ...SURFACE_REQUEST, profile: { mode: 'curves' } }, /^profile\.picks must be a non-empty list of picks/],
      [{ ...SURFACE_REQUEST, profile: curves({ kind: 'face', shapeId: 'body', index: 0 }) }, 'profile.picks takes curves and edges, not a face'],
      [{ ...SURFACE_REQUEST, profile: curves({ kind: 'edge', shapeId: 'body' }) }, 'profile.picks holds a edge pick without its {shapeId, index}'],
      [{ ...SURFACE_REQUEST, profile: { mode: 'face', entity: { shapeId: 'body', sub: { type: 'face', index: 0 } } } },
        `profile must be {mode: "active"|"bound", filePath, line} of the sketch, or {mode: "curves", picks} of a surface's curve or edges`],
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
    expect(routes.synthesized).toEqual([]);
    expect(routes.relayed).toEqual([]);
  });

  it('writes a solid as before the flag, which the spec then does not carry', async () => {
    const base = await serve(fakeServer);
    const solidRequest = { feature: 'revolve', op: 'remove', angle: 90, thin: [2], axis: Z, profile: sketchAt(5, 'bound') };

    for (const surface of [undefined, false, null]) {
      routes.relayed = [];
      const request = { ...solidRequest, ...(surface === undefined ? {} : { surface }) };
      expect(await previewed(base, request)).toBe(`revolve('z', 90, s).thin(2).remove()`);
      expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
      expect('surface' in routes.relayed[0].spec.revolve).toBe(false);
      expect(routes.relayed[0].spec.revolve).toMatchObject({ profile: 'bound', regionPicks: [] });
    }
  });

  describe('editing', () => {
    /** {@link CODE} with the statements the edits below rewrite on lines 10 and up. */
    const EDITED = src(
      ...CODE.trimEnd().split('\n'),
      `const wall = revolve(a, 90, s).region('r1').symmetric().thin(2).remove().scope(e).name('Wall').color('red') // the wall`, // 10
      `const skin = revolve('z', 120, br).symmetric().surface().name('Skin').color('blue') // the skin`, // 11
      `revolve('z').thin(1).surface()`,                                               // 12
    );
    /** An edit of the statement on `line`: a surface a half turn about its own axis unless `options` say otherwise. */
    const edit = (line: number, options: Record<string, unknown> = {}) =>
      ({ feature: 'revolve', edit: target(line), op: 'new', surface: true, angle: 180, ...options });

    beforeEach(() => {
      routes.currentCode = EDITED;
    });

    it('turns a solid into a surface: thin, regions, the operation and the scope go; the axis, the angle, symmetric, comments, name, chains and the binding stay', async () => {
      const base = await serve(fakeServer);
      const request = edit(10, { angle: 90, symmetric: true });

      expect(await previewed(base, request)).toBe('revolve(a, 90, s).symmetric().surface()');
      expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.revolve).toMatchObject({ op: 'new', surface: true, regionPicks: [] });
      expect(await written(base, EDITED)).toBe(EDITED.replace(
        `const wall = revolve(a, 90, s).region('r1').symmetric().thin(2).remove().scope(e).name('Wall').color('red') // the wall`,
        `const wall = revolve(a, 90, s).symmetric().surface().name('Wall').color('red') // the wall`,
      ));
    });

    it('turns a surface back into a solid: .surface() goes, the solid options sent are written', async () => {
      const base = await serve(fakeServer);
      const back = { feature: 'revolve', edit: target(11), op: 'add', angle: 120, symmetric: true, thin: [1] };

      expect(await previewed(base, back)).toBe(`revolve('z', 120, br).symmetric().thin(1)`);
      expect(await previewed(base, { ...back, surface: false, op: 'new', thin: null })).toBe(`revolve('z', 120, br).symmetric().new()`);
      expect(await previewed(base, { ...back, op: 'remove', thin: null })).toBe(`revolve('z', 120, br).symmetric().remove()`);

      expect((await post(`${base}/apply-feature`, back)).status).toBe(200);
      expect('surface' in routes.relayed[0].spec.edit.revolve).toBe(false);
      expect(await written(base, EDITED)).toBe(EDITED.replace(
        `const skin = revolve('z', 120, br).symmetric().surface().name('Skin').color('blue') // the skin`,
        `const skin = revolve('z', 120, br).symmetric().thin(1).name('Skin').color('blue') // the skin`,
      ));
    });

    it('changes only the angle of a surface: the profile argument stays as written, and an unchanged edit writes nothing', async () => {
      const base = await serve(fakeServer);

      expect(await previewed(base, edit(11, { angle: 45, symmetric: true }))).toBe(`revolve('z', 45, br).symmetric().surface()`);
      expect(await previewed(base, edit(11, { angle: 360 }))).toBe(`revolve('z', br).surface()`);

      const same = edit(11, { angle: 120, symmetric: true, expectedStatement: `revolve('z', 120, br).symmetric().surface()` });
      expect((await post(`${base}/apply-feature`, same)).status).toBe(200);
      expect(await written(base, EDITED)).toBe(EDITED);
    });

    it('re-sources the profile to a curve, to picked edges against the scene before the statement, and to a sketch, and the axis beside the edges', async () => {
      const base = await serve(fakeServer);
      const before = { index: 7, type: 'revolve', line: 11, column: 13 };

      expect(await previewed(base, edit(11, { profile: curves(statement(8, 0)) }))).toBe(`revolve('z', 180, c).surface()`);
      expect(await previewed(base, edit(11, { profile: sketchAt(5, 'bound') }))).toBe(`revolve('z', 180, s).surface()`);
      expect(routes.synthesized).toEqual([]);

      const edges = edit(11, { profile: curves(edgePick(2), edgePick(4)) });
      expect(await post(`${base}/apply-feature`, edges))
        .toEqual({ status: 400, body: { error: 'before is required when an edit re-picks geometry' } });
      expect(await previewed(base, { ...edges, before })).toBe(`revolve('z', 180, e.endEdges(2, 4)).surface()`);
      expect(routes.synthesized.map(call => [call.picks.map(pick => pick.sub.index), call.feature, call.before])).toEqual([[[2, 4], 'curve', before]]);

      expect((await post(`${base}/apply-feature`, { ...edges, before })).status).toBe(200);
      expect(routes.relayed[0].spec.edit.revolve.profile).toEqual({ kind: 'curves', picks: [{ kind: 'selector', part: 0 }] });
      expect(await written(base, EDITED)).toContain(`\nconst skin = revolve('z', 180, e.endEdges(2, 4)).surface().name('Skin').color('blue') // the skin\n`);

      // A re-picked axis is synthesized first, whatever the order: the first part.
      routes.relayed = [];
      const both = { ...edges, before, axis: axisEdge(3) };
      expect(await previewed(base, both)).toBe(`revolve(axis(e.sideEdges(3)), 180, e.endEdges(2, 4)).surface()`);
      expect((await post(`${base}/apply-feature`, both)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.revolve).toMatchObject({
        axis: { kind: 'selector' }, profile: { kind: 'curves', picks: [{ kind: 'selector', part: 1 }] },
      });
    });

    it("refuses an edit to a surface together with what a surface cannot carry, in the engine's words", async () => {
      const base = await serve(fakeServer);
      const refusals: [Record<string, unknown>, string][] = [
        [{ thin: [2] }, refusedCall('thin')],
        [{ regions: [{ name: 'r1' }] }, refusedCall('region')],
        [{ op: 'add' }, refusedCall('add')],
        [{ op: 'remove' }, refusedCall('remove')],
        [{ scope: [{ kind: 'verbatim', sourceIndex: 0 }] }, refusedCall('scope')],
        [{ surface: 'yes' }, 'surface must be a boolean'],
      ];
      for (const [options, error] of refusals) {
        expect(await post(`${base}/apply-feature`, edit(10, options)), JSON.stringify(options)).toEqual({ status: 400, body: { error } });
      }
      const solidCurves = { feature: 'revolve', edit: target(10), op: 'add', angle: 90, profile: curves(statement(6, 11)) };
      expect(await post(`${base}/apply-feature`, solidCurves)).toEqual({ status: 400, body: { error: NO_FACE_REFUSAL } });
      expect(routes.relayed).toEqual([]);
    });

    it('re-sources the profile to several picks, keeps an argument of the statement among them, and refuses a statement the dialog cannot show', async () => {
      const base = await serve(fakeServer);

      const several = await previewed(base, edit(11, { profile: curves(statement(6, 11), statement(5, 10)) }));
      expect(several).toMatch(/, br, s\)\.surface\(\)$/);
      const kept = await previewed(base, edit(11, { profile: curves(statement(5, 10), { kind: 'verbatim', sourceIndex: 0 }) }));
      expect(kept).toMatch(/, s, \w+\)\.surface\(\)$/);
      expect(await post(`${base}/apply-feature`, edit(11, { profile: curves({ kind: 'verbatim', sourceIndex: 1 }) }))).toMatchObject({
        status: 422, body: { success: false, reason: 'malformed revolve edit spec: the profile keeps an argument the statement does not have' },
      });

      const unreadable = 'a surface revolve() cannot chain .thin() — edit it in the source';
      expect(await post(`${base}/apply-feature`, edit(12))).toEqual({ status: 422, body: { success: false, reason: unreadable } });
      expect(await post(`${base}/feature/parse`, { line: 12, filePath: FILE })).toEqual({ status: 422, body: { error: unreadable } });
      expect(routes.relayed).toEqual([]);
    });

    it('drops the region chain with the declarations it alone named, whether or not the edit says which regions', async () => {
      const code = src(
        `import { sketch, circle, revolve, region, far } from 'fluidcad/core'`,
        ``,
        `const s = sketch('xz', () => {`,
        `  const a = circle([40, 0], 10)`,
        `  const b = circle([45, 0], 10)`,
        `  region('lens', a, b)`,
        `  region('right', far(a), b)`,
        `})`,
        `revolve('z', 90, s).region('lens', 'right').name('Revolve 1')`,
        `revolve('z', 45, s).region('right').name('Revolve 2')`,
      );
      routes.currentCode = code;
      const base = await serve(fakeServer);
      const sketchLoc = { filePath: FILE, line: 3, column: 10 };

      for (const regions of [undefined, []]) {
        routes.relayed = [];
        const request = { ...edit(9, { angle: 90, regionSketch: sketchLoc }), ...(regions ? { regions } : {}) };
        expect(await previewed(base, request)).toBe(`revolve('z', 90, s).surface()`);
        expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
        const newCode = await written(base, code);
        expect(newCode).toContain(`\nrevolve('z', 90, s).surface().name('Revolve 1')\n`);
        expect(newCode).not.toContain(`region('lens'`);
        // Another statement still names it.
        expect(newCode).toContain(`  region('right', far(a), b)\n`);
        expect(newCode).toContain(`\nrevolve('z', 45, s).region('right').name('Revolve 2')\n`);
      }
    });

    it('reads a surface statement for the dialog: the flag, a body of its own, the axis and the profile as written', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/feature/parse`, { line: 11, filePath: FILE })).toEqual({
        status: 200,
        body: {
          ok: true,
          parsed: {
            feature: 'revolve', op: 'new', surface: true, angle: 120, symmetric: true, thin: null,
            axisText: `'z'`, profileText: 'br', scopeTexts: [], scopeRefs: [], regions: [],
          },
          statement: `revolve('z', 120, br).symmetric().surface()`,
        },
      });
      const solidRow = await post(`${base}/feature/parse`, { line: 10, filePath: FILE });
      expect(solidRow.body.parsed).toMatchObject({ feature: 'revolve', op: 'remove' });
      expect('surface' in solidRow.body.parsed).toBe(false);
    });
  });

  describe('the preview', () => {
    const ghost = { feature: 'revolve', op: 'new', surface: true, angle: 180, axis: Z, profile: { filePath: FILE, line: 9 } };

    it('hands the engine the flag with the angle and the axis, and answers its surfaces', async () => {
      const base = await serve(fakeServer);
      const result = await post(`${base}/feature-ghost`, { ...ghost, symmetric: true });

      expect(result).toEqual({ status: 200, body: { success: true, solids: [{ kind: 'surface', meshes: [] }] } });
      expect(routes.received).toEqual({
        feature: 'revolve', op: 'new', surface: true, angle: 180, symmetric: true, thin: null,
        profile: { filePath: FILE, line: 9 }, axis: { kind: 'standard', axis: 'z' },
      });
    });

    it('hands it picked edges as the profile, in the order sent, beside any axis', async () => {
      const base = await serve(fakeServer);
      const edges = [{ shapeId: 's1', index: 4 }, { shapeId: 's1', index: 0 }, { shapeId: 's2', index: 7 }];
      const axis = { kind: 'edge', shapeId: 's1', index: 2 };
      const result = await post(`${base}/feature-ghost`, { ...ghost, axis, profile: { kind: 'edges', edges } });

      expect(result.status).toBe(200);
      expect(routes.received).toMatchObject({ feature: 'revolve', surface: true, axis, profile: { kind: 'edges', edges } });
    });

    it('asks for a solid without the flag: absent, false and null alike', async () => {
      const base = await serve(fakeServer);
      for (const surface of [undefined, false, null]) {
        routes.received = undefined;
        await post(`${base}/feature-ghost`, { ...ghost, op: 'add', surface });
        expect(routes.received).toMatchObject({ feature: 'revolve', op: 'add' });
        expect('surface' in (routes.received as object)).toBe(false);
      }
    });

    it("passes on the engine's refusal marked for the user, and an unmarked one", async () => {
      const marked = { ...fakeServer, featureGhost: async () => ({ status: 422, reason: 'revolve: the profile crosses the axis.', surface: true }) };
      const base = await serve(marked);
      expect(await post(`${base}/feature-ghost`, ghost))
        .toEqual({ status: 422, body: { success: false, reason: 'revolve: the profile crosses the axis.', surface: true } });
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

    it('refuses a malformed flag, a malformed edge profile and a face, which is an extrude\'s profile alone', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/feature-ghost`, { ...ghost, surface: 'yes' }))
        .toEqual({ status: 400, body: { success: false, reason: 'Invalid surface flag' } });
      for (const edges of [[], undefined, 'e1', [{ shapeId: 's1' }], [{ shapeId: '', index: 0 }], [{ shapeId: 's1', index: -1 }], [null]]) {
        expect(await post(`${base}/feature-ghost`, { ...ghost, profile: { kind: 'edges', edges } }), JSON.stringify(edges))
          .toEqual({ status: 400, body: { success: false, reason: 'Invalid profile reference' } });
      }
      expect(await post(`${base}/feature-ghost`, { ...ghost, profile: { kind: 'face', shapeId: 's1', index: 0 } }))
        .toEqual({ status: 400, body: { success: false, reason: 'Invalid profile reference' } });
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
   * sloped line `s` beside the Z axis (line 5); an L `k` (line 6), joined
   * into the curve `c` (line 7); a line `x` across the Z axis (line 8); and
   * an open V beside it, the last sketch drawn (line 9). Every sketch is on
   * the XZ plane.
   */
  const STAGED = [
    `import { sketch, extrude, revolve, line, curve } from 'fluidcad/core'`,
    ``,
    `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
    `const e = extrude(5)`,
    `const s = sketch('xz', () => { line([30, 0], [40, 10]) })`,
    `const k = sketch('xz', () => { line([50, 0], [50, 10]); line([50, 10], [60, 10]) })`,
    `const c = curve(k)`,
    `const x = sketch('xz', () => { line([-10, 30], [10, 30]) })`,
    `sketch('xz', () => { line([10, 0], [20, 10]); line([20, 10], [10, 20]) })`,
  ];

  /** Builds {@link STAGED}; with `skinStatement`, a surface revolve on line 10 too, of the block's bottom edges about X or of the curve `c`. */
  function stage(skinStatement?: string) {
    located(sketch('xy', () => {
      line([0, 0], [40, 0]);
      line([40, 0], [40, 20]);
      line([40, 20], [0, 20]);
      line([0, 20], [0, 0]);
    }), 3, 0);
    const e = located(extrude(5), 4, 10);
    located(sketch('xz', () => {
      line([30, 0], [40, 10]);
    }), 5, 10);
    const k = located(sketch('xz', () => {
      line([50, 0], [50, 10]);
      line([50, 10], [60, 10]);
    }), 6, 10);
    const c = located(curve(k as never), 7, 10);
    located(sketch('xz', () => {
      line([-10, 30], [10, 30]);
    }), 8, 10);
    located(sketch('xz', () => {
      line([10, 0], [20, 10]);
      line([20, 10], [10, 20]);
    }), 9, 0);
    let skin: SceneObject | null = null;
    if (skinStatement !== undefined) {
      skin = skinStatement.includes('e.startEdges()')
        ? located((revolve as any)('x', (e as any).startEdges()).surface() as SceneObject, 10, 13)
        : located((revolve as any)('z', 180, c).surface() as SceneObject, 10, 13);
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

  /** The revolves in surface mode the code builds, in statement order, with every object checked to build without an error. */
  function builtSurfaces(code: string): Revolve[] {
    const built = runFluid(code);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const surfaces = built.getAllSceneObjects().filter((obj): obj is Revolve => obj instanceof Revolve && obj.isSurface());
    for (const surface of surfaces) {
      expect(surface.getShapes().length).toBeGreaterThan(0);
      expect(surface.getShapes().map(shape => shape.getType())).toEqual(surface.getShapes().map(() => 'surface'));
    }
    return surfaces;
  }

  /** Creates through the routes, writes the code, builds it: the statement written and the surface revolve it built. */
  async function createAndBuild(base: string, code: string, request: Record<string, unknown>) {
    routes.relayed = [];
    const text = await previewed(base, request);
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    const newCode = await written(base, code);
    expect(newCode).toContain(`\n${text}.name('Revolve 1')\n`);
    const surfaces = builtSurfaces(newCode);
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0].getName()).toBe('Revolve 1');
    return { text, surface: surfaces[0], shapes: surfaces[0].getShapes() };
  }

  const request = (options: Record<string, unknown>) => ({ feature: 'revolve', op: 'new', surface: true, angle: 180, axis: Z, ...options });

  it('builds the surface the active sketch turns, a half, a full and a symmetric turn', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));
    const profile = sketchAt(9, 'active');

    // The V, 10 to 20 off the Z axis, turned half way round it.
    const half = await createAndBuild(base, code, request({ profile }));
    expect(half.text).toBe(`revolve('z', 180).surface()`);
    expect(half.shapes).toHaveLength(1);
    expect(half.surface.getState('side-faces')).toHaveLength(2);
    expect(half.surface.getState('start-edges')).toHaveLength(2);
    expect(reach(half.shapes, 'Z')).toEqual([0, 20]);
    expect(reach(half.shapes, 'X')).toEqual([-20, 20]);

    const full = await createAndBuild(base, code, request({ profile, angle: 360 }));
    expect(full.text).toBe(`revolve('z').surface()`);
    expect(full.surface.getState('start-edges')).toEqual([]);
    expect(reach(full.shapes, 'Y')).toEqual([-20, 20]);

    // Symmetric spans the sketch plane: a quarter turn each way of +X.
    const symmetric = await createAndBuild(base, code, request({ profile, symmetric: true }));
    expect(symmetric.text).toBe(`revolve('z', 180).symmetric().surface()`);
    expect(reach(symmetric.shapes, 'X')).toEqual([0, 20]);
    expect(reach(symmetric.shapes, 'Y')).toEqual([-20, 20]);
  });

  it('builds the surface a bound sketch and a curve picked whole turn: the profile after the axis and the angle', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));

    const bound = await createAndBuild(base, code, request({ profile: sketchAt(5, 'bound'), angle: 360 }));
    expect(bound.text).toBe(`revolve('z', s).surface()`);
    expect(reach(bound.shapes, 'X')).toEqual([-40, 40]);
    expect(reach(bound.shapes, 'Z')).toEqual([0, 10]);

    const whole = await createAndBuild(base, code, request({ profile: curves(statement(7, 10)) }));
    expect(whole.text).toBe(`revolve('z', 180, c).surface()`);
    expect(whole.surface.getState('side-faces')).toHaveLength(2);
    expect(reach(whole.shapes, 'X')).toEqual([-60, 60]);

    const full = await createAndBuild(base, code, request({ profile: curves(statement(7, 10)), angle: 360 }));
    expect(full.text).toBe(`revolve('z', c).surface()`);
    expect(full.surface.getState('start-edges')).toEqual([]);

    // A sketch no variable names, picked the way a curve is, gains its const.
    expect(await previewed(base, request({ profile: curves(statement(9, 0)) }))).toBe(`revolve('z', 180, c2).surface()`);
  });

  it('builds the surface picked edges of a body turn, written as the selector the engine names them by, the edge on the axis left out', async () => {
    const { scene, code, body, front, right, back, left } = stage();
    const base = await serve(engineHost(scene, code));
    const edge = (index: number) => ({ kind: 'edge', shapeId: body.id, index });
    const X = { kind: 'standard', axis: 'x' };

    // The bottom loop about X: its front edge lies on the axis, the sides
    // close onto it — a closed can of a wall and two ends.
    const loop = await createAndBuild(base, code, request({ axis: X, angle: 360, profile: curves(edge(front), edge(right), edge(back), edge(left)) }));
    expect(loop.text).toBe(`revolve('x', e.startEdges()).surface()`);
    expect(loop.surface.getState('side-faces')).toHaveLength(3);
    expect(reach(loop.shapes, 'X')).toEqual([0, 40]);
    expect(reach(loop.shapes, 'Y')).toEqual([-20, 20]);

    const corner = await createAndBuild(base, code, request({ axis: X, angle: 90, profile: curves(edge(back), edge(left)) }));
    expect(corner.text).toMatch(/^revolve\('x', 90, e\.startEdges\(.+\)\)\.surface\(\)$/);
    expect(corner.surface.getState('side-faces')).toHaveLength(2);

    const symmetric = await createAndBuild(base, code, request({ axis: X, angle: 90, symmetric: true, profile: curves(edge(back)) }));
    expect(symmetric.text).toMatch(/^revolve\('x', 90, e\.startEdges\(.+\)\)\.symmetric\(\)\.surface\(\)$/);
    expect(symmetric.surface.getState('side-faces')).toHaveLength(1);
  });

  it('builds about a picked edge, written as the axis() of its selector, and about it with picked edges as the profile', async () => {
    const { scene, code, body, back, upright } = stage();
    const base = await serve(engineHost(scene, code));
    const pickedAxis = { kind: 'edge', entity: { shapeId: body.id, sub: { type: 'edge', index: upright } } };

    // The block's upright edge at the origin lies on the Z axis.
    const aboutEdge = await createAndBuild(base, code, request({ axis: pickedAxis, profile: sketchAt(9, 'active') }));
    expect(aboutEdge.text).toMatch(/^revolve\(axis\(e\.sideEdges\(.+\)\), 180\)\.surface\(\)$/);
    expect(reach(aboutEdge.shapes, 'X')).toEqual([-20, 20]);

    const both = await createAndBuild(base, code, request({ axis: pickedAxis, angle: 90, profile: curves({ kind: 'edge', shapeId: body.id, index: back }) }));
    expect(both.text).toMatch(/^revolve\(axis\(e\.sideEdges\(.+\)\), 90, e\.startEdges\(.+\)\)\.surface\(\)$/);
    expect(both.surface.getState('side-faces')).toHaveLength(1);
  });

  it('says of each refused request what the build says of the statement it would have written', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));
    const profile = sketchAt(9, 'active');
    /** The first line of the error the last statement of the code builds to: the refusal, hint left off. */
    const buildSays = (statementText: string): string => {
      const built = runFluid(src(...STAGED, statementText));
      const errors = built.getAllSceneObjects().map(obj => obj.getError()).filter((error): error is string => !!error);
      expect(errors, statementText).toHaveLength(1);
      return errors[0].split('\n')[0];
    };
    const cases: [Record<string, unknown>, string][] = [
      [{ thin: [1] }, `revolve('z', 180).thin(1).surface()`],
      [{ regions: [{ name: 'r1' }] }, `revolve('z', 180).region('r1').surface()`],
      [{ op: 'add' }, `revolve('z', 180).add().surface()`],
      [{ op: 'remove' }, `revolve('z', 180).remove().surface()`],
      [{ scope: [{ filePath: FILE, line: 4, column: 10 }] }, `revolve('z', 180).surface().scope(e)`],
      [{ surface: false, op: 'add', profile: curves(statement(7, 10)) }, `revolve('z', 180, c)`],
    ];
    for (const [options, statementText] of cases) {
      const refused = await post(`${base}/apply-feature`, request({ profile, ...options }));
      expect(refused.status, statementText).toBe(400);
      expect(refused.body.error, statementText).toBe(buildSays(statementText));
    }
    expect(routes.relayed).toEqual([]);
  });

  it('previews the surfaces the build makes, from a sketch, a curve and picked edges, and says what it refuses', async () => {
    const { scene, code, body, back } = stage();
    const base = await serve(engineHost(scene, code));
    const ghost = (options: Record<string, unknown>) =>
      post(`${base}/feature-ghost`, { feature: 'revolve', op: 'new', surface: true, angle: 180, axis: Z, ...options });
    const kinds = (result: { body: any }) => result.body.solids.map((solid: { kind: string }) => solid.kind);

    const active = await ghost({ profile: { filePath: FILE, line: 9 } });
    expect(active.status, JSON.stringify(active.body)).toBe(200);
    expect(kinds(active)).toEqual(['surface']);

    const whole = await ghost({ profile: { filePath: FILE, line: 7 }, symmetric: true, angle: 360 });
    expect(kinds(whole)).toEqual(['surface']);

    const edges = await ghost({ axis: { kind: 'standard', axis: 'x' }, profile: { kind: 'edges', edges: [{ shapeId: body.id, index: back }] } });
    expect(edges.status, JSON.stringify(edges.body)).toBe(200);
    expect(kinds(edges)).toEqual(['surface']);

    expect(await ghost({ profile: { filePath: FILE, line: 9 }, thin: [1] }))
      .toEqual({ status: 422, body: { success: false, surface: true, reason: refusedCall('thin') } });
    expect(await ghost({ profile: { filePath: FILE, line: 9 }, regions: [] }))
      .toEqual({ status: 422, body: { success: false, surface: true, reason: refusedCall('region') } });
    expect(await ghost({ profile: { filePath: FILE, line: 8 } }))
      .toEqual({ status: 422, body: { success: false, surface: true, reason: 'revolve: the profile crosses the axis.' } });

    // An angle still at zero shows nothing; picks the scene no longer holds say nothing to the user.
    expect(await ghost({ profile: { filePath: FILE, line: 9 }, angle: 0 })).toEqual({ status: 200, body: { success: true, solids: [] } });
    const gone = await ghost({ profile: { kind: 'edges', edges: [{ shapeId: 'gone', index: 0 }] } });
    expect(gone.body).toEqual({ success: false, reason: 'Those picks are not in the rendered scene.' });

    // A solid asked of curves or of an open sketch is told why there is none.
    const solidEdges = await post(`${base}/feature-ghost`, {
      feature: 'revolve', op: 'add', angle: 180, axis: Z, profile: { kind: 'edges', edges: [{ shapeId: body.id, index: back }] },
    });
    expect(solidEdges).toEqual({ status: 422, body: { success: false, surface: true, reason: NO_FACE_REFUSAL } });
    const open = await post(`${base}/feature-ghost`, { feature: 'revolve', op: 'add', angle: 180, axis: Z, profile: { filePath: FILE, line: 9 } });
    expect(open).toEqual({
      status: 422,
      body: { success: false, surface: true, reason: 'revolve: the profile is open, so it encloses nothing to fill.' },
    });
  });

  it('edits a solid into a surface and back, each statement built by the engine', async () => {
    const WALL = `const wall = revolve('z', 180).thin(1).new().name('Wall') // a wall turned from the V`;
    const code = src(...STAGED, WALL);
    routes.currentCode = code;
    const base = await serve(fakeServer);
    const solids = runFluid(code);
    expect(solids.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    expect(solids.getAllSceneObjects().filter(obj => obj instanceof ExtrudeBase && obj.isSurface())).toEqual([]);

    const toSurface = { feature: 'revolve', edit: target(10), op: 'new', surface: true, angle: 180 };
    expect(await previewed(base, toSurface)).toBe(`revolve('z', 180).surface()`);
    expect((await post(`${base}/apply-feature`, toSurface)).status).toBe(200);
    const surfaceCode = await written(base, code);
    expect(surfaceCode).toBe(code.replace(WALL, `const wall = revolve('z', 180).surface().name('Wall') // a wall turned from the V`));
    const [wall] = builtSurfaces(surfaceCode);
    expect(wall.getName()).toBe('Wall');
    expect(wall.getState('side-faces')).toHaveLength(2);

    routes.currentCode = surfaceCode;
    routes.relayed = [];
    const parsed = await post(`${base}/feature/parse`, { line: 10, filePath: FILE });
    expect(parsed.body).toMatchObject({ ok: true, parsed: { op: 'new', surface: true, angle: 180, thin: null }, statement: `revolve('z', 180).surface()` });

    const toSolid = { feature: 'revolve', edit: target(10), expectedStatement: `revolve('z', 180).surface()`, op: 'new', angle: 180, thin: [1] };
    expect(await previewed(base, toSolid)).toBe(`revolve('z', 180).thin(1).new()`);
    expect((await post(`${base}/apply-feature`, toSolid)).status).toBe(200);
    const solidCode = await written(base, surfaceCode);
    expect(solidCode).toBe(code);
    expect(builtSurfaces(solidCode)).toEqual([]);
  });

  it('reads the profile of a surface back from the scene and re-picks it: fewer edges, then a curve', async () => {
    const SKIN = `const skin = revolve('x', e.startEdges()).surface().name('Skin')`;
    const { scene, code, body, front, right, back, left, skin } = stage(SKIN);
    const base = await serve(engineHost(scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(skin!), type: 'revolve', line: 10, column: 13 };

    const parsed = await post(`${base}/feature/parse`, { line: 10, filePath: FILE });
    expect(parsed.body).toMatchObject({
      ok: true, parsed: { op: 'new', surface: true, angle: null, axisText: `'x'`, profileText: 'e.startEdges()' },
      statement: `revolve('x', e.startEdges()).surface()`,
    });

    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.status).toBe(200);
    expect(sources.body).toMatchObject({ ok: true, feature: 'revolve', profile: { kind: 'entities' } });
    const picked = sources.body.profile.entities as { shapeId: string; sub: { type: string; index: number } }[];
    expect(picked.map(entity => entity.shapeId)).toEqual([body.id, body.id, body.id, body.id]);
    expect(picked.map(entity => entity.sub.type)).toEqual(['edge', 'edge', 'edge', 'edge']);
    expect(picked.map(entity => entity.sub.index).sort((a, b) => a - b)).toEqual([front, right, back, left].sort((a, b) => a - b));

    // The dialog's chips, sent back as picks: the same edges write the same accessor.
    const asPicks = picked.map(entity => ({ kind: 'edge', shapeId: entity.shapeId, index: entity.sub.index }));
    const edit = (profile: unknown, options: Record<string, unknown> = {}) => ({
      feature: 'revolve', edit: target(10), expectedStatement: `revolve('x', e.startEdges()).surface()`, before,
      op: 'new', surface: true, angle: 360, profile, ...options,
    });
    expect(await previewed(base, edit(curves(...asPicks)))).toBe(`revolve('x', e.startEdges()).surface()`);

    const fewer = edit(curves(asPicks.find(pick => pick.index === back), asPicks.find(pick => pick.index === left)), { angle: 90 });
    const fewerText = await previewed(base, fewer);
    expect(fewerText).toMatch(/^revolve\('x', 90, e\.startEdges\(.+\)\)\.surface\(\)$/);
    expect((await post(`${base}/apply-feature`, fewer)).status).toBe(200);
    const fewerCode = await written(base, code);
    expect(fewerCode).toBe(code.replace(SKIN, `const skin = ${fewerText}.name('Skin')`));
    const [corner] = builtSurfaces(fewerCode);
    expect(corner.getState('side-faces')).toHaveLength(2);

    routes.relayed = [];
    const toCurve = edit(curves(statement(7, 10)), { axis: Z, angle: 180 });
    expect(await previewed(base, toCurve)).toBe(`revolve('z', 180, c).surface()`);
    expect((await post(`${base}/apply-feature`, toCurve)).status).toBe(200);
    const curveCode = await written(base, code);
    expect(curveCode).toBe(code.replace(SKIN, `const skin = revolve('z', 180, c).surface().name('Skin')`));
    const [along] = builtSurfaces(curveCode);
    expect(reach(along.getShapes(), 'X')).toEqual([-60, 60]);
  });

  it('reads a curve picked whole back as its statement', async () => {
    const { scene, code, skin } = stage(`const skin = revolve('z', 180, c).surface().name('Skin')`);
    const base = await serve(engineHost(scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(skin!), type: 'revolve', line: 10, column: 13 };

    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.body).toMatchObject({ ok: true, feature: 'revolve', profile: { kind: 'sketch', filePath: FILE, line: 7, column: 10 } });
  });
});
