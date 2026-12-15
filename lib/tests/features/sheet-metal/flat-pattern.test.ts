import { describe, it, expect, afterAll } from "vitest";
import { setupOC, render } from "../../setup.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import flatPattern from "../../../core/sheet-metal/flat-pattern.js";
import loftedFlange from "../../../core/sheet-metal/lofted-flange.js";
import part from "../../../core/part.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import plane from "../../../core/plane.js";
import { circle } from "../../../core/2d/index.js";
import type { SceneObject } from "../../../common/scene-object.js";
import type { Scene } from "../../../rendering/scene.js";
import { SceneTypes } from "../../../common/scene-types.js";
import { BendMath } from "../../../oc/sheet-metal/bend-math.js";
import { FlatPattern } from "../../../oc/sheet-metal/flat-pattern.js";
import { FlatPatternSettings } from "../../../features/sheet-metal/flat-pattern.js";
import { FlatPatterns } from "../../../features/sheet-metal/flat-pattern-service.js";
import { FlatPatternViews } from "../../../features/sheet-metal/flat-pattern-view.js";
import { testRect } from "../../helpers/profiles.js";

type Chain = any;
const object = (value: unknown) => value as SceneObject;

const T = 2;
const R = 2;
const K = 0.45;
const allowance = (angle: number, radius = R, kFactor = K) => BendMath.allowance(angle, radius, kFactor, T);

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

/** The tray of the docs: a tab 100 × 60, a flange 20 high round its whole outline. */
function tray(): { base: Chain; flanges: Chain } {
  sheetMetal(2);
  const base = tab(sketch("xy", () => { testRect(100, 60); }));
  const flanges = flange(20, base.endEdges());
  return { base, flanges };
}

describe("flatPattern()", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

  it("is a scene type, builds nothing, and reads as Flat Pattern", () => {
    tray();
    const settings = flatPattern();
    const scene = render();
    expect(errorsOf(scene)).toEqual([]);
    expect(SceneTypes.ENGINE.has('flat-pattern')).toBe(true);
    expect(object(settings).getType()).toBe('flat-pattern');
    expect(object(settings).getDisplayType()).toBe('Flat Pattern');
    expect(object(settings).getShapes()).toEqual([]);
    expect((settings as unknown as FlatPatternSettings).getChoice()).toBeNull();
  });

  describe("the fixed wall", () => {
    it("by default: the part's first wall, side A — the tray's four flanges rise toward the viewer, Up", () => {
      tray();
      const scene = render();
      const [entry] = FlatPatterns.of(scene);
      expect(entry.settings).toBeNull();
      expect(entry.fixedFace).toBeNull();
      expect(entry.pattern!.fixedWall).toBe(0);
      expect(entry.pattern!.side).toBe('a');
      const [view] = FlatPatternViews.of(scene, 'mm');
      expect(view.fixed).toEqual({ wall: 0, label: 'Tab 1', explicit: false, statement: null });
      expect(view.bends.map(bend => bend.direction)).toEqual(['up', 'up', 'up', 'up']);
    });

    it("flatPattern(face): the wall the face is on stays fixed, that face on the bench; the tab's top face down turns every bend Down", () => {
      const { base } = tray();
      const settings = flatPattern(base.endFaces());
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const [entry] = FlatPatterns.of(scene);
      expect(entry.settings).toBe(object(settings));
      expect(entry.fixedFace).not.toBeNull();
      expect(entry.pattern!.fixedWall).toBe(0);
      expect(entry.pattern!.side).toBe('b');
      const [view] = FlatPatternViews.of(scene, 'mm');
      expect(view.fixed.explicit).toBe(true);
      expect(view.bends.map(bend => bend.direction)).toEqual(['down', 'down', 'down', 'down']);
    });

    it("a side wall fixed: the same outline turned, that wall the fixed one", () => {
      const { flanges } = tray();
      flatPattern(flanges.endFaces(1));
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const [entry] = FlatPatterns.of(scene);
      const defaultArea = FlatPatternViews.ofPart({ ...entry, pattern: FlatPattern.of(entry.model, { scene }), settings: null, fixedFace: null },
        'mm', () => '').area!;
      expect(entry.pattern!.fixedWall).not.toBe(0);
      const [view] = FlatPatternViews.of(scene, 'mm');
      expect(view.area).toBeCloseTo(defaultArea, 6);
      expect(view.fixed.label).toBe('Flange 1');
      expect([view.size!.width, view.size!.height].sort((a, b) => a - b)).toEqual(
        [93.1106, 133.1106].map(value => expect.closeTo(value, 3) as unknown as number),
      );
    });

    it("follows the face through a feature written after the statement: a hole added later keeps the same fixed wall", () => {
      const { base } = tray();
      flatPattern(base.endFaces());
      sketch("xy", () => { circle([50, 30], 10); });
      extrude(20).symmetric().remove();
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const [entry] = FlatPatterns.of(scene);
      expect(entry.error).toBeNull();
      expect(entry.settings).not.toBeNull();
      expect(entry.pattern!.fixedWall).toBe(0);
      expect(entry.pattern!.side).toBe('b');
      expect(entry.pattern!.faces[0].getHoleWires()).toHaveLength(1);
    });

    it("refuses a bend's face, a narrow face and a face of a part that is not sheet metal", () => {
      const { flanges } = tray();
      const onBend = flatPattern(flanges.bendFaces(0));
      const onRim = flatPattern(flanges.sideFaces(0));
      const box = extrude(10, sketch("xy", () => { testRect(10, 10, { at: [200, 0] }); })).new();
      const onBox = flatPattern(box.endFaces());
      render();
      expect(object(onBend).getError()).toContain("flatPattern: This face is a bend, not a flat wall.");
      expect(object(onRim).getError()).toContain("flatPattern: This face is on the thickness of the sheet, not on a wall.");
      expect(object(onBox).getError()).toMatch(/^flatPattern: /);
    });

    it("refuses two faces and something that is not a scene object", () => {
      const { base } = tray();
      const two = flatPattern(base.sideFaces());
      render();
      expect(object(two).getError()).toContain("flatPattern() takes one face: the face of a wall that lies on the bench.");
      expect(() => (flatPattern as any)(3)).toThrow(/flatPattern\(\) takes the face that lies on the bench/);
    });

    it(".part(body) names the part for flatPattern() with no face, and checks a face is on it", () => {
      const { base } = tray();
      const named = flatPattern().part(base);
      const other = tab(sketch("xy", () => { testRect(30, 30, { at: [200, 0] }); })).new();
      const wrong = flatPattern(base.endFaces()).part(other);
      const scene = render();
      const choice = (named as unknown as FlatPatternSettings).getChoice();
      expect(choice?.face).toBeNull();
      expect(choice?.solid).toBeDefined();
      expect(object(wrong).getError()).toContain("flatPattern(): the face is not on the body .part() names.");
      const parts = FlatPatterns.of(scene);
      expect(parts).toHaveLength(2);
      expect(parts.find(entry => entry.settings === object(named))?.pattern?.fixedWall).toBe(0);
    });
  });

  describe("several parts", () => {
    it("each sheet metal part is unfolded on its own, a statement applies to its part only, and a part that is not sheet metal is left out", () => {
      const { base } = tray();
      const second = tab(sketch("xy", () => { testRect(40, 30, { at: [200, 0] }); })).new();
      flange(10, second.endEdges(0));
      flatPattern(base.endFaces());
      extrude(10, sketch("xy", () => { testRect(10, 10, { at: [400, 0] }); })).new();
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const parts = FlatPatterns.of(scene);
      expect(parts).toHaveLength(2);
      const trayPart = parts.find(entry => entry.model.walls.length === 5)!;
      const lPart = parts.find(entry => entry.model.walls.length === 2)!;
      expect(trayPart.settings).not.toBeNull();
      expect(trayPart.pattern!.side).toBe('b');
      expect(lPart.settings).toBeNull();
      expect(lPart.pattern!.side).toBe('a');
      expect(lPart.pattern!.size.width).toBeCloseTo(40 - (R + T) + allowance(90) + 10 - (R + T), 9);
    });

    it("parts of part() files carry their part's name", () => {
      part("Tray", () => { tray(); });
      const scene = render();
      const [entry] = FlatPatterns.of(scene);
      expect(entry.partName).toBe("Tray");
      expect(FlatPatternViews.of(scene, 'mm')[0].label).toBe("Tray");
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
      expect(view.area).toBeCloseTo(10997.108, 2);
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
