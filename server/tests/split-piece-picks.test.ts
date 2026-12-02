// One piece of a split picked in a surface row — Thicken, Offset surface,
// Intersection curve, Project target, Split's cut — as the dialog sends it:
// every face of the piece, by the piece's own shape id. The engine names the
// piece through the split (`sp.front()`, `sp.back(face()…)`); the server
// binds the split statement for it (`const sp = split(c, wall3)`), writes
// what the engine answers, relays its refusal of a flat piece it could only
// write as a plane, previews the same picks, and reopens the statement on
// the piece's faces so a re-pick writes the same text. Run on a scene the
// real engine built.

import { describe, it, expect, afterAll } from 'vitest';
import { setupOC, render } from '../../lib/tests/setup.js';
import sketch from '../../lib/core/sketch.js';
import extrude from '../../lib/core/extrude.js';
import plane from '../../lib/core/plane.js';
import split from '../../lib/core/split.js';
import thicken from '../../lib/core/thicken.js';
import { circle, line, project } from '../../lib/core/2d/index.js';
import { ShapeProps } from '../../lib/oc/props.js';
import { SceneObject } from '../../lib/common/scene-object.js';
import { Shape } from '../../lib/common/shape.js';
import type { BodyShape } from '../../lib/common/body-shape.js';
import { Split } from '../../lib/features/split.js';
import { Scene } from '../../lib/rendering/scene.js';
import { FeatureCallees } from '../src/apply-feature-edit/index.ts';
import { findEditableCallAt, getJavaScriptParser, splitLines } from '../src/code-editor/index.ts';
import { locatedIn, post, ProfileFeatureRoutes, reach, round, runFluid } from './fixtures/profile-feature-routes.ts';

const FILE = '/ws/model.fluid.js';

function src(...lines: string[]): string {
  return [...lines, ''].join('\n');
}

/**
 * The owner's model: a wall `wall3` along X, 60 wide and 30 tall (line 4), a
 * ring thrown onto it, `c` (line 6), and the split of the wall along it,
 * unbound (line 7) — a disc of radius 12 and the wall with a hole. Beside
 * it a blade `blade` standing across the disc at x = 3 (line 9), a sketched
 * line `mark` in front of the disc (line 10), and a U of three walls `u`
 * (line 12) split at y = 10, unbound (line 13): its bottom on the front, the
 * ends of its two arms behind.
 */
const LINES = [
  `import { sketch, line, circle, extrude, plane, project, split } from 'fluidcad/core'`,
  ``,
  `sketch('xy', () => { line([-30, 0], [30, 0]) })`,
  `const wall3 = extrude(30).surface()`,
  `const ring = sketch(plane('xz', -20), () => { circle([0, 15], 24) })`,
  `const c = project(ring, wall3)`,
  `split(c, wall3)`,
  `sketch(plane('xy', 10), () => { line([3, -5], [3, 5]) })`,
  `const blade = extrude(10).surface()`,
  `const mark = sketch(plane('xz', -20), () => { line([-20, 15], [20, 15]) })`,
  `sketch(plane('xy', 40), () => { line([0, 20], [0, 0]); line([0, 0], [30, 0]); line([30, 0], [30, 20]) })`,
  `const u = extrude(10).surface()`,
  `split(plane('xz', -10), u)`,
];
const CODE = src(...LINES);

/** The area of the disc the ring cuts out of the wall, and of the wall left with a hole. */
const DISC = Math.PI * 144;
const HOLED = 60 * 30 - DISC;

const located = locatedIn(FILE);

/** `value` to four decimals. */
const four = (value: number) => round(+value.toFixed(4));

/** The area of the shapes, to four decimals. */
const areaOf = (shapes: Shape[]) => four(shapes.reduce((sum, shape) => sum + ShapeProps.surfaceArea(shape.getShape()), 0));

/** Every face of `piece`, as the dialog sends a click on it: one face pick each, on the piece's shape id. */
const piecePicks = (piece: Shape) => (piece as BodyShape).getFaces().map((_, index) => ({ kind: 'face', shapeId: piece.id, index }));

/** A statement pick by its call site; on the preview wire the column is left out. */
const statement = (line: number, column: number) => ({ kind: 'statement', filePath: FILE, line, column });
const ghostStatement = (line: number) => ({ kind: 'statement', filePath: FILE, line });

const routes = new ProfileFeatureRoutes(FILE);

/** The host's fake half: no synthesis of its own, every pick goes through the engine's. */
const fakeServer = routes.fakeHost(() => ({ producers: [], parts: [] }));

afterAll(async () => {
  await routes.close();
});

/** What a staging adds to {@link CODE}: the statement on line 14, from the split of the wall and the blade; a split no line holds. */
type StageOptions = { applied?: (built: { sp: Split; blade: unknown }) => unknown; loose?: boolean };

describe('a piece of a split picked in a surface row', () => {
  setupOC();

  /**
   * Builds {@link CODE} — with `applied`, the statement it builds on line 14
   * too, given the objects the lines before built; with `loose`, a flat
   * panel split by a statement the code does not hold — and answers the
   * pieces the splits made, whatever took them since: the disc and the
   * holed wall, the U's bottom and the arm ends at x = 0 and x = 30, the
   * loose split's first piece.
   */
  function stage({ applied, loose = false }: StageOptions = {}) {
    located(sketch('xy', () => {
      line([-30, 0], [30, 0]);
    }), 3, 0);
    const wall3 = located((extrude(30) as any).surface(), 4, 14);
    const ring = located(sketch(plane('xz', -20), () => {
      circle([0, 15], 24);
    }), 5, 13);
    const c = located(project(ring as any, wall3), 6, 10);
    const sp = located(split(c as any, wall3) as unknown as Split, 7, 0);
    located(sketch(plane('xy', 10), () => {
      line([3, -5], [3, 5]);
    }), 8, 0);
    const blade = located((extrude(10) as any).surface(), 9, 14);
    located(sketch(plane('xz', -20), () => {
      line([-20, 15], [20, 15]);
    }), 10, 13);
    located(sketch(plane('xy', 40), () => {
      line([0, 20], [0, 0]);
      line([0, 0], [30, 0]);
      line([30, 0], [30, 20]);
    }), 11, 0);
    const u = located((extrude(10) as any).surface(), 12, 10);
    const arms = located(split(plane('xz', -10), u) as unknown as Split, 13, 0);
    const statementBuilt = applied ? located(applied({ sp, blade }) as SceneObject, 14, 0) : null;
    let looseSplit: Split | null = null;
    if (loose) {
      // No call site: the engine cannot name the pieces through it.
      sketch(plane('xy', -40), () => {
        line([-10, 50], [10, 50]);
      });
      looseSplit = split('yz', (extrude(10) as any).surface()) as unknown as Split;
    }
    const scene = render();
    expect(scene.getAllSceneObjects().map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    const [disc, holed] = bySize(made(sp));
    const ends = made(arms).filter(piece => areaOf([piece]) === 100);
    const [armAt0, armAt30] = ends.sort((a, b) => reach([a], 'X')[0] - reach([b], 'X')[0]);
    const bottom = made(arms).find(piece => areaOf([piece]) === 500)!;
    return { scene, statementBuilt, disc, holed, armAt0, armAt30, bottom, loosePiece: looseSplit ? made(looseSplit)[0] : null };
  }

  /** The pieces `sp` made, a later feature's taking of one aside. */
  const made = (sp: Split) => sp.getShapes(undefined, undefined, new Set<SceneObject>());

  const bySize = (shapes: Shape[]) => shapes.slice().sort((a, b) => areaOf([a]) - areaOf([b]));

  /** The fake host's half that reads the scene: synthesis, preview and sources from the engine. */
  const serve = (scene: Scene, code = CODE) => routes.serve(routes.engineHost(fakeServer, scene, code));

  /**
   * Creates through the routes and writes the code: the statement written,
   * previewed first and named `name`, and the code it is written into.
   */
  async function create(base: string, body: Record<string, unknown>, name: string) {
    routes.relayed = [];
    const text = await routes.previewed(base, body);
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const newCode = await routes.written(base, CODE);
    expect(newCode, newCode).toContain(`\n${text}.name('${name}')\n`);
    return { text, newCode };
  }

  /** The objects `code` builds, every one checked to build without an error. */
  function built(code: string): SceneObject[] {
    const objects = runFluid(code).getAllSceneObjects();
    expect(objects.map(obj => obj.getError()).filter(Boolean)).toEqual([]);
    return objects;
  }

  /** The one object named `name` among `objects`. */
  const named = (objects: SceneObject[], name: string) => {
    const found = objects.filter(obj => obj.getName() === name);
    expect(found).toHaveLength(1);
    return found[0];
  };

  /** The code with the split of the wall bound as `sp`, as every pick of its pieces writes it. */
  const bound = (code: string) => expect(code).toContain(`\nconst sp = split(c, wall3)\n`);

  it('thickens the disc alone: the split is bound, the disc written as the side it lies on', async () => {
    const { scene, disc } = stage();
    const base = await serve(scene);

    const { text, newCode } = await create(base, { feature: 'thicken', op: 'new', thickness: 2, symmetric: false, surfaces: piecePicks(disc) }, 'Thicken 1');
    expect(text).toBe('thicken(2, sp.front()).new()');
    bound(newCode);
    const objects = built(newCode);
    expect(named(objects, 'Thicken 1').getShapes()).toHaveLength(1);
    // The split keeps the wall with its hole.
    const splits = objects.filter((obj): obj is Split => obj instanceof Split);
    expect(areaOf(splits[0].getShapes())).toBe(four(HOLED));
  });

  it('thickens the wall with the hole as the other side', async () => {
    const { scene, holed } = stage();
    const base = await serve(scene);

    const { text } = await create(base, { feature: 'thicken', op: 'new', thickness: 2, symmetric: false, surfaces: piecePicks(holed) }, 'Thicken 1');
    expect(text).toBe('thicken(2, sp.back()).new()');
  });

  it('offsets the disc alone', async () => {
    const { scene, disc } = stage();
    const base = await serve(scene);

    const { text, newCode } = await create(base, { feature: 'offset-surface', distance: 2, faces: piecePicks(disc) }, 'Offset Surface 1');
    expect(text).toBe('offset(2, sp.front())');
    bound(newCode);
    expect(areaOf(named(built(newCode), 'Offset Surface 1').getShapes())).toBe(four(DISC));
  });

  it('intersects the disc with a blade across it', async () => {
    const { scene, disc } = stage();
    const base = await serve(scene);

    const { text, newCode } = await create(base, { feature: 'intersection-curve', first: piecePicks(disc), second: [statement(9, 14)] }, 'Intersection Curve 1');
    expect(text).toBe('intersect(sp.front(), blade)');
    bound(newCode);
    const curve = named(built(newCode), 'Intersection Curve 1').getShapes();
    expect([reach(curve, 'X'), reach(curve, 'Z')]).toEqual([[3, 3], [10, 20]]);
  });

  it('projects a line onto the disc as the target', async () => {
    const { scene, disc } = stage();
    const base = await serve(scene);

    const body = { feature: 'projected-curve', source: [statement(10, 13)], target: piecePicks(disc) };
    const { text, newCode } = await create(base, body, 'Projected Curve 1');
    expect(text).toBe('project(mark, sp.front())');
    bound(newCode);
    const curve = named(built(newCode), 'Projected Curve 1').getShapes();
    expect([reach(curve, 'X'), reach(curve, 'Z')]).toEqual([[-12, 12], [15, 15]]);
  });

  it('cuts a blade with the flat disc as it is, a finite surface, not the plane it lies on', async () => {
    const { scene, disc } = stage();
    const base = await serve(scene);

    const blade = { kind: 'statement', filePath: FILE, line: 9, column: 14 };
    const { text, newCode } = await create(base, { feature: 'split', filePath: FILE, mode: 'face', targets: [blade], cut: piecePicks(disc) }, 'Split 1');
    expect(text).toBe('split(sp.front(), blade)');
    bound(newCode);
    const cutBy = named(built(newCode), 'Split 1') as Split;
    expect(cutBy.getCutKind()).toBe('surface');
    expect(cutBy.getShapes().map(piece => areaOf([piece]))).toEqual([50, 50]);
  });

  it('narrows a side holding several pieces to the one picked', async () => {
    const { scene, armAt0, armAt30, bottom } = stage();
    const base = await serve(scene);
    const thick = (piece: Shape) => ({ feature: 'thicken', op: 'new', thickness: 2, symmetric: false, surfaces: piecePicks(piece) });

    const atZero = await create(base, thick(armAt0), 'Thicken 1');
    expect(atZero.text).toBe(`thicken(2, sp.back(face().onPlane('yz'))).new()`);
    expect(atZero.newCode).toContain(`\nconst sp = split(plane('xz', -10), u)\n`);
    expect(await routes.previewed(base, thick(armAt30))).toBe(`thicken(2, sp.back(face().farthest('x'))).new()`);
    expect(await routes.previewed(base, thick(bottom))).toBe('thicken(2, sp.front()).new()');
  });

  it('previews the same picks in every surface row, the disc cutting the blade where it crosses it', async () => {
    const { scene, disc } = stage();
    const base = await serve(scene);
    const picks = piecePicks(disc);
    const ghost = (body: Record<string, unknown>) => post(`${base}/feature-ghost`, body);

    for (const body of [
      { feature: 'thicken', op: 'new', thickness: 2, symmetric: false, surfaces: picks },
      { feature: 'offset-surface', distance: 2, faces: picks },
      { feature: 'intersection-curve', first: picks, second: [ghostStatement(9)] },
      { feature: 'projected-curve', source: [ghostStatement(10)], target: picks, mode: 'direction', keep: 'nearest' },
    ]) {
      const result = await ghost(body);
      expect(result.status, body.feature).toBe(200);
      expect(result.body.solids.length, body.feature).toBeGreaterThan(0);
    }
    const cut = await ghost({ feature: 'split', keep: 'both', mode: 'face', targets: [ghostStatement(9)], cut: picks });
    expect(cut.status).toBe(200);
    // The disc drawn as itself, then the blade's two pieces.
    expect(cut.body.solids.map((solid: { kind?: string }) => solid.kind)).toEqual([undefined, 'surface', 'surface']);
    expect(cut.body.warnings).toBeUndefined();
  });

  it("relays the engine's refusal of a flat piece it could only write as the plane its faces lie on, writing nothing", async () => {
    const { scene, loosePiece } = stage({ loose: true });
    const base = await serve(scene);

    routes.relayed = [];
    const result = await post(`${base}/apply-feature`, {
      feature: 'split', filePath: FILE, mode: 'face', targets: [{ kind: 'statement', filePath: FILE, line: 9, column: 14 }], cut: piecePicks(loosePiece!),
    });
    expect(result.status).toBe(422);
    expect(result.body).toMatchObject({
      success: false,
      reason: "split: that flat surface can only be written here as a selection of its faces, which a split reads as the whole plane "
        + "they lie on — cut with the surface by its own statement, or with its split's front() or back()",
    });
    expect(routes.relayed).toEqual([]);
  });

  describe('an applied thicken of a piece', () => {
    /** {@link CODE} with the split of the wall bound and the disc thickened on line 14. */
    const APPLIED = src(...LINES.slice(0, 6), `const sp = split(c, wall3)`, ...LINES.slice(7), `thicken(2, sp.front()).new().name('Thicken 1')`)
      .replace('{ sketch', '{ thicken, sketch');

    /** The thicken staged and served, with the faces its edit dialog reopens the surfaces slot on. */
    async function opened() {
      const staged = stage({ applied: ({ sp }) => (thicken(2, sp.front()) as any).new() });
      const base = await serve(staged.scene, APPLIED);
      const before = { index: staged.scene.getTimelineObjects().indexOf(staged.statementBuilt!), type: 'thicken', line: 14, column: 0 };
      const sources = (await post(`${base}/feature/sources`, { before })).body;
      return { ...staged, base, before, sources };
    }

    /** An edit of the thicken's surfaces, previewed then written into {@link APPLIED}: the statement and the code. */
    async function edited(base: string, before: unknown, surfaces: unknown[]) {
      routes.relayed = [];
      const body = { feature: 'thicken', edit: { filePath: FILE, line: 14, column: 0 }, surfaces, before };
      const text = await routes.previewed(base, body);
      expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
      return { text, newCode: await routes.written(base, APPLIED) };
    }

    it("reopens the surfaces slot on the piece's faces, which a re-pick writes as it was", async () => {
      const { base, before, sources, disc } = await opened();
      expect(sources.surfaces).toEqual([{ kind: 'entities', entities: piecePicks(disc).map(pick => ({ shapeId: pick.shapeId, sub: { type: 'face', index: pick.index } })) }]);

      const again = await edited(base, before, sources.surfaces[0].entities.map((entity: { shapeId: string; sub: { index: number } }) =>
        ({ kind: 'face', shapeId: entity.shapeId, index: entity.sub.index })));
      expect(again.text).toBe('thicken(2, sp.front()).new()');
      expect(again.newCode).toBe(APPLIED);
    });

    it('switches to the other piece, rewriting that argument alone', async () => {
      const { base, before, holed } = await opened();

      const other = await edited(base, before, piecePicks(holed));
      expect(other.text).toBe('thicken(2, sp.back()).new()');
      expect(other.newCode).toBe(APPLIED.replace('thicken(2, sp.front())', 'thicken(2, sp.back())'));
    });
  });

  it("re-picks an applied split's cut as the disc, binding the wall's split as the edit writes it", async () => {
    const applied = src(...LINES, `split(plane('xy', 15), blade).name('Split 1')`);
    const { scene, statementBuilt, disc } = stage({ applied: ({ blade }) => split(plane('xy', 15), blade) });
    const base = await serve(scene, applied);
    const before = { index: scene.getTimelineObjects().indexOf(statementBuilt!), type: 'split', line: 14, column: 0 };

    routes.relayed = [];
    const body = { feature: 'split', edit: { filePath: FILE, line: 14, column: 0 }, cut: piecePicks(disc), before };
    expect(await routes.previewed(base, body)).toBe('split(sp.front(), blade)');
    expect((await post(`${base}/apply-feature`, body)).status).toBe(200);
    const newCode = await routes.written(base, applied);
    expect(newCode).toBe(applied.replace('\nsplit(c, wall3)\n', '\nconst sp = split(c, wall3)\n').replace(`split(plane('xy', 15), blade)`, 'split(sp.front(), blade)'));
    expect((named(built(newCode), 'Split 1') as Split).getCutKind()).toBe('surface');
  });

  it('binds a split statement as the producer of its piece accessors, and no other call as one', async () => {
    const tree = (await getJavaScriptParser()).parse(CODE);
    const at = (line: number) => findEditableCallAt(tree, splitLines(CODE), line)!;
    const callees = FeatureCallees.BUILT_IN;
    expect(callees.binds({ featureType: 'split', line: 7 }, at(7))).toBe(true);
    expect(callees.binds({ featureType: 'split', line: 4 }, at(4))).toBe(false);
    expect(callees.produces('split', 'extrude')).toBe(false);
  });
});
