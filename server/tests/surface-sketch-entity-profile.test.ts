// Single entities of a sketch as the profile of a surface — `extrude(20,
// s.geometries.l1, s.geometries.sp1).surface()`, `revolve('y', 90,
// s.geometries.l1).surface()` — written, edited and previewed by the
// server. The dialog names each entity by its sketch's call site and its
// own; the transform exports it through the sketch callback's return value
// first, then the statement names the export. The transform is exercised
// on code alone and the routes on a fake server; what is written is built
// by the real engine.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { setupOC } from '../../lib/tests/setup.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import { applyFeatureEdit, type ApplyFeatureEditSpec } from '../src/apply-feature-edit/index.ts';
import { CurveProfile } from '../src/routes/apply-feature/curve-profile.ts';
import { post, ProfileFeatureRoutes, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/model.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];

/**
 * A sketch no variable names (line 3) with an L of two lines (4, 5), a
 * line apart (6) and a spline (7); a sketch `k` that returns one of its two
 * lines already (line 10); and a curve `c` joined from a third (line 18).
 */
const CODE = src(
  `import { sketch, line, spline, extrude, revolve, curve, plane } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => {`,
  `  line([10, 0], [20, 0])`,
  `  const up = line([20, 0], [20, 10])`,
  `  line([40, 0], [50, 0])`,
  `  spline([60, 0], [70, 8], [80, 0])`,
  `})`,
  ``,
  `const k = sketch('xy', () => {`,
  `  const rail = line([10, 40], [20, 40])`,
  `  const far = line([40, 40], [50, 40])`,
  `  return { rail }`,
  `})`,
  `const w = sketch(plane('xy', 30), () => {`,
  `  line([10, 80], [20, 80])`,
  `})`,
  `const c = curve(w)`,
);

const sketchProducer = (line: number, column = 0): Producer => ({ line, column, featureType: 'sketch', nameHint: 's', bind: true });
const entity = (producer: number, line: number) => ({ kind: 'sketch' as const, producer, target: { line } });

const SURFACE = {
  op: 'new' as const, surface: true, distance: 20, distance2: null, symmetric: false, draft: null, endOffset: null,
  drill: true as const, thin: null, profile: 'curves' as const,
};

/** The errors the real engine builds `code` to. */
function buildErrors(code: string): string[] {
  return runFluid(code).getAllSceneObjects().map((obj: SceneObject) => obj.getError()).filter((error): error is string => !!error);
}

/** The last statement of `code`, its name chain left off. */
function lastStatement(code: string): string {
  const lines = code.trimEnd().split('\n');
  return lines[lines.length - 1].replace(/\.name\('[^']*'\)$/, '');
}

describe('the transform', () => {
  setupOC();

  it('exports the entities from their sketch, binds the sketch, and names each export in the statement', async () => {
    const spec: ApplyFeatureEditSpec = {
      feature: 'extrude', filePath: FILE, producers: [sketchProducer(3)], parts: [], imports: [],
      extrude: { ...SURFACE, profilePicks: [entity(0, 4), entity(0, 5), entity(0, 7)] },
    };
    const result = await applyFeatureEdit(CODE, spec);

    expect(result.error).toBeUndefined();
    expect(lastStatement(result.newCode)).toBe('extrude(20, s.geometries.l1, s.geometries.up, s.geometries.sp1).surface()');
    expect(result.newCode).toContain(`const s = sketch('xy', () => {\n  const l1 = line([10, 0], [20, 0])\n  const up = line([20, 0], [20, 10])`);
    expect(result.newCode).toContain(`  const sp1 = spline([60, 0], [70, 8], [80, 0])\n  return { l1, up, sp1 };\n})`);
    expect(buildErrors(result.newCode)).toEqual([]);
  });

  it('reuses an export the sketch already returns, adds to its return, and writes entities beside a curve', async () => {
    const spec: ApplyFeatureEditSpec = {
      feature: 'extrude', filePath: FILE, parts: [], imports: [],
      producers: [sketchProducer(10, 10), { line: 18, column: 10, featureType: 'wire', nameHint: 'c', bind: true }],
      extrude: { ...SURFACE, profilePicks: [entity(0, 11), { kind: 'producer', producer: 1 }, entity(0, 12)] },
    };
    const result = await applyFeatureEdit(CODE, spec);

    expect(result.error).toBeUndefined();
    expect(lastStatement(result.newCode)).toBe('extrude(20, k.geometries.rail, c, k.geometries.far).surface()');
    expect(result.newCode).toContain(`  return { rail, far }\n})`);
    expect(buildErrors(result.newCode)).toEqual([]);
  });

  it('writes a revolve of entities after the axis and the angle', async () => {
    const spec: ApplyFeatureEditSpec = {
      feature: 'revolve', filePath: FILE, producers: [sketchProducer(3)], parts: [], imports: [],
      revolve: {
        op: 'new', surface: true, angle: 90, symmetric: false, thin: null, profile: 'curves',
        axis: { kind: 'standard', axis: 'y' }, profilePicks: [entity(0, 4), entity(0, 5)],
      },
    };
    const result = await applyFeatureEdit(CODE, spec);

    expect(result.error).toBeUndefined();
    expect(lastStatement(result.newCode)).toBe(`revolve('y', 90, s.geometries.l1, s.geometries.up).surface()`);
    expect(buildErrors(result.newCode)).toEqual([]);
  });

  it('refuses an entity that is no statement of the sketch, a pick without its sketch, and leaves the code as it was', async () => {
    const withPicks = (profilePicks: unknown[], producers = [sketchProducer(3)]): ApplyFeatureEditSpec => ({
      feature: 'extrude', filePath: FILE, producers, parts: [], imports: [],
      extrude: { ...SURFACE, profilePicks: profilePicks as never },
    });
    const outside = await applyFeatureEdit(CODE, withPicks([entity(0, 9)]));
    expect(outside.error).toBeTruthy();
    expect(outside.newCode).toBe(CODE);

    const noSketch = await applyFeatureEdit(CODE, withPicks([entity(0, 4)], [{ ...sketchProducer(3), featureType: 'wire' }]));
    expect(noSketch.error).toBe('a sketch entity of the profile needs its sketch producer');
    expect(noSketch.newCode).toBe(CODE);

    const malformed = await applyFeatureEdit(CODE, withPicks([{ kind: 'sketch', producer: 0 }]));
    expect(malformed.error).toBe('malformed extrude edit spec: the profile names a sketch entity without its sketch or its target');
    const empty = await applyFeatureEdit(CODE, withPicks([{ kind: 'expression', expression: '' }]));
    expect(empty.error).toBe('malformed extrude edit spec: the profile has an empty expression');
  });

  it('edits a statement to entities: kept arguments stay as written beside the new exports', async () => {
    const edited = src(...CODE.trimEnd().split('\n'), `const skin = extrude(20, c).surface().name('Skin') // the skin`);
    const spec: ApplyFeatureEditSpec = {
      feature: 'extrude', filePath: FILE, producers: [sketchProducer(10, 10)], parts: [], imports: [],
      edit: {
        line: 19, column: 13,
        extrude: {
          op: 'new', surface: true, distance: 20, distance2: null, symmetric: false, draft: null, endOffset: null,
          drill: true, thin: null,
          profile: { kind: 'curves', picks: [{ kind: 'verbatim', sourceIndex: 0 }, entity(0, 12)] },
        },
      },
    };
    const result = await applyFeatureEdit(edited, spec);

    expect(result.error).toBeUndefined();
    expect(result.newCode).toContain(`const skin = extrude(20, c, k.geometries.far).surface().name('Skin') // the skin\n`);
    expect(result.newCode).toContain(`  return { rail, far }\n})`);
    expect(buildErrors(result.newCode)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The routes over a fake server.

const routes = new ProfileFeatureRoutes(FILE);
const fakeServer = routes.fakeHost(picks => ({
  producers: [{ line: 18, column: 10, featureType: 'wire', nameHint: 'c', bind: true }],
  parts: [{ producer: 0, accessor: 'sideEdges', indices: picks.map(pick => pick.sub.index), filterArgs: null }],
}));
const at = (line: number, column = 0) => ({ filePath: FILE, line, column });
const entityPick = (sketchLine: number, line: number, column = 0) => ({ kind: 'sketch-entity', sketch: at(sketchLine, column), entity: at(line, 2) });
const statement = (line: number, column: number) => ({ kind: 'statement', ...at(line, column) });
const curves = (...picks: unknown[]) => ({ mode: 'curves', picks });
const EXTRUDE = { feature: 'extrude', op: 'new', surface: true, distance: 20 };
const REVOLVE = { feature: 'revolve', op: 'new', surface: true, angle: 90, axis: { kind: 'standard', axis: 'y' } };

describe('the routes', () => {
  setupOC();

  beforeEach(() => {
    routes.reset(CODE);
  });

  afterEach(async () => {
    await routes.close();
  });

  it('previews the statement the apply writes, the exports named before anything is written', async () => {
    const base = await routes.serve(fakeServer);
    const request = { ...EXTRUDE, profile: curves(entityPick(3, 4), entityPick(3, 7)) };

    expect(await routes.previewed(base, request)).toBe('extrude(20, s.geometries.l1, s.geometries.sp1).surface()');
    expect(routes.relayed).toEqual([]);

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.relayed[0].spec).toMatchObject({
      feature: 'extrude',
      producers: [{ line: 3, column: 0, featureType: 'sketch', bind: true }],
      extrude: { surface: true, profile: 'curves', profilePicks: [entity(0, 4), entity(0, 7)] },
    });
    const newCode = await routes.written(base, CODE);
    expect(lastStatement(newCode)).toBe('extrude(20, s.geometries.l1, s.geometries.sp1).surface()');
    expect(buildErrors(newCode)).toEqual([]);
  });

  it('writes entities beside a whole sketch, a curve and picked edges, in pick order, one sketch producer for each sketch', async () => {
    const base = await routes.serve(fakeServer);
    const request = {
      ...EXTRUDE,
      profile: curves(entityPick(10, 11, 10), statement(18, 10), entityPick(10, 12, 10), { kind: 'edge', shapeId: 'body', index: 2 }, entityPick(3, 5)),
    };

    expect(await routes.previewed(base, request))
      .toBe('extrude(20, k.geometries.rail, c, k.geometries.far, c.sideEdges(2), s.geometries.up).surface()');
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.relayed[0].spec.producers.filter((producer: Producer) => producer.featureType === 'sketch')).toHaveLength(2);
  });

  it('writes a sketch picked whole beside one of its own entities: one producer, read as a sketch', async () => {
    const base = await routes.serve(fakeServer);
    const request = { ...EXTRUDE, profile: curves(statement(10, 10), entityPick(10, 12, 10)) };

    expect(await routes.previewed(base, request)).toBe('extrude(20, k, k.geometries.far).surface()');
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.relayed[0].spec.producers).toMatchObject([{ line: 10, column: 10, featureType: 'sketch', bind: true }]);
    expect(buildErrors(await routes.written(base, CODE))).toEqual([]);
  });

  it('revolves entities, and edits a statement to them', async () => {
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, { ...REVOLVE, profile: curves(entityPick(3, 4), entityPick(3, 5)) }))
      .toBe(`revolve('y', 90, s.geometries.l1, s.geometries.up).surface()`);
    await routes.close();

    const edited = src(...CODE.trimEnd().split('\n'), `const skin = extrude(20, c).surface().name('Skin')`);
    routes.reset(edited);
    const again = await routes.serve(fakeServer);
    const edit = {
      ...EXTRUDE, edit: at(19, 13),
      profile: curves({ kind: 'verbatim', sourceIndex: 0 }, entityPick(10, 12, 10)),
    };
    expect(await routes.previewed(again, edit)).toBe('extrude(20, c, k.geometries.far).surface()');
    expect((await post(`${again}/apply-feature`, edit)).status).toBe(200);
    expect(await routes.written(again, edited)).toContain(`const skin = extrude(20, c, k.geometries.far).surface().name('Skin')\n`);
  });

  it('refuses a malformed entity pick, an entity outside its sketch file, and an entity that cannot be exported', async () => {
    const base = await routes.serve(fakeServer);
    const field = CurveProfile.FIELD;

    expect(await post(`${base}/apply-feature`, { ...EXTRUDE, profile: curves({ kind: 'sketch-entity', sketch: at(3) }) }))
      .toEqual({ status: 400, body: { error: `${field} holds a sketch entity pick without its {sketch, entity} call sites` } });
    expect(await post(`${base}/apply-feature`, {
      ...EXTRUDE, profile: curves({ kind: 'sketch-entity', sketch: at(3), entity: { filePath: '/ws/other.fluid.js', line: 4, column: 2 } }),
    })).toEqual({ status: 400, body: { error: `${field} holds a sketch entity that is not in its sketch's file` } });

    // Line 9 is blank: no entity statement of the sketch.
    const lost = await post(`${base}/apply-feature`, { ...EXTRUDE, profile: curves(entityPick(3, 9)), preview: true });
    expect(lost.status).toBe(422);
    expect(lost.body.success).toBe(false);
    expect(routes.relayed).toEqual([]);
  });

  it('reads the picks: which need synthesis, and the statements they name', () => {
    const picks = CurveProfile.validate([entityPick(3, 4), statement(18, 10), { kind: 'edge', shapeId: 'body', index: 2 }]);
    expect('error' in picks).toBe(false);
    if (!('error' in picks)) {
      expect(CurveProfile.picksGeometry(picks)).toBe(true);
      expect(CurveProfile.statements(picks)).toEqual([at(3), at(18, 10)]);
      expect(CurveProfile.picksGeometry(picks.slice(0, 2))).toBe(false);
    }
    expect(CurveProfile.validate([])).toHaveProperty('error');
    expect(CurveProfile.validateEdit([{ kind: 'verbatim', sourceIndex: 0 }, entityPick(3, 4)])).toHaveLength(2);
  });
});
