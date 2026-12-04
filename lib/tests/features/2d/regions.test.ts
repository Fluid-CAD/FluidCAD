import { describe, it, expect } from "vitest";
import { setupOC, render } from "../../setup.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import { circle, ellipse, line, spline, text, region, far, crossing } from "../../../core/2d/index.js";
import { rect } from "../../../core/shapes/index.js";
import { Sketch } from "../../../features/2d/sketch.js";
import { Extrude } from "../../../features/extrude.js";
import { ShapeOps } from "../../../oc/shape-ops.js";
import { testRect } from "../../helpers/profiles.js";
import { runFluid } from "../../helpers/run-fluid.js";
import { getSceneManager } from "../../../scene-manager.js";
import { matchItems } from "../../../features/2d/regions/region-match.js";
import { StatementLabels } from "../../../features/2d/regions/statement-label.js";
import { crossingRefOf, itemRefOf, writableBoundary, writableItems } from "../../../features/2d/regions/region-wire.js";
import { regionItemOf } from "../../../features/2d/regions/region-ref.js";
import type { SketchRegion } from "../../../features/2d/regions/region-builder.js";
import type { ISceneObject } from "../../../core/interfaces.js";

// Region declarations: `region('name', ...entities)` inside the sketch
// callback names a region by the statements on its outer loop, passed by
// value; `far(entity)` puts the region on the entity's far side. A consumer
// selects it with `.region('name')`. Nothing here depends on variable names
// or coordinates, so a dimension edit never moves a region away from its
// declaration, and the kernel never reads the callback's source text.
//
// Where entities and sides leave several regions reading the same,
// `crossing(a, b, n)` names one corner of the region — the n-th point where
// `a` meets `b`, counted along `a` — and `s.edge(i)` names one edge of a
// statement whose edges have no accessor of their own (a copy, a text).

const keysOf = (regions: SketchRegion[]) => regions.map(r => r.key);

/** Where a region sits along x, read off the corners of its outer loop. */
const spanOf = (region: SketchRegion) => {
  const xs = region.corners.map(corner => region.meetings.pointOf(corner)!.x);
  return { from: Math.min(...xs), to: Math.max(...xs) };
};

const selectedOf = (e: Extrude) => (e.serialize() as any).regions.filter((r: any) => r.selected);

/**
 * A spline weaving six times across a line: three bumps above the line
 * (each `line far(spline)`) and two below (each `far(line) spline`) — cells
 * that entities, sides and loop order cannot tell apart. Along the line the
 * two curves meet at x = ∓86.0, ∓48.9 and ∓15.7. `declarations` are the
 * sketch's `region()` rows, `l1` and `sp1` the names they use; `extrude`
 * consumes the region named `bump`.
 */
const wavy = (declarations: string, options: { line?: string; extra?: string } = {}) => runFluid<{ s: Sketch; e: Extrude }>(`
  const s = sketch("xy", () => {
    const l1 = ${options.line ?? "line([-100, 0], [100, 0])"};
    const sp1 = spline([-90, -20], [-60, 20], [-30, -20], [0, 20], [30, -20], [60, 20], [90, -20]);
    ${options.extra ?? ""}
    ${declarations}
  });
  const e = extrude(10, s).region('bump');
  return { s, e };
`);

describe("region declarations", () => {
  setupOC();

  describe("the arrangement", () => {
    it("describes a rectangle by its four lines, all on their left (counter-clockwise)", () => {
      const s = sketch("xy", () => {
        testRect(100, 50);
      }) as unknown as Sketch;
      render();

      expect(keysOf(s.buildRegions())).toEqual(["line#1 line#2 line#3 line#4"]);
    });

    it("describes a region by its outer loop only — a hole inside it is a region of its own", () => {
      const s = sketch("xy", () => {
        circle([0, 0], 60);
        circle([0, 0], 30);
      }) as unknown as Sketch;
      render();

      // The ring's outer loop is circle 1; circle 2 is its hole and bounds
      // the disc. The ring sorts first: it lies on the older statement.
      expect(keysOf(s.buildRegions())).toEqual(["circle#1", "circle#2"]);
    });

    it("tells the lens and both crescents of two overlapping circles apart by side", () => {
      const s = sketch("xy", () => {
        circle([-20, 0], 80);
        circle([20, 0], 80);
      }) as unknown as Sketch;
      render();

      expect(keysOf(s.buildRegions()).sort()).toEqual([
        "circle#1 circle#2",
        "circle#1 far(circle#2)",
        "far(circle#1) circle#2",
      ].sort());
    });

    it("describes the halves of a rectangle a line splits by the line's side", () => {
      const s = sketch("xy", () => {
        testRect(100, 50);
        line([50, -10], [50, 60]);
      }) as unknown as Sketch;
      render();

      // The vertical line runs +y: the left half lies on its left, the right
      // half on its right.
      expect(keysOf(s.buildRegions())).toEqual([
        "line#1 line#2 line#3 far(line#5)",
        "line#1 line#5 line#3 line#4",
      ]);
    });

    it("describes a rect() macro's edges by their slots", () => {
      const s = sketch("xy", () => {
        rect([0, 0], 40, 25);
      }) as unknown as Sketch;
      render();

      expect(keysOf(s.buildRegions())).toEqual(["rect#1.bottom rect#1.right rect#1.top rect#1.left"]);
    });
  });

  describe("declaring", () => {
    it("registers the declaration with the sketch, by the entities it was given", () => {
      let outer!: ISceneObject;
      let inner!: ISceneObject;
      const s = sketch("xy", () => {
        outer = circle([0, 0], 60);
        inner = circle([0, 0], 30);
        region("ring", outer);
        region("disc", inner);
      }) as unknown as Sketch;
      render();

      const declared = s.declaredRegions();
      expect([...declared.keys()]).toEqual(["ring", "disc"]);
      expect(declared.get("ring")!.items).toEqual([{ owner: outer, path: [], right: false }]);
      expect(declared.get("ring")!.getError()).toBeNull();
    });

    it("reads far(), macro edges and sub-edges", () => {
      let c!: ISceneObject;
      let r!: ReturnType<typeof rect>;
      sketch("xy", () => {
        c = circle([0, 0], 60);
        r = rect([0, 0], 40, 25);
      });
      expect(regionItemOf(far(c as never) as never)).toEqual({ owner: c, path: [], right: true });
      expect(regionItemOf(r.top() as never)).toEqual({ owner: r, path: ["top"], right: false });
      expect(regionItemOf(far(r.left() as never) as never)).toEqual({ owner: r, path: ["left"], right: true });
      expect(() => regionItemOf("c1" as never)).toThrow(/takes sketch entities/);
    });

    it("reads s.edge(i) as the i-th edge of the statement, and s.edge(role) as the edge wearing the role", () => {
      let c!: ISceneObject;
      let r!: ReturnType<typeof rect>;
      sketch("xy", () => {
        c = circle([0, 0], 60);
        r = rect([0, 0], 40, 25);
      });
      // 0-based like every `edge(i)`; the arrangement numbers edges from 1.
      expect(regionItemOf((r as any).edge(0))).toEqual({ owner: r, path: ["e1"], right: false });
      expect(regionItemOf(far((r as any).edge(2)) as never)).toEqual({ owner: r, path: ["e3"], right: true });
      expect(regionItemOf((r as any).edge("top"))).toEqual({ owner: r, path: ["top"], right: false });
      expect(regionItemOf((c as any).edge(0))).toEqual({ owner: c, path: ["e1"], right: false });
    });

    it("reads crossing(a, b, n) apart from the boundary", () => {
      let l!: ISceneObject;
      let sp!: ISceneObject;
      let r!: ReturnType<typeof rect>;
      const s = sketch("xy", () => {
        l = line([-100, 0], [100, 0]);
        sp = spline([-90, -20], [-60, 20], [-30, -20], [0, 20], [30, -20], [60, 20], [90, -20]);
        r = rect([0, 0], 40, 25);
        region("bump", l, far(sp), crossing(l, sp, 5));
        region("corner", r, crossing(r.top(), (r as any).edge(1), 1));
        region("plain", r);
      }) as unknown as Sketch;
      render();

      const declared = s.declaredRegions();
      expect(declared.get("bump")!.getError()).toBeNull();
      expect(declared.get("bump")!.items).toEqual([
        { owner: l, path: [], right: false },
        { owner: sp, path: [], right: true },
      ]);
      expect(declared.get("bump")!.crossing).toEqual({ a: { owner: l, path: [] }, b: { owner: sp, path: [] }, n: 5 });
      expect(declared.get("corner")!.crossing).toEqual({ a: { owner: r, path: ["top"] }, b: { owner: r, path: ["e2"] }, n: 1 });
      expect(declared.get("plain")!.crossing).toBeNull();
      // The corner's entities are dependencies like the boundary's.
      expect(declared.get("bump")!.getDependencies()).toEqual([l, sp]);
    });

    it("stashes a bad crossing() as the statement's own error", () => {
      let stray!: ISceneObject;
      sketch("xy", () => {
        stray = circle([100, 0], 10);
      });
      const s = sketch("xy", () => {
        const l = line([-100, 0], [100, 0]);
        const c = circle([0, 0], 60);
        region("two", l, crossing(l, c, 1), crossing(l, c, 2));
        region("zero", l, crossing(l, c, 0));
        region("fraction", l, crossing(l, c, 1.5));
        region("text", l, crossing(l, c, "2" as never));
        region("side", l, crossing(far(l) as never, c, 1));
        region("thing", l, crossing(l, "c" as never, 1));
        region("stray", l, crossing(l, stray, 1));
        region("alone", crossing(l, c, 1));
        region("fine", l, c, crossing(l, c, 1));
      }) as unknown as Sketch;
      render();

      const errorOf = (name: string) => s.declaredRegions().get(name)!.getError();
      expect(errorOf("two")).toContain("names 2 crossings");
      expect(errorOf("zero")).toContain("positive whole number, got 0");
      expect(errorOf("fraction")).toContain("positive whole number, got 1.5");
      expect(errorOf("text")).toContain("positive whole number, got the string '2'");
      expect(errorOf("side")).toContain("not far()");
      expect(errorOf("thing")).toContain("takes two sketch entities or edges and a number");
      expect(errorOf("stray")).toContain("another sketch");
      expect(errorOf("alone")).toContain("names no entity");
      expect(errorOf("fine")).toBeNull();
    });

    it("stashes its problems as the statement's own error", () => {
      let stray!: ISceneObject;
      const other = sketch("xy", () => {
        stray = circle([100, 0], 10);
      }) as unknown as Sketch;
      const s = sketch("xy", () => {
        const c = circle([0, 0], 60);
        region("a", c);
        region("a", c);
        region("b");
        region("c", stray);
      }) as unknown as Sketch;
      const loose = region("outside", stray) as unknown as Sketch;
      render();

      const rows = s.getChildren().filter(child => child.getType() === 'region');
      expect(rows[0].getError()).toBeNull();
      expect(rows[1].getError()).toContain("declared twice");
      expect(rows[2].getError()).toContain("names no entity");
      expect(rows[3].getError()).toContain("another sketch");
      expect(loose.getError()).toContain("inside a sketch");
      expect(other.declaredRegions().size).toBe(0);
    });
  });

  describe("resolving", () => {
    const labelsOf = (s: Sketch) => StatementLabels.ofSketchChildren(s.getChildren());

    it("finds a region by its exact boundary, a bare statement covering every edge, and a subset that pins one region", () => {
      let a!: ISceneObject;
      let b!: ISceneObject;
      const s = sketch("xy", () => {
        a = circle([-20, 0], 80);
        b = circle([20, 0], 80);
      }) as unknown as Sketch;
      render();
      const cells = s.buildRegions();
      const labels = labelsOf(s);
      const item = (owner: ISceneObject, right = false) => ({ owner: owner as never, path: [], right });

      expect(matchItems([item(a), item(b)], cells, labels).region!.key).toBe("circle#1 circle#2");
      expect(matchItems([item(a), item(b, true)], cells, labels).region!.key).toBe("circle#1 far(circle#2)");
      // `a` alone lies on two cells (the lens and one crescent).
      const partial = matchItems([item(a)], cells, labels);
      expect(partial.region).toBeUndefined();
      expect(partial.problem).toContain("ambiguous");
      expect(partial.problem).toContain("far()");
    });

    it("covers every edge of a multi-edge statement with its bare reference", () => {
      let r!: ReturnType<typeof rect>;
      let l!: ISceneObject;
      const s = sketch("xy", () => {
        r = rect([0, 0], 100, 50);
        l = line([50, -10], [50, 60]);
      }) as unknown as Sketch;
      render();
      const cells = s.buildRegions();
      const labels = labelsOf(s);

      // The line runs +y, so the left half of the rectangle lies on its left.
      const left = matchItems([{ owner: r as never, path: [], right: false }, { owner: l as never, path: [], right: false }], cells, labels);
      expect(left.region!.key).toBe("rect#1.bottom line#1 rect#1.top rect#1.left");
      const right = matchItems([{ owner: r as never, path: [], right: false }, { owner: l as never, path: [], right: true }], cells, labels);
      expect(right.region!.key).toBe("rect#1.bottom rect#1.right rect#1.top far(line#1)");
    });

    it("keeps a region whose boundary only grew or shrank a little", () => {
      let b!: ISceneObject, r!: ISceneObject, t!: ISceneObject, l!: ISceneObject, v!: ISceneObject;
      const s = sketch("xy", () => {
        b = line([0, 0], [100, 0]);
        r = line([100, 0], [100, 50]);
        t = line([100, 50], [0, 50]);
        l = line([0, 50], [0, 0]);
        v = line([50, -10], [50, 90]);
        line([-10, 25], [40, 25]);
      }) as unknown as Sketch;
      render();
      const cells = s.buildRegions();
      const labels = labelsOf(s);
      const item = (owner: ISceneObject, right = false) => ({ owner: owner as never, path: [], right });

      // Two more lines cut the rectangle into three cells. The old right
      // half's boundary still finds it; the old whole rectangle's boundary
      // now covers two cells' worth of boundary equally and is refused.
      const rightHalf = matchItems([item(b), item(r), item(t), item(v, true)], cells, labels);
      expect(rightHalf.region!.key).toBe("line#1 line#2 line#3 far(line#5)");
      const whole = matchItems([item(b), item(r), item(t), item(l)], cells, labels);
      expect(whole.region).toBeUndefined();
      expect(whole.problem).toMatch(/equally well|ambiguous|not found/);
    });
  });

  describe("extrude().region()", () => {
    it("extrudes only the declared region, the hole inside it kept", () => {
      const s = sketch("xy", () => {
        const outer = circle([0, 0], 60);
        circle([0, 0], 30);
        region("ring", outer);
      });
      const e = extrude(20, s).region("ring") as Extrude;
      render();

      const solids = e.getShapes();
      expect(solids).toHaveLength(1);
      expect(e.getError()).toBeNull();
      // A ring: two caps plus the outer and inner cylinders.
      expect(solids[0].getSubShapes('face')).toHaveLength(4);
    });

    it("takes several regions, and far() picks the far side", () => {
      const s = sketch("xy", () => {
        const a = circle([-20, 0], 80);
        const b = circle([20, 0], 80);
        region("lens", a, b);
        region("leftCrescent", a, far(b));
      });
      const e = extrude(20, s).region("lens", "leftCrescent") as Extrude;
      render();

      // The lens and the left crescent share an arc, so the two regions fuse
      // into the whole of `a`: 80 wide, where the lens alone is narrower.
      expect(e.getError()).toBeNull();
      expect(e.getShapes()).toHaveLength(1);
      const both = ShapeOps.getBoundingBox(e.getShapes()[0]);
      expect(both.maxX - both.minX).toBeCloseTo(80, 0);
      expect(both.minX).toBeCloseTo(-60, 0);
    });

    it("reads the declarations of the sketch a primitive belongs to", () => {
      let c!: ISceneObject;
      sketch("xy", () => {
        circle([0, 0], 100);
        c = circle([0, 0], 60);
        region("disc", c);
      });
      const e = extrude(20, c as never).region("disc") as Extrude;
      render();

      expect(e.getError()).toBeNull();
      expect(e.getShapes()).toHaveLength(1);
      expect(ShapeOps.getBoundingBox(e.getShapes()[0]).maxX).toBeCloseTo(30, 0);
    });

    it("builds nothing but lists every region when called without names", () => {
      const s = sketch("xy", () => {
        const a = circle([0, 0], 60);
        circle([100, 0], 60);
        region("left", a);
      });
      const e = extrude(20, s).region() as Extrude;
      render();

      expect(e.getShapes()).toHaveLength(0);
      const all = e.getAddedShapes();
      expect(all.filter(sh => sh.metaType === 'pick-region')).toHaveLength(2);
      expect(all.filter(sh => sh.metaType === 'pick-region-selected')).toHaveLength(0);
      const serialized = e.serialize() as any;
      expect(serialized.regionPicking).toBe(true);
      expect(serialized.regions).toEqual([
        { key: 'circle#1', index: 0, name: 'left', selected: false },
        { key: 'circle#2', index: 1, name: null, selected: false },
      ]);
    });

    it("reports an undeclared or ambiguous region on the feature and still builds the rest", () => {
      const s = sketch("xy", () => {
        const a = circle([-20, 0], 80);
        const b = circle([20, 0], 80);
        region("lens", a, b);
        region("some", a);
      });
      const e = extrude(20, s).region("lens", "gone", "some") as Extrude;
      render();

      expect(e.getShapes()).toHaveLength(1);
      expect(e.getError()).toContain("'gone' is not declared");
      expect(e.getError()).toContain("declared: 'lens', 'some'");
      expect(e.getError()).toContain("'some' is ambiguous");
    });

    it("tells two regions the same circles bound on the same sides apart by the order of the loop", () => {
      // c2 and c3 overlap inside c1 and both reach past it, so what is left
      // of c1 outside them is two slivers: each bounded by c1 on the near
      // side and by c2 and c3 on the far side. Only the order the loop
      // meets them in differs, and that is the order the picker writes.
      const s = sketch("xy", () => {
        const c1 = circle([0, 0], 292.37);
        const c2 = circle([-170, 110], 245.84);
        const c3 = circle([-30.57, -41.43], 238.08);
        region("one", c1, far(c2), far(c3));
        region("other", c1, far(c3), far(c2));
        // The same loop written from another entity.
        region("turned", far(c2), far(c3), c1);
      });
      const one = extrude(25, s).region("one") as Extrude;
      const other = extrude(25, s).region("other").new() as Extrude;
      const turned = extrude(25, s).region("turned").new() as Extrude;
      render();

      expect(one.getError()).toBeNull();
      expect(other.getError()).toBeNull();
      expect(turned.getError()).toBeNull();
      const selectedOf = (e: Extrude) => (e.serialize() as any).regions.filter((r: any) => r.selected);
      expect(selectedOf(one)).toHaveLength(1);
      expect(selectedOf(other)).toHaveLength(1);
      expect(selectedOf(one)[0].key).toBe("circle#1 far(circle#2) far(circle#3)");
      expect(selectedOf(other)[0].key).toBe("circle#1 far(circle#3) far(circle#2)");
      expect(selectedOf(turned)[0].index).toBe(selectedOf(one)[0].index);
      // Each sliver carries the name of the declaration that picks it, not
      // of the one that lists the same entities.
      const names = (one.serialize() as any).regions
        .filter((r: any) => /^circle#1 far\(circle#\d\) far\(circle#\d\)$/.test(r.key))
        .map((r: any) => [r.key, r.name]);
      expect(names).toEqual([
        ["circle#1 far(circle#2) far(circle#3)", "one"],
        ["circle#1 far(circle#3) far(circle#2)", "other"],
      ]);
    });

    it("names a declaration's own problem when a feature uses it", () => {
      const s = sketch("xy", () => {
        region("empty");
      });
      const e = extrude(20, s).region("empty") as Extrude;
      render();

      expect(e.getError()).toContain("region 'empty': region('empty') names no entity");
    });

    it("refuses on a face source", () => {
      sketch("xy", () => {
        testRect(20, 20);
      });
      const base = extrude(10) as Extrude;
      const e = extrude(5, base as never).region("top") as Extrude;
      render();
      expect(e.getError()).toContain("needs a sketch source");
    });

    it("keeps its region through a dimension change", () => {
      const build = (radius: number) => {
        const s = sketch("xy", () => {
          const a = circle([-20, 0], 80);
          const b = circle([20, 0], radius);
          region("lens", a, b);
        });
        const e = extrude(20, s).region("lens") as Extrude;
        render();
        return e;
      };
      const lens = build(80);
      const bbox = ShapeOps.getBoundingBox(lens.getShapes()[0]);
      expect(bbox.maxX - bbox.minX).toBeLessThan(80);
      expect(lens.getError()).toBeNull();
    });
  });

  describe("the wire form", () => {
    it("writes whole statements with their sides, addressed by source line", () => {
      const { s } = runFluid(`
        const s = sketch("xy", () => {
          const a = circle([-20, 0], 80);
          const b = circle([20, 0], 80);
        });
        return { s };
      `) as { s: Sketch };
      render();
      const line = s.getSourceLocation()!.line;
      const cells = s.buildRegions();
      const crescent = cells.find(c => c.key === "circle#1 far(circle#2)")!;

      const refs = writableItems(crescent, cells).map(item => itemRefOf(item, s));
      expect(refs).toEqual([
        { line: line + 1, callee: 'circle', far: false },
        { line: line + 2, callee: 'circle', far: true },
      ]);
    });

    it("collapses a macro's edges to the statement unless two regions would read the same", () => {
      const { s } = runFluid(`
        const s = sketch("xy", () => {
          const r = rect([0, 0], 100, 50);
          const l = line([50, -10], [50, 60]);
        });
        return { s };
      `) as { s: Sketch };
      render();
      const line = s.getSourceLocation()!.line;
      const cells = s.buildRegions();
      const right = cells.find(c => c.key.startsWith("rect#1.bottom rect#1.right"))!;

      expect(writableItems(right, cells).map(item => itemRefOf(item, s))).toEqual([
        { line: line + 1, callee: 'rect', far: false },
        { line: line + 2, callee: 'line', far: true },
      ]);
    });

    it("numbers the runs of a call site a loop executes", () => {
      const { s } = runFluid(`
        const s = sketch("xy", () => {
          for (let i = 0; i < 3; i++) {
            const c = circle([i * 30, 0], 10);
          }
        });
        return { s };
      `) as { s: Sketch };
      render();
      const line = s.getSourceLocation()!.line;
      const cells = s.buildRegions();

      expect(cells.map(cell => itemRefOf(cell.items[0], s))).toEqual([
        { line: line + 2, occurrence: 0, callee: 'circle', far: false },
        { line: line + 2, occurrence: 1, callee: 'circle', far: false },
        { line: line + 2, occurrence: 2, callee: 'circle', far: false },
      ]);
    });

    it("names a corner only for a region its entities, sides and order do not tell from another", () => {
      const { s } = runFluid(`
        const s = sketch("xy", () => {
          const l1 = line([-100, 0], [100, 0]);
          const sp1 = spline([-90, -20], [-60, 20], [-30, -20], [0, 20], [30, -20], [60, 20], [90, -20]);
        });
        return { s };
      `) as { s: Sketch };
      render();
      const line = s.getSourceLocation()!.line;
      const cells = s.buildRegions();
      const labels = StatementLabels.ofSketchChildren(s.getChildren());
      const l1 = { line: line + 1, callee: 'line' };
      const sp1 = { line: line + 2, callee: 'spline' };

      // The bump over the line that holds (60, 5): its first corner is the
      // fifth of the six meetings of the line with the spline.
      const bump = cells.find(c => c.key === "line#1 far(spline#1)" && spanOf(c).from > 40)!;
      expect(spanOf(bump).from).toBeCloseTo(48.9, 1);
      expect(spanOf(bump).to).toBeCloseTo(86.0, 1);
      const written = writableBoundary(bump, cells, labels);
      expect(written.items.map(item => itemRefOf(item, s))).toEqual([{ ...l1, far: false }, { ...sp1, far: true }]);
      expect(crossingRefOf(written.crossing!, s)).toEqual({ a: l1, b: sp1, n: 5 });

      // Every cell gets a corner, each a different one for its sides, and
      // what is written resolves back to the cell it was written for.
      const corners = cells.map(cell => {
        const boundary = writableBoundary(cell, cells, labels);
        expect(matchItems(boundary.items, cells, labels, undefined, boundary.crossing).region).toBe(cell);
        return `${cell.key} #${boundary.crossing!.n}`;
      });
      expect(corners.sort()).toEqual([
        "far(line#1) spline#1 #2", "far(line#1) spline#1 #4",
        "line#1 far(spline#1) #1", "line#1 far(spline#1) #3", "line#1 far(spline#1) #5",
      ]);
    });

    it("names no corner where sides or loop order already tell the regions apart", () => {
      const s = sketch("xy", () => {
        circle([0, 0], 292.37);
        circle([-170, 110], 245.84);
        circle([-30.57, -41.43], 238.08);
      }) as unknown as Sketch;
      render();
      const cells = s.buildRegions();
      const labels = StatementLabels.ofSketchChildren(s.getChildren());

      for (const cell of cells) {
        const boundary = writableBoundary(cell, cells, labels);
        expect(boundary.crossing).toBeNull();
        expect(matchItems(boundary.items, cells, labels).region).toBe(cell);
      }
    });

    it("counts along the ellipse, not the circle it crosses — a circle's count shifts when a crossing passes its start point", () => {
      // The ellipse reaches past the circle at both ends of its major axis:
      // two tips outside the circle, both `far(circle) ellipse`. Turned any
      // way, the tip at the ellipse's +major vertex keeps its corner number
      // when the meetings are counted along the ellipse.
      const turns = [0, 10, 40, 80, -10, -40, -80, 170];
      const sketches = turns.map(turn => {
        let c!: ISceneObject;
        let e!: ISceneObject;
        const s = sketch("xy", () => {
          c = circle([0, 0], 100);
          e = ellipse([0, 0], 80, 30, turn);
        }) as unknown as Sketch;
        return { s, c, e, turn };
      });
      render();

      const counts = sketches.map(({ s, c, e, turn }) => {
        const cells = s.buildRegions();
        const labels = StatementLabels.ofSketchChildren(s.getChildren());
        const vertex = { x: 80 * Math.cos(turn * Math.PI / 180), y: 80 * Math.sin(turn * Math.PI / 180) };
        const tip = cells.find(cell => cell.key === "far(circle#1) ellipse#1" && cell.corners.some(corner => {
          const point = cell.meetings.pointOf(corner)!;
          return Math.hypot(point.x - vertex.x, point.y - vertex.y) < 1e-3;
        }))!;
        expect(tip, `the tip at the +major vertex, ellipse turned ${turn}°`).toBeDefined();
        const boundary = writableBoundary(tip, cells, labels);
        expect(boundary.crossing!.a.owner).toBe(e);
        expect(matchItems(boundary.items, cells, labels, undefined, boundary.crossing).region).toBe(tip);
        // The same tip by the circle's count: its lowest corner along the circle.
        const alongCircle = tip.meetings.along({ owner: c as never, path: [] }, { owner: e as never, path: [] });
        const byCircle = Math.min(...tip.corners.map(corner => alongCircle.indexOf(corner) + 1).filter(n => n > 0));
        return { byEllipse: boundary.crossing!.n, byCircle };
      });
      expect(new Set(counts.map(count => count.byEllipse)).size).toBe(1);
      // What the picker avoids: the circle starts at a point fixed to the
      // sketch, and a turned ellipse carries a crossing past it.
      expect(new Set(counts.map(count => count.byCircle)).size).toBeGreaterThan(1);
    });

    it("writes one telling edge for a region only an edge of a multi-edge statement tells apart", () => {
      const { s } = runFluid(`
        const s = sketch("xy", () => {
          const c = circle([30, 0], 10);
          const cp = copy('circular', [0, 0], { count: 4, offset: 90 }, c);
        });
        return { s };
      `) as { s: Sketch };
      render();
      const line = s.getSourceLocation()!.line;
      const cells = s.buildRegions();
      const labels = StatementLabels.ofSketchChildren(s.getChildren());

      expect(keysOf(cells)).toEqual(["circle#1", "copy#1.e1", "copy#1.e2", "copy#1.e3"]);
      expect(cells.map(cell => writableBoundary(cell, cells, labels)).map(b => [b.items.map(item => itemRefOf(item, s)), b.crossing])).toEqual([
        [[{ line: line + 1, callee: 'circle', far: false }], null],
        [[{ line: line + 2, callee: 'copy', edge: 'e1', far: false }], null],
        [[{ line: line + 2, callee: 'copy', edge: 'e2', far: false }], null],
        [[{ line: line + 2, callee: 'copy', edge: 'e3', far: false }], null],
      ]);
    });

    it("writes one edge of a text outline, not the whole glyph", () => {
      let t!: ISceneObject;
      const s = sketch("xy", () => {
        t = text("oo").size(20);
      }) as unknown as Sketch;
      render();
      const cells = s.buildRegions();
      const labels = StatementLabels.ofSketchChildren(s.getChildren());

      // Two rings and the two counters inside them, all drawn by one statement.
      expect(cells).toHaveLength(4);
      for (const cell of cells) {
        const boundary = writableBoundary(cell, cells, labels);
        expect(boundary.crossing).toBeNull();
        expect(boundary.items).toHaveLength(1);
        expect(boundary.items[0].path).toHaveLength(1);
        // The edge it names is the one `t.edge(i)` names, with the side it wrote.
        const index = Number(boundary.items[0].path[0].slice(1)) - 1;
        const edge = (t as any).edge(index);
        const declared = regionItemOf(boundary.items[0].right ? far(edge) as never : edge);
        expect(matchItems([declared], cells, labels).region).toBe(cell);
      }
    });
  });

  describe("crossing()", () => {
    it("tells apart the cells a wavy spline cuts off a line, which read the same", () => {
      const { e } = wavy(`region('bump', l1, far(sp1));`);
      render();

      expect(e.getShapes()).toHaveLength(0);
      expect(e.getError()).toContain("'bump' is ambiguous");
      expect(e.getError()).toContain("crossing(a, b, n)");
    });

    it("resolves the cell that has the named meeting for a corner", () => {
      const bumps: [string, number, number][] = [
        [`region('bump', l1, far(sp1), crossing(l1, sp1, 1));`, -86.0, -48.9],
        [`region('bump', l1, far(sp1), crossing(l1, sp1, 3));`, -15.7, 15.7],
        [`region('bump', l1, far(sp1), crossing(l1, sp1, 5));`, 48.9, 86.0],
        // The same bump by its other corner.
        [`region('bump', l1, far(sp1), crossing(l1, sp1, 6));`, 48.9, 86.0],
        // A corner four cells share is one of two with the line on the far side.
        [`region('bump', far(l1), sp1, crossing(l1, sp1, 2));`, -48.9, -15.7],
        // Counted along the spline instead: it runs the same way here.
        [`region('bump', l1, far(sp1), crossing(sp1, l1, 5));`, 48.9, 86.0],
        // One entity and the corner: the subset rule, among the cells at the corner.
        [`region('bump', l1, crossing(l1, sp1, 2));`, -86.0, -48.9],
      ];
      for (const [declaration, from, to] of bumps) {
        getSceneManager().startScene();
        const { e } = wavy(declaration);
        render();

        expect(e.getError(), declaration).toBeNull();
        expect(e.getShapes(), declaration).toHaveLength(1);
        const box = ShapeOps.getBoundingBox(e.getShapes()[0]);
        expect(box.minX, declaration).toBeCloseTo(from, 0);
        expect(box.maxX, declaration).toBeCloseTo(to, 0);
      }
    });

    it("keeps its cell when an unrelated line is drawn through another, or the line it counts along grows", () => {
      const declaration = `region('bump', l1, far(sp1), crossing(l1, sp1, 5));`;
      const edits: { line?: string; extra?: string }[] = [
        // Through the middle bump: it meets both curves, and is neither.
        { extra: "line([-1, -30], [1, 30]);" },
        { line: "line([-100, 0], [500, 0])" },
        { line: "line([-400, 0], [100, 0])" },
      ];
      for (const edit of edits) {
        getSceneManager().startScene();
        const { e } = wavy(declaration, edit);
        render();

        expect(e.getError(), JSON.stringify(edit)).toBeNull();
        const box = ShapeOps.getBoundingBox(e.getShapes()[0]);
        expect(box.minX, JSON.stringify(edit)).toBeCloseTo(48.9, 0);
        expect(box.maxX, JSON.stringify(edit)).toBeCloseTo(86.0, 0);
      }
    });

    it("says so when the corner is gone", () => {
      const gone: [string, string][] = [
        [`region('bump', l1, far(sp1), crossing(l1, sp1, 9));`,
          "region 'bump': crossing(line#1, spline#1, 9) names meeting 9 of its entities, and line#1 and spline#1 meet only 6 times now — pick the region again"],
        [`const c = circle([0, 200], 10); region('bump', l1, far(sp1), crossing(l1, c, 1));`,
          "line#1 and circle#1 do not meet now — pick the region again"],
        // The first meeting bounds one cell, and not on these sides.
        [`region('bump', far(l1), sp1, crossing(l1, sp1, 1));`,
          "region 'bump' not found — none of its entities bound a region at crossing(line#1, spline#1, 1) now"],
      ];
      for (const [declaration, message] of gone) {
        getSceneManager().startScene();
        const { e } = wavy(declaration);
        render();

        expect(e.getShapes(), declaration).toHaveLength(0);
        expect(e.getError(), declaration).toContain(message);
      }
    });

    it("gives look-alike regions the name of the declaration that resolves to each, never one name to two", () => {
      const { e } = runFluid<{ e: Extrude }>(`
        const s = sketch("xy", () => {
          const l1 = line([-100, 0], [100, 0]);
          const sp1 = spline([-90, -20], [-60, 20], [-30, -20], [0, 20], [30, -20], [60, 20], [90, -20]);
          region('first', l1, far(sp1), crossing(l1, sp1, 1));
          region('last', l1, far(sp1), crossing(l1, sp1, 5));
          region('loose', l1, far(sp1));
        });
        const e = extrude(10, s).region('first', 'last');
        return { e };
      `);
      render();

      expect(e.getError()).toBeNull();
      expect(e.getShapes()).toHaveLength(2);
      const bumps = (e.serialize() as any).regions.filter((r: any) => r.key === "line#1 far(spline#1)");
      expect(bumps.map((r: any) => [r.name, r.selected])).toEqual([["first", true], ["last", true], [null, false]]);
    });

    it("counts through the edges of a multi-edge statement in build order", () => {
      // A rect's edges run bottom, right, top, left. The spline crosses the
      // top edge six times; along the whole rect those are meetings 1 to 6,
      // counted from the top edge's start at the right.
      const { e } = runFluid<{ e: Extrude }>(`
        const s = sketch("xy", () => {
          const r = rect([-100, -50], 200, 50);
          const sp1 = spline([-90, -20], [-60, 20], [-30, -20], [0, 20], [30, -20], [60, 20], [90, -20]);
          region('whole', r, sp1, crossing(r, sp1, 2));
          region('edge', r.top(), sp1, crossing(r.top(), sp1, 4));
        });
        const e = extrude(10, s).region('whole', 'edge');
        return { e };
      `);
      render();

      expect(e.getError()).toBeNull();
      expect(e.getShapes()).toHaveLength(2);
      const spans = e.getShapes().map(shape => ShapeOps.getBoundingBox(shape)).map(box => [box.minX, box.maxX]).sort((a, b) => a[0] - b[0]);
      expect(spans[0][0]).toBeCloseTo(-48.9, 0);
      expect(spans[0][1]).toBeCloseTo(-15.7, 0);
      expect(spans[1][0]).toBeCloseTo(15.7, 0);
      expect(spans[1][1]).toBeCloseTo(48.9, 0);
    });
  });

  describe("s.edge(i)", () => {
    it("names one instance of a copy", () => {
      const { e } = runFluid<{ e: Extrude }>(`
        const s = sketch("xy", () => {
          const c = circle([30, 0], 10);
          const cp = copy('circular', [0, 0], { count: 4, offset: 90 }, c);
          region('second', cp.edge(1));
        });
        const e = extrude(10, s).region('second');
        return { e };
      `);
      render();

      expect(e.getError()).toBeNull();
      expect(selectedOf(e).map((r: any) => [r.key, r.name])).toEqual([["copy#1.e2", "second"]]);
      // The second copy sits half a turn from the source.
      const box = ShapeOps.getBoundingBox(e.getShapes()[0]);
      expect(box.minX).toBeCloseTo(-35, 0);
      expect(box.maxX).toBeCloseTo(-25, 0);
    });

    it("says the whole copy is ambiguous, in the form a declaration takes", () => {
      const { e } = runFluid<{ e: Extrude }>(`
        const s = sketch("xy", () => {
          const c = circle([30, 0], 10);
          const cp = copy('circular', [0, 0], { count: 4, offset: 90 }, c);
          region('any', cp);
        });
        const e = extrude(10, s).region('any');
        return { e };
      `);
      render();

      expect(e.getError()).toContain("'any' is ambiguous");
      expect(e.getError()).toContain("[copy#1.e1], [copy#1.e2], [copy#1.e3]");
    });

    it("counts guide edges, like every edge(i)", () => {
      // The copy holds the guide circle's copy first: edge(0) is a guide and
      // bounds nothing, edge(1) is the real circle's copy.
      const { e } = runFluid<{ e: Extrude }>(`
        const s = sketch("xy", () => {
          const g = circle([30, 0], 10).guide();
          const c = circle([60, 0], 10);
          const cp = copy('linear', 'x', { count: 2, offset: 100 }, g, c);
          region('real', cp.edge(1));
        });
        const e = extrude(10, s).region('real');
        return { e };
      `);
      render();

      expect(e.getError()).toBeNull();
      expect(selectedOf(e).map((r: any) => r.key)).toEqual(["copy#1.e2"]);
      const box = ShapeOps.getBoundingBox(e.getShapes()[0]);
      expect(box.minX).toBeCloseTo(155, 0);
      expect(box.maxX).toBeCloseTo(165, 0);
    });

    it("names an edge of a macro by its position too, beside its slot", () => {
      // The rect's edges are built bottom, right, top, left.
      const { e, e2 } = runFluid<{ e: Extrude; e2: Extrude }>(`
        const s = sketch("xy", () => {
          const r = rect([0, 0], 100, 50);
          const l = line([50, -10], [50, 60]);
          region('rightHalf', r.edge(1));
          region('leftHalf', r.edge('left'));
        });
        const e = extrude(10, s).region('rightHalf');
        const e2 = extrude(10, s).region('leftHalf').new();
        return { e, e2 };
      `);
      render();

      expect(e.getError()).toBeNull();
      expect(selectedOf(e).map((r: any) => r.key)).toEqual(["rect#1.bottom rect#1.right rect#1.top far(line#1)"]);
      expect(e2.getError()).toBeNull();
      expect(selectedOf(e2).map((r: any) => r.key)).toEqual(["rect#1.bottom line#1 rect#1.top rect#1.left"]);
    });

    it("names the outlines of a text, which no other accessor reaches", () => {
      const { e, e2 } = runFluid<{ e: Extrude; e2: Extrude }>(`
        const s = sketch("xy", () => {
          const t = text("oo", { size: 20 });
          region('ring', far(t.edge(0)));
          region('all', t);
        });
        const e = extrude(10, s).region('ring');
        const e2 = extrude(10, s).region('all').new();
        return { e, e2 };
      `);
      render();

      // The first outline is the first glyph's outer contour, drawn
      // clockwise: the ring lies on its far side.
      expect(e.getError()).toBeNull();
      expect(selectedOf(e)).toHaveLength(1);
      expect(selectedOf(e)[0].key.startsWith("far(text#1.e1)")).toBe(true);
      expect(selectedOf(e)[0].name).toBe("ring");
      // The bare statement covers the two counters whole and is refused.
      expect(e2.getError()).toContain("'all' is ambiguous");
    });
  });
});
