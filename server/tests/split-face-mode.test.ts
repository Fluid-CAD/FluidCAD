// The split dialog's two tabs on the server: the Solid tab cuts the solid
// statements it names, the Face tab divides the faces and surfaces it names —
// `split(cut, ...targets).keep(side)`, the side chained, the deprecated
// `{ keep }` object read and rewritten as the chain. The request's `mode`
// says which; the targets of the Face tab are a surface row's picks, a
// surface whole by its statement and faces of solids and surfaces
// synthesized together into the selectors the engine names them by. A
// target of the other tab's kind is refused before anything is written, in
// the build's words where it has them. The transform on code alone; the
// routes on a fake host; then on a scene the real engine built, read over
// the scene as the server reads it.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import plane from '../../lib/core/plane.js';
import split from '../../lib/core/split.js';
import { line } from '../../lib/core/2d/index.js';
import { Explorer } from '../../lib/oc/explorer.js';
import { ShapeMeasure } from '../../lib/oc/shape-measure.js';
import { SplitOps } from '../../lib/oc/split-ops.js';
import { SplitStock } from '../../lib/features/split-stock.js';
import { Split } from '../../lib/features/split.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import type { Shape } from '../../lib/common/shape.js';
import type { Scene } from '../../lib/rendering/scene.js';
import {
  applyFeatureEdit,
  FeatureCallees,
  parseFeatureStatement,
  type ApplyFeatureEditSpec,
  type OperandPick,
} from '../src/apply-feature-edit/index.ts';
import { SplitTargets } from '../src/routes/apply-feature/split-targets.ts';
import { SceneCallees } from '../src/scene-callees.ts';
import { engineSays, locatedIn, post, ProfileFeatureRoutes, reach, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/faces.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

type Producer = ApplyFeatureEditSpec['producers'][number];
type Part = ApplyFeatureEditSpec['parts'][number];
type SplitOptions = NonNullable<ApplyFeatureEditSpec['split']>;
type SplitEdit = NonNullable<NonNullable<ApplyFeatureEditSpec['edit']>['split']>;

const BOX = `line([-20, -15], [20, -15]); line([20, -15], [20, 15]); line([20, 15], [-20, 15]); line([-20, 15], [-20, -15])`;

/**
 * A 40 × 30 × 20 block `b` centred on the origin in x and y (line 4); an L
 * of two walls `s`, 20 tall — along y = 0 from x 60 to 100, then along
 * x = 100 to y = 40 (line 6); and the plane `p` at z = 10 (line 7).
 */
const CODE = src(
  `import { sketch, line, extrude, plane } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { ${BOX} })`,
  `const b = extrude(20)`,
  `sketch('xy', () => { line([60, 0], [100, 0]); line([100, 0], [100, 40]) })`,
  `const s = extrude(20).surface()`,
  `const p = plane('xy', 10)`,
);

/** The import line once the split is written into {@link CODE}. */
const IMPORTS = `import { split, sketch, line, extrude, plane } from 'fluidcad/core'`;

const solid = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'feature', nameHint: 'f', bind: true });
const surface = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'surface', nameHint: 's', bind: true });
const body = (line: number, column: number): Producer =>
  ({ line, column, featureType: 'extrude', nameHint: 'e', bind: true });
const bucket = (producer: number, accessor: string): Part => ({ producer, accessor, indices: null, filterArgs: null });
const whole = (producer: number): OperandPick => ({ kind: 'producer', producer });
const selector = (part: number): OperandPick => ({ kind: 'selector', part });

// ---------------------------------------------------------------------------
// The transform, on code alone.

/** A create spec over {@link CODE}: a split at the YZ plane, `split` saying the rest. */
function createSpec(split: Partial<SplitOptions>, producers: Producer[] = [], parts: Part[] = []): ApplyFeatureEditSpec {
  return {
    feature: 'split',
    filePath: FILE,
    split: { plane: { kind: 'standard', plane: 'yz' }, keep: 'both', targets: [], ...split },
    producers,
    parts,
    imports: [],
  };
}

/** The statement the create spec writes, last in the file. */
async function writes(spec: ApplyFeatureEditSpec): Promise<string> {
  const result = await applyFeatureEdit(CODE, spec);
  expect(result.error).toBeUndefined();
  expect(result.newCode.startsWith(`${IMPORTS}\n`)).toBe(true);
  return result.newCode.split('\n').at(-2)!;
}

describe('writing the targets of each tab', () => {
  it('writes the solids cut by their variables and the side chained, before the name', async () => {
    expect(await writes(createSpec({ keep: 'front', targets: [{ producer: 0 }] }, [solid(4, 10)])))
      .toBe(`split('yz', b).keep('front').name('Split 1')`);
  });

  it('writes the faces divided as the engine named them and a surface whole by its variable', async () => {
    expect(await writes(createSpec({ targets: [selector(0)] }, [body(4, 10)], [bucket(0, 'endFaces')])))
      .toBe(`split('yz', b.endFaces()).name('Split 1')`);
    expect(await writes(createSpec({ keep: 'back', targets: [whole(0)] }, [surface(6, 10)])))
      .toBe(`split('yz', s).keep('back').name('Split 1')`);
    expect(await writes(createSpec({ targets: [selector(0), whole(1)] }, [body(4, 10), surface(6, 10)], [bucket(0, 'endFaces')])))
      .toBe(`split('yz', b.endFaces(), s).name('Split 1')`);
  });

  it('refuses solids beside faces, a face part no target writes, and a solid target that is no feature', async () => {
    const refusals: ApplyFeatureEditSpec[] = [
      createSpec({ targets: [{ producer: 0 }, selector(0)] }, [solid(4, 10)], [bucket(0, 'endFaces')]),
      createSpec({ targets: [whole(0)] }, [surface(6, 10)], [bucket(0, 'endFaces')]),
      createSpec({ targets: [{ producer: 0 }] }, [surface(6, 10)]),
      createSpec({ targets: [whole(0)] }, [solid(4, 10)]),
      createSpec({ targets: [selector(0), selector(0)] }, [body(4, 10)], [bucket(0, 'endFaces')]),
    ];
    for (const spec of refusals) {
      const result = await applyFeatureEdit(CODE, spec);
      expect(result.error, JSON.stringify([spec.split, spec.producers, spec.parts])).toBe('malformed split edit spec');
    }
  });
});

/** {@link CODE} with a split of the block's top on line 8, written as `statement`. */
const withSplit = (statement: string) => src(IMPORTS, ...CODE.split('\n').slice(1, -1), statement);

function editSpec(split: SplitEdit, producers: Producer[] = [], parts: Part[] = []): ApplyFeatureEditSpec {
  return { feature: 'split', filePath: FILE, producers, parts, imports: [], edit: { line: 8, column: 0, split } };
}

describe('editing the targets of each tab', () => {
  const FACES = withSplit(`split('yz', b.endFaces()).name('Split 1')`);

  async function edited(code: string, spec: ApplyFeatureEditSpec): Promise<string> {
    const result = await applyFeatureEdit(code, spec);
    expect(result.error).toBeUndefined();
    return result.newCode.split('\n').at(-2)!;
  }

  it('keeps a face target by its place and adds a surface and re-picked faces', async () => {
    expect(await edited(FACES, editSpec({ targets: [{ kind: 'verbatim', sourceIndex: 0 }, whole(0)] }, [surface(6, 10)])))
      .toBe(`split('yz', b.endFaces(), s).name('Split 1')`);
    expect(await edited(FACES, editSpec({ targets: [selector(0)] }, [body(4, 10)], [bucket(0, 'startFaces')])))
      .toBe(`split('yz', b.startFaces()).name('Split 1')`);
  });

  it('refuses re-picked solids beside re-picked faces, and a face part claimed twice', async () => {
    const mixed = await applyFeatureEdit(FACES, editSpec({ targets: [{ kind: 'feature', producer: 0 }, whole(1)] }, [solid(4, 10), surface(6, 10)]));
    expect(mixed.error).toBe("malformed split edit spec: the targets are solids or faces, not both");
    const twice = await applyFeatureEdit(FACES, editSpec({ targets: [selector(0), selector(0)] }, [body(4, 10)], [bucket(0, 'startFaces')]));
    expect(twice.error).toBe('malformed split edit spec: a selector part belongs to two inputs');
  });
});

// ---------------------------------------------------------------------------
// The routes, on a fake host.

const routes = new ProfileFeatureRoutes(FILE);

/** The fake engine host: picked faces synthesize as the block's end faces, under whatever kind is asked. */
const fakeServer = routes.fakeHost(() => ({ producers: [body(4, 10)], parts: [bucket(0, 'endFaces')] }));

const at = (line: number, column: number) => ({ filePath: FILE, line, column });
const statement = (line: number, column: number) => ({ kind: 'statement', filePath: FILE, line, column });
const facePick = (index: number, shapeId = 'b') => ({ kind: 'face', shapeId, index });

beforeEach(() => {
  routes.reset(CODE);
});

afterAll(async () => {
  await routes.close();
});

describe('the routes on a fake host', () => {
  const yz = { kind: 'standard', plane: 'yz' };
  const create = (fields: Record<string, unknown>) => ({ feature: 'split', filePath: FILE, plane: yz, ...fields });

  it('reads the Face tab: faces synthesized under a surface tool\'s kind, a surface bound whole, the side chained', async () => {
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, create({ mode: 'face', targets: [facePick(0), facePick(1)] }))).toBe('split(\'yz\', b.endFaces())');
    expect(routes.synthesized.map(call => [call.feature, call.picks.length])).toEqual([[SplitTargets.SYNTHESIS, 2]]);

    routes.relayed = [];
    expect((await post(`${base}/apply-feature`, create({ mode: 'face', targets: [statement(6, 10)], keep: 'back' }))).status).toBe(200);
    const spec = routes.relayed[0].spec;
    expect(spec.split).toEqual({ plane: yz, keep: 'back', targets: [{ kind: 'producer', producer: 0 }] });
    expect(spec.producers).toEqual([surface(6, 10)]);
    expect(await routes.written(base, CODE)).toContain(`\nsplit('yz', s).keep('back').name('Split 1')\n`);
  });

  it('reads the Solid tab when the mode is left out, as before', async () => {
    const base = await routes.serve(fakeServer);
    expect(await routes.previewed(base, create({ targets: [at(4, 10)], keep: 'front' }))).toBe(`split('yz', b).keep('front')`);
    expect(await routes.previewed(base, create({ mode: 'solid', targets: [] }))).toBe(`split('yz')`);
  });

  it('writes a picked face cut beside faces divided, each through its own kind', async () => {
    const base = await routes.serve(fakeServer);
    const body = create({ mode: 'face', targets: [statement(6, 10)], plane: { kind: 'face', entity: { shapeId: 'b', sub: { type: 'face', index: 3 } } } });
    expect(await routes.previewed(base, body)).toBe('split(plane(b.endFaces()), s)');
    expect(routes.synthesized.map(call => call.feature)).toEqual(['plane']);
  });

  it('refuses a malformed tab and targets of the other tab before anything is synthesized', async () => {
    const base = await routes.serve(fakeServer);
    const refused = async (fields: Record<string, unknown>) => {
      const result = await post(`${base}/apply-feature`, create(fields));
      expect(result.status, JSON.stringify(fields)).toBe(400);
      return result.body.error;
    };
    expect(await refused({ mode: 'faces', targets: [] })).toBe('mode must be "solid" or "face"');
    expect(await refused({ mode: 'face', targets: [] })).toBe(SplitTargets.NOTHING_TO_DIVIDE);
    expect(await refused({ mode: 'face' })).toMatch(/^targets must be a non-empty list of picks/);
    expect(await refused({ mode: 'face', targets: [{ kind: 'edge', shapeId: 'b', index: 0 }] })).toBe('targets takes surfaces and faces, not an edge');
    expect(await refused({ mode: 'face', targets: [{ ...statement(6, 10), filePath: '/ws/other.fluid.js' }] }))
      .toBe('the split targets live in a different file than the statement');
    expect(await refused({ targets: [facePick(0)] })).toBe('the Solid tab cuts solid statements — faces and surfaces are divided with mode "face"');
    expect(routes.synthesized).toEqual([]);
    expect(routes.relayed).toEqual([]);
  });

  describe('an edit', () => {
    const FACES = withSplit(`split('yz', b.endFaces()).name('Split 1')`);
    const edit = (fields: Record<string, unknown>) => ({ feature: 'split', edit: at(8, 0), ...fields });
    const before = { index: 4, type: 'split', line: 8, column: 0 };

    beforeEach(() => {
      routes.reset(FACES);
    });

    it('replaces the Face tab\'s targets: kept by their place, a surface bound, faces re-picked against the scene before it', async () => {
      const base = await routes.serve(fakeServer);
      expect(await routes.previewed(base, edit({ mode: 'face', targets: [{ kind: 'verbatim', sourceIndex: 0 }, statement(6, 10)] })))
        .toBe(`split('yz', b.endFaces(), s)`);
      expect(await post(`${base}/apply-feature`, edit({ mode: 'face', targets: [facePick(2)] })))
        .toEqual({ status: 400, body: { error: 'before is required when an edit re-picks geometry' } });
      expect(await routes.previewed(base, edit({ mode: 'face', targets: [facePick(2)], before }))).toBe(`split('yz', b.endFaces())`);
      expect(routes.synthesized.map(call => [call.feature, call.before])).toEqual([[SplitTargets.SYNTHESIS, before]]);
    });

    it('refuses an empty Face tab and a face in the Solid tab', async () => {
      const base = await routes.serve(fakeServer);
      expect(await post(`${base}/apply-feature`, edit({ mode: 'face', targets: [] })))
        .toEqual({ status: 400, body: { error: SplitTargets.NOTHING_TO_DIVIDE } });
      expect(await post(`${base}/apply-feature`, edit({ targets: [statement(6, 10)] })))
        .toEqual({ status: 400, body: { error: 'the Solid tab cuts solid statements — faces and surfaces are divided with mode "face"' } });
    });
  });

  describe('the preview', () => {
    it('hands the engine the Face tab\'s picks as targets, the mode its own to read', async () => {
      const base = await routes.serve(fakeServer);
      const targets = [{ kind: 'statement', filePath: FILE, line: 6 }, facePick(1)];
      expect((await post(`${base}/feature-ghost`, { feature: 'split', keep: 'both', mode: 'face', plane: { kind: 'standard', plane: 'yz' }, targets })).status).toBe(200);
      expect(routes.received).toEqual({ feature: 'split', keep: 'both', targets, plane: { kind: 'standard', plane: 'yz' } });
    });

    it('refuses a malformed tab, an empty Face tab and an edge among its targets', async () => {
      const base = await routes.serve(fakeServer);
      for (const fields of [
        { mode: 'faces', targets: [] },
        { mode: 'face', targets: [] },
        { mode: 'face', targets: [{ kind: 'edge', shapeId: 'b', index: 0 }] },
        { mode: 'solid', targets: [facePick(0)] },
      ]) {
        const result = await post(`${base}/feature-ghost`, { feature: 'split', keep: 'both', plane: { kind: 'standard', plane: 'yz' }, ...fields });
        expect(result.status, JSON.stringify(fields)).toBe(400);
      }
      expect(routes.received).toBeUndefined();
    });
  });
});

// ---------------------------------------------------------------------------
// Through the real engine, read over the scene.

const located = locatedIn(FILE);

describe('through the real engine', () => {
  setupOC();

  type Built = { b: any; s: any; p: any };

  /** Builds {@link CODE} — with `applied`, the split it makes on line 8 too. */
  function stage(applied?: (built: Built) => unknown) {
    located(sketch('xy', () => {
      line([-20, -15], [20, -15]);
      line([20, -15], [20, 15]);
      line([20, 15], [-20, 15]);
      line([-20, 15], [-20, -15]);
    }), 3, 0);
    const b = located(extrude(20), 4, 10);
    located(sketch('xy', () => {
      line([60, 0], [100, 0]);
      line([100, 0], [100, 40]);
    }), 5, 0);
    const s = located((extrude(20) as any).surface(), 6, 10);
    const p = located(plane('xy', 10), 7, 10);
    const sp = applied ? located(applied({ b, s, p }) as SceneObject, 8, 0) as unknown as Split : null;
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const block = (b as unknown as SceneObject).getShapes(undefined, undefined, new Set())[0];
    const sheet = (s as unknown as SceneObject).getShapes(undefined, undefined, new Set())[0];
    const faceWhere = (shape: Shape, test: (center: { x: number; y: number; z: number }) => boolean) => ({
      kind: 'face', shapeId: shape.id,
      index: Explorer.findFacesWrapped(shape).findIndex(face => test(ShapeMeasure.centerOfMass(face))),
    });
    return {
      scene, sp,
      /** The block's top, at z = 20. */
      top: faceWhere(block, c => Math.abs(c.z - 20) < 1e-6),
      /** The L's wall along x = 100. */
      side: faceWhere(sheet, c => Math.abs(c.x - 100) < 1e-6),
    };
  }

  /** The routes over `scene`, serving `code`, the callees read over the scene as the server reads them. */
  async function serve(scene: Scene, code = CODE): Promise<string> {
    const host = routes.engineHost(fakeServer, scene, code);
    return routes.serve(host, { callees: new SceneCallees(FeatureCallees.BUILT_IN_SOURCE, host as never) });
  }

  /** The split `code` builds, every object checked to build without an error. */
  function builtSplit(code: string): Split {
    const objects = runFluid(code).getAllSceneObjects();
    expect(objects.map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const splits = objects.filter((obj): obj is Split => obj instanceof Split);
    expect(splits).toHaveLength(1);
    return splits[0];
  }

  /** Creates through the routes and writes the code: the statement, previewed first, and the split it builds. */
  async function create(base: string, body: Record<string, unknown>) {
    routes.relayed = [];
    const text = await routes.previewed(base, body);
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const newCode = await routes.written(base, CODE);
    expect(newCode, newCode).toContain(`\n${text}.name('Split 1')\n`);
    return { text, newCode };
  }

  const yz = { kind: 'standard', plane: 'yz' };
  const atP = { kind: 'plane', ...at(7, 10) };
  const ghost = (base: string, fields: Record<string, unknown>) =>
    post(`${base}/feature-ghost`, { feature: 'split', keep: 'both', ...fields });

  it('cuts a solid in the Solid tab, the side chained: half the block', async () => {
    const { scene } = stage();
    const base = await serve(scene);
    const { text, newCode } = await create(base, { feature: 'split', filePath: FILE, targets: [at(4, 10)], plane: yz, keep: 'front' });
    expect(text).toBe(`split('yz', b).keep('front')`);
    const sp = builtSplit(newCode);
    expect(sp.getMode()).toBe('solid');
    expect(sp.getShapes().map(piece => reach([piece], 'X'))).toEqual([[0, 20]]);
  });

  it('divides a solid\'s face in place in the Face tab: one body, its top in two, drawn as the cut\'s edges on it', async () => {
    const { scene, top } = stage();
    const base = await serve(scene);

    const preview = await ghost(base, { mode: 'face', plane: yz, targets: [top] });
    expect(preview.status).toBe(200);
    expect(preview.body.solids.map((solid: { kind?: string }) => solid.kind)).toContain('wire');

    const { text, newCode } = await create(base, { feature: 'split', filePath: FILE, mode: 'face', targets: [top], plane: yz });
    expect(text).toBe(`split('yz', b.endFaces())`);
    const sp = builtSplit(newCode);
    expect(sp.getMode()).toBe('face');
    expect(sp.getShapes()).toHaveLength(1);
    expect(Explorer.findFacesWrapped(sp.getShapes()[0])).toHaveLength(7);
  });

  it('divides a surface whole in the Face tab, and keeps one side of it', async () => {
    const { scene } = stage();
    const base = await serve(scene);

    const both = await create(base, { feature: 'split', filePath: FILE, mode: 'face', targets: [statement(6, 10)], plane: atP });
    expect(both.text).toBe('split(p, s)');
    const sp = builtSplit(both.newCode);
    expect(sp.getMode()).toBe('face');
    expect(sp.getShapes().every(piece => piece.isSheet())).toBe(true);
    expect(sp.getShapes().map(piece => reach([piece], 'Z')).sort()).toEqual([[0, 10], [10, 20]]);

    const front = await create(base, { feature: 'split', filePath: FILE, mode: 'face', targets: [statement(6, 10)], plane: atP, keep: 'front' });
    expect(front.text).toBe(`split(p, s).keep('front')`);
    expect(builtSplit(front.newCode).getShapes().map(piece => reach([piece], 'Z'))).toEqual([[10, 20]]);
  });

  it('divides some faces of a surface, picked in the viewport, as the selector the engine names them by', async () => {
    const { scene, side } = stage();
    const base = await serve(scene);
    const { text, newCode } = await create(base, { feature: 'split', filePath: FILE, mode: 'face', targets: [side], plane: atP });
    expect(text).toBe(`split(p, s.sideFaces(face().parallelTo('yz')))`);
    expect(newCode.split('\n').slice(0, 2)).toEqual([IMPORTS, `import { face } from 'fluidcad/filters';`]);
    const sp = builtSplit(newCode);
    expect(sp.getMode()).toBe('face');
    // The wall along x = 100 divided, the one along y = 0 left whole: the L
    // still one surface, holding one face more.
    expect(sp.getShapes()).toHaveLength(1);
    expect(sp.getShapes()[0].isSheet()).toBe(true);
    expect(Explorer.findFacesWrapped(sp.getShapes()[0])).toHaveLength(3);
  });

  it('refuses a side kept on a solid\'s faces: in the preview, and in the build of what it writes', async () => {
    const { scene, top } = stage();
    const base = await serve(scene);
    const refusal = engineSays(() => { throw SplitOps.keepRefusal('front'); });

    expect(await ghost(base, { mode: 'face', plane: yz, targets: [top], keep: 'front' }))
      .toEqual({ status: 422, body: { success: false, reason: refusal, surface: true } });

    routes.relayed = [];
    const body = { feature: 'split', filePath: FILE, mode: 'face', targets: [top], plane: yz, keep: 'front' };
    expect(await routes.previewed(base, body)).toBe(`split('yz', b.endFaces()).keep('front')`);
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const errors = runFluid(await routes.written(base, CODE)).getAllSceneObjects().map(obj => obj.getError()).filter(Boolean);
    expect(errors.map(error => error!.split('\n')[0])).toEqual([refusal]);
  });

  it('refuses a target of the other tab before writing, in the build\'s words when the others fit', async () => {
    const { scene, side } = stage();
    const base = await serve(scene);
    const mix = engineSays(() => { throw SplitStock.mixRefusal(); });
    const refused = async (fields: Record<string, unknown>) => {
      const result = await post(`${base}/apply-feature`, { feature: 'split', filePath: FILE, plane: atP, ...fields });
      expect(result.status, JSON.stringify(fields)).toBe(422);
      return result.body.reason as string;
    };

    expect(await refused({ mode: 'face', targets: [side, statement(4, 10)] }))
      .toBe(`${mix} Target 2 is no surface — the Face tab divides faces and surfaces: pick the faces of a solid to divide them, or cut the solid in the Solid tab.`);
    expect(await refused({ mode: 'face', targets: [statement(4, 10)] }))
      .toBe('split: target 1 holds no surface — the Face tab divides faces and surfaces: pick the faces of a solid to divide them, or cut the solid in the Solid tab.');
    expect(await refused({ targets: [at(4, 10), at(6, 10)] }))
      .toBe(`${mix} Target 2 is a surface — the Solid tab cuts solids: divide a surface in the Face tab.`);
    expect(await refused({ mode: 'solid', targets: [at(6, 10)] }))
      .toBe('split: target 1 is a surface — the Solid tab cuts solids: divide a surface in the Face tab.');
    expect(routes.relayed).toEqual([]);

    const preview = await ghost(base, { mode: 'face', plane: atP, targets: [side, { kind: 'statement', filePath: FILE, line: 4 }] });
    expect(preview).toEqual({ status: 422, body: expect.objectContaining({ success: false, surface: true }) });
    expect(preview.body.reason.startsWith(mix)).toBe(true);
  });

  describe('an applied split', () => {
    /** The split on line 8 built and its code, the parse and the sources the edit dialog opens on. */
    async function opened(statement: string, applied: (built: Built) => unknown) {
      const staged = stage(applied);
      const code = withSplit(`${statement}.name('Split 1')`);
      const base = await serve(staged.scene, code);
      const before = { index: staged.scene.getTimelineObjects().indexOf(staged.sp as unknown as SceneObject), type: 'split', line: 8, column: 0 };
      const parsed = (await post(`${base}/feature/parse`, { line: 8, filePath: FILE })).body;
      const sources = (await post(`${base}/feature/sources`, { before })).body;
      return { ...staged, code, base, before, parsed, sources };
    }

    /** Edits the split on line 8 through the routes and writes it: the statement, previewed first, and the split it builds. */
    async function editAndBuild(base: string, code: string, fields: Record<string, unknown>) {
      routes.relayed = [];
      const body = { feature: 'split', edit: at(8, 0), ...fields };
      const text = await routes.previewed(base, body);
      expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
      const newCode = await routes.written(base, code);
      expect(newCode).toContain(`\n${text}.name('Split 1')\n`);
      return { text, sp: builtSplit(newCode) };
    }

    it('opens a statement written with the deprecated { keep }: the Solid tab and its side, previewed, then written chained', async () => {
      const { code, base, parsed, sources } = await opened(`split('yz', { keep: 'front' }, b)`, ({ b }) => split('yz', { keep: 'front' }, b));
      expect(parsed.parsed).toMatchObject({ feature: 'split', planeText: `'yz'`, keep: 'front', targetTexts: ['b'] });
      expect(sources).toMatchObject({ ok: true, feature: 'split', mode: 'solid', keep: 'front', targets: [{ kind: 'sketch', filePath: FILE, line: 4 }] });

      const preview = await ghost(base, { plane: yz, keep: 'front', targets: [at(4, 10)], exclude: at(8, 0) });
      expect(preview.status).toBe(200);

      const edited = await editAndBuild(base, code, { plane: { kind: 'standard', plane: 'xz' } });
      expect(edited.text).toBe(`split('xz', b).keep('front')`);
      // The front of XZ is its normal's side, -y.
      expect(edited.sp.getShapes().map(piece => reach([piece], 'Y'))).toEqual([[-15, 0]]);
    });

    it('opens a division of faces as the Face tab, its targets as the entities they name, and sends them back', async () => {
      const { code, base, before, sources, top } = await opened(`split('yz', b.endFaces())`, ({ b }) => split('yz', b.endFaces()));
      expect(sources).toMatchObject({ ok: true, feature: 'split', mode: 'face', keep: 'both', targets: [{ kind: 'entities' }] });

      const kept = await editAndBuild(base, code, { mode: 'face', targets: [{ kind: 'verbatim', sourceIndex: 0 }], plane: { kind: 'standard', plane: 'xz' } });
      expect(kept.text).toBe(`split('xz', b.endFaces())`);
      expect(kept.sp.getMode()).toBe('face');

      const repicked = await editAndBuild(base, code, { mode: 'face', targets: [top], before });
      expect(repicked.text).toBe(`split('yz', b.endFaces())`);
    });

    it('opens a surface trimmed with .keep() as the Face tab and its side', async () => {
      const { parsed, sources } = await opened(`split(p, s).keep('back')`, ({ s, p }) => split(p, s).keep('back'));
      expect(parsed.parsed).toMatchObject({ planeText: 'p', keep: 'back', targetTexts: ['s'] });
      expect(sources).toMatchObject({ mode: 'face', keep: 'back', targets: [{ kind: 'sketch', filePath: FILE, line: 6 }] });
    });
  });
});
