// The placement pass of a sheet (`SheetPlacement`), through real drawings:
// what nobody placed keeps clear of the views, of what the user placed and
// of each other; what the user placed stays exactly where it was put.
//
// Every fixture drawing is held to the overlap check
// (`lib/drafting/overlap-check.ts`), and so are the two drawings the
// author made with the mouse and then edited the parts of, where the
// overlaps were first seen: they are written here as they were saved.

import { describe, it, expect } from "vitest";
import { DIMENSION_LAYER, CENTERLINE_LAYER, Hatches, SECTION_LAYER, SheetTexts, Sheets } from "../../io/drawing/index.js";
import type { DrawingBounds, SheetCurve, SheetText, Vec2 } from "../../io/drawing/index.js";
import { OverlapCheck } from "../../drafting/overlap-check.js";
import type { OverlapInput } from "../../drafting/overlap-check.js";
import { ViewCache } from "../../features/drawing/view-cache.js";
import { PROJECTED_VIEW_GAP_MM } from "../../features/drawing/view.js";
import type { DrawingRender } from "../../rendering/drawing-scene.js";
import { ViewSession, curvesOf, entitiesOf, errorsOf, hatchesOf, rendered, rowNamed, sessionOf, viewOf } from "./view-session.js";

/** A rendered sheet as the overlap check reads it. */
const checked = (drawing: DrawingRender, index = 0): OverlapInput => {
  const sheet = drawing.drawing.sheets[index];
  const rows = new Map(drawing.rows.map((row) => [row.id, row]));
  const input: { -readonly [K in keyof OverlapInput]: OverlapInput[K][number][] } = { texts: [], views: [], strokes: [], hatch: [] };
  for (const view of sheet.views) {
    const box = Sheets.bounds(view);
    if (box) {
      input.views.push({ id: view.id!, name: rows.get(view.id!)!.name, box });
    }
  }
  for (const entity of sheet.entities ?? []) {
    const row = rows.get(entity.source ?? "");
    if (!row) {
      // The border and the title block: nothing is placed on them.
      continue;
    }
    if (entity.kind === "hatch") {
      input.hatch.push(...Hatches.lines(entity));
    } else if (entity.kind === "text") {
      const dimension = row.dimension;
      // A value along a slanting line, or on a circle or an arc, may reach into the corner of its own view's box.
      const slanting = dimension?.frame?.type === "span" && Math.abs(dimension.frame.to[0] - dimension.frame.from[0]) > 1e-6 && Math.abs(dimension.frame.to[1] - dimension.frame.from[1]) > 1e-6;
      const over = dimension
        ? (dimension.view && (slanting || dimension.frame?.type !== "span") ? [dimension.view] : [])
        // A letter at a cutting line, or beside a detail's circle, is drawn on the parent.
        : row.properties?.parent ? [row.properties.parent] : [];
      const pinned = dimension ? dimension.own.labelAt : row.note ? row.note.own.at || !row.note.leader : false;
      input.texts.push({ name: `${row.name} "${entity.text}"`, corners: SheetTexts.box(entity, sheet.style), over, pinned });
    } else if (entity.kind === "curve" && entity.curve.kind === "line" && row.dimension) {
      input.strokes.push({ name: row.name, a: entity.curve.a, b: entity.curve.b, view: row.dimension.view, pinned: row.dimension.own.labelAt });
    }
  }
  return input;
};
const problemsOf = (drawing: DrawingRender) => OverlapCheck.problems(checked(drawing));

const boxOf = (text: SheetText, drawing: DrawingRender): DrawingBounds => {
  const corners = SheetTexts.box(text, drawing.drawing.sheets[0].style);
  return { min: { x: Math.min(...corners.map((c) => c.x)), y: Math.min(...corners.map((c) => c.y)) }, max: { x: Math.max(...corners.map((c) => c.x)), y: Math.max(...corners.map((c) => c.y)) } };
};
const textOf = (drawing: DrawingRender, name: string, text?: string): SheetText =>
  entitiesOf(drawing, name).find((entity): entity is SheetText => entity.kind === "text" && (text === undefined || entity.text === text))!;
const linesOf = (drawing: DrawingRender, name: string) =>
  curvesOf(drawing, name, DIMENSION_LAYER).filter((entity): entity is SheetCurve & { curve: { kind: "line"; a: Vec2; b: Vec2 } } => entity.curve.kind === "line");

describe("the fixture drawings — nothing lies on anything", () => {
  for (const entry of ["block", "block-section", "block-auxiliary", "bracket", "flange-sections", "plate", "shaft-break"]) {
    it(`${entry}.drawing.js`, async () => {
      const drawing = await new ViewSession(`${entry}.drawing.js`).render();
      expect(errorsOf(drawing)).toEqual([]);
      expect(problemsOf(drawing)).toEqual([]);
    });
  }
});

// The flange of the author's exit run, after the size edits that made the overlaps: bore 24, disc 16 thick, holes on a circle of 40.
const EXIT_FLANGE_PART = `
import { circle, cut, extrude, part, sketch } from 'fluidcad/core';
export const exitFlange = part('Exit flange', () => {
  sketch('top', () => { circle([0, 0], 100); });
  extrude(16).name('Disc');
  sketch('top', () => { circle([0, 0], 40); });
  extrude(30).name('Hub');
  sketch('top', () => { circle([0, 0], 24); });
  cut(-30).name('Centre bore');
  sketch('top', () => {
    for (const degrees of [90, 210, 330]) {
      const angle = (degrees * Math.PI) / 180;
      circle([40 * Math.cos(angle), 40 * Math.sin(angle)], 10);
    }
  });
  cut(-16).name('Bolt holes');
});`;
const EXIT_FLANGE = `
  sheet('A3', { standard: 'iso' });
  const top = view(exitFlange, 'top').name('View 1').at(110, 200);
  const section1 = sectionView(top).through(top.feature('Centre bore').internalFaces(face().cylinder())).vertical().flip().label('A').name('Section view 1').at(230, 200);
  const detail1 = detailView(section1).circle([12, 20], 14).label('C').name('Detail view 1').at(330, 120);
  const section2 = sectionView(top).through(top.feature('Centre bore').internalFaces(face().cylinder()), top.feature('Bolt holes').internalFaces(face().farthest('x'))).stepped().horizontal().label('B').name('Section view 2').at(110, 90);
  diameter(section1.feature('Centre bore').internalFaces(face().cylinder())).labelAt(0, -30);
  dimension(detail1.feature('Disc').startFaces(), detail1.feature('Disc').endFaces()).labelAt(0, 77).name('Thickness');
  dimension(top.feature('Centre bore').internalFaces(face().cylinder()).center(), top.feature('Bolt holes').internalFaces(face().below('xz')).center()).labelAt(-1, 59).name('Hole circle');
  diameter(section2.feature('Bolt holes').internalFaces(face().farthest('x'))).labelAt(0, 17);
  dimension(section2.feature('Disc').startEdges()).labelAt(-66, -18).name('Across');
  dimension(section2.feature('Disc').startFaces(), section2.feature('Disc').endFaces()).labelAt(0, 75);
  dimension(section2.feature('Disc').startFaces(), section2.feature('Hub').endFaces()).labelAt(0, -69);
  const detail2 = detailView(top).circle(top.feature('Bolt holes').internalFaces(face().below('xz')), 12).label('D').name('Detail view 2').at(330, 235);
`;
const exitFlange = (body = EXIT_FLANGE) => {
  const session = sessionOf(body);
  session.project.write("exit-flange.part.js", EXIT_FLANGE_PART);
  session.project.edit("scratch.drawing.js", "import { flange } from './flange.part.js';", "import { flange } from './flange.part.js';\nimport { exitFlange } from './exit-flange.part.js';");
  return session;
};

// The inch plate of the same run, on an American sheet: a section along its hole and a detail of the hole's wall.
const EXIT_PLATE_PART = `
import { circle, cut, extrude, line, part, sketch } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';
export const exitPlate = part('Exit plate', () => {
  sketch('top', () => {
    const corners = [[0, 0], [101.6, 0], [101.6, 50.8], [0, 50.8]];
    const sides = corners.map((corner, i) => line(corner, corners[(i + 1) % corners.length]));
    sides.forEach((side, i) => coincident(side.end(), sides[(i + 1) % sides.length].start()));
    fix(sides[0].start(), [0, 0]);
  });
  extrude(12.7).name('Plate');
  sketch('top', () => { circle([25.4, 25.4], 19.05); });
  cut(-12.7).name('Hole');
});`;
const EXIT_PLATE = `
  sheet('B', { standard: 'asme' });
  const top = view(exitPlate, 'top').name('View 1').at(99, 125);
  const section1 = sectionView(top).through(top.feature('Hole').internalFaces(face().cylinder())).horizontal().flip().label('A').name('Section view 1').at(99, 70);
  const detail1 = detailView(section1).circle(section1.feature('Hole').internalEdges().center(), 12).label('B').name('Detail view 1').at(300, 100);
  diameter(section1.feature('Hole').internalFaces(face().cylinder())).labelAt(0, 22);
  dimension(detail1.feature('Plate').startFaces(), detail1.feature('Plate').endFaces()).labelAt(0, 51);
`;
const exitPlate = (body = EXIT_PLATE) => {
  const session = sessionOf(body);
  session.project.write("exit-plate.part.js", EXIT_PLATE_PART);
  session.project.edit("scratch.drawing.js", "import { flange } from './flange.part.js';", "import { flange } from './flange.part.js';\nimport { exitPlate } from './exit-plate.part.js';");
  return session;
};

describe("the drawings the overlaps were seen on", () => {
  it("the flange: the cutting line's letter and arrow stand clear of the dimension the user placed beside the view", async () => {
    const drawing = await exitFlange().render();
    expect(errorsOf(drawing)).toEqual([]);
    expect(problemsOf(drawing)).toEqual([]);
    // Every dimension is where its statement put it.
    expect(rowNamed(drawing, "Hole circle").dimension!.labelAt).toEqual([-1, 59]);
    expect(rowNamed(drawing, "Across").dimension!.labelAt).toEqual([-66, -18]);
    // The B at the line's left end is off the 40's value and off its line.
    const forty = boxOf(textOf(drawing, "Hole circle"), drawing);
    const line = linesOf(drawing, "Hole circle")[0].curve;
    for (const letter of entitiesOf(drawing, "Section view 2").filter((entity): entity is SheetText => entity.kind === "text" && entity.text === "B")) {
      const room = boxOf(letter, drawing);
      expect(room.max.x < forty.min.x || room.min.x > forty.max.x || room.max.y < forty.min.y || room.min.y > forty.max.y).toBe(true);
      expect(Math.min(Math.abs(room.min.x - line.a.x), Math.abs(room.max.x - line.a.x))).toBeGreaterThan(1);
    }
  });

  it("the flange: the line the sheet may lengthen is carried past the dimension, and one whose ends the statement gives is not", async () => {
    const drawing = await exitFlange().render();
    // Stepped through its points: its ends are the sheet's. The left one is further out than the outline and the overshoot put it.
    const ends = rowNamed(drawing, "Section view 2").section!.path!.paper.map(([x]) => x);
    const outline = Sheets.bounds(viewOf(drawing, "View 1"))!;
    expect(Math.min(...ends)).toBeLessThan(outline.min.x - 8 - 1);
    expect(Math.max(...ends)).toBeCloseTo(outline.max.x + 8, 6);
    // A line through two stated points keeps them, whatever stands at its ends.
    const stated = await exitFlange(EXIT_FLANGE.replace(".stepped().horizontal().label('B')", ".label('B')").replace(
      "top.feature('Centre bore').internalFaces(face().cylinder()), top.feature('Bolt holes').internalFaces(face().farthest('x'))", "[-58, 0], [58, 0]")).render();
    expect(rowNamed(stated, "Section view 2").section!.path!.paper.map(([x]) => x)).toEqual([110 - 58, 110 + 58]);
  });

  it("the inch plate: the label under the section stands below the detail's circle", async () => {
    const drawing = await exitPlate().render();
    expect(errorsOf(drawing)).toEqual([]);
    expect(problemsOf(drawing)).toEqual([]);
    const circle = rowNamed(drawing, "Detail view 1").detail!.circle!.paper;
    const label = boxOf(textOf(drawing, "Section view 1", "SECTION A–A"), drawing);
    expect(label.max.y).toBeLessThan(circle.center[1] - circle.radius - 1);
    // Without the detail it is where a label always is: the style's gap under the view.
    const plain = await exitPlate(EXIT_PLATE.replace(/const detail1[^\n]*\n/, "").replace(/dimension\(detail1[^\n]*\n/, "")).render();
    const outline = Sheets.bounds(viewOf(plain, "Section view 1"))!;
    expect(boxOf(textOf(plain, "Section view 1", "SECTION A–A"), plain).max.y).toBeCloseTo(outline.min.y - 5, 6);
  });
});

describe("a dimension nobody placed", () => {
  const front = `
    sheet('A3');
    const front = view(flange, 'front').at(150, 150).name('Front');
  `;

  it("moves out when the part grows, and one with .labelAt() stays on its own frame", async () => {
    const session = sessionOf(`${front}
      dimension(front.feature('Disc').startFaces(), front.feature('Disc').endFaces()).name('Automatic');
      dimension(front.feature('Disc').startFaces(), front.feature('Disc').endFaces()).labelAt(0, -75).name('Pinned');
    `);
    const before = await session.render();
    const outline = Sheets.bounds(viewOf(before, "Front"))!;
    const automatic = (drawing: DrawingRender) => linesOf(drawing, "Automatic").map((line) => line.curve).find((line) => Math.abs(line.a.x - line.b.x) < 1e-9 && Math.abs(Math.abs(line.a.y - line.b.y) - 12) < 1e-6)!;
    // The style's offset outside the view, on its left.
    expect(automatic(before).a.x).toBeCloseTo(outline.min.x - 10, 6);
    expect(rowNamed(before, "Automatic").dimension).toMatchObject({ own: { labelAt: false } });

    session.project.edit("flange.part.js", "circle([0, 0], 100);", "circle([0, 0], 140);");
    const after = await session.render();
    const grown = Sheets.bounds(viewOf(after, "Front"))!;
    expect(grown.min.x).toBeCloseTo(outline.min.x - 20, 6);
    expect(automatic(after).a.x).toBeCloseTo(grown.min.x - 10, 6);
    // The pinned one reads the same label in the same frame: its statement is its place.
    expect(rowNamed(after, "Pinned").dimension!.labelAt).toEqual([0, -75]);
    expect(rowNamed(after, "Pinned").dimension!.frame).toEqual(rowNamed(before, "Pinned").dimension!.frame);
    expect(problemsOf(after)).toEqual([]);
  });

  it("stands in rows, the shorter nearer the view, whatever order they are written in", async () => {
    const rows = async (body: string) => {
      const drawing = await rendered(`${front}${body}`);
      return ["Thickness", "Height"].map((name) => Math.abs(rowNamed(drawing, name).dimension!.labelAt![1]));
    };
    const thickness = "dimension(front.feature('Disc').startFaces(), front.feature('Disc').endFaces()).name('Thickness');";
    const height = "dimension(front.feature('Disc').startFaces(), front.feature('Hub').endFaces()).name('Height');";
    const [near, far] = await rows(`${thickness}\n${height}`);
    expect(far - near).toBeCloseTo(8, 6);
    expect(await rows(`${height}\n${thickness}`)).toEqual([near, far]);
  });

  it("is not moved by a dimension added to another view, and keeps clear of one the user placed beside its own", async () => {
    const one = `${front}
      const top = projectedView(front, 'below').name('Top');
      dimension(front.feature('Disc').startFaces(), front.feature('Hub').endFaces()).name('Height');
    `;
    const alone = await rendered(one);
    const more = await rendered(`${one}
      diameter(top.feature('Hub').sideFaces()).name('Hub');
      dimension(top.feature('Holes').internalFaces(1).center(), top.feature('Holes').internalFaces(2).center()).name('Spread');
    `);
    expect(rowNamed(more, "Height").dimension!.labelAt).toEqual(rowNamed(alone, "Height").dimension!.labelAt);
    expect(problemsOf(more)).toEqual([]);

    // A dimension the user placed where the automatic one would stand: the automatic one takes the next row.
    const label = rowNamed(alone, "Height").dimension!.labelAt!;
    const taken = await rendered(`${one}
      dimension(front.feature('Disc').startFaces(), front.feature('Disc').endFaces()).labelAt(0, ${label[1]}).name('Placed');
    `);
    expect(rowNamed(taken, "Placed").dimension!.labelAt).toEqual([0, label[1]]);
    expect(Math.abs(rowNamed(taken, "Height").dimension!.labelAt![1]) - Math.abs(label[1])).toBeCloseTo(8, 6);
  });

  it("with .labelAt() is drawn the same whatever else is on the sheet", async () => {
    const pinned = "dimension(front.feature('Disc').startFaces(), front.feature('Hub').endFaces()).labelAt(3, -70).name('Pinned');";
    const drawn = (drawing: DrawingRender) => entitiesOf(drawing, "Pinned").map((entity) => ({ ...entity, source: "" }));
    const alone = await rendered(`${front}${pinned}`);
    const crowded = await rendered(`${front}
      const a = sectionView(front).through([0, 0]).name('Cut');
      dimension(front.feature('Disc').startFaces(), front.feature('Disc').endFaces());
      diameter(front.feature('Hub').sideFaces());
      note('TURNED').leader(front.feature('Hub').sideFaces());
      ${pinned}
    `);
    expect(rowNamed(crowded, "Pinned").dimension!.labelAt).toEqual([3, -70]);
    expect(drawn(crowded)).toEqual(drawn(alone));
  });

  it("on a circular detail is placed by the detail's boundary and draws its extension lines from the edges the detail shows", async () => {
    const drawing = await exitFlange().render();
    const circle = rowNamed(drawing, "Detail view 1").detail!.circle!.boundary;
    const lines = linesOf(drawing, "Thickness").map((line) => line.curve);
    // Upright extension lines, one from each face of the disc, each starting where the boundary cuts the face off — the style's blank after it.
    const extensions = lines.filter((line) => Math.abs(line.a.x - line.b.x) < 1e-9);
    expect(extensions).toHaveLength(2);
    for (const line of extensions) {
      const start = line.a.y < line.b.y ? line.a : line.b;
      expect(Math.hypot(start.x - circle.center[0], start.y - circle.center[1])).toBeLessThanOrEqual(circle.radius + 1 + 1e-6);
    }
    // Nobody placing it, it stands the style's offset above the boundary circle.
    const automatic = await exitFlange(EXIT_FLANGE.replace(".labelAt(0, 77).name('Thickness')", ".name('Thickness')")).render();
    const level = linesOf(automatic, "Thickness").map((line) => line.curve).find((line) => Math.abs(line.a.y - line.b.y) < 1e-9 && Math.abs(Math.abs(line.a.x - line.b.x) - 32) < 1e-6)!;
    expect(Math.abs(level.a.y - circle.center[1])).toBeCloseTo(circle.radius + 10, 6);
    expect(problemsOf(automatic)).toEqual([]);
  });
});

describe("a view's furniture", () => {
  const cut = `
    sheet('A3');
    const front = view(block, 'front').at(170, 210).name('Front');
    const a = sectionView(front).through(front.feature('Bore').internalFaces()).vertical().name('Cut');
  `;

  it("the label under a section moves down off a detail's circle, and is under the view by the style's gap without one", async () => {
    const plain = await rendered(cut);
    const outline = Sheets.bounds(viewOf(plain, "Cut"))!;
    expect(boxOf(textOf(plain, "Cut", "A–A"), plain).max.y).toBeCloseTo(outline.min.y - 5, 6);

    const detailed = await rendered(`${cut} detailView(a).circle([0, 8], 12).at(330, 150).name('Detail');`);
    const circle = rowNamed(detailed, "Detail").detail!.circle!.paper;
    const label = boxOf(textOf(detailed, "Cut", "A–A"), detailed);
    expect(label.max.y).toBeLessThan(circle.center[1] - circle.radius - 1.9);
    expect(label.max.y).toBeLessThan(outline.min.y - 5);
    expect(problemsOf(detailed)).toEqual([]);
  });

  it("the label goes below the dimension rows under its view", async () => {
    const drawing = await rendered(`${cut}
      const b = detailView(a).circle([0, 8], 12).at(330, 150).name('Detail');
      diameter(b.feature('Counterbore').internalFaces(face().cylinder())).name('Counterbore');
    `);
    const value = boxOf(textOf(drawing, "Counterbore"), drawing);
    const label = boxOf(textOf(drawing, "Detail", "B (2 : 1)"), drawing);
    expect(label.max.y).toBeLessThan(value.min.y);
    expect(problemsOf(drawing)).toEqual([]);
  });

  it("a detail's letter on a section stands off the hatch where a place beside the circle is free", async () => {
    const drawing = await rendered(`${cut} detailView(a).circle([0, 8], 12).at(330, 150).name('Detail');`);
    const letter = SheetTexts.box(textOf(drawing, "Detail", "B"), drawing.drawing.sheets[0].style);
    const strokes = hatchesOf(drawing, "Cut").flatMap((hatch) => Hatches.lines(hatch));
    expect(strokes.length).toBeGreaterThan(10);
    expect(strokes.filter(([p, q]) => OverlapCheck.segmentInside(p, q, letter) !== null)).toEqual([]);
    // It found such a place: no hatch had to be left out for it.
    expect(hatchesOf(drawing, "Cut").every((hatch) => hatch.gaps === undefined)).toBe(true);
  });

  it("hatch is left out round a text that lies on it, and is whole again when the text is gone", async () => {
    const body = (more: string) => `${cut} dimension(a.feature('Body').startFaces(), a.feature('Body').endFaces())${more}.name('Depth');`;
    const on = await rendered(body(".labelAt(-18, -3)"));
    const value = SheetTexts.box(textOf(on, "Depth"), on.drawing.sheets[0].style);
    const hatches = hatchesOf(on, "Cut");
    expect(hatches.some((hatch) => (hatch.gaps ?? []).length > 0)).toBe(true);
    const strokes = hatches.flatMap((hatch) => Hatches.lines(hatch));
    expect(strokes.filter(([p, q]) => OverlapCheck.segmentInside(p, q, value) !== null)).toEqual([]);
    // The same hatch without the gaps does run through it: the text is on the hatch.
    const whole = hatches.flatMap((hatch) => Hatches.lines({ ...hatch, gaps: undefined }));
    expect(whole.filter(([p, q]) => OverlapCheck.segmentInside(p, q, value) !== null).length).toBeGreaterThan(0);
    expect(strokes.length).toBeGreaterThan(whole.length);
    expect(problemsOf(on)).toEqual([]);

    const off = await rendered(body(""));
    expect(hatchesOf(off, "Cut").every((hatch) => hatch.gaps === undefined)).toBe(true);
  });

  it("a view's own center mark is left out where a statement draws one, and its centerline where a cutting line runs along it", async () => {
    const base = `
      sheet('A3');
      const top = view(block, 'top').at(150, 150).name('Top');
    `;
    const strokesAt = (drawing: DrawingRender, name: string, at: Vec2) => curvesOf(drawing, name, CENTERLINE_LAYER)
      .filter((entity) => entity.curve.kind === "line" && Math.hypot((entity.curve.a.x + entity.curve.b.x) / 2 - at.x, (entity.curve.a.y + entity.curve.b.y) / 2 - at.y) < 1e-6);
    // The bore at (20, 0): the view's own mark has a cross there.
    const own = await rendered(base);
    const centre = { x: 170, y: 150 };
    expect(strokesAt(own, "Top", centre)).toHaveLength(2);
    const marked = await rendered(`${base} centerMark(top.feature('Bore').internalFaces(face().cylinder())).name('Mark');`);
    expect(strokesAt(marked, "Top", centre)).toHaveLength(0);
    expect(strokesAt(marked, "Mark", centre)).toHaveLength(2);

    // A cutting line across the bore's centre: the arms of the mark along it are the line's to draw.
    const level = (drawing: DrawingRender) => curvesOf(drawing, "Top", CENTERLINE_LAYER)
      .filter((entity) => entity.curve.kind === "line" && Math.abs(entity.curve.a.y - 150) < 1e-6 && Math.abs(entity.curve.b.y - 150) < 1e-6 && Math.abs((entity.curve.a.x + entity.curve.b.x) / 2 - 170) < 30);
    expect(level(own).length).toBeGreaterThan(0);
    const sectioned = await rendered(`${base} sectionView(top).through(top.feature('Bore').internalFaces(face().cylinder())).horizontal().name('Cut');`);
    expect(level(sectioned)).toHaveLength(0);
    expect(curvesOf(sectioned, "Cut", SECTION_LAYER).length).toBeGreaterThan(0);
  });
});

describe("a view nobody placed", () => {
  const boxes = (drawing: DrawingRender, ...names: string[]) => names.map((name) => Sheets.bounds(viewOf(drawing, name))!);
  const apart = (a: DrawingBounds, b: DrawingBounds) => Math.max(a.min.x - b.max.x, b.min.x - a.max.x, a.min.y - b.max.y, b.min.y - a.max.y);

  it("a second section looking the same way lands beyond the first along the line of sight", async () => {
    const drawing = await rendered(`
      sheet('A3');
      const top = view(flange, 'top').at(110, 200).name('Top');
      sectionView(top).through([0, 0]).horizontal().name('First');
      sectionView(top).through([0, 35]).horizontal().name('Second');
    `);
    const [top, first, second] = boxes(drawing, "Top", "First", "Second");
    // Both below the parent, lined up with it; the second the same gap under the first.
    expect(viewOf(drawing, "First").at.x).toBe(110);
    expect(viewOf(drawing, "Second").at.x).toBe(110);
    expect(first.max.y).toBeCloseTo(top.min.y - PROJECTED_VIEW_GAP_MM, 6);
    expect(second.max.y).toBeCloseTo(first.min.y - PROJECTED_VIEW_GAP_MM, 6);
    expect(problemsOf(drawing)).toEqual([]);
  });

  it("a detail goes on to the right past a view that is where it would sit, and anywhere free when that line has no room", async () => {
    const body = (more: string) => `
      sheet('A3');
      const front = view(block, 'front').at(120, 200).name('Front');
      ${more}
      detailView(front).circle([20, 6], 14).name('Detail');
    `;
    const alone = await rendered(body(""));
    const [front, free] = boxes(alone, "Front", "Detail");
    expect(free.min.x).toBeCloseTo(front.max.x + PROJECTED_VIEW_GAP_MM, 6);
    // A view where the detail would sit.
    const blocked = await rendered(body("view(block, 'right').at(270, 200).name('Side');"));
    const [, side, moved] = boxes(blocked, "Front", "Side", "Detail");
    expect(apart(side, free)).toBeLessThan(0);
    expect(moved.min.x).toBeCloseTo(side.max.x + PROJECTED_VIEW_GAP_MM, 6);
    expect(moved.min.y).toBeCloseTo(free.min.y, 6);
    // A view that leaves no room to its right on that line: the detail is on the sheet all the same, clear of every view.
    const full = await rendered(body("view(block, 'top').at(290, 200).name('Plan');"));
    const [first, plan, placed] = boxes(full, "Front", "Plan", "Detail");
    expect(apart(placed, plan)).toBeGreaterThanOrEqual(10 - 1e-6);
    expect(apart(placed, first)).toBeGreaterThanOrEqual(10 - 1e-6);
    expect(rowNamed(full, "Detail").warnings).toEqual([]);
  });

  it("is placed from the views written before it alone, and projects nothing for it", async () => {
    const session = sessionOf(`
      sheet('A3');
      const top = view(flange, 'top').at(110, 200).name('Top');
      sectionView(top).through([0, 0]).horizontal().name('First');
      sectionView(top).through([0, 35]).horizontal().name('Second');
      dimension(top.feature('Holes').internalFaces(1).center(), top.feature('Holes').internalFaces(2).center());
    `);
    const first = await session.render();
    // The parent moves: every view follows, nothing is projected or cut again, and the placement is the same relative to it.
    ViewCache.shared.resetStats();
    session.project.edit("scratch.drawing.js", ".at(110, 200)", ".at(120, 190)");
    const moved = await session.render();
    expect(ViewCache.shared.getStats()).toMatchObject({ projections: 0 });
    expect(moved.cache.projections).toBe(0);
    expect(viewOf(moved, "Second").at).toEqual({ x: viewOf(first, "Second").at.x + 10, y: viewOf(first, "Second").at.y - 10 });
  });
});
