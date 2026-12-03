// One curve of a curve object that holds several, picked on its own: the
// edges of one wire of the object, sent as one pick of a curve row
// (`{kind: "edges", shapeId, indices}`) or — in a row resolved together —
// as its edges one by one, are written through the object's `edges` bucket
// as one selector, the object's statement bound; in an ordered row they are
// one element. The preview writes the same, and the tools whose requests
// take edges of their own (a sweep's path, a loft's profiles, a split's
// cut, a plane's edge) write a curve the same way. First the request's
// reading on a fake host, then the routes over the scene of step 29c's
// check, built by the real engine: two crossing cylinders whose
// intersection is one object holding a closed loop and an open curve.

import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import plane from '../../lib/core/plane.js';
import curve from '../../lib/core/curve.js';
import { circle, intersect } from '../../lib/core/2d/index.js';
import * as filters from '../../lib/filters/index.js';
import { Explorer } from '../../lib/oc/explorer.js';
import { ShapeMeasure } from '../../lib/oc/shape-measure.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import { Shape } from '../../lib/common/shape.js';
import { CompositeCurve } from '../../lib/features/composite-curve.js';
import { Fill } from '../../lib/features/fill.js';
import { IntersectionCurve } from '../../lib/features/intersection-curve.js';
import { OperandInputs, type OperandInput } from '../src/routes/apply-feature/operand-inputs.ts';
import { locatedIn, post, ProfileFeatureRoutes, runFluid, type SynthesisPick } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/model.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

/**
 * The scene of `step29c-check.fluid.js`: an upright cylinder (line 4), a
 * tilted one crossing it (line 7) and, on line 8, their intersection — one
 * object holding two curves, its statement bound to no variable.
 */
const CODE = src(
  `import { intersect, circle, sketch, plane, extrude } from 'fluidcad/core'`,
  ``,
  `const s = sketch('xy', () => { circle([80.95, -132.53], 65.57) })`,
  `const upright = extrude(150, s)`,
  `const p = plane('yz', { offset: 10, rotateX: 45 })`,
  `const s2 = sketch(p, () => { circle([-132.55, 100.25], 53.89) })`,
  `const tilted = extrude(150, s2).symmetric().new()`,
  `intersect(upright.sideFaces(), tilted.sideFaces()).name('Intersection Curve 1')`,
);

/** The intersection's statement once a pick has bound it. */
const BOUND = `const ic = intersect(upright.sideFaces(), tilted.sideFaces()).name('Intersection Curve 1')`;

/** {@link CODE} with the intersection bound and, on line 9, a composite of its open curve. */
const COMPOSED = src(
  `import { curve, intersect, circle, sketch, plane, extrude } from 'fluidcad/core'`,
  `import { edge } from 'fluidcad/filters'`,
  ...CODE.split('\n').slice(2, 7),
  BOUND,
  `curve(ic.edges(edge().open())).name('Composite Curve 1')`,
);

const routes = new ProfileFeatureRoutes(FILE);
const statement = (line: number, column: number) => ({ kind: 'statement', filePath: FILE, line, column });
const edgePick = (shapeId: string, index: number) => ({ kind: 'edge', shapeId, index });
const curvePick = (shapeId: string, indices: number[]) => ({ kind: 'edges', shapeId, indices });

beforeEach(() => {
  routes.reset(CODE);
});

afterAll(async () => {
  await routes.close();
});

describe('reading a curve picked as one', () => {
  it('takes it in a curve and a guide row, each edge once, and refuses it in a surface row or without its edges', () => {
    expect(OperandInputs.validate([curvePick('w2', [1, 0, 1])], 'curve', 'parts')).toEqual([curvePick('w2', [1, 0])]);
    expect(OperandInputs.validate([curvePick('w2', [0])], 'guide', 'guides')).toEqual([curvePick('w2', [0])]);
    expect(OperandInputs.validate([curvePick('w2', [0])], 'surface', 'surfaces'))
      .toEqual({ error: 'surfaces takes surfaces and faces, not edges' });
    for (const pick of [curvePick('w2', []), curvePick('', [0]), curvePick('w2', [-1]), { kind: 'edges', shapeId: 'w2' }]) {
      expect(OperandInputs.validate([pick], 'curve', 'parts'), JSON.stringify(pick))
        .toEqual({ error: 'parts holds an edges pick without its {shapeId, indices}' });
    }
  });

  it('is the same piece as itself whatever the order of its edges, and another than its edges one by one', () => {
    expect(OperandInputs.distinct([curvePick('w2', [0, 1]), edgePick('w2', 0), curvePick('w2', [1, 0])] as OperandInput[]))
      .toEqual([curvePick('w2', [0, 1]), edgePick('w2', 0)]);
  });
});

/**
 * A fake of the engine's synthesis: the picks of one call come back as one
 * selector of the intersection on line 8 — `ic.edges(i, j)` by the indices
 * picked — so only picks synthesized together share a selector.
 */
const fakeHost = routes.fakeHost((picks: SynthesisPick[]) => ({
  producers: [{ line: 8, column: 0, featureType: 'intersection-curve', nameHint: 'ic', bind: true }],
  parts: [{ producer: 0, accessor: 'edges', indices: picks.map(pick => pick.sub.index), filterArgs: null }],
}));

/** The picks of each synthesis call, as `shapeId:index`. */
const calls = () => routes.synthesized.map(call => call.picks.map(pick => `${pick.shapeId}:${pick.sub.index}`));

describe('the routes, on a fake host', () => {
  it("synthesizes a curve's edges together as one element of an ordered row, beside lone edges each on its own", async () => {
    const base = await routes.serve(fakeHost);
    const request = {
      feature: 'curve',
      parts: [edgePick('body', 4), curvePick('w2', [1, 2]), edgePick('body', 7), curvePick('w2', [2, 1]), curvePick('w1', [0])],
    };

    expect(await routes.previewed(base, request)).toBe('curve(ic.edges(4), ic.edges(1, 2), ic.edges(7), ic.edges(0))');
    expect(calls()).toEqual([['body:4'], ['w2:1', 'w2:2'], ['body:7'], ['w1:0']]);

    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    expect(routes.relayed[0].spec.compositeCurve.parts).toEqual([0, 1, 2, 3].map(part => ({ kind: 'selector', part })));
    const newCode = await routes.written(base, CODE);
    expect(newCode).toContain(`\n${BOUND}\n`);
    expect(newCode).toContain(`\ncurve(ic.edges(4), ic.edges(1, 2), ic.edges(7), ic.edges(0)).name('Composite Curve 1')\n`);
  });

  it("synthesizes a curve's edges with the row's other edges in a row resolved together, and re-picks one in an edit's ordered row", async () => {
    const base = await routes.serve(fakeHost);
    expect(await routes.previewed(base, { feature: 'fill', boundary: [curvePick('w2', [1, 2]), statement(3, 10), edgePick('body', 3)] }))
      .toBe('fill(ic.edges(1, 2, 3), s)');
    expect(calls()).toEqual([['w2:1', 'w2:2', 'body:3']]);

    routes.synthesized = [];
    routes.currentCode = `${CODE}curve(upright.edges(0)).name('Composite Curve 1')\n`;
    const before = { index: 9, type: 'curve', line: 9, column: 0 };
    const edit = { feature: 'curve', edit: { filePath: FILE, line: 9, column: 0 }, parts: [{ kind: 'verbatim', sourceIndex: 0 }, curvePick('w2', [1, 2])], before };
    expect(await routes.previewed(base, edit)).toBe('curve(upright.edges(0), ic.edges(1, 2))');
    expect(calls()).toEqual([['w2:1', 'w2:2']]);
  });

  it("hands the preview a curve's edges one by one, and refuses one in a surface row", async () => {
    const base = await routes.serve(fakeHost);
    expect((await post(`${base}/feature-ghost`, { feature: 'curve', parts: [curvePick('w2', [1, 2]), statement(3, 10)] })).status).toBe(200);
    expect(routes.received).toEqual({
      feature: 'curve',
      parts: [{ kind: 'edge', shapeId: 'w2', index: 1 }, { kind: 'edge', shapeId: 'w2', index: 2 }, { kind: 'statement', filePath: FILE, line: 3 }],
    });

    routes.received = undefined;
    expect(await post(`${base}/feature-ghost`, { feature: 'thicken', op: 'add', thickness: 1, surfaces: [curvePick('w2', [1])] }))
      .toEqual({ status: 400, body: { success: false, reason: 'Invalid thicken surfaces' } });
    expect(routes.received).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The routes over the scene the real engine built.

const located = locatedIn(FILE);

describe('through the real engine', () => {
  setupOC();

  /**
   * Builds {@link CODE} — with `composite`, the composite of the open curve
   * on line 9 too — and answers its scene, its code, the upright cylinder's
   * solid and the intersection's two curves: `loop`, the closed one
   * (`ic.edges(0)`), and `open`, the one that ends on the upright
   * cylinder's bottom (`ic.edges(1, 2)`).
   */
  function stage(composite = false) {
    const s = located(sketch('xy', () => {
      circle([80.95, -132.53], 65.57);
    }), 3, 10);
    const upright = located(extrude(150, s as never), 4, 16) as any;
    const p = located(plane('yz', { offset: 10, rotateX: 45 }), 5, 10);
    const s2 = located(sketch(p as never, () => {
      circle([-132.55, 100.25], 53.89);
    }), 6, 11);
    const tilted = located((extrude(150, s2 as never) as any).symmetric().new(), 7, 15) as any;
    const ic = located(intersect(upright.sideFaces(), tilted.sideFaces()) as unknown as IntersectionCurve, 8, 0);
    const piece = composite ? located(curve(ic.edges(filters.edge().open()) as never) as unknown as SceneObject, 9, 0) : null;
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const [loop, open] = ic.getShapes();
    expect([loop, open].map(wire => Explorer.findEdgesWrapped(wire).length)).toEqual([1, 2]);
    return {
      scene,
      code: composite ? COMPOSED : CODE,
      body: (upright as SceneObject).getShapes().find(shape => shape.isSolid())!,
      ic,
      loop,
      open,
      before: piece ? { index: scene.getTimelineObjects().indexOf(piece), type: 'curve', line: 9, column: 0 } : null,
    };
  }

  /** A curve of the intersection as one pick: every edge of its wire. */
  const whole = (wire: Shape) => curvePick(wire.id, Explorer.findEdgesWrapped(wire).map((_, index) => index));

  /** The edges of a curve of the intersection one by one. */
  const oneByOne = (wire: Shape) => Explorer.findEdgesWrapped(wire).map((_, index) => edgePick(wire.id, index));

  /** The entities of a request of its own (a sweep's path, a loft's profile): a curve's edges as viewport picks. */
  const entities = (wire: Shape) => Explorer.findEdgesWrapped(wire).map((_, index) => ({ shapeId: wire.id, sub: { type: 'edge', index } }));

  /** The engine half of the host: synthesis, preview and sources read off `scene`. */
  const engineHost = (scene: ReturnType<typeof render>, code: string) => routes.engineHost(fakeHost, scene, code);

  /** Applies `request` and answers the code it writes, checked to bind the intersection and to write what the preview said. */
  async function applied(base: string, code: string, request: Record<string, unknown>): Promise<{ text: string; newCode: string }> {
    routes.relayed = [];
    const text = await routes.previewed(base, request);
    expect((await post(`${base}/apply-feature`, request)).status).toBe(200);
    const newCode = await routes.written(base, code);
    expect(newCode).toContain(`\n${BOUND}\n`);
    expect(newCode).toContain(`\n${text}.name(`);
    return { text, newCode };
  }

  /**
   * Checks that the selector `expr` — written over `ic`, with the filters
   * in scope — names the edges of `wire` and nothing else, read off the
   * staged scene.
   */
  function expectNames(ic: IntersectionCurve, expr: string, wire: Shape): void {
    const names = Object.keys(filters);
    const selection = new Function('ic', ...names, `return ${expr}`)(ic, ...names.map(name => (filters as Record<string, unknown>)[name])) as SceneObject;
    selection.build();
    const named = selection.getShapes();
    const edges = Explorer.findEdgesWrapped(wire);
    expect(named).toHaveLength(edges.length);
    expect(edges.every(one => named.some(shape => shape.isSame(one)))).toBe(true);
  }

  /** Checks that `refusal` is the fill's of the open curve: a boundary not closed, open at the curve's two ends, in either order. */
  function expectOpenEnds(refusal: string | null | undefined): void {
    expect(refusal).toMatch(/^fill: the boundary is not closed: it has open ends at \(.*\) and \(.*\)\./);
    expect(['(113.71, -131.28, 0)', '(113.71, -133.8, 0)'].filter(end => refusal!.includes(end))).toHaveLength(2);
  }

  /** The scene `code` builds and its objects of `kind`. */
  function builtOf<T extends SceneObject>(code: string, kind: abstract new (...args: any[]) => T): T[] {
    return runFluid(code).getAllSceneObjects().filter((obj): obj is T => obj instanceof kind);
  }

  it("writes fill's boundary of the open curve through ic's edges, binding ic, whether the curve comes as one pick or edge by edge", async () => {
    const { scene, code, ic, open } = stage();
    const base = await routes.serve(engineHost(scene, code));

    const { text, newCode } = await applied(base, code, { feature: 'fill', boundary: [whole(open)] });
    expect(text).toBe('fill(ic.edges(edge().open()))');
    expect(await routes.previewed(base, { feature: 'fill', boundary: oneByOne(open) })).toBe(text);
    expectNames(ic, 'ic.edges(edge().open())', open);
    // The curve is open, so the fill refuses it, naming its two ends.
    const [fill] = builtOf(newCode, Fill);
    expectOpenEnds(fill.getError());
  });

  it("fills the closed loop, picked alone, inside it", async () => {
    const { scene, code, ic, loop } = stage();
    const base = await routes.serve(engineHost(scene, code));

    const { text, newCode } = await applied(base, code, { feature: 'fill', boundary: [whole(loop)] });
    expect(text).toBe('fill(ic.edges(edge().closed()))');
    expectNames(ic, 'ic.edges(edge().closed())', loop);
    const [fill] = builtOf(newCode, Fill);
    expect(fill.getError()).toBeNull();
    expect(fill.getShapes().length).toBeGreaterThan(0);
  });

  it('writes curve(…) of the open curve, then the loop, as two pieces in pick order, each one selector; the curve is the two runs', async () => {
    const { scene, code, loop, open } = stage();
    const base = await routes.serve(engineHost(scene, code));

    const { text, newCode } = await applied(base, code, { feature: 'curve', parts: [whole(open), whole(loop)] });
    expect(text).toBe('curve(ic.edges(edge().open()), ic.edges(edge().closed()))');
    const [composite] = builtOf(newCode, CompositeCurve);
    expect(composite.getError()).toBeNull();
    expect(composite.getShapes().map(wire => Explorer.findEdgesWrapped(wire).length)).toEqual([2, 1]);

    expect(await routes.previewed(base, { feature: 'curve', parts: [whole(loop), whole(open), whole(loop)] }))
      .toBe('curve(ic.edges(edge().closed()), ic.edges(edge().open()))');
  });

  it('adds the loop after the open curve an applied composite keeps', async () => {
    const { scene, code, loop, before } = stage(true);
    const base = await routes.serve(engineHost(scene, code));
    const edit = { feature: 'curve', edit: { filePath: FILE, line: 9, column: 0 }, before, parts: [{ kind: 'verbatim', sourceIndex: 0 }, whole(loop)] };

    expect(await routes.previewed(base, edit)).toBe('curve(ic.edges(edge().open()), ic.edges(edge().closed()))');
    expect((await post(`${base}/apply-feature`, edit)).status).toBe(200);
    expect(await routes.written(base, code))
      .toBe(code.replace(`curve(ic.edges(edge().open()))`, `curve(ic.edges(edge().open()), ic.edges(edge().closed()))`));
  });

  it('previews the composite as its two runs, the loop filled, and the open curve as the fill it would refuse', async () => {
    const { scene, code, loop, open } = stage();
    const base = await routes.serve(engineHost(scene, code));

    const composite = await post(`${base}/feature-ghost`, { feature: 'curve', parts: [whole(open), whole(loop)] });
    expect(composite.status, JSON.stringify(composite.body)).toBe(200);
    expect(composite.body.solids.map((ghost: { kind: string }) => ghost.kind)).toEqual(['wire', 'wire']);

    const filled = await post(`${base}/feature-ghost`, { feature: 'fill', boundary: [whole(loop)] });
    expect(filled.status, JSON.stringify(filled.body)).toBe(200);
    expect(filled.body).not.toHaveProperty('approximate');

    const refused = await post(`${base}/feature-ghost`, { feature: 'fill', boundary: [whole(open)] });
    expect(refused.body).toMatchObject({ success: true, solids: [{ kind: 'surface' }] });
    expectOpenEnds(refused.body.approximate);
  });

  it("takes a curve's edges as a sweep's path, a loft's profile and a split's cut, each one selector", async () => {
    const { scene, code, body, loop, open } = stage();
    const base = await routes.serve(engineHost(scene, code));

    const sweep = { feature: 'sweep', op: 'add', profile: { mode: 'bound', filePath: FILE, line: 3, column: 10 }, path: { kind: 'edges', entities: entities(open) } };
    expect((await applied(base, code, sweep)).text).toBe('sweep(ic.edges(edge().open()), s)');

    const loft = { feature: 'loft', op: 'new', surface: true, profiles: [{ kind: 'edges', entities: entities(loop) }, { kind: 'edges', entities: entities(open) }], guides: [] };
    expect((await applied(base, code, loft)).text).toBe('loft(ic.edges(edge().closed()), ic.edges(edge().open())).surface()');

    // The upright cylinder's side, halfway up its 150.
    const side = Explorer.findFacesWrapped(body).findIndex(face => Math.abs(ShapeMeasure.centerOfMass(face).z - 75) < 1e-6);
    const split = { feature: 'split', filePath: FILE, mode: 'face', targets: [{ kind: 'face', shapeId: body.id, index: side }], cut: [whole(loop)] };
    expect((await applied(base, code, split)).text).toBe('split(ic.edges(edge().closed()), upright.sideFaces())');
  });

  it("takes the loop, one edge, as a plane's edge, written ic.edges(0)", async () => {
    const { scene, code, loop } = stage();
    const base = await routes.serve(engineHost(scene, code));

    const request = { feature: 'plane', type: 'edge', position: 0, bases: [{ kind: 'pick', entity: entities(loop)[0] }] };
    const { text, newCode } = await applied(base, code, request);
    expect(text).toBe('plane(ic.edges(0), 0)');
    expect(runFluid(newCode).getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
  });
});
