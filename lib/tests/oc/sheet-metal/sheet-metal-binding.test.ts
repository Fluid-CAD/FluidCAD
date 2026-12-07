import { describe, expect, it } from "vitest";
import type {
  Adaptor3d_Curve,
  BRepBuilderAPI_ModifyShape,
  Geom2d_Curve,
  Geom_Surface,
  OpenCascadeInstance,
  TopoDS_Shape,
  TopoDS_Wire,
  gp_Ax2d,
} from "ocjs-fluidcad";
import { setupOC } from "../../setup.js";
import { getOC } from "../../../oc/init.js";
import { ShapeProps } from "../../../oc/props.js";

/*
 * The kernel classes the sheet metal tools are built on, each called once
 * through the overload the engine uses.
 *
 * A registry install of the binding can predate these classes, and lib/tests
 * compiles with the library, so their surface is declared here as the
 * generated declarations give it rather than read from the installed ones.
 * `sheetMetalKernel()` then fails every case by naming what is missing,
 * instead of a bare "is not a constructor".
 */

type Bound = { delete(): void };
type Own = <B extends Bound>(object: B) => B;

interface Affinity2d extends Bound {
  SetAffinity(axis: gp_Ax2d, ratio: number): void;
  SetValue(row: number, column: number, value: number): void;
  Value(row: number, column: number): number;
}

interface Affinity3d extends Bound {
  SetValue(row: number, column: number, value: number): void;
  Value(row: number, column: number): number;
}

interface FindSurface extends Bound {
  Found(): boolean;
  Surface(): Geom_Surface | null;
}

interface UniformAbscissa extends Bound {
  IsDone(): boolean;
  NbPoints(): number;
  Parameter(index: number): number;
}

type SheetMetalKernel = Omit<OpenCascadeInstance, "GeomLib"> & {
  gp_GTrsf2d: new () => Affinity2d;
  gp_GTrsf: new () => Affinity3d;
  BRepBuilderAPI_GTransform: new (shape: TopoDS_Shape, transform: Affinity3d, copy: boolean) => BRepBuilderAPI_ModifyShape;
  BRepLib_FindSurface: new (shape: TopoDS_Shape, tolerance: number, onlyPlane: boolean, onlyClosed: boolean) => FindSurface;
  GCPnts_UniformAbscissa: new (curve: Adaptor3d_Curve, pointCount: number, tolerance: number) => UniformAbscissa;
  GeomLib: { GTransform(curve: Geom2d_Curve, transform: Affinity2d): Geom2d_Curve | null };
};

const CLASSES = [
  "gp_GTrsf2d",
  "gp_GTrsf",
  "BRepBuilderAPI_GTransform",
  "BRepLib_FindSurface",
  "GCPnts_UniformAbscissa",
] as const;

function missingClasses(oc: OpenCascadeInstance): string[] {
  const all = oc as unknown as Record<string, unknown>;
  return CLASSES.filter((name) => typeof all[name] !== "function");
}

function sheetMetalKernel(): SheetMetalKernel {
  const oc = getOC();
  const missing = missingClasses(oc);
  if (missing.length > 0) {
    throw new Error(
      `ocjs-fluidcad lacks ${missing.join(", ")}. FluidCAD needs a binding built with them: `
      + `link the local build (npm link ocjs-fluidcad) or install a release that has them.`,
    );
  }
  return oc as unknown as SheetMetalKernel;
}

/** Runs `fn` with an `own` that records every object it is handed, and frees them all, last first. */
function withOwned<T>(fn: (own: Own) => T): T {
  const owned: Bound[] = [];
  const own = <B extends Bound>(object: B): B => {
    owned.push(object);
    return object;
  };
  try {
    return fn(own);
  } finally {
    for (const object of owned.reverse()) {
      object.delete();
    }
  }
}

/** A closed four-sided wire through the given corners. */
function quad(oc: SheetMetalKernel, own: Own, corners: number[][]): TopoDS_Wire {
  const points = corners.map(([x, y, z]) => own(new oc.gp_Pnt(x, y, z)));
  const maker = own(new oc.BRepBuilderAPI_MakePolygon(points[0], points[1], points[2], points[3], true));
  return own(maker.Wire());
}

/** Points of a 2D curve, evenly spread in parameter over its whole range. */
function sample(own: Own, curve: Geom2d_Curve, count: number): { x: number; y: number }[] {
  const first = curve.FirstParameter();
  const last = curve.LastParameter();
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i <= count; i++) {
    const point = own(curve.Value(first + ((last - first) * i) / count));
    points.push({ x: point.X(), y: point.Y() });
  }
  return points;
}

describe("sheet metal kernel classes", () => {
  setupOC();

  it("are linked into the binding", () => {
    expect(missingClasses(getOC())).toEqual([]);
  });

  it("stretches a 2D circle along one axis", () => {
    const oc = sheetMetalKernel();
    withOwned((own) => {
      const origin = own(new oc.gp_Pnt2d(0, 0));
      const circle = own(new oc.Geom2d_Circle(own(new oc.gp_Ax2d(origin, own(new oc.gp_Dir2d(1, 0)))), 5, true));
      // An affinity about the y axis scales distances from it: x is stretched.
      const yAxis = own(new oc.gp_Ax2d(origin, own(new oc.gp_Dir2d(0, 1))));
      const factor = 3;
      const affinity = own(new oc.gp_GTrsf2d());
      affinity.SetAffinity(yAxis, factor);
      expect(affinity.Value(1, 1)).toBeCloseTo(factor, 12);
      expect(affinity.Value(2, 2)).toBeCloseTo(1, 12);

      const stretched = oc.GeomLib.GTransform(circle, affinity);
      expect(stretched).not.toBeNull();
      own(stretched);
      // The image is a rational B-spline, not parametrised by angle, so the
      // check is on where its points lie: exactly on the ellipse the circle
      // stretches into, reaching `factor` times as far along x.
      const radius = 5;
      const points = sample(own, stretched, 720);
      for (const { x, y } of points) {
        expect(Math.abs((x / (factor * radius)) ** 2 + (y / radius) ** 2 - 1)).toBeLessThan(1e-12);
      }
      expect(Math.max(...points.map(({ x }) => Math.abs(x)))).toBeCloseTo(factor * radius, 9);
      expect(Math.max(...points.map(({ y }) => Math.abs(y)))).toBeCloseTo(radius, 4);
    });
  });

  it("stretches a square face along x", () => {
    const oc = sheetMetalKernel();
    withOwned((own) => {
      const outline = quad(oc, own, [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]]);
      const face = own(own(new oc.BRepBuilderAPI_MakeFace(outline, true)).Face());
      expect(ShapeProps.getProperties(face).surfaceAreaMm2).toBeCloseTo(100, 6);

      const stretch = own(new oc.gp_GTrsf());
      stretch.SetValue(1, 1, 2);
      expect(stretch.Value(1, 1)).toBe(2);
      const transform = own(new oc.BRepBuilderAPI_GTransform(face, stretch, true));
      expect(transform.IsDone()).toBe(true);
      const stretched = own(transform.Shape());
      expect(own(transform.ModifiedShape(face)).IsSame(stretched)).toBe(true);

      expect(ShapeProps.getProperties(stretched).surfaceAreaMm2).toBeCloseTo(200, 6);
      const analyzer = own(new oc.BRepCheck_Analyzer(stretched, true, false, false));
      expect(analyzer.IsValid()).toBe(true);
    });
  });

  it("finds the plane of a flat wire and none for a twisted one", () => {
    const oc = sheetMetalKernel();
    withOwned((own) => {
      const tolerance = 1e-6;
      const flat = quad(oc, own, [[0, 0, 3], [10, 0, 3], [10, 10, 3], [0, 10, 3]]);
      const onFlat = own(new oc.BRepLib_FindSurface(flat, tolerance, true, false));
      expect(onFlat.Found()).toBe(true);
      const surface = onFlat.Surface();
      expect(surface).not.toBeNull();
      own(surface);
      const adaptor = own(new oc.GeomAdaptor_Surface(surface));
      expect(adaptor.GetType()).toBe(oc.GeomAbs_SurfaceType.GeomAbs_Plane);

      const twisted = quad(oc, own, [[0, 0, 0], [10, 0, 0], [10, 10, 5], [0, 10, 0]]);
      const onTwisted = own(new oc.BRepLib_FindSurface(twisted, tolerance, true, false));
      expect(onTwisted.Found()).toBe(false);
    });
  });

  it("places points at equal arc length along an arc", () => {
    const oc = sheetMetalKernel();
    withOwned((own) => {
      const radius = 10;
      const sweep = Math.PI / 2;
      const circle = own(new oc.Geom_Circle(own(new oc.gp_Ax2()), radius));
      const arc = own(new oc.GeomAdaptor_Curve(circle, 0, sweep));

      // One constructor takes a point count and another, of the same arity,
      // a distance between points. The binding tells them apart by the
      // number alone: a whole number is a count, a fractional one a distance.
      // The tolerance is always passed; without it the result is two points.
      const count = 5;
      const byCount = own(new oc.GCPnts_UniformAbscissa(arc, count, 1e-9));
      expect(byCount.IsDone()).toBe(true);
      expect(byCount.NbPoints()).toBe(count);
      for (let i = 1; i <= count; i++) {
        expect(byCount.Parameter(i)).toBeCloseTo((sweep * (i - 1)) / (count - 1), 7);
      }

      // 15.7 of arc at 4.5 apart: four steps, then the end point.
      const spacing = 4.5;
      const byDistance = own(new oc.GCPnts_UniformAbscissa(arc, spacing, 1e-9));
      expect(byDistance.IsDone()).toBe(true);
      expect(byDistance.NbPoints()).toBe(5);
      expect(byDistance.Parameter(2) * radius).toBeCloseTo(spacing, 7);
      expect(byDistance.Parameter(5)).toBeCloseTo(sweep, 7);
    });
  });
});
