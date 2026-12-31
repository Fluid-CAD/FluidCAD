import { describe, it, expect } from "vitest";
import { DrawingCleanup } from "../../../io/drawing/index.js";
import type { Curve2D, DrawingEntity, DrawingSource } from "../../../io/drawing/index.js";

const TOLERANCE = 1e-5;
const TWO_PI = 2 * Math.PI;

const edge = (index: number, body = 0): DrawingSource => ({ body, sub: { type: 'edge', index } });
const face = (index: number, body = 0): DrawingSource => ({ body, sub: { type: 'face', index } });
const line = (ax: number, ay: number, bx: number, by: number): Curve2D => ({ kind: 'line', a: { x: ax, y: ay }, b: { x: bx, y: by } });
const arc = (start: number, end: number, radius = 5): Curve2D => ({ kind: 'arc', center: { x: 0, y: 0 }, radius, start, end });

describe("DrawingCleanup — sources", () => {
  it("leaves an entity without sources the plain pair it was", () => {
    const cleaned = DrawingCleanup.run([{ layer: 'visible', curve: line(0, 0, 10, 0) }], TOLERANCE);
    expect(cleaned).toEqual([{ layer: 'visible', curve: line(0, 0, 10, 0) }]);
    expect(Object.keys(cleaned[0])).toEqual(['layer', 'curve']);
  });

  it("draws the same curves with sources as without", () => {
    const raw: DrawingEntity[] = [
      { layer: 'visible', curve: line(0, 0, 6, 0), sources: [edge(1)] },
      { layer: 'visible', curve: line(6, 0, 10, 0), sources: [edge(2)] },
      { layer: 'hidden', curve: line(4, 0, 14, 0), sources: [edge(3)] },
      { layer: 'visible', curve: arc(0, 1), sources: [edge(4)] },
      { layer: 'hidden', curve: arc(0.5, 3), sources: [face(0)] },
      { layer: 'visible', curve: line(10, 0, 10, 5), sources: [edge(5)] },
    ];
    const bare = raw.map(({ layer, curve }) => ({ layer, curve }));
    const strip = (entities: DrawingEntity[]) => entities.map(({ layer, curve }) => ({ layer, curve }));
    expect(strip(DrawingCleanup.run(raw, TOLERANCE))).toEqual(DrawingCleanup.run(bare, TOLERANCE));
  });

  it("gives a line made of several pieces the sources of each, once", () => {
    const cleaned = DrawingCleanup.run([
      { layer: 'visible', curve: line(0, 0, 6, 0), sources: [edge(1)] },
      { layer: 'visible', curve: line(6, 0, 10, 0), sources: [edge(2)] },
      { layer: 'visible', curve: line(2, 0, 5, 0), sources: [edge(1)] },
    ], TOLERANCE);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0].curve).toEqual(line(0, 0, 10, 0));
    expect(cleaned[0].sources).toEqual([edge(1), edge(2)]);
  });

  it("gives a visible line the sources of the hidden line it covers, after its own", () => {
    const cleaned = DrawingCleanup.run([
      { layer: 'hidden', curve: line(4, 0, 14, 0), sources: [edge(3)] },
      { layer: 'visible', curve: line(0, 0, 10, 0), sources: [edge(1)] },
    ], TOLERANCE);
    expect(cleaned).toEqual([
      { layer: 'visible', curve: line(0, 0, 10, 0), sources: [edge(1), edge(3)] },
      { layer: 'hidden', curve: line(10, 0, 14, 0), sources: [edge(3)] },
    ]);
  });

  it("does not hand a line the sources of one that only touches its end", () => {
    const cleaned = DrawingCleanup.run([
      { layer: 'visible', curve: line(0, 0, 10, 0), sources: [edge(1)] },
      { layer: 'hidden', curve: line(10, 0, 14, 0), sources: [edge(3)] },
    ], TOLERANCE);
    expect(cleaned.find((e) => e.layer === 'visible')!.sources).toEqual([edge(1)]);
    expect(cleaned.find((e) => e.layer === 'hidden')!.sources).toEqual([edge(3)]);
  });

  it("keeps two bodies' edges apart on one line", () => {
    const cleaned = DrawingCleanup.run([
      { layer: 'visible', curve: line(0, 0, 10, 0), sources: [edge(7, 0)] },
      { layer: 'visible', curve: line(10, 0, 20, 0), sources: [edge(7, 1)] },
    ], TOLERANCE);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0].sources).toEqual([edge(7, 0), edge(7, 1)]);
  });

  it("carries the sources of the arcs a circle is closed from, across the turn's start", () => {
    const cleaned = DrawingCleanup.run([
      { layer: 'visible', curve: arc(0, Math.PI), sources: [edge(1)] },
      { layer: 'visible', curve: arc(Math.PI, TWO_PI), sources: [edge(2)] },
    ], TOLERANCE);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0].curve.kind).toBe('circle');
    expect([...cleaned[0].sources!].sort((p, q) => p.sub.index - q.sub.index)).toEqual([edge(1), edge(2)]);

    const wrapped = DrawingCleanup.run([
      { layer: 'visible', curve: arc(5, 5 + 2), sources: [edge(1)] },
      { layer: 'hidden', curve: arc(0, 0.5), sources: [face(4)] },
    ], TOLERANCE);
    expect(wrapped).toHaveLength(1);
    expect(wrapped[0].sources).toEqual([edge(1), face(4)]);
  });

  it("carries the sources of an ellipse's pieces", () => {
    const ellipse = (start: number, end: number): Curve2D => ({ kind: 'ellipse', center: { x: 0, y: 0 }, major: { x: 5, y: 0 }, ratio: 0.5, start, end });
    const cleaned = DrawingCleanup.run([
      { layer: 'visible', curve: ellipse(0, 1), sources: [edge(1)] },
      { layer: 'visible', curve: ellipse(1, 2), sources: [edge(1)] },
      { layer: 'hidden', curve: ellipse(1.5, 4), sources: [edge(2)] },
    ], TOLERANCE);
    expect(cleaned.map((e) => [e.layer, e.sources])).toEqual([
      ['visible', [edge(1), edge(2)]],
      ['hidden', [edge(2)]],
    ]);
  });

  it("gives the kept copy of a doubled spline the sources of both, the visible one's first", () => {
    const spline: Curve2D = { kind: 'bspline', degree: 2, knots: [0, 0, 0, 1, 1, 1], poles: [{ x: 0, y: 0 }, { x: 5, y: 8 }, { x: 10, y: 0 }] };
    const reversed: Curve2D = { kind: 'bspline', degree: 2, knots: [0, 0, 0, 1, 1, 1], poles: [{ x: 10, y: 0 }, { x: 5, y: 8 }, { x: 0, y: 0 }] };
    const cleaned = DrawingCleanup.run([
      { layer: 'hidden', curve: reversed, sources: [face(2)] },
      { layer: 'visible', curve: spline, sources: [edge(9)] },
    ], TOLERANCE);
    expect(cleaned).toEqual([{ layer: 'visible', curve: spline, sources: [edge(9), face(2)] }]);
  });

  it("keeps the sources of a line the chain walks backwards", () => {
    // Two lines meeting at (10, 0), the second given end first: the chain turns it round.
    const cleaned = DrawingCleanup.run([
      { layer: 'visible', curve: line(0, 0, 10, 0), sources: [edge(1)] },
      { layer: 'visible', curve: line(10, 8, 10, 0), sources: [edge(2)] },
    ], TOLERANCE);
    expect(cleaned.map((e) => e.sources)).toEqual([[edge(1)], [edge(2)]]);
    expect(cleaned[1].curve).toEqual(line(10, 0, 10, 8));
  });

  it("does not share one list between the entities it returns", () => {
    const sources = [edge(1)];
    const cleaned = DrawingCleanup.run([
      { layer: 'visible', curve: line(0, 0, 10, 0), sources },
      { layer: 'visible', curve: line(0, 5, 10, 5), sources },
    ], TOLERANCE);
    expect(cleaned[0].sources).not.toBe(cleaned[1].sources);
    expect(cleaned[0].sources).not.toBe(sources);
  });
});
