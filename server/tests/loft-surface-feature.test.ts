// The loft in surface mode — `loft(a, b, …).surface()` — written, read back
// and edited by the server: its profiles one argument each — a sketch, a
// curve picked whole, an entity of a sketch, edges of a body — with its
// guides, connections and conditions before `.surface()`; what a surface
// refuses, in the engine's words; its parse; an edit from a solid to a
// surface and back; the statements no dialog shows; and the preview
// request. The transform is exercised on code alone; the routes on a fake
// host, then on a scene the real engine built, closed and open profiles.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import loft from '../../lib/core/loft.js';
import curve from '../../lib/core/curve.js';
import plane from '../../lib/core/plane.js';
import { arc, bezier, circle, line } from '../../lib/core/2d/index.js';
import type { SceneObject } from '../../lib/common/scene-object.js';
import type { Scene } from '../../lib/rendering/scene.js';
import { ExtrudeBase } from '../../lib/features/extrude-base.js';
import { Loft } from '../../lib/features/loft.js';
import { LoftSurface } from '../../lib/features/loft-surface.js';
import { SurfaceMode } from '../../lib/features/surface-mode.js';
import { UnfillableProfile } from '../../lib/features/unfillable-profile.js';
import {
  applyFeatureEdit,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type EditLoftProfile,
  type FeatureStatementEditTarget,
  type LoftProfileSpec,
} from '../src/apply-feature-edit/index.ts';
import { CurveProfile } from '../src/routes/apply-feature/curve-profile.ts';
import { LOFT_PROFILE_SELECTION, loftKindRefusal } from '../src/routes/apply-feature/validate/loft.ts';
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
type LoftOptions = NonNullable<ApplyFeatureEditSpec['loft']>;
type LoftEdit = NonNullable<FeatureStatementEditTarget['loft']>;

const solid = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'extrude', nameHint: 'e', bind: true });
/** A sketch or a curve picked whole as a surface's profile, as the routes send one: hint `c`. */
const wire = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'wire', nameHint: 'c', bind: true });
/** A sketch taken whole as a solid's profile: hint `s`. */
const sketchProducer = (line: number, column = 0): Producer =>
  ({ line, column, featureType: 'sketch', nameHint: 's', bind: true });
/** A guide statement, as the routes send one: hint `g`. */
const guideProducer = (line: number, column = 10): Producer =>
  ({ line, column, featureType: 'wire', nameHint: 'g', bind: true });
/** `<producer>.<accessor>(<indices>)`. */
const bucket = (producer: number, accessor: string, ...indices: number[]): Part =>
  ({ producer, accessor, indices: indices.length > 0 ? indices : null, filterArgs: null });
const whole = (producer: number): LoftProfileSpec => ({ kind: 'producer', producer });
const selector = (part: number): LoftProfileSpec => ({ kind: 'selector', part });
const kept = (sourceIndex: number): EditLoftProfile => ({ kind: 'verbatim', sourceIndex });

/**
 * A cylinder `e` (line 4), a ring `s` (line 5), a bridge `br` (line 6), a
 * guide `g` (line 7), a bridge no variable names (line 8) and a ring no
 * variable names, the last one drawn (line 9).
 */
const CODE = src(
  `import { sketch, circle, line, extrude, bridge, plane, loft } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { circle([0, 0], 20) })`,
  `const e = extrude(20)`,
  `const s = sketch(plane('xy', 30), () => { circle([0, 0], 10) })`,
  `const br = bridge(e.endEdges(0).end(), s.start())`,
  `const g = sketch('xz', () => { line([10, 0], [5, 30]) })`,
  `bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')`,
  `sketch(plane('xy', 50), () => { circle([0, 0], 8) })`,
);

/** The options of a surface loft through `s` and the last ring, as a dialog sends them. */
const SURFACE: LoftOptions = { op: 'new', surface: true, thin: null, profiles: [whole(0), whole(1)] };

/** A create spec over {@link CODE}: through `s` and the last ring unless the options and producers say otherwise. */
function createSpec(
  options: Partial<LoftOptions> = {},
  producers: Producer[] = [wire(5, 10), wire(9, 0)],
  parts: Part[] = [],
): ApplyFeatureEditSpec {
  return { feature: 'loft', filePath: FILE, loft: { ...SURFACE, ...options }, producers, parts, imports: [] };
}

/** The statement a create spec appends to {@link CODE}, its name chain left off. */
async function created(spec: ApplyFeatureEditSpec): Promise<string> {
  const result = await applyFeatureEdit(CODE, spec);
  expect(result.error).toBeUndefined();
  const lines = result.newCode.trimEnd().split('\n');
  const last = lines[lines.length - 1];
  expect(last.endsWith(`.name('Loft 1')`), last).toBe(true);
  return last.slice(0, -`.name('Loft 1')`.length);
}

describe('writing a surface loft', () => {
  it('writes loft(…).surface() through curves picked whole, named as any loft, giving one no variable names its const', async () => {
    const result = await applyFeatureEdit(CODE, createSpec());
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst c = sketch(plane('xy', 50), () => { circle([0, 0], 8) })\n`);
    expect(result.newCode).toContain(`\nloft(s, c).surface().name('Loft 1')\n`);
    expect(await created(createSpec({}, [wire(5, 10), wire(6, 11)]))).toBe(`loft(s, br).surface()`);
  });

  it('writes a sketch bound as a solid\'s, picked edges by their selector and a staged sketch entity by its export, one argument each, in order', async () => {
    expect(await created(createSpec({ profiles: [{ kind: 'sketch', producer: 0 }, whole(1)] }, [sketchProducer(5, 10), wire(6, 11)])))
      .toBe(`loft(s, br).surface()`);
    expect(await created(createSpec({ profiles: [selector(0), whole(1)] }, [solid(4, 10), wire(5, 10)], [bucket(0, 'endEdges')])))
      .toBe(`loft(e.endEdges(), s).surface()`);
    const three = createSpec(
      { profiles: [whole(0), { kind: 'expression', expression: 's.geometries.c1' }, selector(0)] },
      [wire(6, 11), solid(4, 10)],
      [bucket(1, 'startEdges', 0)],
    );
    expect(await created(three)).toBe(`loft(br, s.geometries.c1, e.startEdges(0)).surface()`);
  });

  it('writes the guides, the connections and the conditions before .surface()', async () => {
    const options: Partial<LoftOptions> = {
      guides: [{ kind: 'sketch', producer: 2 }],
      connections: [{ kind: 'points', points: [{ kind: 'expression', expression: 's.start()' }, { kind: 'expression', expression: 'br.start()' }] }],
      startCondition: { type: 'normal', magnitude: 2 },
      endCondition: { type: 'tangent', magnitude: 1 },
    };
    expect(await created(createSpec(options, [wire(5, 10), wire(6, 11), guideProducer(7)])))
      .toBe(`loft(s, br).guides(g).connect(s.start(), br.start()).startCondition('normal', 2).endCondition('tangent').surface()`);
  });

  it('never writes thin walls or an operation beside .surface()', async () => {
    expect(await created(createSpec({ op: 'remove', thin: [2, 1] }))).toBe(`loft(s, c).surface()`);
    expect(await created(createSpec({ op: 'add', thin: [1], guides: [{ kind: 'sketch', producer: 2 }] }, [wire(5, 10), wire(9, 0), guideProducer(7)])))
      .toBe(`loft(s, c).guides(g).surface()`);
  });

  it('writes a solid as it did before the flag, absent or false', async () => {
    const { surface: _surface, ...solidOptions } = SURFACE;
    const asSolid = (options: Partial<LoftOptions>): ApplyFeatureEditSpec => ({
      ...createSpec({}, [sketchProducer(5, 10), sketchProducer(9)]),
      loft: { ...solidOptions, profiles: [{ kind: 'sketch', producer: 0 }, { kind: 'sketch', producer: 1 }], op: 'add', ...options } as LoftOptions,
    });
    expect(await created(asSolid({ thin: [2] }))).toBe(`loft(s, s2).thin(2)`);
    expect(await created(asSolid({ surface: false, op: 'new', endCondition: { type: 'normal', magnitude: 1 } })))
      .toBe(`loft(s, s2).endCondition('normal').new()`);
    expect(await created(asSolid({ op: 'remove' }))).toBe(`loft(s, s2).remove()`);
  });

  it('refuses a spec no dialog sends: a scope for a surface, curves for a solid, a pick that is no curve, a part no profile takes; and an entity its export refuses', async () => {
    const malformed = 'malformed loft edit spec';
    const refusals: [ApplyFeatureEditSpec, string][] = [
      [createSpec({ scope: [2] }, [wire(5, 10), wire(9, 0), solid(4, 10)]), `${malformed}: a surface is a body of its own and takes no scope`],
      [createSpec({ surface: false }), `${malformed}: curves are the profile of a surface only`],
      [createSpec({}, [wire(5, 10), solid(4, 10)]), `${malformed}: the profile takes curves and edges: a pick references a statement that is neither`],
      [createSpec({ profiles: [whole(0), selector(0)] }, [wire(5, 10), solid(4, 10)], [bucket(1, 'endFaces')]),
        `${malformed}: the profile takes curves and edges, not a face`],
      [createSpec({ profiles: [whole(0), { kind: 'sketch', producer: 0, target: { line: 5 } }] }, [sketchProducer(5, 10)]),
        'the geometry at line 5 shares its line with the sketch() call — put it on its own line so it can be named'],
      [createSpec({}, [wire(5, 10), wire(9, 0)], [bucket(0, 'endEdges')]), `${malformed}: a selector part belongs to no profile`],
      [createSpec({ profiles: [whole(0), selector(0), selector(0)] }, [wire(5, 10), solid(4, 10)], [bucket(1, 'endEdges')]),
        `${malformed}: bad selector profile`],
      [createSpec({ profiles: [whole(0)] }), malformed],
      [createSpec({ surface: 1 as never }), malformed],
      [createSpec({ guides: [{ kind: 'sketch', producer: 1 }, { kind: 'sketch', producer: 1 }, { kind: 'sketch', producer: 1 }] }), malformed],
    ];
    for (const [spec, error] of refusals) {
      const result = await applyFeatureEdit(CODE, spec);
      expect(result, JSON.stringify(spec.loft)).toEqual({ newCode: CODE, error });
    }
  });
});

// ---------------------------------------------------------------------------
// Reading it back.

/**
 * {@link CODE} with the surface lofts a dialog writes on lines 10 and up:
 * the ones the dialog shows, then the ones it leaves to the source.
 */
const WRITTEN = src(
  ...CODE.trimEnd().split('\n'),
  `loft(s, c).surface().name('Loft 1')`,                                                                     // 10
  `const skin = loft(s, br).guides(g).connect(s.start(), br.start()).startCondition('normal', 2).endCondition('tangent').surface().name('Skin').color('red')`, // 11
  `loft(e.endEdges(), s.geometries.c1, select(edge().onPlane('xy', 50))).new().surface()`,                  // 12
  `loft(s, br).surface().startCondition('normal')`,                                                         // 13
  `loft(s, br).surface(true)`,                                                                              // 14
  `loft(s, br).thin(1).surface()`,                                                                          // 15
  `loft(s, br).surface().remove()`,                                                                         // 16
  `loft(s, br).surface().scope(e)`,                                                                         // 17
  `loft(s, br).surface().add()`,                                                                            // 18
  `loft(s, br).add().surface()`,                                                                            // 19
  `loft(s, br).surface().surface()`,                                                                        // 20
  `loft(s, br).surface().draft(2)`,                                                                         // 21
);

describe('reading a surface loft back', () => {
  /** The reading of a plain loft through `s` and `br`, which every case below differs from by a few fields. */
  const plain = {
    feature: 'loft', thin: null, profileTexts: ['s', 'br'], guideTexts: [], connectionTexts: [], connectionArgs: [],
    startCondition: null, endCondition: null, scopeTexts: [], scopeRefs: [],
  };

  it('reads loft(…).surface() as a surface, a body of its own, up to the chain', async () => {
    expect(await parseFeatureStatement(WRITTEN, 10)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true, profileTexts: ['s', 'c'] },
      statement: `loft(s, c).surface()`,
    });
  });

  it('reads the guides, the connections and the conditions before it, and the profiles as written: edges, an entity, a selection', async () => {
    expect(await parseFeatureStatement(WRITTEN, 11)).toEqual({
      ok: true,
      parsed: {
        ...plain, op: 'new', surface: true, guideTexts: ['g'],
        connectionTexts: [['s.start()', 'br.start()']], connectionArgs: ['s.start(), br.start()'],
        startCondition: { type: 'normal', magnitude: 2 }, endCondition: { type: 'tangent', magnitude: 1 },
      },
      statement: `loft(s, br).guides(g).connect(s.start(), br.start()).startCondition('normal', 2).endCondition('tangent').surface()`,
    });
    expect(await parseFeatureStatement(WRITTEN, 12)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true, profileTexts: ['e.endEdges()', 's.geometries.c1', `select(edge().onPlane('xy', 50))`] },
      statement: `loft(e.endEdges(), s.geometries.c1, select(edge().onPlane('xy', 50))).new().surface()`,
    });
  });

  it('reads .surface() wherever it stands among the chains a dialog edits', async () => {
    expect(await parseFeatureStatement(WRITTEN, 13)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true, startCondition: { type: 'normal', magnitude: 1 } },
      statement: `loft(s, br).surface().startCondition('normal')`,
    });
  });

  it('carries no surface field on a solid, so its reading is what it was', async () => {
    const code = src(...CODE.trimEnd().split('\n'), `loft(s, br).guides(g).thin(2).remove()`);
    const parsed = await parseFeatureStatement(code, 10);
    expect(parsed).toEqual({
      ok: true,
      parsed: { ...plain, op: 'remove', thin: [2], guideTexts: ['g'] },
      statement: `loft(s, br).guides(g).thin(2).remove()`,
    });
    expect(parsed.ok && 'surface' in parsed.parsed).toBe(false);
  });

  it('leaves to the source a statement that chains .surface() beside what a surface refuses, with the reasons an extrude gives', async () => {
    const reasons: [number, string][] = [
      [14, 'the .surface() chain takes no arguments — edit the statement in the source'],
      [15, 'a surface loft() cannot chain .thin() — edit it in the source'],
      [16, 'a surface loft() cannot chain .remove() — edit it in the source'],
      [17, 'a surface loft() cannot chain .scope() — edit it in the source'],
      [18, 'a surface loft() cannot chain .add() — edit it in the source'],
      [19, 'a .surface() chain follows other calls the dialog cannot edit — edit the statement in the source instead'],
      [20, 'the statement chains .surface() twice'],
      [21, 'a surface loft() cannot chain .draft() — edit it in the source'],
    ];
    for (const [line, reason] of reasons) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({ ok: false, reason });
    }
  });

  it('refuses an edit of such a statement with the same reason, and writes nothing', async () => {
    const spec: ApplyFeatureEditSpec = {
      feature: 'loft', filePath: FILE, producers: [], parts: [], imports: [],
      edit: { line: 15, column: 0, loft: { op: 'new', surface: true, thin: null } },
    };
    const result = await applyFeatureEdit(WRITTEN, spec);
    expect(result).toEqual({ newCode: WRITTEN, error: 'a surface loft() cannot chain .thin() — edit it in the source' });
  });
});

// ---------------------------------------------------------------------------
// Editing it.

/** The options of a solid loft that adds, as a dialog sends them. */
const SOLID: LoftEdit = { op: 'add', thin: null };

/** An edit of the loft statement on `line` of `code`. */
function editSpec(line: number, loftEdit: LoftEdit, producers: Producer[] = [], parts: Part[] = []): ApplyFeatureEditSpec {
  return { feature: 'loft', filePath: FILE, producers, parts, imports: [], edit: { line, column: 0, loft: loftEdit } };
}

/** {@link CODE} with `statement` on line 10; answers that statement after `spec` is applied. */
async function edited(statement: string, loftEdit: LoftEdit, producers: Producer[] = [], parts: Part[] = []): Promise<string> {
  const code = `${CODE}${statement}\n`;
  const result = await applyFeatureEdit(code, editSpec(10, loftEdit, producers, parts));
  expect(result.error).toBeUndefined();
  return result.newCode.split('\n').find(text => text.includes('loft(') && !text.startsWith('import'))!;
}

describe('editing between a solid and a surface', () => {
  const toSurface: LoftEdit = { ...SOLID, op: 'new', surface: true };
  const normal2 = { type: 'normal', magnitude: 2 } as const;

  it('turns a solid into a surface: thin, the operation and the scope go; the profiles, the connections and the conditions stay', async () => {
    const statement = `const skin = loft(s, br).connect(s.start(), br.start()).startCondition('normal', 2).thin(2).remove().scope(e).name('Skin').color('red') // the skin`;
    expect(await edited(statement, { ...toSurface, startCondition: normal2 }))
      .toBe(`const skin = loft(s, br).connect(s.start(), br.start()).startCondition('normal', 2).surface().name('Skin').color('red') // the skin`);
    expect(await edited(`loft(s, br).guides(g).new().name('Loft 1')`, toSurface)).toBe(`loft(s, br).guides(g).surface().name('Loft 1')`);
  });

  it('drops them whatever the edit still holds: the statement written is a surface\'s', async () => {
    const statement = `const skin = loft(s, br).guides(g).new().scope(e).name('Skin')`;
    expect(await edited(statement, { ...toSurface, op: 'remove', thin: [2] })).toBe(`const skin = loft(s, br).guides(g).surface().name('Skin')`);
  });

  it('turns a surface back into a solid: .surface() goes and the solid options sent are written', async () => {
    const statement = `const skin = loft(s, br).endCondition('tangent').surface().name('Skin').color('red') // the skin`;
    const tangent = { type: 'tangent', magnitude: 1 } as const;
    expect(await edited(statement, { ...SOLID, endCondition: tangent, thin: [1, 2] }))
      .toBe(`const skin = loft(s, br).endCondition('tangent').thin(1, 2).name('Skin').color('red') // the skin`);
    expect(await edited(statement, { ...SOLID, op: 'new', surface: false }))
      .toBe(`const skin = loft(s, br).new().name('Skin').color('red') // the skin`);
    expect(await edited(statement, { ...SOLID, op: 'remove' }))
      .toBe(`const skin = loft(s, br).remove().name('Skin').color('red') // the skin`);
  });

  it('changes the conditions and keeps the profiles, the guides and the connections as written; an unchanged edit writes nothing', async () => {
    expect(await edited(`loft(e.endEdges( 0 ), s).guides(g).surface()`, { ...toSurface, startCondition: normal2 }))
      .toBe(`loft(e.endEdges( 0 ), s).guides(g).startCondition('normal', 2).surface()`);
    const statement = `loft(s, br).connect(s.start(), br.start()).startCondition('normal', 2).surface().name('Skin')`;
    expect(await edited(statement, { ...toSurface, startCondition: normal2 })).toBe(statement);
  });

  it('re-sources the profiles to a curve, picked edges and a staged sketch entity, keeping profiles of the statement among them, in order', async () => {
    const profiles: EditLoftProfile[] = [kept(1), whole(0), selector(0), { kind: 'expression', expression: 's.geometries.c1' }];
    const result = await applyFeatureEdit(`${CODE}loft(s, br).surface()\n`, editSpec(10, { ...toSurface, profiles }, [wire(9, 0), solid(4, 10)], [bucket(1, 'endEdges', 0)]));
    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst c = sketch(plane('xy', 50), () => { circle([0, 0], 8) })\n`);
    expect(result.newCode).toContain(`\nloft(br, c, e.endEdges(0), s.geometries.c1).surface()\n`);
    expect(await edited(`loft(s, br).surface()`, { ...toSurface, profiles: [kept(0), { kind: 'sketch', producer: 0 }] }, [sketchProducer(9)]))
      .toBe(`loft(s, s2).surface()`);
  });

  it('refuses an edit no dialog sends: a scope for a surface, curves for a solid, a pick that is no curve, a profile the statement does not have', async () => {
    const malformed = 'malformed loft edit spec';
    const code = `${CODE}loft(s, br)\n`;
    const refusals: [LoftEdit, { producers: Producer[]; parts: Part[] }, string][] = [
      [{ ...toSurface, scope: [{ kind: 'verbatim', sourceIndex: 0 }] }, { producers: [], parts: [] },
        `${malformed}: a surface is a body of its own and takes no scope`],
      [{ ...SOLID, profiles: [whole(0), kept(1)] }, { producers: [wire(6, 11)], parts: [] },
        `${malformed}: curves are the profile of a surface only`],
      [{ ...toSurface, profiles: [selector(0), kept(1)] }, { producers: [solid(4, 10)], parts: [bucket(0, 'endFaces')] },
        `${malformed}: the profile takes curves and edges, not a face`],
      [{ ...toSurface, profiles: [whole(0), kept(1)] }, { producers: [solid(4, 10)], parts: [] },
        `${malformed}: the profile takes curves and edges: a pick references a statement that is neither`],
      [{ ...toSurface, profiles: [kept(0), kept(2)] }, { producers: [], parts: [] }, `${malformed}: a kept profile no longer matches the statement`],
      [{ ...toSurface, profiles: [kept(0), kept(0)] }, { producers: [], parts: [] }, `${malformed}: a kept profile no longer matches the statement`],
      [{ ...toSurface }, { producers: [solid(4, 10)], parts: [bucket(0, 'endEdges')] }, `${malformed}: selector parts without a profile list`],
      [{ ...toSurface, profiles: [kept(0)] }, { producers: [], parts: [] }, 'a loft needs at least two profiles'],
      [{ ...toSurface, surface: 1 as never }, { producers: [], parts: [] }, malformed],
    ];
    for (const [loftEdit, { producers, parts }, error] of refusals) {
      const result = await applyFeatureEdit(code, editSpec(10, loftEdit, producers, parts));
      expect(result, JSON.stringify(loftEdit)).toEqual({ newCode: code, error });
    }
  });
});

// ---------------------------------------------------------------------------
// The words of a refusal: the engine's, which the routes say unchanged.

/** The engine's refusal of one chained call beside `.surface()` on a loft. */
const refusedCall = (call: 'thin' | 'add' | 'remove' | 'scope'): string =>
  engineSays(() => SurfaceMode.refuseSolidCalls(new Set([call]), 'loft'));

/** The engine's refusal of a face given as profile `index` (from 0) of a surface. */
const faceRefusal = (index: number): string => said(SurfaceMode.faceProfileRefusal(LoftSurface.NAME, index));

const NO_FACE_REFUSAL = 'loft: the source has no face to loft.';

describe("the engine's words for what a surface loft refuses", () => {
  it('are the texts the routes answer with', () => {
    expect(refusedCall('thin')).toBe('loft: .thin() does not apply to a surface.');
    expect(refusedCall('add')).toBe('loft: a surface is always a separate body; remove .add().');
    expect(refusedCall('remove')).toBe('loft: a surface is always a separate body; remove .remove().');
    expect(refusedCall('scope')).toBe('loft: a surface is always a separate body; remove .scope().');
    expect(faceRefusal(1)).toBe('loft: .surface() lofts curves; profile 2 is a face selection.');
    expect(said(UnfillableProfile.noFace(LoftSurface.NAME))).toBe(NO_FACE_REFUSAL);
    expect(engineSays(() => LoftSurface.refuseSolidValues({ thin: true }))).toBe(refusedCall('thin'));
  });

  it('are read by one helper, by what the request holds: the options before a face, curves for a solid', () => {
    const sketchLoc = { kind: 'sketch' as const, filePath: FILE, line: 5, column: 0 };
    const face = { kind: 'face' as const, pick: { shapeId: 'body', sub: { type: 'face' as const, index: 0 } } };
    const curves = { kind: 'curves' as const, picks: [{ kind: 'edge' as const, shapeId: 'body', index: 0 }], chains: [] };
    const refusal = (options: Partial<Parameters<typeof loftKindRefusal>[0]>, profiles: Parameters<typeof loftKindRefusal>[1]['profiles'], scope = 0) =>
      loftKindRefusal({ op: 'new', surface: true, thin: null, startCondition: null, endCondition: null, ...options }, { scope, profiles });
    expect(refusal({}, [curves, sketchLoc])).toBeNull();
    expect(refusal({ thin: [1] }, [curves, sketchLoc])).toBe(refusedCall('thin'));
    expect(refusal({ op: 'add' }, [sketchLoc, face])).toBe(refusedCall('add'));
    expect(refusal({}, [sketchLoc, sketchLoc], 1)).toBe(refusedCall('scope'));
    expect(refusal({}, [sketchLoc, face])).toBe(faceRefusal(1));
    expect(refusal({ surface: undefined, op: 'add' }, [curves, sketchLoc])).toBe(NO_FACE_REFUSAL);
    expect(refusal({ surface: undefined, op: 'add', thin: [1] }, [face, sketchLoc], 1)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The routes over a fake host.

const routes = new ProfileFeatureRoutes(FILE);

/**
 * A fake of the engine's pick synthesis, as it merges: the picks of one call
 * become one selector of the cylinder on line 4 — a picked face
 * `e.endFaces(i)`, a profile's picked edges `e.endEdges(i, j)`.
 */
const fakeServer = routes.fakeHost((picks, feature) => {
  const indices = picks.map(pick => pick.sub.index);
  const accessor = feature === 'loft' ? 'endFaces' : 'endEdges';
  return { producers: [solid(4, 10)], parts: [bucket(0, accessor, ...indices)], args: `e.${accessor}(${indices.join(', ')})` };
});

const serve = (host: unknown) => routes.serve(host);
const written = (base: string, code: string) => routes.written(base, code);
const previewed = (base: string, body: Record<string, unknown>) => routes.previewed(base, body);

const at = (line: number, column = 0, filePath = FILE) => ({ filePath, line, column });
const sketchAt = (line: number, column = 0, filePath = FILE) => ({ kind: 'sketch', ...at(line, column, filePath) });
const edgesOf = (indices: number[], shapeId = 'body') =>
  ({ kind: 'edges', entities: indices.map(index => ({ shapeId, sub: { type: 'edge', index } })) });
const faceAt = (index: number, shapeId = 'body') => ({ kind: 'face', entity: { shapeId, sub: { type: 'face', index } } });
const entityPick = (sketchLine: number, line: number, column = 0) => ({ kind: 'sketch-entity', sketch: at(sketchLine, column), entity: at(line, 2) });
const target = (line: number) => at(line);

/** A create request for a surface through `s` and the last ring, as the dialog sends it. */
const SURFACE_REQUEST = { feature: 'loft', op: 'new', surface: true, thin: null as null, profiles: [sketchAt(5, 10), sketchAt(9)] };

beforeEach(() => {
  routes.reset(CODE);
});

afterEach(async () => {
  await routes.close();
});

describe('the routes', () => {
  it('writes a surface through sketches and curves picked whole, with its guides and conditions, without synthesis', async () => {
    const base = await serve(fakeServer);

    expect(await previewed(base, SURFACE_REQUEST)).toBe(`loft(s, c).surface()`);
    expect(await previewed(base, { ...SURFACE_REQUEST, profiles: [sketchAt(5, 10), sketchAt(6, 11)] })).toBe(`loft(s, br).surface()`);
    expect(await previewed(base, {
      ...SURFACE_REQUEST, guides: [at(7, 10)], startCondition: { type: 'normal', magnitude: 2 }, endCondition: { type: 'tangent', magnitude: 1 },
    })).toBe(`loft(s, c).guides(g).startCondition('normal', 2).endCondition('tangent').surface()`);

    expect((await post(`${base}/apply-feature`, SURFACE_REQUEST)).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'loft',
      loft: { op: 'new', surface: true, thin: null, profiles: [whole(0), whole(1)], scope: [] },
      producers: [wire(5, 10), wire(9, 0)],
      parts: [],
    });
    const newCode = await written(base, CODE);
    expect(newCode).toContain(`\nconst c = sketch(plane('xy', 50), () => { circle([0, 0], 8) })\n`);
    expect(newCode).toContain(`\nloft(s, c).surface().name('Loft 1')\n`);
    expect(routes.synthesized).toEqual([]);
  });

  it('synthesizes the edges of each profile on their own, with their tangent chains, into the one argument they stand for', async () => {
    const base = await serve(fakeServer);
    const request = { ...SURFACE_REQUEST, profiles: [edgesOf([1, 3]), sketchAt(5, 10)] };

    expect(await previewed(base, request)).toBe(`loft(e.endEdges(1, 3), s).surface()`);
    expect(routes.synthesized.map(call => [call.picks.map(pick => pick.sub), call.feature, call.chains])).toEqual([
      [[{ type: 'edge', index: 1 }, { type: 'edge', index: 3 }], 'curve', []],
    ]);

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      loft: { surface: true, profiles: [selector(0), whole(1)] },
      producers: [solid(4, 10), wire(5, 10)],
      parts: [bucket(0, 'endEdges', 1, 3)],
    });
    expect(await written(base, CODE)).toBe(`${CODE}loft(e.endEdges(1, 3), s).surface().name('Loft 1')\n`);

    routes.synthesized = [];
    const seed = { shapeId: 'body', sub: { type: 'edge', index: 2 } };
    const chains = [{ seed, members: [seed] }];
    expect(await previewed(base, { ...SURFACE_REQUEST, profiles: [edgesOf([0]), { ...edgesOf([2]), chains }] }))
      .toBe(`loft(e.endEdges(0), e.endEdges(2)).surface()`);
    expect(routes.synthesized.map(call => call.chains)).toEqual([[], chains]);
  });

  it('refuses edges the engine names by two selectors, a profile being one argument', async () => {
    const twoBuckets = {
      ...fakeServer,
      synthesizeApplyFeature: () => ({
        ok: true,
        spec: { filePath: FILE, producers: [solid(4, 10)], parts: [bucket(0, 'endEdges', 0), bucket(0, 'sideEdges', 1)], imports: [] },
      }),
    };
    const base = await serve(twoBuckets);
    expect(await post(`${base}/apply-feature`, { ...SURFACE_REQUEST, profiles: [edgesOf([0, 5]), sketchAt(5, 10)] }))
      .toEqual({ status: 422, body: { success: false, reason: LOFT_PROFILE_SELECTION } });
    expect(routes.relayed).toEqual([]);
  });

  it("passes on the engine's refusal of a pick, a scene that is not rendered, and picks of another file", async () => {
    const refusing = { ...fakeServer, synthesizeApplyFeature: () => ({ ok: false, reason: 'curve takes edges — pick edges only', pick: { shapeId: 'body' } }) };
    const base = await serve(refusing);
    expect(await post(`${base}/apply-feature`, { ...SURFACE_REQUEST, profiles: [edgesOf([1]), sketchAt(5, 10)] }))
      .toEqual({ status: 422, body: { success: false, reason: 'curve takes edges — pick edges only', pick: { shapeId: 'body' } } });
    await routes.close();

    const unrendered = await serve({ ...fakeServer, synthesizeApplyFeature: (): null => null });
    expect(await post(`${unrendered}/apply-feature`, { ...SURFACE_REQUEST, profiles: [edgesOf([1]), edgesOf([2])] }))
      .toEqual({ status: 404, body: { success: false, reason: 'No rendered scene' } });
    await routes.close();

    const elsewhere = await serve({
      ...fakeServer,
      synthesizeApplyFeature: () => ({ ok: true, spec: { filePath: '/ws/other.fluid.js', producers: [solid(4, 10)], parts: [bucket(0, 'endEdges', 0)], imports: [] } }),
    });
    expect(await post(`${elsewhere}/apply-feature`, { ...SURFACE_REQUEST, profiles: [sketchAt(5, 10), edgesOf([1])] }))
      .toEqual({ status: 422, body: { success: false, reason: CurveProfile.CROSS_FILE } });
    expect(await post(`${elsewhere}/apply-feature`, { feature: 'loft', op: 'add', thin: null, profiles: [sketchAt(5, 10), faceAt(0)] }))
      .toEqual({ status: 422, body: { success: false, reason: 'the loft profiles come from features in different files' } });
  });

  it("refuses a surface together with what a surface cannot carry and a face among its profiles, in the engine's words, before anything is written", async () => {
    const base = await serve(fakeServer);
    const refusals: [Record<string, unknown>, string][] = [
      [{ thin: [2] }, refusedCall('thin')],
      [{ thin: [1, 2], guides: [at(7, 10)] }, refusedCall('thin')],
      [{ op: 'add' }, refusedCall('add')],
      [{ op: 'remove' }, refusedCall('remove')],
      [{ scope: [at(4, 10)] }, refusedCall('scope')],
      [{ profiles: [sketchAt(5, 10), faceAt(0)] }, faceRefusal(1)],
      // The build's order: the options a surface cannot carry, then the profiles.
      [{ op: 'add', profiles: [faceAt(0), sketchAt(5, 10)] }, refusedCall('add')],
    ];
    for (const [options, error] of refusals) {
      const result = await post(`${base}/apply-feature`, { ...SURFACE_REQUEST, ...options });
      expect(result, JSON.stringify(options)).toEqual({ status: 400, body: { error } });
    }
    expect(routes.synthesized).toEqual([]);
    expect(routes.relayed).toEqual([]);
  });

  it('refuses curves as a profile of a solid, a malformed flag, profile and list, and a guide that is a profile', async () => {
    const base = await serve(fakeServer);
    const solidRequest = { feature: 'loft', op: 'add', thin: null, profiles: [edgesOf([1]), sketchAt(5, 10)] };
    const shapes = 'each profile must be {kind: "sketch", filePath, line}, {kind: "face", entity}, {kind: "sketch-entity", sketch, entity} or {kind: "edges", entities}';
    const edgesShape = 'an edges profile must carry a non-empty list of {shapeId, sub:{type:"edge", index}} picks';
    const refusals: [Record<string, unknown>, string][] = [
      [solidRequest, NO_FACE_REFUSAL],
      [{ ...solidRequest, surface: false, thin: [1] }, NO_FACE_REFUSAL],
      [{ ...solidRequest, profiles: [sketchAt(9), entityPick(5, 5)] }, NO_FACE_REFUSAL],
      [{ ...SURFACE_REQUEST, surface: 'yes' }, 'surface must be a boolean'],
      [{ ...SURFACE_REQUEST, profiles: [sketchAt(5, 10)] }, 'profiles must be 2-16 ordered loft profiles'],
      [{ ...SURFACE_REQUEST, profiles: [{ kind: 'edges', entities: [] }, sketchAt(5, 10)] }, edgesShape],
      [{ ...SURFACE_REQUEST, profiles: [{ kind: 'edges', entities: [{ shapeId: 'body', sub: { type: 'face', index: 0 } }] }, sketchAt(5, 10)] }, edgesShape],
      [{ ...SURFACE_REQUEST, profiles: [{ ...edgesOf([1]), chains: 'all' }, sketchAt(5, 10)] }, `an edges profile's chains must be {seed, members} pick groups`],
      [{ ...SURFACE_REQUEST, profiles: [{ kind: 'sketch-entity', sketch: at(5) }, sketchAt(9)] },
        'profiles holds a sketch entity pick without its {sketch, entity} call sites'],
      [{ ...SURFACE_REQUEST, profiles: [{ kind: 'curve', ...at(6, 11) }, sketchAt(9)] }, shapes],
      [{ ...SURFACE_REQUEST, profiles: [sketchAt(5, 10), sketchAt(5, 10)] }, 'each profile must be a different sketch or curve'],
      [{ ...SURFACE_REQUEST, profiles: [edgesOf([1, 3]), edgesOf([3, 1])] }, 'the same curves were picked for two profiles — each profile must be different'],
      [{ ...SURFACE_REQUEST, profiles: [sketchAt(5, 10), sketchAt(9, 0, '/ws/other.fluid.js')] }, 'the profile sketches live in different files'],
      [{ ...SURFACE_REQUEST, profiles: [sketchAt(5, 10), sketchAt(6, 11)], guides: [at(6, 11)] },
        'a guide must be a different sketch from every profile and other guide'],
    ];
    for (const [body, error] of refusals) {
      const result = await post(`${base}/apply-feature`, body);
      expect(result, JSON.stringify(body)).toEqual({ status: 400, body: { error } });
    }
    expect(routes.synthesized).toEqual([]);
    expect(routes.relayed).toEqual([]);
  });

  it('writes a solid as before the flag, which the spec then does not carry', async () => {
    const base = await serve(fakeServer);
    const solidRequest = { feature: 'loft', op: 'remove', thin: [2], profiles: [sketchAt(5, 10), sketchAt(9)] };

    for (const surface of [undefined, false, null]) {
      routes.relayed = [];
      const request = { ...solidRequest, ...(surface === undefined ? {} : { surface }) };
      expect(await previewed(base, request)).toBe(`loft(s, s2).thin(2).remove()`);
      expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
      expect('surface' in routes.relayed[0].spec.loft).toBe(false);
      expect(routes.relayed[0].spec).toMatchObject({
        loft: { profiles: [{ kind: 'sketch', producer: 0 }, { kind: 'sketch', producer: 1 }] },
        producers: [sketchProducer(5, 10), sketchProducer(9)],
      });
    }
    expect(await previewed(base, { ...solidRequest, op: 'add', thin: null, profiles: [sketchAt(5, 10), faceAt(2)] }))
      .toBe(`loft(s, e.endFaces(2))`);
  });

  describe('sketch entities as profiles', () => {
    setupOC();

    /** Two lines (4, 5) in a sketch no variable names (3), and one line (8) in another, 30 up (7). */
    const ENTITIES = src(
      `import { sketch, line, plane, loft } from 'fluidcad/core'`,
      ``,
      `sketch('xy', () => {`,
      `  line([0, 0], [20, 0])`,
      `  line([0, 10], [20, 10])`,
      `})`,
      `sketch(plane('xy', 30), () => {`,
      `  line([0, 0], [20, 0])`,
      `})`,
    );

    it('exports each entity from its sketch, names each export as one profile, and the engine builds what is written', async () => {
      routes.currentCode = ENTITIES;
      const base = await serve(fakeServer);
      const request = { ...SURFACE_REQUEST, profiles: [entityPick(3, 4), entityPick(7, 8)] };

      const text = await previewed(base, request);
      expect(text).toBe(`loft(s.geometries.l1, s2.geometries.l2).surface()`);
      expect(routes.relayed).toEqual([]);
      expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
      expect(routes.relayed[0].spec).toMatchObject({
        feature: 'loft',
        producers: [{ line: 3, featureType: 'sketch', bind: true }, { line: 7, featureType: 'sketch', bind: true }],
        loft: {
          surface: true,
          profiles: [{ kind: 'sketch', producer: 0, target: { line: 4 } }, { kind: 'sketch', producer: 1, target: { line: 8 } }],
        },
      });
      const newCode = await written(base, ENTITIES);
      expect(newCode).toContain(`const s = sketch('xy', () => {\n  const l1 = line([0, 0], [20, 0])\n`);
      expect(newCode).toContain(`const s2 = sketch(plane('xy', 30), () => {\n  const l2 = line([0, 0], [20, 0])\n`);
      expect(newCode).toContain(`\n${text}.name('Loft 1')\n`);
      const [skin] = builtSurfacesOf(newCode, Loft);
      expect(skin.getShapes()).toHaveLength(1);
      expect(reach(skin.getShapes(), 'Y')).toEqual([0, 0]);
      expect(reach(skin.getShapes(), 'Z')).toEqual([0, 30]);
    });

    it('edits a statement to an entity beside a profile it keeps, and refuses an entity that cannot be exported', async () => {
      const editedCode = src(
        `import { sketch, line, plane, loft } from 'fluidcad/core'`,
        ``,
        `const s = sketch('xy', () => {`,
        `  line([0, 0], [20, 0])`,
        `  line([0, 10], [20, 10])`,
        `})`,
        `const s2 = sketch(plane('xy', 30), () => {`,
        `  line([0, 0], [20, 0])`,
        `})`,
        `const skin = loft(s, s2).surface().name('Skin') // the skin`,
      );
      routes.currentCode = editedCode;
      const base = await serve(fakeServer);
      const edit = { feature: 'loft', edit: at(10, 13), op: 'new', surface: true, profiles: [entityPick(3, 5, 10), { kind: 'verbatim', sourceIndex: 1 }] };

      expect(await previewed(base, edit)).toBe(`loft(s.geometries.l1, s2).surface()`);
      expect((await post(`${base}/apply-feature`, edit)).status).toBe(200);
      const newCode = await written(base, editedCode);
      expect(newCode).toContain(`  const l1 = line([0, 10], [20, 10])\n`);
      expect(newCode).toContain(`\nconst skin = loft(s.geometries.l1, s2).surface().name('Skin') // the skin\n`);
      expect(buildErrors(newCode)).toEqual([]);
      expect(reach(builtSurfacesOf(newCode, Loft)[0].getShapes(), 'Y')).toEqual([0, 10]);

      routes.relayed = [];
      // Line 10 is the loft itself: no entity statement of the sketch.
      const lost = await post(`${base}/apply-feature`, { ...edit, profiles: [entityPick(3, 10, 10), { kind: 'verbatim', sourceIndex: 1 }], preview: true });
      expect(lost.status).toBe(422);
      expect(lost.body.success).toBe(false);
      expect(routes.relayed).toEqual([]);
    });
  });

  describe('editing', () => {
    /** {@link CODE} with the statements the edits below rewrite on lines 10 and up. */
    const EDITED = src(
      ...CODE.trimEnd().split('\n'),
      `const skin = loft(s, br).connect(s.start(), br.start()).startCondition('normal', 2).thin(2).remove().scope(e).name('Skin').color('red') // the skin`, // 10
      `const wall = loft(s, br).guides(g).endCondition('tangent').surface().name('Wall') // the wall`, // 11
      `loft(s, br).thin(1).surface()`,                                                                 // 12
      `loft(s, br).surface()`,                                                                         // 13
    );
    /** An edit of the statement on `line`: a surface unless `options` say otherwise. */
    const edit = (line: number, options: Record<string, unknown> = {}) =>
      ({ feature: 'loft', edit: target(line), op: 'new', surface: true, thin: null, ...options });
    const tangent = { type: 'tangent', magnitude: 1 };

    beforeEach(() => {
      routes.currentCode = EDITED;
    });

    it('turns a solid into a surface: thin, the operation and the scope go; the profiles, the connections, the conditions, comments, name, chains and the binding stay', async () => {
      const base = await serve(fakeServer);
      const request = edit(10, { startCondition: { type: 'normal', magnitude: 2 } });

      expect(await previewed(base, request)).toBe(`loft(s, br).connect(s.start(), br.start()).startCondition('normal', 2).surface()`);
      expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
      expect(routes.relayed[0].spec.edit.loft).toMatchObject({ op: 'new', surface: true, thin: null, startCondition: { type: 'normal', magnitude: 2 } });
      expect(await written(base, EDITED)).toBe(EDITED.replace(
        `const skin = loft(s, br).connect(s.start(), br.start()).startCondition('normal', 2).thin(2).remove().scope(e).name('Skin').color('red') // the skin`,
        `const skin = loft(s, br).connect(s.start(), br.start()).startCondition('normal', 2).surface().name('Skin').color('red') // the skin`,
      ));
    });

    it('turns a surface back into a solid: .surface() goes, the solid options sent are written', async () => {
      const base = await serve(fakeServer);
      const back = { feature: 'loft', edit: target(11), op: 'add', thin: null, endCondition: tangent };

      expect(await previewed(base, back)).toBe(`loft(s, br).guides(g).endCondition('tangent')`);
      expect(await previewed(base, { ...back, surface: false, op: 'new' })).toBe(`loft(s, br).guides(g).endCondition('tangent').new()`);
      expect(await previewed(base, { ...back, op: 'remove' })).toBe(`loft(s, br).guides(g).endCondition('tangent').remove()`);
      // A guide the statement keeps still excludes thin walls.
      expect(await post(`${base}/apply-feature`, { ...back, thin: [1] }))
        .toEqual({ status: 422, body: { success: false, reason: 'loft guides cannot be combined with thin walls' } });

      expect((await post(`${base}/apply-feature`, back)).status).toBe(200);
      expect('surface' in routes.relayed[0].spec.edit.loft).toBe(false);
      expect(await written(base, EDITED)).toBe(EDITED.replace(
        `const wall = loft(s, br).guides(g).endCondition('tangent').surface().name('Wall') // the wall`,
        `const wall = loft(s, br).guides(g).endCondition('tangent').name('Wall') // the wall`,
      ));
    });

    it('changes only the conditions of a surface: the arguments stay as written, and an unchanged edit writes nothing', async () => {
      const base = await serve(fakeServer);

      expect(await previewed(base, edit(11, { startCondition: { type: 'normal', magnitude: 'k' }, endCondition: tangent })))
        .toBe(`loft(s, br).guides(g).startCondition('normal', k).endCondition('tangent').surface()`);
      expect(await previewed(base, edit(11))).toBe(`loft(s, br).guides(g).surface()`);

      const same = edit(11, { endCondition: tangent, expectedStatement: `loft(s, br).guides(g).endCondition('tangent').surface()` });
      expect((await post(`${base}/apply-feature`, same)).status).toBe(200);
      expect(await written(base, EDITED)).toBe(EDITED);
    });

    it('re-sources the profiles to a curve, to picked edges against the scene before the statement, keeping profiles of the statement among them', async () => {
      const base = await serve(fakeServer);
      const before = { index: 7, type: 'loft', line: 13, column: 0 };

      expect(await previewed(base, edit(13, { profiles: [{ kind: 'verbatim', sourceIndex: 0 }, sketchAt(8)] }))).toBe(`loft(s, c).surface()`);
      expect(await previewed(base, edit(13, { profiles: [{ kind: 'verbatim', sourceIndex: 1 }, { kind: 'verbatim', sourceIndex: 0 }] })))
        .toBe(`loft(br, s).surface()`);
      expect(routes.synthesized).toEqual([]);

      const edges = edit(13, { profiles: [edgesOf([2, 4]), { kind: 'verbatim', sourceIndex: 1 }] });
      expect(await post(`${base}/apply-feature`, edges))
        .toEqual({ status: 400, body: { error: 'before is required when an edit re-picks geometry' } });
      expect(await previewed(base, { ...edges, before })).toBe(`loft(e.endEdges(2, 4), br).surface()`);
      expect(routes.synthesized.map(call => [call.picks.map(pick => pick.sub.index), call.feature, call.before])).toEqual([[[2, 4], 'curve', before]]);

      expect((await post(`${base}/apply-feature`, { ...edges, before })).status).toBe(200);
      expect(routes.relayed[0].spec.edit.loft.profiles).toEqual([selector(0), kept(1)]);
      expect(await written(base, EDITED)).toContain(`\nloft(e.endEdges(2, 4), br).surface()\n`);
    });

    it('refuses edges of one profile the engine names by two selectors', async () => {
      const twoBuckets = {
        ...fakeServer,
        synthesizeApplyFeature: () => ({
          ok: true,
          spec: { filePath: FILE, producers: [solid(4, 10)], parts: [bucket(0, 'endEdges', 0), bucket(0, 'sideEdges', 1)], imports: [] },
        }),
      };
      const base = await serve(twoBuckets);
      const before = { index: 7, type: 'loft', line: 13, column: 0 };
      expect(await post(`${base}/apply-feature`, { ...edit(13, { profiles: [edgesOf([0, 5]), { kind: 'verbatim', sourceIndex: 1 }] }), before }))
        .toEqual({ status: 422, body: { success: false, reason: LOFT_PROFILE_SELECTION } });
    });

    it("refuses an edit to a surface together with what a surface cannot carry, in the engine's words, and curves for a solid", async () => {
      const base = await serve(fakeServer);
      const refusals: [Record<string, unknown>, string][] = [
        [{ thin: [2] }, refusedCall('thin')],
        [{ op: 'add' }, refusedCall('add')],
        [{ op: 'remove' }, refusedCall('remove')],
        [{ scope: [{ kind: 'verbatim', sourceIndex: 0 }] }, refusedCall('scope')],
        [{ profiles: [{ kind: 'verbatim', sourceIndex: 0 }, faceAt(1)] }, faceRefusal(1)],
        [{ surface: 'yes' }, 'surface must be a boolean'],
        [{ profiles: [{ kind: 'statement', ...at(6, 11) }, sketchAt(5, 10)] }, 'each profile must be {kind: "verbatim"|"sketch"|"face"|"sketch-entity"|"edges", …}'],
        [{ op: 'add', surface: false, profiles: [edgesOf([1]), { kind: 'verbatim', sourceIndex: 1 }] }, NO_FACE_REFUSAL],
      ];
      for (const [options, error] of refusals) {
        expect(await post(`${base}/apply-feature`, edit(10, options)), JSON.stringify(options)).toEqual({ status: 400, body: { error } });
      }
      expect(routes.relayed).toEqual([]);
    });

    it('refuses a statement the dialog cannot show, and a profile it does not have', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/apply-feature`, edit(13, { profiles: [{ kind: 'verbatim', sourceIndex: 0 }, { kind: 'verbatim', sourceIndex: 2 }] }))).toEqual({
        status: 422, body: { success: false, reason: 'malformed loft edit spec: a kept profile no longer matches the statement' },
      });
      const unreadable = 'a surface loft() cannot chain .thin() — edit it in the source';
      expect(await post(`${base}/apply-feature`, edit(12))).toEqual({ status: 422, body: { success: false, reason: unreadable } });
      expect(await post(`${base}/feature/parse`, { line: 12, filePath: FILE })).toEqual({ status: 422, body: { error: unreadable } });
      expect(routes.relayed).toEqual([]);
    });

    it('reads a surface statement for the dialog: the flag, a body of its own, the profiles, the guides and the conditions as written', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/feature/parse`, { line: 11, filePath: FILE })).toEqual({
        status: 200,
        body: {
          ok: true,
          parsed: {
            feature: 'loft', op: 'new', surface: true, thin: null, profileTexts: ['s', 'br'], guideTexts: ['g'],
            connectionTexts: [], connectionArgs: [], startCondition: null, endCondition: tangent, scopeTexts: [], scopeRefs: [],
          },
          statement: `loft(s, br).guides(g).endCondition('tangent').surface()`,
        },
      });
      const solidRow = await post(`${base}/feature/parse`, { line: 10, filePath: FILE });
      expect(solidRow.body.parsed).toMatchObject({ feature: 'loft', op: 'remove', thin: [2], scopeTexts: ['e'] });
      expect('surface' in solidRow.body.parsed).toBe(false);
    });
  });

  describe('the preview', () => {
    const section = (line: number) => ({ kind: 'sketch', filePath: FILE, line });
    const ghost = {
      feature: 'loft', op: 'new', surface: true, thin: null as null, profiles: [section(5), section(9)],
      guides: [] as unknown[], startCondition: null as null, endCondition: null as null,
    };

    it('hands the engine the flag with the sections, the guides and the conditions, and answers its surface', async () => {
      const base = await serve(fakeServer);
      const result = await post(`${base}/feature-ghost`, { ...ghost, guides: [{ filePath: FILE, line: 7 }], startCondition: { type: 'normal', magnitude: 2 } });

      expect(result).toEqual({ status: 200, body: { success: true, solids: [{ kind: 'surface', meshes: [] }] } });
      expect(routes.received).toEqual({
        feature: 'loft', op: 'new', surface: true, thin: null, profiles: [section(5), section(9)],
        guides: [{ filePath: FILE, line: 7 }], connections: [], startCondition: { type: 'normal', magnitude: 2 }, endCondition: null,
      });
    });

    it('hands it edges picked as one section, in the order sent', async () => {
      const base = await serve(fakeServer);
      const edges = { kind: 'edges', entities: [{ shapeId: 's1', index: 4 }, { shapeId: 's1', index: 0 }] };
      expect((await post(`${base}/feature-ghost`, { ...ghost, profiles: [section(5), edges] })).status).toBe(200);
      expect(routes.received).toMatchObject({ feature: 'loft', surface: true, profiles: [section(5), edges] });
    });

    it('asks for a solid without the flag: absent, false and null alike', async () => {
      const base = await serve(fakeServer);
      for (const surface of [undefined, false, null]) {
        routes.received = undefined;
        await post(`${base}/feature-ghost`, { ...ghost, op: 'add', surface });
        expect(routes.received).toMatchObject({ feature: 'loft', op: 'add' });
        expect('surface' in (routes.received as object)).toBe(false);
      }
    });

    it("passes on the engine's refusal marked for the user, and an unmarked one", async () => {
      const guides = 'loft: .guides() needs closed profiles.';
      const marked = { ...fakeServer, featureGhost: async () => ({ status: 422, reason: guides, surface: true }) };
      const base = await serve(marked);
      expect(await post(`${base}/feature-ghost`, ghost)).toEqual({ status: 422, body: { success: false, reason: guides, surface: true } });
      await routes.close();

      const unmarked = { ...fakeServer, featureGhost: async () => ({ status: 422, reason: 'Those picks are not in the rendered scene.' }) };
      const other = await serve(unmarked);
      expect(await post(`${other}/feature-ghost`, { ...ghost, profiles: [section(5), { kind: 'edges', entities: [{ shapeId: 'gone', index: 0 }] }] }))
        .toEqual({ status: 422, body: { success: false, reason: 'Those picks are not in the rendered scene.' } });
    });

    it('leaves what a surface refuses to the engine: thin offsets and faces', async () => {
      const base = await serve(fakeServer);
      const faces = { kind: 'faces', entities: [{ shapeId: 's1', index: 2 }] };
      await post(`${base}/feature-ghost`, { ...ghost, thin: [1], profiles: [faces, section(9)] });
      expect(routes.received).toMatchObject({ surface: true, thin: [1], profiles: [faces, section(9)] });
    });

    it('refuses a malformed flag and malformed sections', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/feature-ghost`, { ...ghost, surface: 'yes' }))
        .toEqual({ status: 400, body: { success: false, reason: 'Invalid surface flag' } });
      for (const bad of [{ kind: 'edges', entities: [] }, { kind: 'edges', entities: [{ shapeId: 's1' }] }, { kind: 'curves' }]) {
        expect(await post(`${base}/feature-ghost`, { ...ghost, profiles: [section(5), bad] }), JSON.stringify(bad))
          .toEqual({ status: 400, body: { success: false, reason: 'Invalid loft sources' } });
      }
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
   * The code the scene below mirrors: a 40 × 20 × 5 block `e` (line 4); two
   * rings 80 across, `a` on the XY plane and `b` 60 up (lines 5, 6); a guide
   * `g` bowing out between them (line 7); two open half rings, `p` 10 up
   * and `q` 40 up (lines 8, 9); a ring `k` 30 across over the block (line
   * 10); and the curve `c` of `q` (line 11).
   */
  const STAGED = [
    `import { sketch, extrude, loft, line, circle, arc, bezier, plane, curve } from 'fluidcad/core'`,
    ``,
    `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
    `const e = extrude(5)`,
    `const a = sketch('xy', () => { circle([0, 0], 80) })`,
    `const b = sketch(plane('xy', 60), () => { circle([0, 0], 80) })`,
    `const g = sketch('xz', () => { bezier([40, 0], [65, 30], [40, 60]) })`,
    `const p = sketch(plane('xy', 10), () => { arc([10, 0], [-10, 0], [0, 0]) })`,
    `const q = sketch(plane('xy', 40), () => { arc([20, 0], [-20, 0], [0, 0]) })`,
    `const k = sketch(plane('xy', 30), () => { circle([20, 10], 30) })`,
    `const c = curve(q)`,
  ];

  /** Builds {@link STAGED}; with `skinStatement`, the surface loft of the block's top edges and `k` on line 12 too. */
  function stage(skinStatement?: string) {
    located(sketch('xy', () => {
      line([0, 0], [40, 0]);
      line([40, 0], [40, 20]);
      line([40, 20], [0, 20]);
      line([0, 20], [0, 0]);
    }), 3, 0);
    const e = located(extrude(5), 4, 10);
    located(sketch('xy', () => {
      circle([0, 0], 80);
    }), 5, 10);
    located(sketch(plane('xy', 60), () => {
      circle([0, 0], 80);
    }), 6, 10);
    located(sketch('xz', () => {
      bezier([40, 0], [65, 30], [40, 60]);
    }), 7, 10);
    located(sketch(plane('xy', 10), () => {
      arc([10, 0], [-10, 0], [0, 0]);
    }), 8, 10);
    const q = located(sketch(plane('xy', 40), () => {
      arc([20, 0], [-20, 0], [0, 0]);
    }), 9, 10);
    const k = located(sketch(plane('xy', 30), () => {
      circle([20, 10], 30);
    }), 10, 10);
    located(curve(q as never), 11, 10);
    let skin: SceneObject | null = null;
    if (skinStatement !== undefined) {
      skin = located(loft((e as any).endEdges(), k as never).surface() as unknown as SceneObject, 12, 13);
    }
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const body = (e as unknown as SceneObject).getShapes().find(shape => shape.isSolid())!;
    return {
      scene,
      code: src(...STAGED, ...(skinStatement !== undefined ? [skinStatement] : [])),
      skin,
      body,
      top: [
        edgeBetween(body, [0, 0, 5], [40, 0, 5]), edgeBetween(body, [40, 0, 5], [40, 20, 5]),
        edgeBetween(body, [40, 20, 5], [0, 20, 5]), edgeBetween(body, [0, 20, 5], [0, 0, 5]),
      ],
    };
  }

  /** The fake host's half that reads the scene: synthesis, preview and sources from the engine. */
  const engineHost = (scene: Scene, code: string) => routes.engineHost(fakeServer, scene, code);

  /** The lofts in surface mode the code builds, in statement order, with every object checked to build without an error. */
  const builtSurfaces = (code: string) => builtSurfacesOf(code, Loft);

  /** Creates through the routes, writes the code, builds it: the statement written and the surface loft it built. */
  const createAndBuild = (base: string, code: string, request: Record<string, unknown>) =>
    routes.createAndBuild(base, code, request, Loft, 'Loft 1');

  const request = (options: Record<string, unknown>) => ({ feature: 'loft', op: 'new', surface: true, thin: null, ...options });
  const edgesOn = (body: { id: string }, indices: number[]) =>
    ({ kind: 'edges', entities: indices.map(index => ({ shapeId: body.id, sub: { type: 'edge', index } })) });
  /** What the build says of {@link STAGED} with `statementText` after it. */
  const buildSays = (statementText: string): string => buildSaysOf(src(...STAGED, statementText));

  it('builds the surface skinned through two closed sketches: a tube wall, open at both ends, bowed by a guide, leaving by a condition', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));
    const rings = [sketchAt(5, 10), sketchAt(6, 10)];

    const tube = await createAndBuild(base, code, request({ profiles: rings }));
    expect(tube.text).toBe(`loft(a, b).surface()`);
    expect(tube.shapes).toHaveLength(1);
    expect(reach(tube.shapes, 'X')).toEqual([-40, 40]);
    expect(reach(tube.shapes, 'Z')).toEqual([0, 60]);

    const guided = await createAndBuild(base, code, request({ profiles: rings, guides: [at(7, 10)] }));
    expect(guided.text).toBe(`loft(a, b).guides(g).surface()`);
    expect(reach(guided.shapes, 'X')[1]).toBeGreaterThan(46);

    const conditioned = await createAndBuild(base, code, request({ profiles: rings, startCondition: { type: 'tangent', magnitude: 1 } }));
    expect(conditioned.text).toBe(`loft(a, b).startCondition('tangent').surface()`);
    expect(conditioned.shapes).toHaveLength(1);
  });

  it('builds the surface through open profiles: a sketch and a curve picked whole, its rim the two half rings and the sides between', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));

    const open = await createAndBuild(base, code, request({ profiles: [sketchAt(8, 10), sketchAt(11, 10)] }));
    expect(open.text).toBe(`loft(p, c).surface()`);
    expect(open.shapes).toHaveLength(1);
    expect(reach(open.shapes, 'X')).toEqual([-20, 20]);
    expect(reach(open.shapes, 'Z')).toEqual([10, 40]);
    expect(open.surface.getState('side-edges')).toHaveLength(2);
  });

  it('builds the surface through edges of a body, written as the selector the engine names them by', async () => {
    const { scene, code, body, top } = stage();
    const base = await serve(engineHost(scene, code));

    const skin = await createAndBuild(base, code, request({ profiles: [edgesOn(body, top), sketchAt(10, 10)] }));
    expect(skin.text).toBe(`loft(e.endEdges(), k).surface()`);
    expect(skin.shapes).toHaveLength(1);
    expect(reach(skin.shapes, 'Z')).toEqual([5, 30]);
  });

  it('writes what open profiles cannot carry yet as asked, and the build says why it makes no surface', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));
    const cases: [Record<string, unknown>, string, string][] = [
      [{ profiles: [sketchAt(8, 10), sketchAt(11, 10)], guides: [at(7, 10)] }, `loft(p, c).guides(g).surface()`, 'loft: .guides() needs closed profiles.'],
      [{ profiles: [sketchAt(8, 10), sketchAt(11, 10)], startCondition: { type: 'tangent', magnitude: 1 } },
        `loft(p, c).startCondition('tangent').surface()`, `loft: .startCondition('tangent') needs closed profiles.`],
      [{ profiles: [sketchAt(5, 10), sketchAt(8, 10)] }, `loft(a, p).surface()`, 'loft: profiles 1 and 2 differ: one is open, the other closed.'],
    ];
    for (const [options, text, says] of cases) {
      routes.relayed = [];
      expect(await previewed(base, request(options))).toBe(text);
      expect((await post(`${base}/apply-feature`, request(options))).status).toBe(200);
      const newCode = await written(base, code);
      expect(newCode).toContain(`\n${text}.name('Loft 1')\n`);
      expect(buildSaysOf(newCode)).toBe(says);
    }
  });

  it('says of each refused request what the build says of the statement it would have written', async () => {
    const { scene, code, body, top } = stage();
    const base = await serve(engineHost(scene, code));
    const rings = [sketchAt(5, 10), sketchAt(6, 10)];
    const cases: [Record<string, unknown>, string][] = [
      [{ thin: [1] }, `loft(a, b).thin(1).surface()`],
      [{ op: 'add' }, `loft(a, b).add().surface()`],
      [{ op: 'remove' }, `loft(a, b).remove().surface()`],
      [{ scope: [at(4, 10)] }, `loft(a, b).surface().scope(e)`],
      [{ profiles: [{ kind: 'face', entity: { shapeId: body.id, sub: { type: 'face', index: 0 } } }, sketchAt(6, 10)] }, `loft(e.endFaces(), b).surface()`],
      [{ surface: false, op: 'add', profiles: [edgesOn(body, top), sketchAt(6, 10)] }, `loft(e.endEdges(), b)`],
    ];
    for (const [options, statementText] of cases) {
      const refused = await post(`${base}/apply-feature`, request({ profiles: rings, ...options }));
      expect(refused.status, statementText).toBe(400);
      expect(refused.body.error, statementText).toBe(buildSays(statementText));
    }
    expect(routes.relayed).toEqual([]);
  });

  it('previews the surface the build makes, from sketches, a curve, picked edges and a guide, and says what it refuses', async () => {
    const { scene, code, body, top } = stage();
    const base = await serve(engineHost(scene, code));
    const section = (line: number) => ({ kind: 'sketch', filePath: FILE, line });
    const pickedEdges = { kind: 'edges', entities: top.map(index => ({ shapeId: body.id, index })) };
    const ghost = (options: Record<string, unknown>) => post(`${base}/feature-ghost`, {
      feature: 'loft', op: 'new', surface: true, thin: null, profiles: [section(5), section(6)], guides: [], startCondition: null, endCondition: null, ...options,
    });
    const kinds = (result: { body: any }) => result.body.solids.map((solid: { kind: string }) => solid.kind);
    const marked = (reason: string) => ({ status: 422, body: { success: false, surface: true, reason } });

    for (const options of [{}, { guides: [{ filePath: FILE, line: 7 }] }, { profiles: [section(8), section(11)] }, { profiles: [pickedEdges, section(10)] }]) {
      const result = await ghost(options);
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      expect(kinds(result)).toEqual(['surface']);
    }

    expect(await ghost({ thin: [1] })).toEqual(marked(refusedCall('thin')));
    expect(await ghost({ profiles: [section(8), section(11)], guides: [{ filePath: FILE, line: 7 }] })).toEqual(marked('loft: .guides() needs closed profiles.'));
    expect(await ghost({ profiles: [section(5), section(8)] })).toEqual(marked('loft: profiles 1 and 2 differ: one is open, the other closed.'));

    // Picks the scene no longer holds say nothing to the user.
    const gone = await ghost({ profiles: [section(5), { kind: 'edges', entities: [{ shapeId: 'gone', index: 0 }] }] });
    expect(gone.body).toEqual({ success: false, reason: 'Those picks are not in the rendered scene.' });

    // A solid asked of edges or of open sketches is told why there is none.
    const solidGhost = (profiles: unknown[]) => post(`${base}/feature-ghost`, {
      feature: 'loft', op: 'add', thin: null, profiles, guides: [], startCondition: null, endCondition: null,
    });
    expect(await solidGhost([pickedEdges, section(10)])).toEqual(marked(NO_FACE_REFUSAL));
    expect(await solidGhost([section(8), section(9)])).toEqual(marked(said(UnfillableProfile.open('loft', 0))));
    expect(said(UnfillableProfile.open('loft', 0))).toBe('loft: profile 1 is open, so it encloses nothing to fill.');
  });

  it('edits a solid into a surface and back, each statement built by the engine', async () => {
    const WALL = `const wall = loft(a, b).guides(g).new().name('Wall') // a bowed tube`;
    const code = src(...STAGED, WALL);
    routes.currentCode = code;
    const base = await serve(fakeServer);
    const solids = runFluid(code);
    expect(solids.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    expect(solids.getAllSceneObjects().filter(obj => obj instanceof ExtrudeBase && obj.isSurface())).toEqual([]);

    const toSurface = { feature: 'loft', edit: target(12), op: 'new', surface: true, thin: null };
    expect(await previewed(base, toSurface)).toBe(`loft(a, b).guides(g).surface()`);
    expect((await post(`${base}/apply-feature`, toSurface)).status).toBe(200);
    const surfaceCode = await written(base, code);
    expect(surfaceCode).toBe(code.replace(WALL, `const wall = loft(a, b).guides(g).surface().name('Wall') // a bowed tube`));
    const [wall] = builtSurfaces(surfaceCode);
    expect(wall.getName()).toBe('Wall');
    expect(reach(wall.getShapes(), 'Z')).toEqual([0, 60]);

    routes.currentCode = surfaceCode;
    routes.relayed = [];
    const parsed = await post(`${base}/feature/parse`, { line: 12, filePath: FILE });
    expect(parsed.body).toMatchObject({
      ok: true, parsed: { op: 'new', surface: true, thin: null, profileTexts: ['a', 'b'], guideTexts: ['g'] },
      statement: `loft(a, b).guides(g).surface()`,
    });

    const toSolid = { feature: 'loft', edit: target(12), expectedStatement: `loft(a, b).guides(g).surface()`, op: 'new', thin: null };
    expect(await previewed(base, toSolid)).toBe(`loft(a, b).guides(g).new()`);
    expect((await post(`${base}/apply-feature`, toSolid)).status).toBe(200);
    const solidCode = await written(base, surfaceCode);
    expect(solidCode).toBe(code);
    expect(builtSurfaces(solidCode)).toEqual([]);
  });

  it('reads the profiles of a surface back from the scene, one slot each, and re-picks them: the same edges, then a sketch in their place', async () => {
    const SKIN = `const skin = loft(e.endEdges(), k).surface().name('Skin')`;
    const { scene, code, body, top, skin } = stage(SKIN);
    const base = await serve(engineHost(scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(skin!), type: 'loft', line: 12, column: 13 };

    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.status).toBe(200);
    expect(sources.body).toMatchObject({
      ok: true, feature: 'loft', profiles: [{ kind: 'entities' }, { kind: 'sketch', filePath: FILE, line: 10, column: 10 }], guides: [], connections: [],
    });
    const picked = sources.body.profiles[0].entities as { shapeId: string; sub: { type: string; index: number } }[];
    expect(picked.map(entity => entity.shapeId)).toEqual([body.id, body.id, body.id, body.id]);
    expect(picked.map(entity => entity.sub.index).sort((x, y) => x - y)).toEqual([...top].sort((x, y) => x - y));

    // The dialog's chips, sent back as profiles: the same edges write the same accessor.
    const edit = (profiles: unknown[], options: Record<string, unknown> = {}) => ({
      feature: 'loft', edit: target(12), expectedStatement: `loft(e.endEdges(), k).surface()`, before,
      op: 'new', surface: true, thin: null, profiles, ...options,
    });
    const kept1 = { kind: 'verbatim', sourceIndex: 1 };
    expect(await previewed(base, edit([{ kind: 'edges', entities: picked }, kept1]))).toBe(`loft(e.endEdges(), k).surface()`);

    const toSketch = edit([sketchAt(6, 10), kept1]);
    expect(await previewed(base, toSketch)).toBe(`loft(b, k).surface()`);
    expect((await post(`${base}/apply-feature`, toSketch)).status).toBe(200);
    const sketchCode = await written(base, code);
    expect(sketchCode).toBe(code.replace(SKIN, `const skin = loft(b, k).surface().name('Skin')`));
    const [rebuilt] = builtSurfaces(sketchCode);
    expect(reach(rebuilt.getShapes(), 'Z')).toEqual([30, 60]);
  });
});
