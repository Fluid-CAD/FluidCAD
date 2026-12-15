import { describe, it, expect, afterAll } from "vitest";
import { setupOC, render } from "../../setup.js";
import * as sheetMetalModule from "../../../core/sheet-metal/index.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import hem from "../../../core/sheet-metal/hem.js";
import cutout from "../../../core/sheet-metal/cutout.js";
import unbend from "../../../core/sheet-metal/unbend.js";
import rebend from "../../../core/sheet-metal/rebend.js";
import loftedFlange from "../../../core/sheet-metal/lofted-flange.js";
import part from "../../../core/part.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import hole from "../../../core/hole.js";
import plane from "../../../core/plane.js";
import { circle } from "../../../core/2d/index.js";
import type { Face } from "../../../common/face.js";
import type { SceneObject, SourceLocation } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { SceneTypes } from "../../../common/scene-types.js";
import { BendMath } from "../../../oc/sheet-metal/bend-math.js";
import { FlatPattern } from "../../../oc/sheet-metal/flat-pattern.js";
import { getSceneManager } from "../../../scene-manager.js";
import { FlatFaceRequestError, FlatFaceRequests, type FlatFaceRef } from "../../../features/sheet-metal/flat-face-request.js";
import { FlatPatterns, type PartFlat } from "../../../features/sheet-metal/flat-pattern-service.js";
import { FlatPatternViews, type FlatPatternView, type FlatPoint } from "../../../features/sheet-metal/flat-pattern-view.js";
import { testRect } from "../../helpers/profiles.js";
import { viewerFaceIndex } from "../../helpers/sheet-metal-fixtures.js";

type Chain = any;
const object = (value: unknown) => value as SceneObject;

const T = 2;
const R = 2;
const K = 0.45;
const allowance = (angle: number, radius = R, kFactor = K) => BendMath.allowance(angle, radius, kFactor, T);

const FILE = '/ws/tray.fluid.js';
/** Where a statement of the test's file is: what the engine stamps on a statement of a real file. */
const at = (line: number, column = 1): SourceLocation => ({ filePath: FILE, line, column });

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

/** A new scene in the same test: the file as it reads after an edit. */
function fresh() {
  getSceneManager().startScene();
  getSceneManager().setCurrentFile("");
}

/** The tray of the docs: a tab 100 × 60 (line 3), a flange 20 high round its whole outline (line 4). */
function tray(): { base: Chain; flanges: Chain } {
  sheetMetal(2);
  const base = tab(sketch("xy", () => { testRect(100, 60); }));
  const flanges = flange(20, base.endEdges());
  object(base).setSourceLocation(at(3, 14));
  object(flanges).setSourceLocation(at(4, 17));
  return { base, flanges };
}

/** The request a click on `face` of `entry`'s folded part sends. */
const pick = (entry: PartFlat, face: Face) => ({ part: entry.solid.id, face: viewerFaceIndex(entry.solid, face) });

/** Whether every point of `loops` has a point of `others` on it, and the other way round. */
function samePoints(loops: FlatPoint[][], others: FlatPoint[][]): boolean {
  const [a, b] = [loops.flat(), others.flat()];
  const near = (p: FlatPoint, q: FlatPoint) => Math.abs(p[0] - q[0]) < 1e-3 && Math.abs(p[1] - q[1]) < 1e-3;
  return a.length === b.length && a.every(p => b.some(q => near(p, q))) && b.every(q => a.some(p => near(p, q)));
}

/**
 * The same flat turned over: `other` has `view`'s area and size, its
 * outline is `view`'s seen in a mirror — and, for an outline that is not
 * its own mirror image, not `view`'s itself — and every bend folds the
 * other way.
 */
function expectTurnedOver(view: FlatPatternView, other: FlatPatternView, own: 'symmetric' | 'handed') {
  expect(other.error).toBeNull();
  expect(other.area).toBeCloseTo(view.area!, 3);
  expect(other.size!.width).toBeCloseTo(view.size!.width, 3);
  expect(other.size!.height).toBeCloseTo(view.size!.height, 3);
  const { width, height } = view.size!;
  const across = view.loops.map(loop => loop.map(([x, y]): FlatPoint => [width - x, y]));
  const upsideDown = view.loops.map(loop => loop.map(([x, y]): FlatPoint => [x, height - y]));
  expect(samePoints(other.loops, across) || samePoints(other.loops, upsideDown)).toBe(true);
  if (own === 'handed') {
    const turned = view.loops.map(loop => loop.map(([x, y]): FlatPoint => [width - x, height - y]));
    expect(samePoints(other.loops, view.loops)).toBe(false);
    expect(samePoints(other.loops, turned)).toBe(false);
  }
  expect(other.bends.map(bend => bend.direction)).toEqual(view.bends.map(bend => bend.direction === 'up' ? 'down' : 'up'));
  expect(other.bends.map(bend => [bend.angle, bend.radius, bend.length])).toEqual(view.bends.map(bend => [bend.angle, bend.radius, bend.length]));
}

describe("the flat patterns of a scene", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

  it("flattening is no feature: the module has no flatPattern, and no scene object is a flat pattern", () => {
    expect(Object.keys(sheetMetalModule)).not.toContain('flatPattern');
    expect(Object.keys(sheetMetalModule).sort()).toEqual(
      ['bend', 'contourFlange', 'cutout', 'flange', 'hem', 'jog', 'loftedFlange', 'rebend', 'sheetMetal', 'tab', 'unbend'],
    );
    expect(SceneTypes.ENGINE.has('flat-pattern')).toBe(false);
    tray();
    const scene = render();
    expect(FlatPatterns.of(scene)).toHaveLength(1);
    expect(scene.getAllSceneObjects().map(o => o.getType())).not.toContain('flat-pattern');
  });

  describe("the face on the bench", () => {
    it("by default: the part's first wall, side A — the tray's four flanges rise toward the viewer, Up", () => {
      tray();
      const scene = render();
      const [entry] = FlatPatterns.of(scene);
      expect([entry.explicit, entry.fixed, entry.fixedRef]).toEqual([false, null, null]);
      expect(entry.pattern!.fixedWall).toBe(0);
      expect(entry.pattern!.side).toBe('a');
      const [view] = FlatPatternViews.of(scene, 'mm');
      expect(view.fixed).toEqual({ wall: 0, label: 'Tab 1', explicit: false, face: null });
      expect(view.bends.map(bend => bend.direction)).toEqual(['up', 'up', 'up', 'up']);
    });

    it("a picked face: its wall stays fixed, that face on the bench; the tab's top face down turns every bend Down", () => {
      tray();
      const scene = render();
      const [entry] = FlatPatterns.of(scene);
      const request = pick(entry, entry.model.walls[0].facesB[0]);
      const [picked] = FlatPatterns.of(scene, [request]);
      expect(picked.explicit).toBe(true);
      expect(picked.fixed).toEqual({ wall: 0, side: 'b' });
      expect(picked.pattern!.fixedWall).toBe(0);
      expect(picked.pattern!.side).toBe('b');
      const [view] = FlatPatternViews.of(scene, 'mm', [request]);
      // The answer names the face for the next request: the tab's statement, its first wall, side B.
      expect(view.fixed).toEqual({ wall: 0, label: 'Tab 1', explicit: true, face: { statement: at(3, 14), wall: 0, side: 'b' } });
      expect(view.bends.map(bend => bend.direction)).toEqual(['down', 'down', 'down', 'down']);
      // With one sheet metal part in the scene the pick need not name it.
      expect(FlatPatterns.of(scene, [{ face: request.face }])[0].fixed).toEqual({ wall: 0, side: 'b' });
    });

    it("a side wall picked: the same blank turned, that wall the fixed one", () => {
      tray();
      const scene = render();
      const [entry] = FlatPatterns.of(scene);
      const [standard] = FlatPatternViews.of(scene, 'mm');
      const [view] = FlatPatternViews.of(scene, 'mm', [pick(entry, entry.model.walls[2].facesA[0])]);
      expect(view.fixed).toEqual({ wall: 2, label: 'Flange 1', explicit: true, face: { statement: at(4, 17), wall: 1, side: 'a' } });
      expect(view.area).toBeCloseTo(standard.area!, 3);
      expect([view.size!.width, view.size!.height].sort((a, b) => a - b)).toEqual(
        [93.1106, 133.1106].map(value => expect.closeTo(value, 3) as unknown as number),
      );
    });

    it("the face an answer names gives the same flat again, whatever the face indices have become", () => {
      const build = (withHole: boolean) => {
        fresh();
        const made = tray();
        if (withHole) {
          // A hole through the floor, written before the flange would be read: every face index after it moves.
          sketch("xy", () => { circle([50, 30], 10); });
          extrude(20).symmetric().remove();
        }
        return { ...made, scene: render() };
      };
      const first = build(false);
      const [entry] = FlatPatterns.of(first.scene);
      const face = entry.model.walls[3].facesB[0];
      const [picked] = FlatPatternViews.of(first.scene, 'mm', [pick(entry, face)]);
      const ref = picked.fixed.face!;
      expect(ref).toEqual({ statement: at(4, 17), wall: 2, side: 'b' });
      // The same scene, asked by the name: the same answer.
      const [again] = FlatPatternViews.of(first.scene, 'mm', [ref]);
      expect(again).toEqual(picked);

      // The model edited: the face has another index, the name still finds its wall.
      const second = build(true);
      expect(errorsOf(second.scene)).toEqual([]);
      const [edited] = FlatPatterns.of(second.scene, [ref]);
      expect(edited.explicit).toBe(true);
      expect(edited.fixed).toEqual({ wall: 3, side: 'b' });
      expect(edited.fixedRef).toEqual(ref);
      expect(edited.pattern!.faces[0].getHoleWires()).toHaveLength(1);
      expect(viewerFaceIndex(edited.solid, edited.model.walls[3].facesB[0])).not.toBe(viewerFaceIndex(entry.solid, face));
    });

    it("a named face whose statement or wall is gone chooses nothing: the part unfolds about its first wall", () => {
      tray();
      const scene = render();
      const gone: FlatFaceRef[] = [
        { statement: at(9, 1), wall: 0, side: 'b' },
        { statement: at(4, 17), wall: 4, side: 'a' },
        { statement: { ...at(4, 17), filePath: '/ws/other.fluid.js' }, wall: 0, side: 'a' },
      ];
      for (const ref of gone) {
        const [entry] = FlatPatterns.of(scene, [ref]);
        expect([entry.explicit, entry.fixed, entry.fixedRef, entry.error]).toEqual([false, null, null, null]);
        expect(entry.pattern!.fixedWall).toBe(0);
        expect(entry.pattern!.side).toBe('a');
      }
    });

    it("refuses a bend's face and a face on the thickness, saying what to pick; the part then has no flat", () => {
      tray();
      const scene = render();
      const [entry] = FlatPatterns.of(scene);
      const onBend = FlatPatternViews.of(scene, 'mm', [pick(entry, entry.model.bends[0].facesA[0])])[0];
      expect(onBend.error).toMatchObject({
        reason: 'fixed-not-wall',
        message: "This face is a bend, not a flat wall.\nHint: Pick the top or bottom face of a wall.",
        hint: "Pick the top or bottom face of a wall.",
        faces: [viewerFaceIndex(entry.solid, entry.model.bends[0].facesA[0])],
      });
      expect(onBend.fixed).toEqual({ wall: null, label: null, explicit: true, face: null });
      expect(onBend.size).toBeNull();
      const onRim = FlatPatternViews.of(scene, 'mm', [pick(entry, entry.model.rim[0])])[0];
      expect(onRim.error).toMatchObject({
        reason: 'fixed-not-wall',
        message: "This face is on the thickness of the sheet, not on a wall.\nHint: Pick the top or bottom face of a wall.",
      });
      // Nothing of the refusal stays: the next request without the face is the default again.
      expect(FlatPatternViews.of(scene, 'mm')[0].error).toBeNull();
    });

    it("a picked face the scene cannot find is the request's mistake", () => {
      tray();
      const scene = render();
      const [entry] = FlatPatterns.of(scene);
      const faces = entry.solid.getFaces().length;
      expect(() => FlatPatterns.of(scene, [{ face: faces }])).toThrow(FlatFaceRequestError);
      expect(() => FlatPatterns.of(scene, [{ face: faces }])).toThrow(`Face ${faces} is not a face of Tab 1: it has ${faces} faces, 0 to ${faces - 1}.`);
      expect(() => FlatPatterns.of(scene, [{ part: 'Lid', face: 0 }])).toThrow('No sheet metal part "Lid". The parts are: Tab 1.');
    });

    it("of two faces asked for one part, the later counts", () => {
      tray();
      const scene = render();
      const [entry] = FlatPatterns.of(scene);
      const [first, second] = [entry.model.walls[1].facesA[0], entry.model.walls[2].facesB[0]];
      const [both] = FlatPatterns.of(scene, [pick(entry, first), pick(entry, second)]);
      expect(both.fixed).toEqual({ wall: 2, side: 'b' });
      // A face that is no wall's, then a wall's: the wall's.
      const [mended] = FlatPatterns.of(scene, [pick(entry, entry.model.rim[0]), pick(entry, first)]);
      expect([mended.fixed, mended.error]).toEqual([{ wall: 1, side: 'a' }, null]);
    });

    it("a wall keeps its name through an unbend and its rebend: it is the flange's wall still", () => {
      sheetMetal(2);
      const base = tab(sketch("xy", () => { testRect(100, 60); })) as Chain;
      const wall = flange(20, base.endEdges(0)) as Chain;
      object(base).setSourceLocation(at(3, 14));
      object(wall).setSourceLocation(at(4, 14));
      const before = render();
      const [plain] = FlatPatterns.of(before);
      const [picked] = FlatPatterns.of(before, [pick(plain, plain.model.walls[1].facesA[0])]);
      const ref = picked.fixedRef!;
      expect(ref).toEqual({ statement: at(4, 14), wall: 0, side: 'a' });

      fresh();
      sheetMetal(2);
      const base2 = tab(sketch("xy", () => { testRect(100, 60); })) as Chain;
      const wall2 = flange(20, base2.endEdges(0)) as Chain;
      const laid = unbend() as Chain;
      const folded = rebend(laid);
      object(base2).setSourceLocation(at(3, 14));
      object(wall2).setSourceLocation(at(4, 14));
      object(laid).setSourceLocation(at(5, 14));
      object(folded).setSourceLocation(at(6, 1));
      const after = render();
      expect(errorsOf(after)).toEqual([]);
      const [entry] = FlatPatterns.of(after, [ref]);
      // The rebend recorded the wall again; it is named by the tool that made it.
      expect(entry.model.walls[1].entry.recorder).toBe(object(folded));
      expect(entry.model.walls[1].origin.recorder).toBe(object(wall2));
      expect(entry.fixed).toEqual({ wall: 1, side: 'a' });
      expect(entry.fixedRef).toEqual(ref);
    });

    it("reads a request's faces, and says what is wrong with one that does not read", () => {
      expect(FlatFaceRequests.check([])).toBeNull();
      expect(FlatFaceRequests.check([{ face: 4 }, { part: 'Tray', face: 0 }, { statement: at(4, 17), wall: 1, side: 'b' }])).toBeNull();
      expect(FlatFaceRequests.check({ face: 4 })).toMatch(/^it must be a list of faces/);
      expect(FlatFaceRequests.check([{ face: -1 }])).toBe('face must be a whole number, 0 or more: the index of a face of the folded part.');
      expect(FlatFaceRequests.check([{ face: 1.5 }])).toMatch(/^face must be a whole number/);
      expect(FlatFaceRequests.check([{ part: '', face: 1 }])).toBe("part must be a sheet metal part's shape id or name.");
      expect(FlatFaceRequests.check([{ statement: { line: 4, column: 1 }, wall: 0, side: 'a' }])).toMatch(/^statement must be \{ filePath, line, column \}/);
      expect(FlatFaceRequests.check([{ statement: at(4), wall: -1, side: 'a' }])).toMatch(/^wall must be a whole number/);
      expect(FlatFaceRequests.check([{ statement: at(4), wall: 0, side: 'top' }])).toBe('side must be "a" or "b".');
      expect(FlatFaceRequests.check([7])).toBe('a face is { part, face } or { statement, wall, side }.');
    });
  });

  describe("several parts", () => {
    it("each sheet metal part is unfolded on its own with its own face on the bench, and a part that is not sheet metal is left out", () => {
      const { base } = tray();
      const second = tab(sketch("xy", () => { testRect(40, 30, { at: [200, 0] }); })).new() as Chain;
      const side = flange(10, second.endEdges(0));
      object(second).setSourceLocation(at(6, 16));
      object(side).setSourceLocation(at(7, 1));
      extrude(10, sketch("xy", () => { testRect(10, 10, { at: [400, 0] }); })).new();
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      void base;
      const plain = FlatPatterns.of(scene);
      expect(plain).toHaveLength(2);
      const trayOf = (parts: PartFlat[]) => parts.find(entry => entry.model.walls.length === 5)!;
      const lOf = (parts: PartFlat[]) => parts.find(entry => entry.model.walls.length === 2)!;
      // With two parts a picked face says which it is on.
      expect(() => FlatPatterns.of(scene, [{ face: 0 }])).toThrow(/^This model has 2 sheet metal parts; say which the face is on \(part\): /);
      const requests = [
        pick(trayOf(plain), trayOf(plain).model.walls[0].facesB[0]),
        { part: lOf(plain).label, face: viewerFaceIndex(lOf(plain).solid, lOf(plain).model.walls[1].facesA[0]) },
      ];
      const one = FlatPatterns.of(scene, [requests[0]]);
      expect(trayOf(one).pattern!.side).toBe('b');
      expect([lOf(one).explicit, lOf(one).pattern!.fixedWall, lOf(one).pattern!.side]).toEqual([false, 0, 'a']);
      expect(lOf(one).pattern!.size.width).toBeCloseTo(40 - (R + T) + allowance(90) + 10 - (R + T), 9);
      const both = FlatPatterns.of(scene, requests);
      expect(trayOf(both).fixed).toEqual({ wall: 0, side: 'b' });
      expect(lOf(both).fixed).toEqual({ wall: 1, side: 'a' });
      // Named by their statements, each choice finds its own part.
      const named = FlatPatterns.of(scene, [lOf(both).fixedRef!, trayOf(both).fixedRef!]);
      expect(trayOf(named).fixed).toEqual({ wall: 0, side: 'b' });
      expect(lOf(named).fixed).toEqual({ wall: 1, side: 'a' });
      expect(lOf(named).fixedRef).toEqual({ statement: at(7, 1), wall: 0, side: 'a' });
    });

    it("parts of part() files carry their part's name", () => {
      part("Tray", () => { tray(); });
      const scene = render();
      const [entry] = FlatPatterns.of(scene);
      expect(entry.partName).toBe("Tray");
      expect(entry.label).toBe("Tray");
      expect(FlatPatternViews.of(scene, 'mm')[0].label).toBe("Tray");
      expect(FlatPatterns.of(scene, [{ part: 'tray', face: viewerFaceIndex(entry.solid, entry.model.walls[0].facesB[0]) }])[0].fixed)
        .toEqual({ wall: 0, side: 'b' });
    });
  });

  describe("the bend table and the view", () => {
    it("the tray: four 90° Up bends, R 2, K 0.45, the allowance by BendMath, lengths 44 / 84 / 44 / 84; the size, the area, and the faces of each wall and bend", () => {
      tray();
      const scene = render();
      const [view] = FlatPatternViews.of(scene, 'mm');
      expect(view.error).toBeNull();
      expect(view.thickness).toBe(2);
      expect(view.unit).toBe('mm');
      expect(view.bends.map(bend => [bend.number, bend.angle, bend.direction, bend.radius, bend.kFactor, bend.length])).toEqual([
        [1, 90, 'up', 2, 0.45, 44], [2, 90, 'up', 2, 0.45, 84], [3, 90, 'up', 2, 0.45, 44], [4, 90, 'up', 2, 0.45, 84],
      ]);
      for (const bend of view.bends) {
        expect(bend.allowance).toBeCloseTo(allowance(90), 4);
        expect(bend.lines).toHaveLength(1);
        expect(bend.extents).toHaveLength(2);
        expect(bend.faces).toHaveLength(2);
        expect(bend.loops).toHaveLength(1);
      }
      const width = 100 - 2 * (R + T) + 2 * (allowance(90) + 16);
      const height = 60 - 2 * (R + T) + 2 * (allowance(90) + 16);
      expect(view.size!.width).toBeCloseTo(width, 4);
      expect(view.size!.height).toBeCloseTo(height, 4);
      // The plate 92 × 52 less four 4 × 4 reliefs, the strips, and the walls as long as their inside skin
      // (the edge less t and the mitre's gap, 0.05·√2, at each end): the blank a square cut makes.
      const wallsArea = 2 * 16 * (60 - 2 * (T + 0.05 * Math.SQRT2)) + 2 * 16 * (100 - 2 * (T + 0.05 * Math.SQRT2));
      expect(view.area).toBeCloseTo(92 * 52 - 4 * 16 + 2 * (44 + 84) * allowance(90) + wallsArea, 3);
      expect(view.area).toBeCloseTo(10741.108, 2);
      expect(view.walls.map(wall => [wall.id, wall.label, wall.faces.length])).toEqual([
        [0, 'Tab 1', 2], [1, 'Flange 1', 2], [2, 'Flange 1', 2], [3, 'Flange 1', 2], [4, 'Flange 1', 2],
      ]);
      // The outline: one loop, from the origin (its lower-left corner) to the size.
      expect(view.loops).toHaveLength(1);
      const xs = view.loops[0].map(p => p[0]);
      const ys = view.loops[0].map(p => p[1]);
      expect(Math.min(...xs)).toBeCloseTo(0, 4);
      expect(Math.min(...ys)).toBeCloseTo(0, 4);
      expect(Math.max(...xs)).toBeCloseTo(width, 3);
      expect(Math.max(...ys)).toBeCloseTo(height, 3);
      // Seen from above: the tab's +X side (wall 3, x = 100) is on the right of the flat.
      const centreX = (loops: number[][][]) => {
        const all = loops.flat();
        return all.reduce((sum, p) => sum + p[0], 0) / all.length;
      };
      expect(centreX(view.walls[3].loops)).toBeGreaterThan(centreX(view.walls[1].loops));
    });

    describe("the same blank whichever face lies on the bench", () => {
      /** The view with the other face of the fixed wall on the bench. */
      const turnedOver = (scene: Scene) => {
        const [entry] = FlatPatterns.of(scene);
        return FlatPatternViews.of(scene, 'mm', [pick(entry, entry.model.walls[0].facesB[0])])[0];
      };

      it("the mitred tray: 10 741.11 mm² from either side, where the outside skin alone gave 10 997.11 and the inside one 10 741.11", () => {
        tray();
        const scene = render();
        const [view] = FlatPatternViews.of(scene, 'mm');
        const other = turnedOver(scene);
        expect(other.fixed.explicit).toBe(true);
        expect(view.area).toBeCloseTo(10741.108, 2);
        expectTurnedOver(view, other, 'symmetric');
      });

      it("a tray with a hem and a hole: 11 036.01 mm² from either side, the hem's bend the other way from the walls'", () => {
        const { base, flanges } = tray();
        hem(6, flanges.endEdges(7));
        cutout(sketch(base.endFaces(), () => { circle([50, 30], 16); }));
        const scene = render();
        expect(errorsOf(scene)).toEqual([]);
        const [view] = FlatPatternViews.of(scene, 'mm');
        // The tray's 10 741.108 less the hole (Ø 16); the hemmed wall is 16 − (t + 0.05) = 13.95 high, as long as
        // its inside skin (95.859); the hem's bend (inside radius 0.05) and its flat (6 − 2.05) run the wall's
        // outside length, 100 − 2 × 0.05·√2.
        const inside = 100 - 2 * (T + 0.05 * Math.SQRT2);
        const outside = 100 - 2 * 0.05 * Math.SQRT2;
        const expected = 10741.108224 - Math.PI * 64
          - 16 * inside + 13.95 * inside
          + BendMath.allowance(180, 0.05, K, T) * outside + 3.95 * outside;
        expect(view.area).toBeCloseTo(expected, 2);
        expect(view.area).toBeCloseTo(11036.007, 2);
        expect(view.size).toEqual({ width: expect.closeTo(133.1106, 3), height: expect.closeTo(97.9951, 3) });
        expect(view.bends.map(bend => bend.direction)).toEqual(['up', 'up', 'up', 'up', 'down']);
        expect(view.loops).toHaveLength(2);
        // The hem is on one long wall: the outline is its own mirror image across the short way only.
        expectTurnedOver(view, turnedOver(scene), 'symmetric');
      });

      it("flanges of two heights on two edges that meet: the outline is its mirror image turned over, not itself", () => {
        sheetMetal(2);
        const base = tab(sketch("xy", () => { testRect(100, 60); })) as Chain;
        flange(20, base.endEdges(0));
        flange(35, base.endEdges(1));
        const scene = render();
        expect(errorsOf(scene)).toEqual([]);
        const [view] = FlatPatternViews.of(scene, 'mm');
        expectTurnedOver(view, turnedOver(scene), 'handed');
      });

      it("a wall with a countersunk hole: the bore's Ø 6 from either side, not the countersink's Ø 8", () => {
        sheetMetal(2);
        const base = tab(sketch("xy", () => { testRect(100, 60); })) as Chain;
        flange(30, base.endEdges(0));
        hole(6, base.endFaces().center()).countersink(8, 90);
        const scene = render();
        expect(errorsOf(scene)).toEqual([]);
        const [view] = FlatPatternViews.of(scene, 'mm');
        const other = turnedOver(scene);
        for (const flat of [view, other]) {
          expect(flat.area).toBeCloseTo((96 + allowance(90) + 26) * 60 - Math.PI * 9, 3);
          expect(flat.loops).toHaveLength(2);
          const holeLoop = flat.loops[1];
          const xs = holeLoop.map(p => p[0]);
          expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(6, 3);
        }
        expectTurnedOver(view, other, 'symmetric');
      });

      it("a part with no bevel gives the numbers it gave: the L 50 / 30 is 76.555 × 40, 3 062.21 mm²", () => {
        sheetMetal(2);
        const base = tab(sketch("xy", () => { testRect(50, 40); })) as Chain;
        flange(30, base.endEdges(0));
        const scene = render();
        const [view] = FlatPatternViews.of(scene, 'mm');
        expect(view.size).toEqual({ width: 76.5553, height: 40 });
        expect(view.area).toBe(3062.2124);
        const other = turnedOver(scene);
        expect(other.size).toEqual(view.size);
        expect(other.area).toBe(view.area);
        expectTurnedOver(view, other, 'symmetric');
      });
    });

    it("a flange with .kFactor(): the override reaches the table and the allowance", () => {
      sheetMetal(2);
      const base = tab(sketch("xy", () => { testRect(50, 40); }));
      flange(30, base.endEdges(0)).kFactor(0.3);
      const [view] = FlatPatternViews.of(render(), 'mm');
      expect(view.bends).toHaveLength(1);
      expect(view.bends[0].kFactor).toBe(0.3);
      expect(view.bends[0].allowance).toBeCloseTo(allowance(90, R, 0.3), 4);
      expect(view.size!.width).toBeCloseTo(50 - (R + T) + allowance(90, R, 0.3) + 30 - (R + T), 4);
    });

    it("a part that cannot be unfolded carries its error and the faces to show", () => {
      sheetMetal(2);
      const base = tab(sketch("xy", () => { testRect(50, 40); }));
      flange(30, base.endEdges(0));
      extrude(10, sketch("xy", () => { testRect(10, 10, { at: [10, 10] }); }));
      const [view] = FlatPatternViews.of(render(), 'mm');
      expect(view.error).toMatchObject({ reason: 'foreign' });
      expect(view.error!.message).toMatch(/Extrude 1 added material that is not sheet metal/);
      expect(view.error!.faces.length).toBeGreaterThan(0);
      expect(view.bends).toEqual([]);
      expect(view.size).toBeNull();
      // The pane still names the wall that would stay fixed: the first one, by default.
      expect(view.fixed).toMatchObject({ wall: 0, label: 'Tab 1', explicit: false });
    });

    it("a part that is one rolled cone is fixed on the lofted flange that made it, with no bend line to list", () => {
      sheetMetal(T);
      const a = sketch("xy", () => { circle([0, 0], 100); });
      const b = sketch(plane("xy", { offset: 80 }), () => { circle([0, 0], 60); });
      (loftedFlange(a as Chain, b as Chain) as Chain).rolled();
      const [view] = FlatPatternViews.of(render(), 'mm');
      expect(view.error).toBeNull();
      // No wall: the flat unrolls from the cone; the cone has no bend line, so no row.
      expect(view.fixed).toMatchObject({ wall: null, label: 'Lofted Flange 1', explicit: false });
      expect(view.walls).toEqual([]);
      expect(view.bends).toEqual([]);
    });
  });
});
