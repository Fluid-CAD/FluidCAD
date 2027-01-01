// The angle and the spacing of a section's hatch as the page draws it: the
// strokes of every hatch of a render are measured on the paper — and once
// more in the SVG the page is written as — for a section seen each way
// (upright, level, flipped, stepped, at a scale) and for a detail of one.
// A stated `{ angle, spacing }` is degrees counter-clockwise from the
// paper's X axis and millimetres of paper, whichever way the section looks.

import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { appendFileSync } from "node:fs";
import { BrowserEngineHost } from "../../browser/index.js";
import { Hatches, SvgWriter } from "../../io/drawing/index.js";
import type { SheetHatch, Vec2 } from "../../io/drawing/index.js";
import { ViewCache } from "../../features/drawing/view-cache.js";
import type { DrawingRender } from "../../rendering/drawing-scene.js";
import { errorsOf, hatchesOf, rendered } from "./view-session.js";

beforeAll(async () => {
  await new BrowserEngineHost().init();
});

beforeEach(() => {
  ViewCache.shared.clear();
});

/** The direction of a stroke, in degrees from the paper's X axis, within [0, 180). */
const degrees = ([a, b]: [Vec2, Vec2]) => {
  const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  return ((angle % 180) + 180) % 180;
};

/** Every stroke's angle, and the gaps between neighbouring lines of the pattern, of the hatches of one view. */
const measured = (hatches: SheetHatch[]) => {
  const strokes = hatches.flatMap((hatch) => Hatches.lines(hatch));
  const angles = strokes.map(degrees);
  const [first] = hatches;
  const turn = (first.pattern.angle * Math.PI) / 180;
  // How far across the pattern each stroke lies from the hatch's origin: whole multiples of the spacing, one apart for neighbours.
  const across = strokes.map(([a]) => -(a.x - first.origin.x) * Math.sin(turn) + (a.y - first.origin.y) * Math.cos(turn));
  const levels = [...new Set(across.map((value) => Math.round(value * 1e6) / 1e6))].sort((a, b) => a - b);
  const gaps = levels.slice(1).map((level, index) => level - levels[index]);
  // A level no cut face reaches — across a bore — leaves a gap of several spacings: every gap is a whole number of them.
  const offGrid = Math.max(...gaps.map((gap) => Math.abs(gap / first.pattern.spacing - Math.round(gap / first.pattern.spacing))));
  return { count: strokes.length, min: Math.min(...angles), max: Math.max(...angles), gapMin: Math.min(...gaps), offGrid };
};

const expectPattern = (drawing: DrawingRender, name: string, angle: number, spacing: number) => {
  const hatches = hatchesOf(drawing, name);
  expect(hatches.length, name).toBeGreaterThan(0);
  const read = measured(hatches);
  expect(read.count, name).toBeGreaterThan(10);
  expect(read.min, name).toBeCloseTo(angle, 6);
  expect(read.max, name).toBeCloseTo(angle, 6);
  expect(read.gapMin, name).toBeCloseTo(spacing, 6);
  expect(read.offGrid, name).toBeLessThan(1e-6);
  expect(hatches.every((hatch) => hatch.pattern.angle === angle && hatch.pattern.spacing === spacing), name).toBe(true);
  if (process.env.HATCH_ANGLE_LOG) {
    appendFileSync(process.env.HATCH_ANGLE_LOG, `${name}: stated ${angle}° / ${spacing} mm, ${read.count} strokes, angle ${read.min.toFixed(9)}…${read.max.toFixed(9)}°, least gap ${read.gapMin.toFixed(9)} mm\n`);
  }
  return read;
};

describe("the hatch of a section is drawn at the stated angle and spacing on the paper", () => {
  it("whichever way the section looks: upright, level, flipped", async () => {
    const drawing = await rendered(`
      sheet('A2');
      const plan = view(flange, 'top').at(120, 300).name('Plan');
      sectionView(plan).through([0, 0]).name('Upright default');
      sectionView(plan).through([0, 0]).vertical().hatch({ angle: 30, spacing: 3 }).name('Upright');
      sectionView(plan).through([0, 0]).horizontal().hatch({ angle: 30, spacing: 3 }).name('Level');
      sectionView(plan).through([0, 0]).horizontal().flip().hatch({ angle: 30, spacing: 3 }).name('Level flipped');
      sectionView(plan).through([0, 0]).vertical().flip().hatch({ angle: 60, spacing: 2 }).name('Upright flipped');
      sectionView(plan).through([-60, 0], [60, 0]).hatch({ angle: 120, spacing: 4 }).name('Two points');
    `);
    expect(errorsOf(drawing)).toEqual([]);
    expectPattern(drawing, "Upright default", 45, 3);
    expectPattern(drawing, "Upright", 30, 3);
    expectPattern(drawing, "Level", 30, 3);
    expectPattern(drawing, "Level flipped", 30, 3);
    expectPattern(drawing, "Upright flipped", 60, 2);
    expectPattern(drawing, "Two points", 120, 4);
  });

  it("for a stepped level section, an unfolded one and a half one", async () => {
    const drawing = await rendered(`
      sheet('A2');
      const plan = view(flange, 'top').at(120, 300).name('Plan');
      sectionView(plan).through(plan.feature('Bore').internalFaces(face().cylinder()), plan.feature('Holes').internalFaces(face().farthest('x'))).stepped().horizontal().hatch({ angle: 30, spacing: 3 }).name('Stepped level');
      sectionView(plan).through(plan.feature('Bore').internalFaces(face().cylinder()), plan.feature('Holes').internalFaces(face().farthest('x'))).stepped().vertical().hatch({ angle: 30, spacing: 3 }).name('Stepped upright');
      sectionView(plan).through([0, 60], [0, 0], [51.96, -30]).unfolded().hatch({ angle: 30, spacing: 3 }).name('Unfolded');
      sectionView(plan).through([0, 0]).horizontal().half().hatch({ angle: 30, spacing: 3 }).name('Half');
    `);
    expect(errorsOf(drawing)).toEqual([]);
    expectPattern(drawing, "Stepped level", 30, 3);
    expectPattern(drawing, "Stepped upright", 30, 3);
    expectPattern(drawing, "Unfolded", 30, 3);
    expectPattern(drawing, "Half", 30, 3);
  });

  it("at the view's scale the spacing stays millimetres of paper, and a detail of the section is hatched like it", async () => {
    const drawing = await rendered(`
      sheet('A2');
      const plan = view(flange, 'top').at(120, 300).scale(2, 1).name('Plan');
      const a = sectionView(plan).through([0, 0]).horizontal().hatch({ angle: 30, spacing: 3 }).name('Scaled');
      detailView(a).circle([-14, -20], 12).scale(5, 1).at(430, 120).name('Detail');
      detailView(a).rectangle([12, -28], [30, -10]).at(430, 300).name('Rectangle');
    `);
    expect(errorsOf(drawing)).toEqual([]);
    expectPattern(drawing, "Scaled", 30, 3);
    expectPattern(drawing, "Detail", 30, 3);
    expectPattern(drawing, "Rectangle", 30, 3);
  });

  it("and in the SVG the page is written as: Y runs down there, so a line rising to the right at 30° on the paper rises to the right on the screen", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const plan = view(flange, 'top').at(120, 200).name('Plan');
      sectionView(plan).through(plan.feature('Bore').internalFaces(face().cylinder()), plan.feature('Holes').internalFaces(face().farthest('x'))).stepped().horizontal().hatch({ angle: 30, spacing: 3 }).name('Stepped level');
    `);
    expect(errorsOf(drawing)).toEqual([]);
    const svg = SvgWriter.writeSheet(drawing.drawing.sheets[0]);
    const paths = [...svg.matchAll(/<path[^>]*data-hatch="30 3"[^>]*>/g)].map((match) => match[0]);
    expect(paths.length).toBeGreaterThan(0);
    const angles: number[] = [];
    for (const path of paths) {
      const d = /\sd="([^"]+)"/.exec(path)![1];
      for (const stroke of d.matchAll(/M\s*(-?[\d.]+)[ ,](-?[\d.]+)\s*L\s*(-?[\d.]+)[ ,](-?[\d.]+)/g)) {
        const [x1, y1, x2, y2] = stroke.slice(1).map(Number);
        // Screen Y runs down: turned back up, the stroke has the paper's angle. Ends are rounded, so only strokes long enough to tell.
        if (Math.hypot(x2 - x1, y2 - y1) > 2) {
          angles.push(degrees([{ x: x1, y: -y1 }, { x: x2, y: -y2 }]));
        }
      }
    }
    expect(angles.length).toBeGreaterThan(10);
    expect(Math.min(...angles)).toBeGreaterThan(29.9);
    expect(Math.max(...angles)).toBeLessThan(30.1);
  });
});
