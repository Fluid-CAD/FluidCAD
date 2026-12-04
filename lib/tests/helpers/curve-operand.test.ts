import { describe, it, expect } from "vitest";
import type { TopoDS_Edge } from "ocjs-fluidcad";
import { setupOC, render } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import select from "../../core/select.js";
import helix from "../../core/helix.js";
import { circle, ellipse, line } from "../../core/2d/index.js";
import { edge, face } from "../../filters/index.js";
import { SceneObject } from "../../common/scene-object.js";
import { BuildError } from "../../common/build-error.js";
import { Edge } from "../../common/edge.js";
import { Wire } from "../../common/wire.js";
import { Solid } from "../../common/solid.js";
import { CurveOperand } from "../../helpers/curve-operand.js";
import { CurveWalk } from "../../helpers/curve-walk.js";
import { EdgeOps } from "../../oc/edge-ops.js";
import { getOC } from "../../oc/init.js";
import { Point } from "../../math/point.js";
import { TestSheets } from "./sheets.js";
import { TestCurves } from "./curves.js";
import { testRect } from "./profiles.js";
import { useLoadedBodies, loadShapes } from "./loaded-bodies.js";

const asObject = (value: unknown) => value as SceneObject;

function refusal(run: () => unknown): BuildError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BuildError);
    return error as BuildError;
  }
  throw new Error("expected a BuildError");
}

const ends = (edge: Edge) => [edge.getFirstPoint(), edge.getLastPoint()].map(p => [p.x, p.y, p.z].map(v => +v.toFixed(6) + 0));

type Xy = [number, number];

/** A sketch on XY of the lines given, drawn in that order. */
const segs = (lines: [Xy, Xy][]) => asObject(sketch("xy", () => {
  lines.forEach(([from, to]) => line(from, to));
}));

const FORK_HINT = "Remove one of the curves that meet there, or use each branch on its own.";

/**
 * A curve whatever way it runs, and wherever chaining put its end
 * vertices (two ends that nearly meet share one between them): the points a
 * quarter and three quarters of the way along it, sorted, and its middle.
 */
function mark(edge: Edge): string {
  const adaptor = new (getOC().BRepAdaptor_Curve)(edge.getShape() as TopoDS_Edge);
  try {
    const first = adaptor.FirstParameter();
    const last = adaptor.LastParameter();
    const [quarter, middle, threeQuarters] = [0.25, 0.5, 0.75].map(share => {
      const value = adaptor.Value(first + (last - first) * share);
      const text = [value.X(), value.Y(), value.Z()].map(v => +v.toFixed(6) + 0).join(",");
      value.delete();
      return text;
    });
    return [...[quarter, threeQuarters].sort(), middle].join(" | ");
  } finally {
    adaptor.delete();
  }
}

/** How many edges each wire holds, read from its walk, with the wires freed. */
function walked(wires: Wire[]): number[] {
  try {
    return wires.map(wire => wire.getEdges().length);
  } finally {
    wires.forEach(wire => wire.dispose());
  }
}

/**
 * The rule of `CurveOperand.wires`: the argument is refused as a fork, or
 * every edge given is in exactly one of the wires handed back — the wires'
 * walks hold the same curves as the argument, each as often.
 */
function refusedOrWhole(source: SceneObject): "refused" | number[] {
  const given = CurveOperand.edges(source, "path").map(mark).sort();
  let wires: Wire[];
  try {
    wires = CurveOperand.wires(source, "path");
  } catch (error) {
    expect(error).toBeInstanceOf(BuildError);
    expect((error as BuildError).diagnostic).toMatch(/^path branches at \(.+\); a curve cannot fork\.$/);
    return "refused";
  }
  try {
    expect(wires.flatMap(wire => wire.getEdges().map(mark)).sort()).toEqual(given);
    return wires.map(wire => wire.getEdges().length);
  } finally {
    wires.forEach(wire => wire.dispose());
  }
}

describe("CurveOperand", () => {
  setupOC();
  useLoadedBodies();

  describe("what an argument stands for", () => {
    it("a sketch: its edges, construction geometry left out", () => {
      const s = asObject(sketch("xy", () => {
        testRect(20, 10);
        line([-30, 0], [30, 0]).guide();
      }));
      render();

      const edges = CurveOperand.edges(s, "path");
      expect(edges.length).toBe(4);
    });

    it("a sketch statement: that statement's edges", () => {
      let middle: SceneObject = null!;
      sketch("xy", () => {
        line([0, 0], [10, 0]);
        middle = asObject(line([10, 0], [10, 10]));
        line([10, 10], [0, 10]);
      });
      render();

      const edges = CurveOperand.edges(middle, "path");
      expect(edges.map(ends)).toEqual([[[10, 0, 0], [10, 10, 0]]]);
    });

    it("a curve object: the edges of its wires and edges", () => {
      const l = asObject(loadShapes([
        TestCurves.threeEdges(),
        EdgeOps.makeLineEdge(new Point(0, 0, 50), new Point(10, 0, 50)),
      ]));
      const coil = asObject(helix("z").radius(10).pitch(5).turns(2));
      render();

      expect(CurveOperand.edges(l, "path").length).toBe(4);
      expect(CurveOperand.edges(coil, "path").length).toBeGreaterThan(0);
    });

    it("a selection of edges: those edges", () => {
      sketch("xy", () => {
        testRect(20, 10);
      });
      extrude(5);
      const top = asObject(select(edge().onPlane("xy", 5)));
      render();

      expect(CurveOperand.edges(top, "path").length).toBe(4);
      const wire = CurveOperand.closedLoop(top, "path");
      try {
        expect(wire.getEdges().length).toBe(4);
      } finally {
        wire.dispose();
      }
    });

    it("a selection of faces is refused, with a pointer to its edges", () => {
      sketch("xy", () => {
        testRect(20, 10);
      });
      extrude(5);
      const faces = asObject(select(face().planar()));
      render();

      const error = refusal(() => CurveOperand.edges(faces, "sweep path"));
      expect(error.diagnostic).toBe("sweep path is a face selection; pick its edges.");
      expect(error.hint).toContain("edge()");
    });

    it("a solid or a surface is refused: the edges meant are never all of them", () => {
      sketch("xy", () => {
        testRect(20, 10);
      });
      const e = asObject(extrude(5));
      const l = asObject(loadShapes([TestSheets.plate(10, 10)]));
      render();

      expect(refusal(() => CurveOperand.wire(e, "sweep path")).diagnostic)
        .toBe("sweep path is a solid; pick the edges to use.");
      expect(refusal(() => CurveOperand.wires(l, "loft guide 1")).diagnostic)
        .toBe("loft guide 1 is a surface; pick the edges to use.");
    });

    it("an object with no edges says so", () => {
      const l = asObject(loadShapes([TestCurves.threeEdges()]));
      render();

      expect(refusal(() => CurveOperand.edges([], "path")).diagnostic).toBe("path has no edges to build a curve from.");
      expect(CurveOperand.edges([l], "path").length).toBe(3);
    });
  });

  describe("chaining", () => {
    it("chains in statement order: the earliest drawn chain first, walked from its earliest edge", () => {
      let s: SceneObject = null!;
      s = asObject(sketch("xy", () => {
        line([0, 20], [10, 20]);
        line([0, 0], [10, 0]);
        line([10, 0], [10, 10]);
        line([10, 20], [20, 20]);
      }));
      render();

      const edges = CurveOperand.edges(s, "guides");
      expect(edges.map(ends)).toEqual([
        [[0, 20, 0], [10, 20, 0]],
        [[0, 0, 0], [10, 0, 0]],
        [[10, 0, 0], [10, 10, 0]],
        [[10, 20, 0], [20, 20, 0]],
      ]);

      const wires = CurveOperand.wires(s, "guides");
      try {
        expect(wires.length).toBe(2);
        // The first chain is the one the first line belongs to: the y = 20 run.
        expect(wires[0].getEdges().every(e => Math.abs(e.getFirstPoint().y - 20) < 1e-9)).toBe(true);
        expect(wires[1].getEdges().length).toBe(2);
      } finally {
        wires.forEach(w => w.dispose());
      }
    });

    it("wire() refuses two chains and names the gap between them", () => {
      const s = asObject(sketch("xy", () => {
        line([0, 0], [10, 0]);
        line([10, 0], [10, 10]);
        line([13, 10], [20, 10]);
      }));
      render();

      const error = refusal(() => CurveOperand.wire(s, "sweep path"));
      expect(error.diagnostic).toBe(
        "sweep path is 2 separate curves, not one connected curve; the nearest ends, (10, 10, 0) and (13, 10, 0), are 3 apart.",
      );
    });

    it("closedLoop() refuses an open chain and names both its ends", () => {
      const s = asObject(sketch("xy", () => {
        line([0, 0], [10, 0]);
        line([10, 0], [10, 10]);
      }));
      render();

      const error = refusal(() => CurveOperand.closedLoop(s, "boundary"));
      expect(error.diagnostic).toBe("boundary is open: it ends at (0, 0, 0) and (10, 10, 0).");
    });

    it("a nearly closed sketch chains within tolerance into one closed loop", () => {
      const s = asObject(sketch("xy", () => {
        line([0, 0], [100, 0]);
        line([100, 0], [100, 100]);
        line([100, 100], [0, 100]);
        line([0, 100], [0, 0.01]);
      }));
      render();

      // The drawn ends really miss: the chain closes only within tolerance.
      expect(ends(CurveOperand.edges(s, "boundary")[3])[1]).toEqual([0, 0.01, 0]);
      const wire = CurveOperand.closedLoop(s, "boundary");
      try {
        expect(wire).toBeInstanceOf(Wire);
        expect(wire.getEdges().length).toBe(4);
        expect(CurveOperand.openEnds([wire])).toEqual([]);
      } finally {
        wire.dispose();
      }
    });
  });

  describe("a fork", () => {
    const tee: [Xy, Xy][] = [[[0, 0], [10, 0]], [[10, 0], [20, 0]], [[10, 0], [10, 10]]];
    const square: [Xy, Xy][] = [[[0, 0], [10, 0]], [[10, 0], [10, 10]], [[10, 10], [0, 10]], [[0, 10], [0, 0]]];
    const tail: [Xy, Xy] = [[10, 10], [20, 20]];

    it("refuses three ends at one point through every reader, naming the point, whatever was drawn first", () => {
      for (const order of [[0, 1, 2], [2, 0, 1], [0, 2, 1]]) {
        const s = segs(order.map(i => tee[i]));
        render();

        for (const read of [
          () => CurveOperand.wires(s, "loft guide 1"),
          () => CurveOperand.wire(s, "loft guide 1"),
          () => CurveOperand.closedLoop(s, "loft guide 1"),
          () => CurveOperand.chain(CurveOperand.edges(s, "loft guide 1"), "loft guide 1"),
        ]) {
          const error = refusal(read);
          expect(error.diagnostic).toBe("loft guide 1 branches at (10, 0, 0); a curve cannot fork.");
          expect(error.hint).toBe(FORK_HINT);
        }
      }
    });

    it("refuses four and five ends at one point, and a chord across a loop", () => {
      const cross = segs([...tee, [[10, 0], [10, -10]]]);
      const star = segs([...tee, [[10, 0], [10, -10]], [[10, 0], [20, 10]]]);
      const theta = segs([...square, [[0, 0], [10, 10]]]);
      render();

      expect(refusal(() => CurveOperand.wires(cross, "path")).diagnostic).toBe("path branches at (10, 0, 0); a curve cannot fork.");
      expect(refusal(() => CurveOperand.wires(star, "path")).diagnostic).toBe("path branches at (10, 0, 0); a curve cannot fork.");
      expect(refusal(() => CurveOperand.wires(theta, "path")).diagnostic).toBe("path branches at (0, 0, 0); a curve cannot fork.");
    });

    it("refuses a loop with a tail on its corner and two loops that share a corner, drawn in any order", () => {
      const tailLast = segs([...square, tail]);
      const tailFirst = segs([tail, ...square]);
      const eight: [Xy, Xy][] = [
        [[0, 0], [10, 0]], [[10, 0], [10, 10]], [[10, 10], [0, 0]],
        [[0, 0], [-10, 0]], [[-10, 0], [-10, -10]], [[-10, -10], [0, 0]],
      ];
      const loopAfterLoop = segs(eight);
      const interleaved = segs([0, 3, 1, 4, 2, 5].map(i => eight[i]));
      render();

      for (const s of [tailLast, tailFirst]) {
        expect(refusal(() => CurveOperand.wires(s, "path")).diagnostic).toBe("path branches at (10, 10, 0); a curve cannot fork.");
        expect(refusal(() => CurveOperand.closedLoop(s, "boundary")).diagnostic).toBe("boundary branches at (10, 10, 0); a curve cannot fork.");
      }
      for (const s of [loopAfterLoop, interleaved]) {
        expect(refusal(() => CurveOperand.closedLoop(s, "boundary")).diagnostic).toBe("boundary branches at (0, 0, 0); a curve cannot fork.");
      }
    });

    it("refuses a line drawn twice in a chain: three ends at the point the copies share with the next line", () => {
      const twice = segs([[[0, 0], [10, 0]], [[10, 0], [10, 10]], [[0, 0], [10, 0]]]);
      const twiceFirst = segs([[[0, 0], [10, 0]], [[0, 0], [10, 0]], [[10, 0], [10, 10]]]);
      render();

      for (const s of [twice, twiceFirst]) {
        expect(refusal(() => CurveOperand.wires(s, "path")).diagnostic).toBe("path branches at (10, 0, 0); a curve cannot fork.");
      }
    });

    it("refuses edges of a solid that fork: three at a corner, a rim with an edge down from it", () => {
      sketch("xy", () => {
        testRect(40, 20);
      });
      extrude(5);
      const front = asObject(select(edge().onPlane("xy", 5).onPlane("xz", 0)));
      const left = asObject(select(edge().onPlane("xy", 5).onPlane("yz", 0)));
      const down = asObject(select(edge().onPlane("xz", 0).onPlane("yz", 0)));
      const rim = asObject(select(edge().onPlane("xy", 5)));
      render();

      expect(refusal(() => CurveOperand.wires([front, left, down], "path")).diagnostic).toBe("path branches at (0, 0, 5); a curve cannot fork.");
      expect(refusal(() => CurveOperand.wires([down, front, left], "path")).diagnostic).toBe("path branches at (0, 0, 5); a curve cannot fork.");
      expect(refusal(() => CurveOperand.wires([rim, down], "path")).diagnostic).toBe("path branches at (0, 0, 5); a curve cannot fork.");
      // The same edge selected twice is one edge, and a rim on its own is a loop.
      expect(walked(CurveOperand.wires([front, front, left], "path"))).toEqual([2]);
      expect(walked(CurveOperand.wires([rim, front], "path"))).toEqual([4]);
    });

    it("leaves curves that meet without sharing an end as separate wires, every edge kept", () => {
      const endOnMiddle = segs([[[0, 0], [20, 0]], [[10, 0], [10, 10]]]);
      const crossing = segs([[[0, 0], [10, 10]], [[0, 10], [10, 0]]]);
      const onCircle = asObject(sketch("xy", () => {
        circle([0, 0], 20);
        line([0, 10], [0, 30]);
      }));
      const throughCircle = asObject(sketch("xy", () => {
        circle([0, 0], 20);
        line([-30, 5], [30, 5]);
      }));
      const divided = asObject(sketch("xy", () => {
        testRect(20, 10);
        line([10, 0], [10, 10]);
      }));
      const overlapping = segs([[[0, 0], [10, 0]], [[5, 0], [15, 0]]]);
      render();

      expect(refusedOrWhole(endOnMiddle)).toEqual([1, 1]);
      expect(refusedOrWhole(crossing)).toEqual([1, 1]);
      expect(refusedOrWhole(onCircle)).toEqual([1, 1]);
      expect(refusedOrWhole(throughCircle)).toEqual([1, 1]);
      expect(refusedOrWhole(divided)).toEqual([4, 1]);
      expect(refusedOrWhole(overlapping)).toEqual([1, 1]);
      expect(refusal(() => CurveOperand.wire(endOnMiddle, "sweep path")).diagnostic).toBe(
        "sweep path is 2 separate curves, not one connected curve; the nearest ends, (0, 0, 0) and (10, 0, 0), are 10 apart.",
      );
    });

    it("keeps a closed edge a wire of its own: a line that ends on a circle's seam is a second wire, as one that ends anywhere else on it", () => {
      // A circle's two ends are one point, its seam: (10, 0) for this one.
      const circleFirst = asObject(sketch("xy", () => {
        circle([0, 0], 20);
        line([10, 0], [30, 0]);
      }));
      const lineFirst = asObject(sketch("xy", () => {
        line([10, 0], [30, 0]);
        circle([0, 0], 20);
      }));
      const offSeam = asObject(sketch("xy", () => {
        circle([0, 0], 20);
        line([0, 10], [0, 30]);
      }));
      const nearSeam = asObject(sketch("xy", () => {
        line([10.005, 0], [30, 0]);
        circle([0, 0], 20);
      }));
      const onEllipse = asObject(sketch("xy", () => {
        line([20, 0], [40, 0]);
        ellipse([0, 0], 20, 10);
      }));
      render();

      const closedOnes = (source: SceneObject) => {
        const wires = CurveOperand.wires(source, "path");
        try {
          return wires.map(wire => wire.isClosed());
        } finally {
          wires.forEach(wire => wire.dispose());
        }
      };
      for (const s of [circleFirst, lineFirst, offSeam, nearSeam, onEllipse]) {
        expect(refusedOrWhole(s)).toEqual([1, 1]);
      }
      // The wires come in statement order, whichever of the two is the closed one.
      expect(closedOnes(circleFirst)).toEqual([true, false]);
      expect(closedOnes(lineFirst)).toEqual([false, true]);
      expect(closedOnes(offSeam)).toEqual([true, false]);
      expect(closedOnes(onEllipse)).toEqual([false, true]);
      for (const s of [circleFirst, lineFirst, offSeam]) {
        expect(refusal(() => CurveOperand.wire(s, "sweep path")).diagnostic).toBe("sweep path is 2 separate curves, not one connected curve.");
      }
    });

    it("chains two lines that meet on a circle's seam with each other, refuses three, and keeps a circle drawn twice two wires", () => {
      const two = asObject(sketch("xy", () => {
        line([10, 0], [30, 0]);
        circle([0, 0], 20);
        line([10, 0], [10, -20]);
      }));
      const three = asObject(sketch("xy", () => {
        circle([0, 0], 20);
        line([10, 0], [30, 0]);
        line([10, 0], [10, -20]);
        line([10, 0], [25, 15]);
      }));
      const twice = asObject(sketch("xy", () => {
        circle([0, 0], 20);
        circle([0, 0], 20);
      }));
      const between = asObject(sketch("xy", () => {
        line([30, 0], [40, 0]);
        circle([0, 0], 20);
        line([40, 0], [40, 10]);
        circle([60, 0], 10);
      }));
      render();

      expect(refusedOrWhole(two)).toEqual([2, 1]);
      expect(refusal(() => CurveOperand.wires(three, "path")).diagnostic).toBe("path branches at (10, 0, 0); a curve cannot fork.");
      expect(refusedOrWhole(twice)).toEqual([1, 1]);
      // The chain leads with the first line drawn, so it comes before both circles.
      expect(refusedOrWhole(between)).toEqual([2, 1, 1]);
    });

    it("reads a circle alone as the closed loop it was", () => {
      const alone = asObject(sketch("xy", () => {
        circle([0, 0], 20);
      }));
      sketch("xy", () => {
        circle([50, 0], 20);
      });
      extrude(5);
      const rims = asObject(select(edge().circle()));
      render();

      const loop = CurveOperand.closedLoop(alone, "boundary");
      try {
        expect(loop.getEdges()).toHaveLength(1);
        expect(loop.isClosed()).toBe(true);
        expect(CurveOperand.openEnds([loop])).toEqual([]);
      } finally {
        loop.dispose();
      }
      // The two rims of a cylinder: two loops, as they were.
      expect(refusedOrWhole(rims)).toEqual([1, 1]);
    });

    it("leaves three ends that only nearly meet to the kernel's chaining: two joined, the third a wire of its own", () => {
      const nearly = segs([[[0, 0], [10, 0]], [[10.005, 0], [20, 0]], [[10, 0.005], [10, 10]]]);
      const teeAndGap = segs([...tee, [[20.005, 0], [30, 0]]]);
      const nearlyTouchingItself = segs([[[-10, 0], [0, 0]], ...square.slice(0, 3), [[0, 10], [0, 0.005]]]);
      render();

      expect(refusedOrWhole(nearly)).toEqual([2, 1]);
      expect(refusedOrWhole(teeAndGap)).toEqual([3, 1]);
      expect(refusedOrWhole(nearlyTouchingItself)).toEqual([5]);
    });

    it("leaves a line drawn twice, alone, as the two-edge loop it chained into", () => {
      const twice = segs([[[0, 0], [10, 0]], [[0, 0], [10, 0]]]);
      render();

      expect(refusedOrWhole(twice)).toEqual([2]);
    });

    it("hands back every edge given, each in exactly one wire, or refuses the argument", () => {
      const drawings: [Xy, Xy][][] = [
        tee,
        [...tee, [[10, 0], [10, -10]]],
        [...square, tail],
        [tail, ...square],
        [...square, [[0, 0], [10, 10]]],
        square,
        [[[0, 0], [20, 0]], [[10, 0], [10, 10]]],
        [[[0, 0], [10, 10]], [[0, 10], [10, 0]]],
        [[[0, 0], [10, 0]], [[10.005, 0], [20, 0]], [[10, 0.005], [10, 10]]],
        [[[0, 0], [10, 0]], [[10, 0], [10, 10]], [[0, 0], [10, 0]]],
        [[[0, 0], [10, 0]], [[0, 0], [10, 0]], [[10, 0], [10, 10]]],
        [[[0, 0], [10, 0]], [[20, 0], [30, 0]], [[10, 0], [10, 10]]],
      ];
      const outcomes = drawings.map(lines => {
        const s = segs(lines);
        render();
        return refusedOrWhole(s);
      });

      expect(outcomes).toEqual([
        "refused", "refused", "refused", "refused", "refused",
        [4], [1, 1], [1, 1], [2, 1], "refused", "refused", [2, 1],
      ]);
    });

    it("reads a branch by the reading the composite curve's walk refuses its pieces by", () => {
      const s = segs(tee);
      const open = segs(tee.slice(0, 2));
      const endOnMiddle = segs([[[0, 0], [20, 0]], [[10, 0], [10, 10]]]);
      const nearly = segs([[[0, 0], [10, 0]], [[10.005, 0], [20, 0]], [[10, 0.005], [10, 10]]]);
      render();

      const at = (source: SceneObject, tolerance?: number) => {
        const point = CurveWalk.branchPoint(CurveOperand.edges(source, "path"), tolerance);
        return point ? [point.x, point.y, point.z] : null;
      };
      expect(at(s)).toEqual([10, 0, 0]);
      expect(CurveWalk.join([CurveOperand.edges(s, "path")])).toMatchObject({ fork: { x: 10, y: 0, z: 0 } });
      expect(at(open)).toBeNull();
      // An end on the middle of another edge is the walk's fork, not a branch of ends.
      expect(at(endOnMiddle)).toBeNull();
      expect(CurveWalk.join([CurveOperand.edges(endOnMiddle, "path")])).toMatchObject({ fork: { x: 10, y: 0, z: 0 } });
      // Ends that nearly meet are at one point only within a tolerance given.
      expect(at(nearly)).toBeNull();
      expect(at(nearly, 0.02)).toEqual([10, 0, 0]);
    });
  });

  describe("a closed loop of source edges", () => {
    /** The loop's edges and how each is run, with nothing of it built. */
    const loop = (source: SceneObject | SceneObject[]) => CurveOperand.loopEdges(source, "fill");

    it("hands back a sketch's own edges in walk order, from where the first one starts", () => {
      const s = asObject(sketch("xy", () => {
        line([0, 0], [20, 0]);
        line([20, 10], [0, 10]);
        line([20, 0], [20, 10]);
        line([0, 10], [0, 0]);
      }));
      render();

      const drawn = CurveOperand.edges(s, "boundary");
      const { steps } = loop(s);
      // Each edge is the sketch's own, not a copy; the walk goes round from the first line.
      expect(steps.map(step => drawn.indexOf(step.edge))).toEqual([0, 2, 1, 3]);
      expect(steps.map(step => ends(step.edge))).toEqual([
        [[0, 0, 0], [20, 0, 0]], [[20, 0, 0], [20, 10, 0]], [[20, 10, 0], [0, 10, 0]], [[0, 10, 0], [0, 0, 0]],
      ]);
      expect(steps.every(step => step.forward)).toBe(true);
    });

    it("keeps the edges of a solid the solid's own, mixed with curves that close the loop", () => {
      sketch("xy", () => {
        testRect(40, 20);
      });
      const box = extrude(5);
      const front = asObject(select(edge().onPlane("xy", 0).onPlane("xz", 0)));
      const left = asObject(select(edge().onPlane("xy", 0).onPlane("yz", 0)));
      const diagonal = asObject(sketch("xy", () => {
        line([40, 0], [0, 20]);
      }));
      render();

      const { steps } = loop([front, left, diagonal]);
      expect(steps).toHaveLength(3);
      const [solid] = asObject(box).getShapes() as Solid[];
      const owned = steps.map(step => solid.getEdges().some(own => own.isSame(step.edge)));
      // The walk starts at the free end of the first piece: front, then the diagonal back to left.
      expect(owned).toEqual([true, false, true]);
    });

    it("counts an edge named twice once, and reads a circle as a loop of one edge", () => {
      sketch("xy", () => {
        testRect(40, 20);
      });
      extrude(5);
      const rim = asObject(select(edge().onPlane("xy", 5)));
      const front = asObject(select(edge().onPlane("xy", 5).onPlane("xz", 0)));
      const ring = asObject(sketch("xy", () => {
        circle([0, 0], 20);
      }));
      render();

      expect(loop([rim, front]).steps).toHaveLength(4);
      expect(loop([front, rim]).steps).toHaveLength(4);
      expect(loop(ring).steps).toHaveLength(1);
    });

    it("refuses an open boundary, naming its two open ends", () => {
      const s = asObject(sketch("xy", () => {
        line([0, 0], [10, 0]);
        line([10, 0], [10, 10]);
        line([10, 10], [0, 10]);
      }));
      render();

      const error = refusal(() => loop(s));
      expect(error.diagnostic).toBe("fill: the boundary is not closed: it has open ends at (0, 0, 0) and (0, 10, 0).");
      expect(error.hint).toBe("Add the missing side, or bridge the gap.");
    });

    it("refuses several loops, counting them, and names every open end of several open runs", () => {
      const two = asObject(sketch("xy", () => {
        testRect(20, 10);
        circle([50, 0], 10);
      }));
      const apart = asObject(sketch("xy", () => {
        line([0, 0], [10, 0]);
        line([20, 0], [30, 0]);
      }));
      render();

      expect(refusal(() => loop(two)).diagnostic).toBe("fill: the boundary is 2 separate loops; a fill takes one.");
      expect(refusal(() => loop(apart)).diagnostic)
        .toBe("fill: the boundary is not closed: it has open ends at (0, 0, 0), (10, 0, 0), (20, 0, 0) and (30, 0, 0).");
    });

    it("refuses a fork as every curve reader does, in the boundary's name", () => {
      const s = asObject(sketch("xy", () => {
        testRect(20, 10);
        line([20, 10], [30, 20]);
      }));
      render();

      const error = refusal(() => loop(s));
      expect(error.diagnostic).toBe("fill: the boundary branches at (20, 10, 0); a curve cannot fork.");
      expect(error.hint).toBe(FORK_HINT);
    });

    it("refuses a curve lying on an edge of the boundary: which of the two was meant is not guessed", () => {
      sketch("xy", () => {
        testRect(40, 20);
      });
      extrude(5);
      const base = asObject(select(edge().onPlane("xy", 0)));
      const onFront = asObject(sketch("xy", () => {
        line([40, 0], [0, 0]);
      }));
      render();

      // The composite curve's walk counts the line as the edge it lies on; a boundary must not.
      expect(walked(CurveOperand.wiresAsGiven([base, onFront], "curve"))).toEqual([4]);
      const error = refusal(() => loop([base, onFront]));
      expect(error.diagnostic).toBe("fill: two boundary pieces overlap at (20, 0, 0).");
      expect(error.hint).toBe("Leave one of them out: an edge and a curve lying on it are one side of the boundary.");
    });

    it("refuses a piece that is a face or a body, naming its place", () => {
      sketch("xy", () => {
        testRect(40, 20);
      });
      const box = asObject(extrude(5));
      const top = asObject(select(face().onPlane("xy", 5)));
      const rim = asObject(select(edge().onPlane("xy", 5)));
      render();

      expect(refusal(() => loop([rim, box])).diagnostic).toBe("fill: piece 2 is a solid; pick the edges to use.");
      expect(refusal(() => loop([top])).diagnostic).toBe("fill: piece 1 is a face selection; pick its edges.");
    });
  });

  describe("planeOf", () => {
    it("the plane of a planar curve, none for a 3D or a straight one", () => {
      const s = asObject(sketch("front", () => {
        testRect(20, 10);
      }));
      const coil = asObject(helix("z").radius(10).pitch(5).turns(2));
      const straight = asObject(sketch("xy", () => {
        line([0, 0], [10, 0]);
        line([10, 0], [20, 0]);
      }));
      render();

      const plane = CurveOperand.planeOf(CurveOperand.edges(s, "profile"));
      expect(plane).not.toBeNull();
      expect(Math.abs(plane!.normal.y)).toBeCloseTo(1, 9);
      expect(plane!.origin.y).toBeCloseTo(0, 9);

      expect(CurveOperand.planeOf(CurveOperand.edges(coil, "coil"))).toBeNull();
      expect(CurveOperand.planeOf(CurveOperand.edges(straight, "line"))).toBeNull();
      expect(CurveOperand.planeOf([])).toBeNull();
    });
  });
});
