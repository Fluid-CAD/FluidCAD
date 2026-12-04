import { expect } from "vitest";
import sketch from "../../core/sketch.js";
import plane from "../../core/plane.js";
import loft from "../../core/loft.js";
import fill from "../../core/fill.js";
import { circle, ellipse, line } from "../../core/2d/index.js";
import { SceneObject } from "../../common/scene-object.js";
import { Shape } from "../../common/shape.js";
import { Sheet } from "../../common/sheet.js";
import { Sketch } from "../../features/2d/sketch.js";
import type { PlaneLike } from "../../math/plane.js";
import { Explorer } from "../../oc/explorer.js";
import { ShapeProps } from "../../oc/props.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { SurfaceClassifier } from "../../oc/surface-classifier.js";
import type { FeatureGhostResult } from "../../rendering/feature-ghost.js";

/** What the tests of a feature in surface mode read a build and a preview by. */

export type Xy = [number, number];
/** Any chain of calls on a feature, as a `.fluid.js` file writes them: the typed result of `.surface()` leaves the refused ones out. */
export type Chain = any;
/** A box as [min, max] per axis. */
export type Box = { x: number[]; y: number[]; z: number[] };

export const asObject = (value: unknown) => value as SceneObject;
export const round = (value: number) => +value.toFixed(6) + 0;

/** The surfaces a feature holds. */
export const sheetsOf = (feature: unknown) => asObject(feature).getShapes().filter((shape): shape is Sheet => shape instanceof Sheet);

/** The one surface a feature holds. */
export function sheetOf(feature: unknown): Sheet {
  const sheets = sheetsOf(feature);
  expect(asObject(feature).getError()).toBeNull();
  expect(sheets).toHaveLength(1);
  return sheets[0];
}

export const bucket = <T extends Shape>(feature: unknown, key: string) => (asObject(feature).getState(key) ?? []) as T[];
export const area = (shape: Shape) => ShapeProps.measure(shape).surfaceAreaMm2!;
export const kindsOf = (sheet: Sheet) => sheet.getFaces().map(f => SurfaceClassifier.classify(f).kind);

/** The box around shapes. */
export function boxOf(shapes: Shape[]): Box {
  const boxes = shapes.map(shape => ShapeOps.getExactBoundingBoxRaw(shape.getShape()));
  const span = (min: (b: typeof boxes[0]) => number, max: (b: typeof boxes[0]) => number) =>
    [round(Math.min(...boxes.map(min))), round(Math.max(...boxes.map(max)))];
  return { x: span(b => b.minX, b => b.maxX), y: span(b => b.minY, b => b.maxY), z: span(b => b.minZ, b => b.maxZ) };
}

/** A feature's build error as the renderer records it: its message, then its hint. */
export const errorOf = (feature: unknown) => asObject(feature).getError();
export const refusal = (message: string, hint?: string) => (hint ? `${message}\nHint: ${hint}` : message);

/** A sketch of the lines given, drawn in that order. */
export const segs = (lines: [Xy, Xy][], on: PlaneLike | SceneObject = "xy") => sketch(on as PlaneLike, () => {
  lines.forEach(([from, to]) => line(from, to));
}) as unknown as Sketch;

/**
 * The vase of the docs' surface workflow: a wall lofted from a circle 40
 * across to an ellipse 70 by 40, 60 above it, and a flat bottom filled into
 * its lower rim. One surface of two faces, a free-form one and a plane,
 * that meet at a sharp edge; their normals point out of the vase.
 */
export function vase(): Chain {
  const base = sketch("xy", () => {
    circle([0, 0], 40);
  });
  const mouth = sketch(plane("xy", { offset: 60 }), () => {
    ellipse([0, 0], 35, 20);
  });
  const skin = (loft(base, mouth) as Chain).surface();
  return fill(skin.startEdges());
}

/** `value`, written on `line` of `filePath`. */
export function locatedIn<T>(filePath: string, value: T, line: number): T {
  asObject(value).setSourceLocation({ filePath, line, column: 0 });
  return value;
}

/** The index of the edge of `owner`'s body `at` whose ends are `a` and `b`, with the body's id. */
export function edgeAt(owner: unknown, a: number[], b: number[], at = 0): { shapeId: string; index: number } {
  const body = asObject(owner).getShapes()[at];
  const edges = Explorer.findEdgesWrapped(body);
  const xyz = (p: { x: number; y: number; z: number }) => [p.x, p.y, p.z];
  const same = (p: number[], q: number[]) => p.every((value, i) => Math.abs(value - q[i]) < 1e-6);
  const index = edges.findIndex(e => {
    const [p, q] = [xyz(e.getFirstPoint()), xyz(e.getLastPoint())];
    return (same(p, a) && same(q, b)) || (same(p, b) && same(q, a));
  });
  edges.forEach(e => e.dispose());
  expect(index).toBeGreaterThanOrEqual(0);
  return { shapeId: body.id, index };
}

/** The box around a preview's meshes. */
export function ghostBox(result: FeatureGhostResult): Box {
  if (!result.ok) {
    throw new Error(`the preview was refused: ${(result as { reason: string }).reason}`);
  }
  const vertices = result.solids.flatMap(solid => solid.meshes.flatMap(mesh => mesh.vertices));
  const axisOf = (offset: number) => {
    const values = vertices.filter((_, i) => i % 3 === offset);
    return [round(Math.min(...values)), round(Math.max(...values))];
  };
  return { x: axisOf(0), y: axisOf(1), z: axisOf(2) };
}

/** Two boxes within a preview mesh's chord error of each other. */
export function expectNear(actual: Box, expected: Box): void {
  for (const key of ["x", "y", "z"] as const) {
    actual[key].forEach((value, i) => expect(value).toBeCloseTo(expected[key][i], 1));
  }
}
