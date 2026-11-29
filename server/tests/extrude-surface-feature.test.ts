// The extrude in surface mode — `extrude(…).surface()` — written, read back
// and edited by the server: the statement from a sketch, a curve picked
// whole and picked edges, with one, two and symmetric distances; what a
// surface refuses, in the engine's words; its parse; an edit from a solid to
// a surface and back, and of a cut; the statements no dialog shows; and the
// preview request. The transform is exercised on code alone; the routes on a
// fake server, then on a scene the real engine built.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import http from 'http';
import { setupOC, render } from '../../lib/tests/setup.js';
import { getSceneManager } from '../../lib/scene-manager.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import plane from '../../lib/core/plane.js';
import curve from '../../lib/core/curve.js';
import { line } from '../../lib/core/2d/index.js';
import * as core from '../../lib/core/index.js';
import * as filters from '../../lib/filters/index.js';
import * as math from '../../lib/math/index.js';
import { Explorer } from '../../lib/oc/explorer.js';
import { EdgeOps } from '../../lib/oc/edge-ops.js';
import { ShapeOps } from '../../lib/oc/shape-ops.js';
import { BuildError } from '../../lib/common/build-error.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import { Shape } from '../../lib/common/shape.js';
import { ExtrudeBase } from '../../lib/features/extrude-base.js';
import { ExtrudeSurface } from '../../lib/features/extrude-surface.js';
import { SurfaceMode } from '../../lib/features/surface-mode.js';
import { UnfillableProfile } from '../../lib/features/unfillable-profile.js';
import { Scene } from '../../lib/rendering/scene.js';
import {
  applyFeatureEdit,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type FeatureStatementEditTarget,
  type OperandPick,
} from '../src/apply-feature-edit/index.ts';
import { renderOpChains, renderRegionChain } from '../src/apply-feature-edit/render/chains.ts';
import { createApplyFeatureRouter } from '../src/routes/apply-feature/index.ts';
import { CurveProfile } from '../src/routes/apply-feature/curve-profile.ts';
import { SurfaceRequests } from '../src/routes/apply-feature/validate/surface.ts';
import { createFeatureGhostRouter } from '../src/routes/feature-ghost/index.ts';

const FILE = '/ws/model.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];
type ExtrudeOptions = NonNullable<ApplyFeatureEditSpec['extrude']>;
type ExtrudeEdit = NonNullable<FeatureStatementEditTarget['extrude']>;

const solid = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'extrude', nameHint: 'e', bind: true });
/** A sketch or a curve picked whole, as the routes send one: hint `c`. */
const wire = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'wire', nameHint: 'c', bind: true });
const sketchProducer = (line: number, bind: boolean): Producer =>
  ({ line, column: 0, featureType: 'sketch', nameHint: 's', bind });
/** `<producer>.<accessor>(<indices>)`. */
const bucket = (producer: number, accessor: string, ...indices: number[]): Part =>
  ({ producer, accessor, indices: indices.length > 0 ? indices : null, filterArgs: null });
const whole = (producer: number): OperandPick => ({ kind: 'producer', producer });
const selector = (part: number): OperandPick => ({ kind: 'selector', part });

/** What a refusal says before its hint: the words a request's refusal and a preview's reason carry. */
const said = (error: BuildError): string => error.diagnostic;

/**
 * A cylinder `e` (line 4), a sketch `s` (line 5), a bridge `br` (line 6), a
 * bridge no variable names (line 7) and an open sketch, the last one drawn
 * (line 8).
 */
const CODE = src(
  `import { sketch, circle, line, extrude, bridge, plane } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { circle([0, 0], 20) })`,
  `const e = extrude(20)`,
  `const s = sketch(plane('xz', 30), () => { line([-5, 5], [5, 15]) })`,
  `const br = bridge(e.endEdges(0).end(), s.start())`,
  `bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')`,
  `sketch(plane('xy', 40), () => { line([0, 0], [5, 5]); line([5, 5], [9, 0]) })`,
);

/** The options of a surface extrude 20 long, as a dialog sends them. */
const SURFACE: ExtrudeOptions = {
  op: 'new', surface: true, distance: 20, distance2: null, symmetric: false, draft: null, endOffset: null,
  drill: true, thin: null, profile: 'implicit',
};

/** A create spec over {@link CODE}: the last sketch consumed implicitly unless the producers say otherwise. */
function createSpec(
  options: Partial<ExtrudeOptions> = {},
  producers: Producer[] = [sketchProducer(8, false)],
  parts: Part[] = [],
): ApplyFeatureEditSpec {
  return { feature: 'extrude', filePath: FILE, extrude: { ...SURFACE, ...options }, producers, parts, imports: [] };
}

/** The statement a create spec appends to {@link CODE}, its name chain left off. */
async function created(spec: ApplyFeatureEditSpec): Promise<string> {
  const result = await applyFeatureEdit(CODE, spec);
  expect(result.error).toBeUndefined();
  const lines = result.newCode.trimEnd().split('\n');
  const last = lines[lines.length - 1];
  expect(last.endsWith(`.name('Extrude 1')`), last).toBe(true);
  return last.slice(0, -`.name('Extrude 1')`.length);
}

describe('the chains that close a profile feature statement', () => {
  it('writes .surface() alone for a surface, whatever else the options hold', () => {
    expect(renderOpChains({ op: 'new', thin: null, surface: true })).toBe('.surface()');
    expect(renderOpChains({ op: 'remove', thin: [2, 3], surface: true }, ['a', 'b'])).toBe('.surface()');
    expect(renderOpChains({ op: 'add', thin: [1], surface: true }, ['a'], 'callee')).toBe('.surface()');
  });

  it('writes a solid as before: thin, the operation, then the scope', () => {
    expect(renderOpChains({ op: 'add', thin: null })).toBe('');
    expect(renderOpChains({ op: 'remove', thin: [2] }, ['a'])).toBe('.thin(2).remove().scope(a)');
    expect(renderOpChains({ op: 'new', thin: [1, 2], surface: false })).toBe('.thin(1, 2).new()');
  });

  it('leaves a removal to the callee that says it', () => {
    expect(renderOpChains({ op: 'remove', thin: [2] }, ['a'], 'callee')).toBe('.thin(2).scope(a)');
    expect(renderOpChains({ op: 'new', thin: null }, [], 'callee')).toBe('.new()');
  });

  it('writes no region chain for a surface', () => {
    expect(renderRegionChain(['r1', 'r2'])).toBe(`.region('r1', 'r2')`);
    expect(renderRegionChain(['r1', 'r2'], true)).toBe('');
    expect(renderRegionChain(undefined, true)).toBe('');
  });
});

describe('writing a surface extrude', () => {
  it('writes extrude(20).surface() from the last sketch, named as any extrude and imported', async () => {
    const result = await applyFeatureEdit(CODE, createSpec());

    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(`${CODE}extrude(20).surface().name('Extrude 1')\n`);
  });

  it('writes a sketch bound by its variable after the distance', async () => {
    expect(await created(createSpec({ profile: 'bound' }, [sketchProducer(5, true)]))).toBe('extrude(20, s).surface()');
  });

  it('writes a curve picked whole by its variable after the distance', async () => {
    expect(await created(createSpec({ profile: 'curves', profilePick: whole(0) }, [wire(6, 11)]))).toBe('extrude(20, br).surface()');
  });

  it('gives a curve no variable names its const', async () => {
    const result = await applyFeatureEdit(CODE, createSpec({ profile: 'curves', profilePick: whole(0) }, [wire(7, 0)]));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst c = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')\n`);
    expect(result.newCode).toContain(`\nextrude(20, c).surface().name('Extrude 1')\n`);
  });

  it('writes picked edges by their selector after the distance', async () => {
    const spec = createSpec({ profile: 'curves', profilePick: selector(0) }, [solid(4, 10)], [bucket(0, 'endEdges')]);
    expect(await created(spec)).toBe('extrude(20, e.endEdges()).surface()');

    const some = createSpec({ profile: 'curves', profilePick: selector(0) }, [solid(4, 10)], [bucket(0, 'sideEdges', 0, 2)]);
    expect(await created(some)).toBe('extrude(20, e.sideEdges(0, 2)).surface()');
  });

  it('writes a selection no feature names as its select(), imported', async () => {
    const spec: ApplyFeatureEditSpec = {
      ...createSpec({ profile: 'curves', profilePick: selector(0) }, [{ ...solid(4, 10), bind: false }],
        [{ producer: null, accessor: '', indices: null, filterArgs: `edge().onPlane('xy', 20)` }]),
      imports: ['select', 'edge'],
    };
    const result = await applyFeatureEdit(CODE, spec);

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nextrude(20, select(edge().onPlane('xy', 20))).surface().name('Extrude 1')\n`);
    expect(result.newCode).toContain(`import { select, sketch, circle, line, extrude, bridge, plane } from 'fluidcad/core'`);
    expect(result.newCode).toContain(`import { edge } from 'fluidcad/filters'`);
  });

  it('writes two distances and a symmetric one, the profile after the distances', async () => {
    expect(await created(createSpec({ distance: 10, distance2: 5 }))).toBe('extrude(10, 5).surface()');
    expect(await created(createSpec({ symmetric: true }))).toBe('extrude(20).symmetric().surface()');

    const curveProfile = { profile: 'curves' as const, profilePick: whole(0) };
    expect(await created(createSpec({ ...curveProfile, distance: 10, distance2: 5 }, [wire(6, 11)]))).toBe('extrude(10, 5, br).surface()');
    expect(await created(createSpec({ ...curveProfile, symmetric: true }, [wire(6, 11)]))).toBe('extrude(20, br).symmetric().surface()');

    const edges = { profile: 'curves' as const, profilePick: selector(0) };
    expect(await created(createSpec({ ...edges, distance: 10, distance2: 5 }, [solid(4, 10)], [bucket(0, 'endEdges')])))
      .toBe('extrude(10, 5, e.endEdges()).surface()');
    expect(await created(createSpec({ ...edges, symmetric: true }, [solid(4, 10)], [bucket(0, 'endEdges')])))
      .toBe('extrude(20, e.endEdges()).symmetric().surface()');
  });

  it('keeps a negative distance, an expression and the end offset', async () => {
    expect(await created(createSpec({ distance: -20 }))).toBe('extrude(-20).surface()');
    expect(await created(createSpec({ distance: 'height * 2', endOffset: 1.5 }))).toBe('extrude(height * 2).endOffset(1.5).surface()');
    expect(await created(createSpec({ symmetric: true, endOffset: 'gap' }))).toBe('extrude(20).symmetric().endOffset(gap).surface()');
  });

  it('never writes thin walls, a taper, drilled holes, regions, an operation or the cut callee beside .surface()', async () => {
    const loaded = createSpec({ thin: [2, 3], draft: 5, drill: false, regions: ['r1'], endOffset: 1, symmetric: true });
    for (const op of ['add', 'remove', 'new'] as const) {
      const result = await applyFeatureEdit(CODE, { ...loaded, extrude: { ...loaded.extrude!, op } });
      expect(result.error, op).toBeUndefined();
      expect(result.newCode, op).toContain(`\nextrude(20).symmetric().endOffset(1).surface().name('Extrude 1')\n`);
      expect(result.newCode, op).not.toMatch(/\bcut\b/);
    }
  });

  it('writes a solid as it did before the flag, absent or false', async () => {
    const options = { op: 'new' as const, thin: [2] as [number], draft: 3, drill: false, symmetric: true, endOffset: 1 };
    for (const surface of [undefined, false]) {
      const result = await applyFeatureEdit(CODE, createSpec({ ...options, surface }));
      expect(result.error).toBeUndefined();
      expect(result.newCode).toContain(`\nextrude(20).symmetric().draft(3).endOffset(1).drill(false).thin(2).new().name('Extrude 1')\n`);
    }
    const removed = await applyFeatureEdit(CODE, createSpec({ op: 'remove', surface: false, distance: null }));
    expect(removed.newCode).toContain(`\ncut().name('Cut 1')\n`);
  });

  it('refuses a spec no dialog sends: a target face, a face profile, a scope, curves for a solid, a pick that is no curve', async () => {
    const malformed = 'malformed extrude edit spec';
    const refusals: [ApplyFeatureEditSpec, string][] = [
      [createSpec({ toFace: 'first-face', distance: null }), `${malformed}: a surface is extruded a distance, not up to a face`],
      [createSpec({ profile: 'face', profilePart: 0 }, [solid(4, 10)], [bucket(0, 'endFaces')]),
        `${malformed}: a surface is extruded from curves, not from a face`],
      [createSpec({ scope: [1] }, [sketchProducer(8, false), { ...solid(4, 10), featureType: 'feature' }]),
        `${malformed}: a surface is a body of its own and takes no scope`],
      [createSpec({ surface: false, profile: 'curves', profilePick: whole(0) }, [wire(6, 11)]),
        `${malformed}: curves are the profile of a surface only`],
      [createSpec({ profile: 'curves', profilePick: selector(0) }, [solid(4, 10)], [bucket(0, 'endFaces')]),
        `${malformed}: the profile takes curves and edges, not a face`],
      [createSpec({ profile: 'curves', profilePick: whole(0) }, [solid(4, 10)]),
        `${malformed}: the profile takes curves and edges: a pick references a statement that is neither`],
      [createSpec({ profile: 'curves' }, [wire(6, 11)]), `${malformed}: the profile holds a pick of an unknown kind`],
      [createSpec({ profile: 'curves', profilePick: selector(1) }, [solid(4, 10)], [bucket(0, 'endEdges')]),
        `${malformed}: the profile holds a pick that references no selector part`],
      [createSpec({ profile: 'curves', profilePick: whole(0) }, [wire(6, 11), solid(4, 10)], [bucket(1, 'endEdges')]), malformed],
      [createSpec({ surface: 'yes' as never }), malformed],
    ];
    for (const [spec, error] of refusals) {
      const result = await applyFeatureEdit(CODE, spec);
      expect(result.error, JSON.stringify(spec.extrude)).toBe(error);
      expect(result.newCode).toBe(CODE);
    }
  });
});

// ---------------------------------------------------------------------------
// Reading it back.

/**
 * {@link CODE} with statements to read on lines 9 and up: surface extrudes
 * the dialog shows, then the ones it leaves to the source.
 */
const WRITTEN = src(
  ...CODE.trimEnd().split('\n'),
  `extrude(20).surface().name('Extrude 1')`,                                         // 9
  `const wall = extrude(20, br).symmetric().endOffset(2).surface().name('Wall').color('red')`, // 10
  `extrude(10, 5, e.endEdges()).surface()`,                                          // 11
  `extrude(5, select(edge().onPlane('xy', 20))).new().surface()`,                     // 12
  `extrude(20, s).surface().symmetric()`,                                            // 13
  `extrude(20).surface(true)`,                                                       // 14
  `extrude(20).thin(1).surface()`,                                                   // 15
  `extrude(20).surface().draft(3)`,                                                  // 16
  `extrude(20).drill(false).surface()`,                                              // 17
  `extrude(20).region('r1').surface()`,                                              // 18
  `extrude(20).surface().scope(e)`,                                                  // 19
  `extrude(20).surface().add()`,                                                     // 20
  `extrude(20).add().surface()`,                                                     // 21
  `cut(20).surface()`,                                                               // 22
  `extrude('first-face').surface()`,                                                 // 23
  `extrude(e.endFaces()).surface()`,                                                 // 24
  `extrude(br).surface()`,                                                           // 25
  `extrude(20).surface().surface()`,                                                 // 26
  `cut(20).thin(1).surface()`,                                                       // 27
);

describe('reading a surface extrude back', () => {
  /** The reading of a plain distance extrude, which every case below differs from by a few fields. */
  const plain = {
    feature: 'extrude', distance: 20, distance2: null, symmetric: false, draft: null, endOffset: null, drill: true,
    thin: null, profileText: null, toFaceText: null, toFaceKind: null, scopeTexts: [], scopeRefs: [], regions: [],
  };

  it('reads extrude(20).surface() as a surface, a body of its own, up to the chain', async () => {
    expect(await parseFeatureStatement(WRITTEN, 9)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true },
      statement: 'extrude(20).surface()',
    });
  });

  it('reads the profile a surface is given as written: a curve, edges, a selection', async () => {
    expect(await parseFeatureStatement(WRITTEN, 10)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true, symmetric: true, endOffset: 2, profileText: 'br' },
      statement: 'extrude(20, br).symmetric().endOffset(2).surface()',
    });
    expect(await parseFeatureStatement(WRITTEN, 11)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true, distance: 10, distance2: 5, profileText: 'e.endEdges()' },
      statement: 'extrude(10, 5, e.endEdges()).surface()',
    });
    expect(await parseFeatureStatement(WRITTEN, 12)).toMatchObject({
      ok: true,
      parsed: { op: 'new', surface: true, distance: 5, profileText: `select(edge().onPlane('xy', 20))` },
      statement: `extrude(5, select(edge().onPlane('xy', 20))).new().surface()`,
    });
  });

  it('reads .surface() wherever it stands among the chains a dialog edits', async () => {
    expect(await parseFeatureStatement(WRITTEN, 13)).toEqual({
      ok: true,
      parsed: { ...plain, op: 'new', surface: true, symmetric: true, profileText: 's' },
      statement: 'extrude(20, s).surface().symmetric()',
    });
  });

  it('carries no surface field on a solid, so its reading is what it was', async () => {
    const parsed = await parseFeatureStatement(WRITTEN, 4);
    expect(parsed).toEqual({ ok: true, parsed: { ...plain, op: 'add' }, statement: 'extrude(20)' });
    expect(parsed.ok && 'surface' in parsed.parsed).toBe(false);
  });

  it('leaves to the source a statement that chains .surface() beside what a surface refuses, and says why', async () => {
    const reasons: [number, string][] = [
      [14, 'the .surface() chain takes no arguments — edit the statement in the source'],
      [15, 'a surface extrude() cannot chain .thin() — edit it in the source'],
      [16, 'a surface extrude() cannot chain .draft() — edit it in the source'],
      [17, 'a surface extrude() cannot chain .drill() — edit it in the source'],
      [18, 'a surface extrude() cannot chain .region() — edit it in the source'],
      [19, 'a surface extrude() cannot chain .scope() — edit it in the source'],
      [20, 'a surface extrude() cannot chain .add() — edit it in the source'],
      [21, 'a .surface() chain follows other calls the dialog cannot edit — edit the statement in the source instead'],
      [22, 'a cut() cannot chain .surface() — edit it in the source'],
      [23, 'a to-face extrude() cannot chain .surface() — edit it in the source'],
      [24, 'a to-face extrude() cannot chain .surface() — edit it in the source'],
      [25, 'the extrude() distance is not a plain number — edit it in the source'],
      [26, 'the statement chains .surface() twice'],
      [27, 'a cut() cannot chain .surface() — edit it in the source'],
    ];
    for (const [line, reason] of reasons) {
      expect(await parseFeatureStatement(WRITTEN, line), `line ${line}`).toEqual({ ok: false, reason });
    }
  });

  it('refuses an edit of such a statement with the same reason, and writes nothing', async () => {
    const spec: ApplyFeatureEditSpec = {
      feature: 'extrude', filePath: FILE, producers: [], parts: [], imports: [],
      edit: { line: 15, column: 0, extrude: { ...SURFACE, distance: 30 } },
    };
    const result = await applyFeatureEdit(WRITTEN, spec);
    expect(result).toEqual({ newCode: WRITTEN, error: 'a surface extrude() cannot chain .thin() — edit it in the source' });
  });

  it('gives revolve, sweep and loft no surface reading yet: .surface() stays a call the dialog does not edit', async () => {
    const code = src(
      `import { sketch, circle, revolve, sweep, loft } from 'fluidcad/core'`,
      `const a = sketch('xy', () => { circle([30, 0], 5) })`,
      `revolve('y', 90, a).surface()`,
      `sweep(a, a).surface()`,
      `loft(a, a).surface()`,
      `revolve('y', 90, a).surface().thin(1)`,
    );
    for (const [line, statement] of [[3, `revolve('y', 90, a)`], [4, 'sweep(a, a)'], [5, 'loft(a, a)']] as const) {
      const parsed = await parseFeatureStatement(code, line);
      expect(parsed, statement).toMatchObject({ ok: true, statement });
      expect(parsed.ok && 'surface' in parsed.parsed, statement).toBe(false);
    }
    expect(await parseFeatureStatement(code, 6)).toEqual({
      ok: false,
      reason: 'a .thin() chain follows other calls the dialog cannot edit — edit the statement in the source instead',
    });
  });
});

// ---------------------------------------------------------------------------
// Editing it.

/** The options of a solid extrude 20 long that adds, as a dialog sends them. */
const SOLID: ExtrudeEdit = {
  op: 'add', distance: 20, distance2: null, symmetric: false, draft: null, endOffset: null, drill: true, thin: null,
};

/** An edit of the extrude statement on `line` of `code`. */
function editSpec(line: number, extrude: ExtrudeEdit, producers: Producer[] = [], parts: Part[] = []): ApplyFeatureEditSpec {
  return { feature: 'extrude', filePath: FILE, producers, parts, imports: [], edit: { line, column: 0, extrude } };
}

/** {@link CODE} with `statement` on line 9; answers the code and that line after `spec` is applied. */
async function edited(statement: string, extrude: ExtrudeEdit, producers: Producer[] = [], parts: Part[] = []): Promise<string> {
  const code = `${CODE}${statement}\n`;
  const result = await applyFeatureEdit(code, editSpec(9, extrude, producers, parts));
  expect(result.error).toBeUndefined();
  const lines = result.newCode.split('\n');
  expect(lines.slice(1, 3)).toEqual(code.split('\n').slice(1, 3));
  return lines.find(text => /\b(extrude|cut)\(/.test(text) && text !== 'const e = extrude(20)' && !text.startsWith('import'))!;
}

describe('editing between a solid and a surface', () => {
  const toSurface: ExtrudeEdit = { ...SOLID, op: 'new', surface: true };

  it('turns a solid into a surface: thin, taper, drill, regions, the operation and the scope go, the rest stays', async () => {
    const statement = `const wall = extrude(20, s).region('r1').symmetric().draft(3).endOffset(1).drill(false).thin(2).new().scope(e).name('Wall').color('red') // the wall`;
    expect(await edited(statement, { ...toSurface, symmetric: true, endOffset: 1 }))
      .toBe(`const wall = extrude(20, s).symmetric().endOffset(1).surface().name('Wall').color('red') // the wall`);
  });

  it('drops them whatever the edit still holds: the statement written is a surface\'s', async () => {
    const statement = `const wall = extrude(20, s).thin(2).scope(e).name('Wall')`;
    const loaded: ExtrudeEdit = { ...toSurface, op: 'add', thin: [2], draft: 3, drill: false, regions: ['r1'] };
    expect(await edited(statement, loaded)).toBe(`const wall = extrude(20, s).surface().name('Wall')`);
  });

  it('turns a cut into a surface extrude: the callee is rewritten and imported, the name and the binding stay', async () => {
    const code = `${CODE.replace(`import { sketch`, `import { cut, sketch`)}const pocket = cut(20, s).draft(2).name('Cut 1').hide() // was a pocket\n`;
    const result = await applyFeatureEdit(code, editSpec(9, toSurface));

    expect(result.error).toBeUndefined();
    expect(result.newCode).toBe(code.replace(
      `const pocket = cut(20, s).draft(2).name('Cut 1').hide() // was a pocket`,
      `const pocket = extrude(20, s).surface().name('Cut 1').hide() // was a pocket`,
    ));
  });

  it('writes an extrude even for an edit that still says remove: a surface is never a cut', async () => {
    expect(await edited(`cut(20).name('Cut 1')`, { ...toSurface, op: 'remove' })).toBe(`extrude(20).surface().name('Cut 1')`);
  });

  it('turns a surface back into a solid: .surface() goes and the solid options sent are written', async () => {
    const statement = `const wall = extrude(20, s).symmetric().surface().name('Wall').color('red') // the wall`;
    expect(await edited(statement, { ...SOLID, symmetric: true, thin: [1, 2], draft: 3, drill: false }))
      .toBe(`const wall = extrude(20, s).symmetric().draft(3).drill(false).thin(1, 2).name('Wall').color('red') // the wall`);
    expect(await edited(statement, { ...SOLID, op: 'new', surface: false }))
      .toBe(`const wall = extrude(20, s).new().name('Wall').color('red') // the wall`);
    expect(await edited(statement, { ...SOLID, op: 'remove' }))
      .toBe(`const wall = cut(20, s).name('Wall').color('red') // the wall`);
  });

  it('changes a distance and keeps the profile argument as written, whatever it is', async () => {
    expect(await edited(`extrude(20, e.endEdges( 0 )).surface().name('Extrude 1')`, { ...toSurface, distance: 30 }))
      .toBe(`extrude(30, e.endEdges( 0 )).surface().name('Extrude 1')`);
    expect(await edited(`extrude(20, select(edge().onPlane('xy', 20))).surface()`, { ...toSurface, distance: 10, distance2: 5 }))
      .toBe(`extrude(10, 5, select(edge().onPlane('xy', 20))).surface()`);
    expect(await edited(`extrude(10, 5, br).surface()`, { ...toSurface, symmetric: true }))
      .toBe(`extrude(20, br).symmetric().surface()`);
    expect(await edited(`extrude(20).surface()`, { ...toSurface, distance: -8, endOffset: 1 }))
      .toBe(`extrude(-8).endOffset(1).surface()`);
  });

  it('writes nothing new for an edit that leaves a surface as it is', async () => {
    const statement = `extrude(20, br).symmetric().endOffset(2).surface().name('Wall')`;
    expect(await edited(statement, { ...toSurface, symmetric: true, endOffset: 2 })).toBe(statement);
  });

  it('re-sources the profile from a sketch to a curve, to picked edges, and back to a sketch', async () => {
    const curves = (pick: OperandPick): ExtrudeEdit => ({ ...toSurface, profile: { kind: 'curves', pick } });

    expect(await edited(`extrude(20, s).surface()`, curves(whole(0)), [wire(6, 11)])).toBe(`extrude(20, br).surface()`);
    expect(await edited(`extrude(20).surface()`, curves(whole(0)), [wire(6, 11)])).toBe(`extrude(20, br).surface()`);
    expect(await edited(`extrude(20, br).surface()`, curves(selector(0)), [solid(4, 10)], [bucket(0, 'endEdges', 0)]))
      .toBe(`extrude(20, e.endEdges(0)).surface()`);
    expect(await edited(`extrude(20, e.endEdges(0)).surface()`, { ...toSurface, profile: { kind: 'sketch', producer: 0 } }, [sketchProducer(5, true)]))
      .toBe(`extrude(20, s).surface()`);
  });

  it('binds a re-picked curve no variable names', async () => {
    const code = `${CODE}extrude(20, s).surface()\n`;
    const spec = editSpec(9, { ...toSurface, profile: { kind: 'curves', pick: whole(0) } }, [wire(7, 0)]);
    const result = await applyFeatureEdit(code, spec);

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`\nconst c = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')\n`);
    expect(result.newCode).toContain(`\nextrude(20, c).surface()\n`);
  });

  it('refuses an edit no dialog sends: a target face, a face or a scope for a surface, curves for a solid, a pick that is no curve', async () => {
    const malformed = 'malformed extrude edit spec';
    const code = `${CODE}extrude(e.endFaces(), s)\n`;
    const face = { producers: [solid(4, 10)], parts: [bucket(0, 'endFaces')] };
    const refusals: [ExtrudeEdit, { producers: Producer[]; parts: Part[] }, string][] = [
      [{ ...toSurface, distance: null, toFace: { kind: 'keep' } }, { producers: [], parts: [] },
        `${malformed}: a surface is extruded a distance, not up to a face`],
      [{ ...toSurface, profile: { kind: 'selector', part: 0 } }, face, `${malformed}: a surface is extruded from curves, not from a face`],
      [{ ...toSurface, scope: [{ kind: 'verbatim', sourceIndex: 0 }] }, { producers: [], parts: [] },
        `${malformed}: a surface is a body of its own and takes no scope`],
      [{ ...SOLID, profile: { kind: 'curves', pick: whole(0) } }, { producers: [wire(6, 11)], parts: [] },
        `${malformed}: curves are the profile of a surface only`],
      [{ ...toSurface, profile: { kind: 'curves', pick: selector(0) } }, face, `${malformed}: the profile takes curves and edges, not a face`],
      [{ ...toSurface, profile: { kind: 'curves', pick: whole(0) } }, { producers: [solid(4, 10)], parts: [] },
        `${malformed}: the profile takes curves and edges: a pick references a statement that is neither`],
      [{ ...toSurface, profile: { kind: 'curves', pick: whole(0) } }, { producers: [wire(6, 11), solid(4, 10)], parts: [bucket(1, 'endEdges')] },
        `${malformed}: selector parts without a re-picked face`],
      [{ ...toSurface, surface: 1 as never }, { producers: [], parts: [] }, malformed],
    ];
    for (const [extrude, { producers, parts }, error] of refusals) {
      const result = await applyFeatureEdit(code, editSpec(9, extrude, producers, parts));
      expect(result, JSON.stringify(extrude)).toEqual({ newCode: code, error });
    }
  });
});

// ---------------------------------------------------------------------------
// The words of a refusal: the engine's, which the routes say unchanged.

/** What the engine's own check says, hint left off: the text a route's refusal and a preview's reason carry. */
function engineSays(refuse: () => void): string {
  try {
    refuse();
  } catch (error) {
    if (error instanceof BuildError) {
      return said(error);
    }
    throw error;
  }
  throw new Error('the engine refused nothing');
}

/** The engine's refusal of one chained call beside `.surface()` on an extrude. */
const refusedCall = (call: 'thin' | 'draft' | 'drill' | 'region' | 'add' | 'remove' | 'scope'): string =>
  engineSays(() => SurfaceMode.refuseSolidCalls(new Set([call]), 'extrude'));

const CUT_REFUSAL = 'cut: a cut takes material away, so it cannot make a surface.';
const UP_TO_FACE_REFUSAL = 'extrude: extruding a surface up to a face is not supported.';
const FACE_PROFILE_REFUSAL = 'extrude: .surface() extrudes curves; the profile is a face selection.';
const NO_FACE_REFUSAL = 'extrude: the source has no face to extrude.';

describe("the engine's words for what a surface refuses", () => {
  it('are the texts the routes answer with', () => {
    expect(refusedCall('thin')).toBe('extrude: .thin() does not apply to a surface.');
    expect(refusedCall('draft')).toBe('extrude: .draft() does not apply to a surface.');
    expect(refusedCall('drill')).toBe('extrude: .drill() does not apply to a surface.');
    expect(refusedCall('region')).toBe('extrude: .region() does not apply to a surface.');
    expect(refusedCall('add')).toBe('extrude: a surface is always a separate body; remove .add().');
    expect(refusedCall('scope')).toBe('extrude: a surface is always a separate body; remove .scope().');
    expect(said(ExtrudeSurface.cutRefusal())).toBe(CUT_REFUSAL);
    expect(said(ExtrudeSurface.upToFaceRefusal())).toBe(UP_TO_FACE_REFUSAL);
    expect(said(SurfaceMode.faceProfileRefusal('extrude'))).toBe(FACE_PROFILE_REFUSAL);
    expect(said(UnfillableProfile.noFace('extrude'))).toBe(NO_FACE_REFUSAL);
    expect(said(UnfillableProfile.noFace('cut'))).toBe('cut: the source has no face to cut with.');
  });

  it('are read by one helper every profile feature can ask, by its name and what the request holds', () => {
    expect(SurfaceRequests.refusal('extrude', [])).toBeNull();
    expect(SurfaceRequests.refusal('extrude', ['endOffset'])).toBeNull();
    expect(SurfaceRequests.refusal('extrude', ['thin'])).toBe(refusedCall('thin'));
    // What shapes the solid is named before what places it, whatever the order given.
    expect(SurfaceRequests.refusal('extrude', ['scope', 'add', 'region', 'draft'])).toBe(refusedCall('draft'));
    expect(SurfaceRequests.refusal('extrude', ['scope', 'add'])).toBe(refusedCall('add'));

    expect(SurfaceRequests.refusal('revolve', ['thin'])).toBe('revolve: .thin() does not apply to a surface.');
    expect(SurfaceRequests.refusal('loft', ['remove'])).toBe('loft: a surface is always a separate body; remove .remove().');
    expect(SurfaceRequests.refusal('sweep', ['endOffset'], ['endOffset'])).toBe('sweep: .endOffset() does not apply to a surface.');
  });

  it('reads what the options every profile feature shares would write', () => {
    expect(SurfaceRequests.held({ op: 'new', thin: null })).toEqual([]);
    expect(SurfaceRequests.held({ op: 'new', thin: null, scope: 0, regions: 0 })).toEqual([]);
    expect(SurfaceRequests.held({ op: 'add', thin: [1], scope: 2, regions: 1 })).toEqual(['thin', 'region', 'add', 'scope']);
    expect(SurfaceRequests.held({ op: 'remove', thin: null })).toEqual(['remove']);
  });

  it('reads the flag: absent is a solid, anything but a boolean is refused', () => {
    expect(SurfaceRequests.flag(undefined)).toEqual({ surface: false });
    expect(SurfaceRequests.flag(null)).toEqual({ surface: false });
    expect(SurfaceRequests.flag(false)).toEqual({ surface: false });
    expect(SurfaceRequests.flag(true)).toEqual({ surface: true });
    expect(SurfaceRequests.flag('true')).toEqual({ error: 'surface must be a boolean' });
    expect(SurfaceRequests.flag(1)).toEqual({ error: 'surface must be a boolean' });
  });
});

// ---------------------------------------------------------------------------
// The routes over a fake server.

let relayed: any[];
let received: unknown;
let synthesized: { picks: any[]; feature: string; before: unknown }[];
let currentCode: string;
let server: http.Server | null = null;

/**
 * A fake of the engine's pick synthesis, as it merges: every edge of one
 * call becomes one selector of the cylinder on line 4 — `e.sideEdges(i, j)`.
 */
const fakeServer = {
  getCurrentCode: () => currentCode,
  getCurrentFileName: () => FILE,
  getParamDefinitions: () => [] as unknown[],
  getRenderedInstances: () => [] as unknown[],
  getRenderedParts: () => [] as unknown[],
  synthesizeApplyFeature: (picks: { shapeId: string; sub: { type: string; index: number } }[], feature: string, _value: unknown, _chains: unknown, _options: unknown, before: unknown) => {
    synthesized.push({ picks, feature, before });
    return {
      ok: true,
      spec: {
        filePath: FILE,
        producers: [solid(4, 10)],
        parts: [bucket(0, 'sideEdges', ...picks.map(pick => pick.sub.index))],
        imports: [],
      },
    };
  },
  featureGhost: async (request: unknown) => {
    received = request;
    return { status: 200, solids: [{ kind: 'surface', meshes: [] }] };
  },
};

/** Mount the apply and preview routes over `host`; answers the API base. */
async function serve(host: unknown): Promise<string> {
  const app = express();
  app.use(express.json());
  app.use('/api', createApplyFeatureRouter(host as never, (msg: any) => {
    relayed.push(msg);
  }));
  app.use('/api', createFeatureGhostRouter(host as never));
  server = http.createServer(app);
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as { port: number };
  return `http://127.0.0.1:${address.port}/api`;
}

async function post(url: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

/** Apply the last relayed spec to `code` through the transform endpoint; answers the new code. */
async function written(base: string, code: string): Promise<string> {
  const result = await post(`${base}/code/apply-feature`, { code, spec: relayed[relayed.length - 1].spec });
  expect(result.body.error).toBeUndefined();
  return result.body.newCode;
}

/** The statement a request would write, as its preview answers it. */
async function previewed(base: string, body: Record<string, unknown>): Promise<string> {
  const result = await post(`${base}/apply-feature`, { ...body, preview: true });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return result.body.preview;
}

const statement = (line: number, column: number) => ({ kind: 'statement', filePath: FILE, line, column });
const edgePick = (index: number, shapeId = 'body') => ({ kind: 'edge', shapeId, index });
const facePick = (index: number, shapeId = 'body') => ({ shapeId, sub: { type: 'face', index } });
const sketchAt = (line: number, mode: 'active' | 'bound') => ({ mode, filePath: FILE, line, column: 0 });
const curves = (...picks: unknown[]) => ({ mode: 'curves', picks });
const target = (line: number) => ({ filePath: FILE, line, column: 0 });

/** A create request for a surface 20 long from the last sketch, as the dialog sends it. */
const SURFACE_REQUEST = {
  feature: 'extrude', op: 'new', surface: true, distance: 20, profile: sketchAt(8, 'active'),
};

beforeEach(() => {
  relayed = [];
  received = undefined;
  synthesized = [];
  currentCode = CODE;
});

afterEach(async () => {
  if (server) {
    await new Promise<void>(resolve => server!.close(() => resolve()));
    server = null;
  }
});

describe('the routes', () => {
  it('writes a surface from the active sketch and from a bound one, without synthesis', async () => {
    const base = await serve(fakeServer);

    expect(await previewed(base, SURFACE_REQUEST)).toBe('extrude(20).surface()');
    expect(await previewed(base, { ...SURFACE_REQUEST, profile: sketchAt(5, 'bound') })).toBe('extrude(20, s).surface()');

    expect((await post(`${base}/apply-feature`, SURFACE_REQUEST)).status).toBe(200);
    expect(relayed[0].spec.extrude).toMatchObject({ op: 'new', surface: true, distance: 20, profile: 'implicit', scope: [] });
    expect(await written(base, CODE)).toBe(`${CODE}extrude(20).surface().name('Extrude 1')\n`);
    expect(synthesized).toEqual([]);
  });

  it('writes a curve picked whole by its variable, after one, two and symmetric distances', async () => {
    const base = await serve(fakeServer);
    const request = { ...SURFACE_REQUEST, profile: curves(statement(6, 11)) };

    expect(await previewed(base, request)).toBe('extrude(20, br).surface()');
    expect(await previewed(base, { ...request, distance: 10, distance2: 5 })).toBe('extrude(10, 5, br).surface()');
    expect(await previewed(base, { ...request, symmetric: true, endOffset: 2 })).toBe('extrude(20, br).symmetric().endOffset(2).surface()');

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(relayed[0].spec).toMatchObject({
      feature: 'extrude',
      extrude: { surface: true, profile: 'curves', profilePick: { kind: 'producer', producer: 0 } },
      producers: [wire(6, 11)],
      parts: [],
    });
    expect(await written(base, CODE)).toBe(`${CODE}extrude(20, br).surface().name('Extrude 1')\n`);
    expect(synthesized).toEqual([]);
  });

  it('gives a curve no variable names its const, and takes a sketch picked the same way', async () => {
    const base = await serve(fakeServer);

    const unnamed = { ...SURFACE_REQUEST, profile: curves(statement(7, 0)) };
    expect(await previewed(base, unnamed)).toBe('extrude(20, c).surface()');
    expect((await post(`${base}/apply-feature`, unnamed)).status).toBe(200);
    const newCode = await written(base, CODE);
    expect(newCode).toContain(`\nconst c = bridge(br.end(), e.startEdges(0).start()).name('Bridge 2')\n`);
    expect(newCode).toContain(`\nextrude(20, c).surface().name('Extrude 1')\n`);

    expect(await previewed(base, { ...SURFACE_REQUEST, profile: curves(statement(5, 10)) })).toBe('extrude(20, s).surface()');
  });

  it('synthesizes picked edges together into the one argument after the distances', async () => {
    const base = await serve(fakeServer);
    const request = { ...SURFACE_REQUEST, profile: curves(edgePick(1), edgePick(3)) };

    expect(await previewed(base, request)).toBe('extrude(20, e.sideEdges(1, 3)).surface()');
    expect(await previewed(base, { ...request, distance: 10, distance2: 5 })).toBe('extrude(10, 5, e.sideEdges(1, 3)).surface()');
    expect(await previewed(base, { ...request, symmetric: true })).toBe('extrude(20, e.sideEdges(1, 3)).symmetric().surface()');
    expect(synthesized.map(call => [call.picks.map(pick => pick.sub), call.feature])).toEqual(Array.from({ length: 3 }, () => [
      [{ type: 'edge', index: 1 }, { type: 'edge', index: 3 }], 'curve',
    ]));

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(relayed[0].spec).toMatchObject({
      extrude: { surface: true, profile: 'curves', profilePick: { kind: 'selector', part: 0 } },
      producers: [solid(4, 10)],
      parts: [bucket(0, 'sideEdges', 1, 3)],
    });
    expect(await written(base, CODE)).toBe(`${CODE}extrude(20, e.sideEdges(1, 3)).surface().name('Extrude 1')\n`);
  });

  it('refuses picks that are not one argument: two curves, a curve and edges, edges no one selector names', async () => {
    const several = { status: 422, body: { success: false, reason: CurveProfile.SEVERAL } };
    expect(CurveProfile.SEVERAL).toBe('the profile must be one curve or one selection of edges — join several with a composite curve first');

    const base = await serve(fakeServer);
    expect(await post(`${base}/apply-feature`, { ...SURFACE_REQUEST, profile: curves(statement(6, 11), statement(5, 10)) })).toEqual(several);
    expect(await post(`${base}/apply-feature`, { ...SURFACE_REQUEST, profile: curves(statement(6, 11), edgePick(1)) })).toEqual(several);
    await new Promise<void>(resolve => server!.close(() => resolve()));

    // Edges of two buckets come back from the engine as two selectors.
    const twoBuckets = {
      ...fakeServer,
      synthesizeApplyFeature: () => ({
        ok: true,
        spec: { filePath: FILE, producers: [solid(4, 10)], parts: [bucket(0, 'endEdges', 0), bucket(0, 'sideEdges', 1)], imports: [] },
      }),
    };
    const other = await serve(twoBuckets);
    expect(await post(`${other}/apply-feature`, { ...SURFACE_REQUEST, profile: curves(edgePick(0), edgePick(5)) })).toEqual(several);
    expect(relayed).toEqual([]);
  });

  it("passes on the engine's refusal of a pick, and a scene that is not rendered", async () => {
    const refusing = { ...fakeServer, synthesizeApplyFeature: () => ({ ok: false, reason: 'curve takes edges — pick edges only', pick: { shapeId: 'body' } }) };
    const base = await serve(refusing);
    expect(await post(`${base}/apply-feature`, { ...SURFACE_REQUEST, profile: curves(edgePick(1)) }))
      .toEqual({ status: 422, body: { success: false, reason: 'curve takes edges — pick edges only', pick: { shapeId: 'body' } } });
    await new Promise<void>(resolve => server!.close(() => resolve()));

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
      [{ draft: 3 }, refusedCall('draft')],
      [{ drill: false }, refusedCall('drill')],
      [{ drill: { expr: 'flag' } }, refusedCall('drill')],
      [{ regions: [{ name: 'r1' }] }, refusedCall('region')],
      [{ op: 'add' }, refusedCall('add')],
      [{ op: 'remove' }, CUT_REFUSAL],
      [{ op: 'remove', distance: null }, CUT_REFUSAL],
      [{ scope }, refusedCall('scope')],
      [{ distance: null, toFace: 'first-face' }, UP_TO_FACE_REFUSAL],
      [{ distance: null, toFace: facePick(2) }, UP_TO_FACE_REFUSAL],
      [{ profile: { mode: 'face', entity: facePick(2) } }, FACE_PROFILE_REFUSAL],
      // The build's order: a cut, a target face, what shapes the solid, what places it, the profile.
      [{ op: 'remove', distance: null, toFace: 'first-face', thin: [2] }, CUT_REFUSAL],
      [{ distance: null, toFace: 'first-face', thin: [2] }, UP_TO_FACE_REFUSAL],
      [{ op: 'add', scope, draft: 3, regions: [{ name: 'r1' }] }, refusedCall('draft')],
      [{ op: 'add', scope, profile: { mode: 'face', entity: facePick(2) } }, refusedCall('add')],
    ];
    for (const [options, error] of refusals) {
      const result = await post(`${base}/apply-feature`, { ...SURFACE_REQUEST, ...options });
      expect(result, JSON.stringify(options)).toEqual({ status: 400, body: { error } });
    }
    expect(synthesized).toEqual([]);
    expect(relayed).toEqual([]);
  });

  it('takes the options a surface keeps, and a drill left at its default', async () => {
    const base = await serve(fakeServer);
    expect(await previewed(base, { ...SURFACE_REQUEST, drill: true, thin: null, draft: null, scope: [], regions: [], endOffset: 1, symmetric: true }))
      .toBe('extrude(20).symmetric().endOffset(1).surface()');
    expect(await previewed(base, { ...SURFACE_REQUEST, distance: -12 })).toBe('extrude(-12).surface()');
  });

  it('refuses curves as the profile of a solid, a malformed flag and malformed picks', async () => {
    const base = await serve(fakeServer);
    const solidRequest = { feature: 'extrude', op: 'add', distance: 20, profile: curves(statement(6, 11)) };
    const refusals: [Record<string, unknown>, string | RegExp][] = [
      [solidRequest, NO_FACE_REFUSAL],
      [{ ...solidRequest, surface: false }, NO_FACE_REFUSAL],
      [{ ...solidRequest, op: 'new' }, NO_FACE_REFUSAL],
      [{ ...solidRequest, op: 'remove' }, 'cut: the source has no face to cut with.'],
      [{ ...SURFACE_REQUEST, surface: 'yes' }, 'surface must be a boolean'],
      [{ ...SURFACE_REQUEST, profile: curves() }, /^profile\.picks must be a non-empty list of picks/],
      [{ ...SURFACE_REQUEST, profile: { mode: 'curves' } }, /^profile\.picks must be a non-empty list of picks/],
      [{ ...SURFACE_REQUEST, profile: curves({ kind: 'face', shapeId: 'body', index: 0 }) }, 'profile.picks takes curves and edges, not a face'],
      [{ ...SURFACE_REQUEST, profile: curves({ kind: 'edge', shapeId: 'body' }) }, 'profile.picks holds a edge pick without its {shapeId, index}'],
      [{ ...SURFACE_REQUEST, profile: curves({ kind: 'verbatim', sourceIndex: 0 }) }, 'profile.picks holds a pick of an unknown kind'],
      [{ ...SURFACE_REQUEST, profile: { mode: 'edges' } }, /^profile must be \{mode: "active"\|"bound", filePath, line\}/],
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
    expect(synthesized).toEqual([]);
    expect(relayed).toEqual([]);
  });

  it('writes a solid and a cut as before the flag, which the spec then does not carry', async () => {
    const base = await serve(fakeServer);
    const solidRequest = { feature: 'extrude', op: 'new', distance: 20, thin: [2], draft: 3, drill: false, profile: sketchAt(8, 'active') };

    for (const surface of [undefined, false, null]) {
      relayed = [];
      const request = { ...solidRequest, ...(surface === undefined ? {} : { surface }) };
      expect(await previewed(base, request)).toBe('extrude(20).draft(3).drill(false).thin(2).new()');
      expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
      expect('surface' in relayed[0].spec.extrude).toBe(false);
    }
    expect(await previewed(base, { ...solidRequest, op: 'remove', thin: null })).toBe('cut(20).draft(3).drill(false)');
    expect(await previewed(base, { feature: 'extrude', op: 'remove', distance: null, profile: sketchAt(8, 'active') })).toBe('cut()');
  });

  describe('editing', () => {
    /** {@link CODE} with the statements the edits below rewrite on lines 9 and up. */
    const EDITED = src(
      ...CODE.trimEnd().split('\n'),
      `const wall = extrude(20, s).region('r1').symmetric().draft(3).endOffset(1).drill(false).thin(2).scope(e).name('Wall').color('red') // the wall`, // 9
      `const pocket = cut(20, s).draft(2).name('Cut 1').hide()`,                     // 10
      `const skin = extrude(20, br).symmetric().surface().name('Skin').color('blue') // the skin`, // 11
      `extrude(20).thin(1).surface()`,                                               // 12
      `extrude(e.endFaces(), s).name('Extrude 9')`,                                  // 13
    );
    /** An edit of the statement on `line`: a surface 20 long unless `options` say otherwise. */
    const edit = (line: number, options: Record<string, unknown> = {}) =>
      ({ feature: 'extrude', edit: target(line), op: 'new', surface: true, distance: 20, ...options });

    beforeEach(() => {
      currentCode = EDITED;
    });

    it('turns a solid into a surface: everything a surface cannot carry goes, comments, name, chains and the binding stay', async () => {
      const base = await serve(fakeServer);
      const request = edit(9, { symmetric: true, endOffset: 1 });

      expect(await previewed(base, request)).toBe('extrude(20, s).symmetric().endOffset(1).surface()');
      expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
      expect(relayed[0].spec.edit.extrude).toMatchObject({ op: 'new', surface: true, regionPicks: [] });
      expect(await written(base, EDITED)).toBe(EDITED.replace(
        `const wall = extrude(20, s).region('r1').symmetric().draft(3).endOffset(1).drill(false).thin(2).scope(e).name('Wall').color('red') // the wall`,
        `const wall = extrude(20, s).symmetric().endOffset(1).surface().name('Wall').color('red') // the wall`,
      ));
    });

    it('turns a cut into a surface extrude when the edit says a body of its own, and refuses one that stays a cut', async () => {
      const base = await serve(fakeServer);

      expect(await post(`${base}/apply-feature`, edit(10, { op: 'remove' }))).toEqual({ status: 400, body: { error: CUT_REFUSAL } });
      expect(await post(`${base}/apply-feature`, edit(10, { op: 'remove', distance: null }))).toEqual({ status: 400, body: { error: CUT_REFUSAL } });
      expect(relayed).toEqual([]);

      expect(await previewed(base, edit(10))).toBe('extrude(20, s).surface()');
      expect((await post(`${base}/apply-feature`, edit(10))).status).toBe(200);
      const newCode = await written(base, EDITED);
      expect(newCode).toContain(`\nconst pocket = extrude(20, s).surface().name('Cut 1').hide()\n`);
      expect(newCode).not.toContain('cut(');
    });

    it('turns a surface back into a solid, and into a cut: .surface() goes, the solid options sent are written', async () => {
      const base = await serve(fakeServer);
      const back = { feature: 'extrude', edit: target(11), op: 'add', distance: 20, symmetric: true, thin: [1], draft: 2 };

      expect(await previewed(base, back)).toBe('extrude(20, br).symmetric().draft(2).thin(1)');
      expect(await previewed(base, { ...back, surface: false, op: 'new', thin: null, draft: null })).toBe('extrude(20, br).symmetric().new()');
      expect(await previewed(base, { ...back, op: 'remove', thin: null, draft: null })).toBe('cut(20, br).symmetric()');

      expect((await post(`${base}/apply-feature`, back)).status).toBe(200);
      expect('surface' in relayed[0].spec.edit.extrude).toBe(false);
      expect(await written(base, EDITED)).toBe(EDITED.replace(
        `const skin = extrude(20, br).symmetric().surface().name('Skin').color('blue') // the skin`,
        `const skin = extrude(20, br).symmetric().draft(2).thin(1).name('Skin').color('blue') // the skin`,
      ));
    });

    it('changes only the distance of a surface: the profile argument stays as written, and an unchanged edit writes nothing', async () => {
      const base = await serve(fakeServer);

      expect(await previewed(base, edit(11, { distance: 35, symmetric: true }))).toBe('extrude(35, br).symmetric().surface()');
      expect(await previewed(base, edit(11, { distance: 10, distance2: 5 }))).toBe('extrude(10, 5, br).surface()');

      const same = edit(11, { symmetric: true, expectedStatement: 'extrude(20, br).symmetric().surface()' });
      expect((await post(`${base}/apply-feature`, same)).status).toBe(200);
      expect(await written(base, EDITED)).toBe(EDITED);
    });

    it('re-sources the profile to a curve, to picked edges against the scene before the statement, and to a sketch', async () => {
      const base = await serve(fakeServer);
      const before = { index: 7, type: 'extrude', line: 11, column: 13 };

      expect(await previewed(base, edit(11, { profile: curves(statement(7, 0)) }))).toBe('extrude(20, c).surface()');
      expect(await previewed(base, edit(11, { profile: sketchAt(5, 'bound') }))).toBe('extrude(20, s).surface()');
      expect(synthesized).toEqual([]);

      const edges = edit(11, { profile: curves(edgePick(2), edgePick(4)) });
      expect(await post(`${base}/apply-feature`, edges))
        .toEqual({ status: 400, body: { error: 'before is required when an edit re-picks geometry' } });
      expect(await previewed(base, { ...edges, before })).toBe('extrude(20, e.sideEdges(2, 4)).surface()');
      expect(synthesized.map(call => [call.picks.map(pick => pick.sub.index), call.feature, call.before])).toEqual([[[2, 4], 'curve', before]]);

      expect((await post(`${base}/apply-feature`, { ...edges, before })).status).toBe(200);
      expect(relayed[0].spec.edit.extrude.profile).toEqual({ kind: 'curves', pick: { kind: 'selector', part: 0 } });
      expect(await written(base, EDITED)).toContain(`\nconst skin = extrude(20, e.sideEdges(2, 4)).surface().name('Skin').color('blue') // the skin\n`);
    });

    it("refuses an edit to a surface together with what a surface cannot carry, in the engine's words", async () => {
      const base = await serve(fakeServer);
      const refusals: [Record<string, unknown>, string][] = [
        [{ thin: [2] }, refusedCall('thin')],
        [{ draft: 3 }, refusedCall('draft')],
        [{ drill: false }, refusedCall('drill')],
        [{ regions: [{ name: 'r1' }] }, refusedCall('region')],
        [{ op: 'add' }, refusedCall('add')],
        [{ scope: [{ kind: 'verbatim', sourceIndex: 0 }] }, refusedCall('scope')],
        [{ distance: null, toFace: { kind: 'keep' } }, UP_TO_FACE_REFUSAL],
        [{ distance: null, toFace: { kind: 'first-face' } }, UP_TO_FACE_REFUSAL],
        [{ profile: { mode: 'face', entity: facePick(2) } }, FACE_PROFILE_REFUSAL],
        [{ surface: 'yes' }, 'surface must be a boolean'],
      ];
      for (const [options, error] of refusals) {
        expect(await post(`${base}/apply-feature`, edit(9, options)), JSON.stringify(options)).toEqual({ status: 400, body: { error } });
      }
      const solidCurves = { feature: 'extrude', edit: target(9), op: 'add', distance: 20, profile: curves(statement(6, 11)) };
      expect(await post(`${base}/apply-feature`, solidCurves)).toEqual({ status: 400, body: { error: NO_FACE_REFUSAL } });
      expect(relayed).toEqual([]);
    });

    it('refuses picks that are not one argument, and a statement the dialog cannot show', async () => {
      const base = await serve(fakeServer);

      expect(await post(`${base}/apply-feature`, edit(11, { profile: curves(statement(6, 11), statement(5, 10)) })))
        .toEqual({ status: 422, body: { success: false, reason: CurveProfile.SEVERAL } });

      const unreadable = 'a surface extrude() cannot chain .thin() — edit it in the source';
      expect(await post(`${base}/apply-feature`, edit(12))).toEqual({ status: 422, body: { success: false, reason: unreadable } });
      expect(await post(`${base}/feature/parse`, { line: 12, filePath: FILE })).toEqual({ status: 422, body: { error: unreadable } });

      const stale = edit(11, { expectedStatement: 'extrude(20, br).surface()' });
      expect(await post(`${base}/apply-feature`, stale)).toEqual({
        status: 422,
        body: { success: false, reason: 'the statement changed since the dialog opened — re-open it to edit the current code' },
      });
      expect(relayed).toEqual([]);
    });

    it('drops the region chain with the declarations it alone named, whether or not the edit says which regions', async () => {
      const code = src(
        `import { sketch, circle, extrude, region, far } from 'fluidcad/core'`,
        ``,
        `const s = sketch('xy', () => {`,
        `  const a = circle([-20, 0], 80)`,
        `  const b = circle([20, 0], 80)`,
        `  region('lens', a, b)`,
        `  region('right', far(a), b)`,
        `})`,
        `extrude(20, s).region('lens', 'right').name('Extrude 1')`,
        `extrude(5, s).region('right').name('Extrude 2')`,
      );
      currentCode = code;
      const base = await serve(fakeServer);
      const sketchLoc = { filePath: FILE, line: 3, column: 10 };

      for (const regions of [undefined, []]) {
        relayed = [];
        const request = { ...edit(9, { regionSketch: sketchLoc }), ...(regions ? { regions } : {}) };
        expect(await previewed(base, request)).toBe('extrude(20, s).surface()');
        expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
        const newCode = await written(base, code);
        expect(newCode).toContain(`\nextrude(20, s).surface().name('Extrude 1')\n`);
        expect(newCode).not.toContain(`region('lens'`);
        // Another statement still names it.
        expect(newCode).toContain(`  region('right', far(a), b)\n`);
        expect(newCode).toContain(`\nextrude(5, s).region('right').name('Extrude 2')\n`);
      }
    });

    it('drops the target face of an extrude turned into a surface that runs a distance', async () => {
      const base = await serve(fakeServer);
      expect(await previewed(base, edit(13))).toBe('extrude(20, s).surface()');
    });

    it('reads a surface statement for the dialog: the flag, a body of its own, the profile as written', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/feature/parse`, { line: 11, filePath: FILE })).toEqual({
        status: 200,
        body: {
          ok: true,
          parsed: {
            feature: 'extrude', op: 'new', surface: true, distance: 20, distance2: null, symmetric: true, draft: null,
            endOffset: null, drill: true, thin: null, profileText: 'br', toFaceText: null, toFaceKind: null,
            scopeTexts: [], scopeRefs: [], regions: [],
          },
          statement: 'extrude(20, br).symmetric().surface()',
        },
      });
      const solidRow = await post(`${base}/feature/parse`, { line: 10, filePath: FILE });
      expect(solidRow.body.parsed).toMatchObject({ feature: 'extrude', op: 'remove' });
      expect('surface' in solidRow.body.parsed).toBe(false);
    });
  });

  describe('the preview', () => {
    const ghost = { feature: 'extrude', op: 'new', surface: true, distance: 20, profile: { filePath: FILE, line: 8 } };

    it('hands the engine the flag with the distances, and answers its surfaces', async () => {
      const base = await serve(fakeServer);
      const result = await post(`${base}/feature-ghost`, { ...ghost, distance2: 5, endOffset: 1 });

      expect(result).toEqual({ status: 200, body: { success: true, solids: [{ kind: 'surface', meshes: [] }] } });
      expect(received).toEqual({
        feature: 'extrude', op: 'new', surface: true, distance: 20, distance2: 5, symmetric: false, draft: null, endOffset: 1,
        drill: true, thin: null, profile: { filePath: FILE, line: 8 },
      });
    });

    it('hands it picked edges as the profile, in the order sent', async () => {
      const base = await serve(fakeServer);
      const edges = [{ shapeId: 's1', index: 4 }, { shapeId: 's1', index: 0 }, { shapeId: 's2', index: 7 }];
      const result = await post(`${base}/feature-ghost`, { ...ghost, symmetric: true, profile: { kind: 'edges', edges } });

      expect(result.status).toBe(200);
      expect(received).toMatchObject({ feature: 'extrude', surface: true, symmetric: true, profile: { kind: 'edges', edges } });
    });

    it('asks for a solid without the flag: absent, false and null alike', async () => {
      const base = await serve(fakeServer);
      for (const surface of [undefined, false, null]) {
        received = undefined;
        await post(`${base}/feature-ghost`, { ...ghost, op: 'add', surface });
        expect(received).toMatchObject({ feature: 'extrude', op: 'add' });
        expect('surface' in (received as object)).toBe(false);
      }
    });

    it("passes on the engine's refusal marked for the user, and an unmarked one", async () => {
      const marked = { ...fakeServer, featureGhost: async () => ({ status: 422, reason: refusedCall('thin'), surface: true }) };
      const base = await serve(marked);
      expect(await post(`${base}/feature-ghost`, { ...ghost, thin: [1] }))
        .toEqual({ status: 422, body: { success: false, reason: 'extrude: .thin() does not apply to a surface.', surface: true } });
      await new Promise<void>(resolve => server!.close(() => resolve()));

      const unmarked = { ...fakeServer, featureGhost: async () => ({ status: 422, reason: 'Those picks are not in the rendered scene.' }) };
      const other = await serve(unmarked);
      expect(await post(`${other}/feature-ghost`, { ...ghost, profile: { kind: 'edges', edges: [{ shapeId: 'gone', index: 0 }] } }))
        .toEqual({ status: 422, body: { success: false, reason: 'Those picks are not in the rendered scene.' } });
    });

    it("leaves what a surface refuses to the engine: thin offsets, a draft, regions, a target face, a face as the profile", async () => {
      const base = await serve(fakeServer);
      const face = { kind: 'face', shapeId: 's1', index: 2 };

      await post(`${base}/feature-ghost`, { ...ghost, thin: [1], draft: 2, regions: [{ name: 'r1' }], toFace: { kind: 'first-face' }, profile: face });
      expect(received).toMatchObject({
        surface: true, thin: [1], draft: 2, regions: [{ name: 'r1' }], toFace: { kind: 'first-face' }, profile: face,
      });

      // A solid's face profile is still refused here, as it was.
      received = undefined;
      expect(await post(`${base}/feature-ghost`, { ...ghost, surface: false, op: 'add', thin: [1], profile: face }))
        .toEqual({ status: 400, body: { success: false, reason: 'A face profile takes no regions and no thin offsets' } });
      expect(received).toBeUndefined();
    });

    it('sends no regions when the request has none, so the engine reads no .region()', async () => {
      const base = await serve(fakeServer);
      await post(`${base}/feature-ghost`, ghost);
      expect((received as { regions?: unknown }).regions).toBeUndefined();
    });

    it('refuses a malformed flag and a malformed edge profile', async () => {
      const base = await serve(fakeServer);
      expect(await post(`${base}/feature-ghost`, { ...ghost, surface: 'yes' }))
        .toEqual({ status: 400, body: { success: false, reason: 'Invalid surface flag' } });
      for (const edges of [[], undefined, 'e1', [{ shapeId: 's1' }], [{ shapeId: '', index: 0 }], [{ shapeId: 's1', index: -1 }], [{ shapeId: 's1', index: 1.5 }], [null]]) {
        expect(await post(`${base}/feature-ghost`, { ...ghost, profile: { kind: 'edges', edges } }), JSON.stringify(edges))
          .toEqual({ status: 400, body: { success: false, reason: 'Invalid profile reference' } });
      }
      expect(received).toBeUndefined();
    });
  });
});

// ---------------------------------------------------------------------------
// The routes over a scene the real engine built.

const IMPORT_LINE_RE = /^\s*import\s[\s\S]*?from\s+['"][^'"]+['"]\s*;?\s*$/gm;

/** Execute a .fluid.js source string against the real runtime (fresh scene). */
function runFluid(source: string): Scene {
  getSceneManager()!.startScene();
  const globals: Record<string, unknown> = { ...core, ...filters, ...math };
  const names = Object.keys(globals);
  const fn = new Function(...names, `"use strict";\n${source.replace(IMPORT_LINE_RE, '')}`);
  fn(...names.map(name => globals[name]));
  return render();
}

const located = <T>(value: T, line: number, column: number): T => {
  (value as unknown as SceneObject).setSourceLocation({ filePath: FILE, line, column });
  return value;
};

const round = (value: number) => +value.toFixed(6) + 0;

/** The index among the body's edges of the one between `p` and `q`. */
function edgeBetween(body: Shape, p: number[], q: number[]): number {
  const near = (at: { x: number; y: number; z: number }, to: number[]) => [at.x, at.y, at.z].every((v, i) => Math.abs(v - to[i]) < 1e-6);
  return Explorer.findEdgesWrapped(body).findIndex(candidate => {
    const [a, b] = EdgeOps.endPoints(candidate);
    return (near(a, p) && near(b, q)) || (near(a, q) && near(b, p));
  });
}

/** Where the shapes reach along one axis, as [min, max]. */
function reach(shapes: Shape[], axis: 'X' | 'Y' | 'Z'): number[] {
  const boxes = shapes.map(shape => ShapeOps.getExactBoundingBoxRaw(shape.getShape()));
  return [round(Math.min(...boxes.map(box => box[`min${axis}`]))), round(Math.max(...boxes.map(box => box[`max${axis}`])))];
}

describe('through the real engine', () => {
  setupOC();

  /**
   * The code the scene below mirrors: a 40 × 20 × 5 block `e` (line 4); an
   * open L `s` on its top plane (line 5); another, `k` (line 6), joined into
   * the curve `c` (line 7); and an open V on the plane y = 10, the last
   * sketch drawn (line 8).
   */
  const STAGED = [
    `import { sketch, extrude, plane, line, curve } from 'fluidcad/core'`,
    ``,
    `sketch('xy', () => { line([0, 0], [40, 0]); line([40, 0], [40, 20]); line([40, 20], [0, 20]); line([0, 20], [0, 0]) })`,
    `const e = extrude(5)`,
    `const s = sketch(plane('xy', 5), () => { line([60, 10], [80, 10]); line([80, 10], [80, 30]) })`,
    `const k = sketch(plane('xy', 5), () => { line([100, 10], [120, 10]); line([120, 10], [120, 30]) })`,
    `const c = curve(k)`,
    `sketch(plane('xz', -10), () => { line([0, 0], [10, 10]); line([10, 10], [20, 0]) })`,
  ];

  /** Builds {@link STAGED}; with `skinStatement`, a surface extrude on line 9 too, from the block's top edges or from the curve `c`. */
  function stage(skinStatement?: string) {
    located(sketch('xy', () => {
      line([0, 0], [40, 0]);
      line([40, 0], [40, 20]);
      line([40, 20], [0, 20]);
      line([0, 20], [0, 0]);
    }), 3, 0);
    const e = located(extrude(5), 4, 10);
    located(sketch(plane('xy', 5), () => {
      line([60, 10], [80, 10]);
      line([80, 10], [80, 30]);
    }), 5, 10);
    const k = located(sketch(plane('xy', 5), () => {
      line([100, 10], [120, 10]);
      line([120, 10], [120, 30]);
    }), 6, 10);
    const c = located(curve(k as never), 7, 10);
    located(sketch(plane('xz', -10), () => {
      line([0, 0], [10, 10]);
      line([10, 10], [20, 0]);
    }), 8, 0);
    let skin: SceneObject | null = null;
    if (skinStatement !== undefined) {
      const profile = skinStatement.includes('e.endEdges()') ? (e as any).endEdges() : c;
      skin = located((extrude as any)(8, profile).surface() as SceneObject, 9, 13);
    }
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const body = (e as unknown as SceneObject).getShapes().find(shape => shape.isSolid())!;
    return {
      scene,
      code: src(...STAGED, ...(skinStatement !== undefined ? [skinStatement] : [])),
      skin,
      body,
      front: edgeBetween(body, [0, 0, 5], [40, 0, 5]),
      right: edgeBetween(body, [40, 0, 5], [40, 20, 5]),
      back: edgeBetween(body, [40, 20, 5], [0, 20, 5]),
      left: edgeBetween(body, [0, 20, 5], [0, 0, 5]),
      upright: edgeBetween(body, [0, 0, 0], [0, 0, 5]),
    };
  }

  /** The fake server's half that reads the scene: synthesis, preview and sources from the engine. */
  function engineHost(scene: Scene, code: string) {
    currentCode = code;
    return {
      ...fakeServer,
      synthesizeApplyFeature: (refs: any, feature: any, value: any, chains: any, options: any, before: any) =>
        getSceneManager()!.synthesizeApplyFeature(scene, refs, feature, value, chains, options, before),
      featureGhost: async (ghost: any) => {
        const result = getSceneManager()!.buildFeatureGhost(scene, ghost);
        return result.ok
          ? { status: 200, solids: result.solids }
          : { status: 422, reason: result.reason, surface: result.surface === true || undefined };
      },
      featureSources: (before: any) => getSceneManager()!.resolveFeatureSources(scene, before),
    };
  }

  /** The extrudes in surface mode the code builds, in statement order, with every object checked to build without an error. */
  function builtSurfaces(code: string): ExtrudeBase[] {
    const built = runFluid(code);
    expect(built.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const surfaces = built.getAllSceneObjects().filter((obj): obj is ExtrudeBase => obj instanceof ExtrudeBase && obj.isSurface());
    for (const surface of surfaces) {
      expect(surface.getShapes().length).toBeGreaterThan(0);
      expect(surface.getShapes().map(shape => shape.getType())).toEqual(surface.getShapes().map(() => 'surface'));
    }
    return surfaces;
  }

  /** Creates through the routes, writes the code, builds it: the statement written and the surface extrude it built. */
  async function createAndBuild(base: string, code: string, request: Record<string, unknown>) {
    relayed = [];
    const text = await previewed(base, request);
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    const newCode = await written(base, code);
    expect(newCode).toContain(`\n${text}.name('Extrude 1')\n`);
    const surfaces = builtSurfaces(newCode);
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0].getName()).toBe('Extrude 1');
    return { text, surface: surfaces[0], shapes: surfaces[0].getShapes() };
  }

  const request = (options: Record<string, unknown>) => ({ feature: 'extrude', op: 'new', surface: true, distance: 20, ...options });

  it('builds the surface the active sketch extrudes, with one, two and symmetric distances', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));
    const profile = sketchAt(8, 'active');

    // The V lies on the plane y = 10 and is extruded along that plane's normal.
    const one = await createAndBuild(base, code, request({ profile }));
    expect(one.text).toBe('extrude(20).surface()');
    expect(one.shapes).toHaveLength(1);
    expect(one.surface.getState('side-faces')).toHaveLength(2);
    const [from, to] = reach(one.shapes, 'Y');
    expect(round(to - from)).toBe(20);

    const two = await createAndBuild(base, code, request({ profile, distance: 10, distance2: 5 }));
    expect(two.text).toBe('extrude(10, 5).surface()');
    expect(round(reach(two.shapes, 'Y')[1] - reach(two.shapes, 'Y')[0])).toBe(15);

    // The sketch plane is the end the two-distance surface runs through.
    const symmetric = await createAndBuild(base, code, request({ profile, symmetric: true }));
    expect(symmetric.text).toBe('extrude(20).symmetric().surface()');
    const planeY = reach(two.shapes, 'Y')[0] < from ? from : to;
    expect(reach(symmetric.shapes, 'Y')).toEqual([planeY - 10, planeY + 10]);
  });

  it('builds the surface a bound sketch and a curve picked whole extrude: the profile after the distances', async () => {
    const { scene, code } = stage();
    const base = await serve(engineHost(scene, code));

    const bound = await createAndBuild(base, code, request({ profile: sketchAt(5, 'bound') }));
    expect(bound.text).toBe('extrude(20, s).surface()');
    expect(reach(bound.shapes, 'Z')).toEqual([5, 25]);
    expect(reach(bound.shapes, 'X')).toEqual([60, 80]);

    const whole = await createAndBuild(base, code, request({ profile: curves(statement(7, 10)) }));
    expect(whole.text).toBe('extrude(20, c).surface()');
    expect(reach(whole.shapes, 'Z')).toEqual([5, 25]);
    expect(reach(whole.shapes, 'X')).toEqual([100, 120]);
    expect(whole.surface.getState('side-faces')).toHaveLength(2);

    const two = await createAndBuild(base, code, request({ profile: curves(statement(7, 10)), distance: 10, distance2: 5 }));
    expect(two.text).toBe('extrude(10, 5, c).surface()');
    expect(reach(two.shapes, 'Z')).toEqual([0, 15]);

    const symmetric = await createAndBuild(base, code, request({ profile: curves(statement(7, 10)), symmetric: true, endOffset: 1 }));
    expect(symmetric.text).toBe('extrude(20, c).symmetric().endOffset(1).surface()');
    expect(reach(symmetric.shapes, 'Z')).toEqual([-4, 14]);

    // A sketch no variable names, picked the way a curve is, gains its const.
    const sketchPick = request({ profile: curves(statement(8, 0)) });
    expect(await previewed(base, sketchPick)).toBe('extrude(20, c2).surface()');
  });

  it('builds the surface picked edges of a body extrude, written as the selector the engine names them by', async () => {
    const { scene, code, body, front, right, back, left } = stage();
    const base = await serve(engineHost(scene, code));
    const edge = (index: number) => ({ kind: 'edge', shapeId: body.id, index });

    // The whole top loop: one accessor, an open-ended tube of four faces.
    const loop = await createAndBuild(base, code, request({ profile: curves(edge(front), edge(right), edge(back), edge(left)) }));
    expect(loop.text).toBe('extrude(20, e.endEdges()).surface()');
    expect(loop.shapes).toHaveLength(1);
    expect(loop.surface.getState('side-faces')).toHaveLength(4);
    expect(reach(loop.shapes, 'Z')).toEqual([5, 25]);

    // Two edges that meet at a corner: one selector, an L of two faces.
    const corner = await createAndBuild(base, code, request({ profile: curves(edge(front), edge(left)), distance: 10, distance2: 5 }));
    expect(corner.text).toMatch(/^extrude\(10, 5, e\.endEdges\(.+\)\)\.surface\(\)$/);
    expect(corner.surface.getState('side-faces')).toHaveLength(2);
    expect(reach(corner.shapes, 'Z')).toEqual([0, 15]);

    const symmetric = await createAndBuild(base, code, request({ profile: curves(edge(front), edge(left)), symmetric: true }));
    expect(symmetric.text).toMatch(/^extrude\(20, e\.endEdges\(.+\)\)\.symmetric\(\)\.surface\(\)$/);
    expect(reach(symmetric.shapes, 'Z')).toEqual([-5, 15]);
  });

  it('refuses edges the engine names by two selectors: the profile is one argument', async () => {
    const { scene, code, body, front, upright } = stage();
    const base = await serve(engineHost(scene, code));
    const result = await post(`${base}/apply-feature`, request({
      profile: curves({ kind: 'edge', shapeId: body.id, index: front }, { kind: 'edge', shapeId: body.id, index: upright }),
    }));
    expect(result).toEqual({ status: 422, body: { success: false, reason: CurveProfile.SEVERAL } });
    expect(relayed).toEqual([]);
  });

  it('says of each refused request what the build says of the statement it would have written', async () => {
    const { scene, code, body } = stage();
    const base = await serve(engineHost(scene, code));
    const profile = sketchAt(8, 'active');
    const face = body.id;
    /** The first line of the error the last statement of the code builds to: the refusal, hint left off. */
    const buildSays = (statementText: string): string => {
      const built = runFluid(src(...STAGED, statementText));
      const errors = built.getAllSceneObjects().map(obj => obj.getError()).filter((error): error is string => !!error);
      expect(errors, statementText).toHaveLength(1);
      return errors[0].split('\n')[0];
    };
    const cases: [Record<string, unknown>, string][] = [
      [{ thin: [1] }, 'extrude(20).thin(1).surface()'],
      [{ draft: 3 }, 'extrude(20).draft(3).surface()'],
      [{ drill: false }, 'extrude(20).drill(false).surface()'],
      [{ regions: [{ name: 'r1' }] }, `extrude(20).region('r1').surface()`],
      [{ op: 'add' }, 'extrude(20).add().surface()'],
      [{ scope: [{ filePath: FILE, line: 4, column: 10 }] }, 'extrude(20).surface().scope(e)'],
      [{ op: 'remove' }, 'cut(20).surface()'],
      [{ distance: null, toFace: 'first-face' }, `extrude('first-face').surface()`],
      [{ profile: { mode: 'face', entity: { shapeId: face, sub: { type: 'face', index: 0 } } } }, 'extrude(20, e.endFaces()).surface()'],
      [{ surface: false, op: 'add', profile: curves(statement(7, 10)) }, 'extrude(20, c)'],
      [{ surface: false, op: 'remove', profile: curves(statement(7, 10)) }, 'cut(20, c)'],
    ];
    for (const [options, statementText] of cases) {
      const refused = await post(`${base}/apply-feature`, request({ profile, ...options }));
      expect(refused.status, statementText).toBe(400);
      expect(refused.body.error, statementText).toBe(buildSays(statementText));
    }
    expect(relayed).toEqual([]);
  });

  it('previews the surfaces the build makes, from a sketch, a curve and picked edges, and says what it refuses', async () => {
    const { scene, code, body, front, left } = stage();
    const base = await serve(engineHost(scene, code));
    const ghost = (options: Record<string, unknown>) =>
      post(`${base}/feature-ghost`, { feature: 'extrude', op: 'new', surface: true, distance: 20, ...options });
    const kinds = (result: { body: any }) => result.body.solids.map((solid: { kind: string }) => solid.kind);

    const active = await ghost({ profile: { filePath: FILE, line: 8 } });
    expect(active.status, JSON.stringify(active.body)).toBe(200);
    expect(kinds(active)).toEqual(['surface']);

    const whole = await ghost({ profile: { filePath: FILE, line: 7 }, symmetric: true });
    expect(kinds(whole)).toEqual(['surface']);

    const edges = await ghost({ profile: { kind: 'edges', edges: [{ shapeId: body.id, index: front }, { shapeId: body.id, index: left }] }, distance: 10, distance2: 5 });
    expect(edges.status, JSON.stringify(edges.body)).toBe(200);
    expect(kinds(edges)).toEqual(['surface']);

    expect(await ghost({ profile: { filePath: FILE, line: 8 }, thin: [1] }))
      .toEqual({ status: 422, body: { success: false, surface: true, reason: refusedCall('thin') } });
    expect(await ghost({ profile: { filePath: FILE, line: 8 }, regions: [] }))
      .toEqual({ status: 422, body: { success: false, surface: true, reason: refusedCall('region') } });
    expect(await ghost({ profile: { kind: 'face', shapeId: body.id, index: 0 } }))
      .toEqual({ status: 422, body: { success: false, surface: true, reason: FACE_PROFILE_REFUSAL } });
    expect(await ghost({ profile: { filePath: FILE, line: 8 }, distance: null, toFace: { kind: 'first-face' } }))
      .toEqual({ status: 422, body: { success: false, surface: true, reason: UP_TO_FACE_REFUSAL } });

    // One straight edge of a body lies in many planes: the build's refusal, said by the preview.
    const straight = await ghost({ profile: { kind: 'edges', edges: [{ shapeId: body.id, index: front }] } });
    expect(straight.status).toBe(422);
    expect(straight.body).toMatchObject({ surface: true, reason: 'extrude: the profile is a straight line, which lies in many planes, so it has no extrude direction.' });

    // Picks the scene no longer holds say nothing to the user.
    const gone = await ghost({ profile: { kind: 'edges', edges: [{ shapeId: 'gone', index: 0 }] } });
    expect(gone.body).toEqual({ success: false, reason: 'Those picks are not in the rendered scene.' });

    // A solid asked of curves or of an open sketch is told why there is none.
    const solidEdges = await post(`${base}/feature-ghost`, {
      feature: 'extrude', op: 'add', distance: 20, profile: { kind: 'edges', edges: [{ shapeId: body.id, index: front }] },
    });
    expect(solidEdges).toEqual({ status: 422, body: { success: false, surface: true, reason: NO_FACE_REFUSAL } });
    const open = await post(`${base}/feature-ghost`, { feature: 'extrude', op: 'add', distance: 20, profile: { filePath: FILE, line: 8 } });
    expect(open).toEqual({
      status: 422,
      body: { success: false, surface: true, reason: 'extrude: the profile is open, so it encloses nothing to fill.' },
    });
  });

  it('edits a solid into a surface and back, each statement built by the engine', async () => {
    const WALL = `const wall = extrude(8).thin(1).new().name('Wall') // a wall along the V`;
    const code = src(...STAGED, WALL);
    currentCode = code;
    const base = await serve(fakeServer);
    const solids = runFluid(code);
    expect(solids.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    expect(solids.getAllSceneObjects().filter(obj => obj instanceof ExtrudeBase && obj.isSurface())).toEqual([]);

    const toSurface = { feature: 'extrude', edit: target(9), op: 'new', surface: true, distance: 8 };
    expect(await previewed(base, toSurface)).toBe('extrude(8).surface()');
    expect((await post(`${base}/apply-feature`, toSurface)).status).toBe(200);
    const surfaceCode = await written(base, code);
    expect(surfaceCode).toBe(code.replace(WALL, `const wall = extrude(8).surface().name('Wall') // a wall along the V`));
    const [wall] = builtSurfaces(surfaceCode);
    expect(wall.getName()).toBe('Wall');
    expect(wall.getState('side-faces')).toHaveLength(2);

    currentCode = surfaceCode;
    relayed = [];
    const parsed = await post(`${base}/feature/parse`, { line: 9, filePath: FILE });
    expect(parsed.body).toMatchObject({ ok: true, parsed: { op: 'new', surface: true, distance: 8, thin: null }, statement: 'extrude(8).surface()' });

    const toSolid = { feature: 'extrude', edit: target(9), expectedStatement: 'extrude(8).surface()', op: 'new', distance: 8, thin: [1] };
    expect(await previewed(base, toSolid)).toBe('extrude(8).thin(1).new()');
    expect((await post(`${base}/apply-feature`, toSolid)).status).toBe(200);
    const solidCode = await written(base, surfaceCode);
    expect(solidCode).toBe(code);
    expect(builtSurfaces(solidCode)).toEqual([]);
  });

  it('reads the profile of a surface back from the scene and re-picks it: fewer edges, then a curve', async () => {
    const SKIN = `const skin = extrude(8, e.endEdges()).surface().name('Skin')`;
    const { scene, code, body, front, right, back, left, skin } = stage(SKIN);
    const base = await serve(engineHost(scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(skin!), type: 'extrude', line: 9, column: 13 };

    const parsed = await post(`${base}/feature/parse`, { line: 9, filePath: FILE });
    expect(parsed.body).toMatchObject({
      ok: true, parsed: { op: 'new', surface: true, distance: 8, profileText: 'e.endEdges()' }, statement: 'extrude(8, e.endEdges()).surface()',
    });

    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.status).toBe(200);
    expect(sources.body).toMatchObject({ ok: true, feature: 'extrude', profile: { kind: 'entities' } });
    const picked = sources.body.profile.entities as { shapeId: string; sub: { type: string; index: number } }[];
    expect(picked.map(entity => entity.shapeId)).toEqual([body.id, body.id, body.id, body.id]);
    expect(picked.map(entity => entity.sub.type)).toEqual(['edge', 'edge', 'edge', 'edge']);
    expect(picked.map(entity => entity.sub.index).sort((a, b) => a - b)).toEqual([front, right, back, left].sort((a, b) => a - b));

    // The dialog's chips, sent back as picks: the same edges write the same accessor.
    const asPicks = picked.map(entity => ({ kind: 'edge', shapeId: entity.shapeId, index: entity.sub.index }));
    const edit = (profile: unknown) =>
      ({ feature: 'extrude', edit: target(9), expectedStatement: 'extrude(8, e.endEdges()).surface()', before, op: 'new', surface: true, distance: 8, profile });
    expect(await previewed(base, edit(curves(...asPicks)))).toBe('extrude(8, e.endEdges()).surface()');

    const fewer = edit(curves(asPicks.find(pick => pick.index === front), asPicks.find(pick => pick.index === left)));
    const fewerText = await previewed(base, fewer);
    expect(fewerText).toMatch(/^extrude\(8, e\.endEdges\(.+\)\)\.surface\(\)$/);
    expect((await post(`${base}/apply-feature`, fewer)).status).toBe(200);
    const fewerCode = await written(base, code);
    expect(fewerCode).toBe(code.replace(SKIN, `const skin = ${fewerText}.name('Skin')`));
    const [corner] = builtSurfaces(fewerCode);
    expect(corner.getState('side-faces')).toHaveLength(2);

    relayed = [];
    const toCurve = edit(curves(statement(7, 10)));
    expect(await previewed(base, toCurve)).toBe('extrude(8, c).surface()');
    expect((await post(`${base}/apply-feature`, toCurve)).status).toBe(200);
    const curveCode = await written(base, code);
    expect(curveCode).toBe(code.replace(SKIN, `const skin = extrude(8, c).surface().name('Skin')`));
    const [along] = builtSurfaces(curveCode);
    expect(reach(along.getShapes(), 'X')).toEqual([100, 120]);
    expect(reach(along.getShapes(), 'Z')).toEqual([5, 13]);
  });

  it('reads a curve picked whole back as its statement', async () => {
    const { scene, code, skin } = stage(`const skin = extrude(8, c).surface().name('Skin')`);
    const base = await serve(engineHost(scene, code));
    const before = { index: scene.getTimelineObjects().indexOf(skin!), type: 'extrude', line: 9, column: 13 };

    const sources = await post(`${base}/feature/sources`, { before });
    expect(sources.body).toEqual({ ok: true, feature: 'extrude', profile: { kind: 'sketch', filePath: FILE, line: 7, column: 10 } });
  });
});
