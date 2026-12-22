// Plain slabs (docs/workspace-panels-plan.md, WP 3.8): a flat plate of one
// thickness that no sheet metal tool built — an extruded panel, an imported
// plate — has a flat pattern when a request asks for the slabs
// (`slabs: true` on the `flat-patterns` provider and on the flat outputs):
// its outline and its holes, no bend, and the thickness found. A body that
// is no slab is listed with why. A request that does not ask is answered
// as it always was.

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import { join } from "path";
import { setupOC, render } from "../../setup.js";
import { getSceneManager } from "../../../scene-manager.js";
import { FileExport } from "../../../io/file-export.js";
import { FileImport, setAssetProvider } from "../../../io/file-import.js";
import type { Scene } from "../../../rendering/scene.js";
import type { Solid } from "../../../common/solid.js";
import load from "../../../core/load.js";
import sketch from "../../../core/sketch.js";
import extrude from "../../../core/extrude.js";
import cut from "../../../core/cut.js";
import fillet from "../../../core/fillet.js";
import select from "../../../core/select.js";
import part from "../../../core/part.js";
import { face } from "../../../filters/index.js";
import insert from "../../../core/insert.js";
import property from "../../../core/property.js";
import { line, circle } from "../../../core/2d/index.js";
import { coincident, fix } from "../../../core/constraints/index.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import { FlatPattern } from "../../../oc/sheet-metal/flat-pattern.js";
import { FlatPatterns } from "../../../features/sheet-metal/flat-pattern-service.js";
import { FlatPatternViews, type FlatPatternView } from "../../../features/sheet-metal/flat-pattern-view.js";
import type { FlatManifest } from "../../../features/sheet-metal/flat-manifest-output.js";
import { SlabSheets, type SlabRefusal } from "../../../features/sheet-metal/slab-sheet.js";
import { SheetModel } from "../../../features/sheet-metal/sheet-model.js";
import { viewerFaceIndex } from "../../helpers/sheet-metal-fixtures.js";
import { testRect } from "../../helpers/profiles.js";
import { exportable } from "../../io/helpers.js";

type Chain = any;

/** A closed outline through `points`, in order. */
function outline(points: [number, number][]): void {
  const lines = points.map((point, at) => line(point, points[(at + 1) % points.length]));
  lines.forEach((drawn, at) => coincident(drawn.end(), lines[(at + 1) % lines.length].start()));
  fix(lines[0].start(), points[0]);
}

/**
 * A 100 × 60 panel as a laser cutter takes it: a finger 5 long standing out
 * of its left side and a notch 5 deep in its right, both 20 wide, and two
 * holes — one 10 across low on the left, one 8 across in the middle.
 */
const PANEL: [number, number][] = [
  [0, 0], [100, 0], [100, 20], [95, 20], [95, 40], [100, 40], [100, 60], [0, 60], [0, 40], [-5, 40], [-5, 20], [0, 20],
];
const PANEL_AREA = 100 * 60 - Math.PI * 5 * 5 - Math.PI * 4 * 4;

function panel(thickness = 3, plane = "xy"): void {
  sketch(plane as any, () => {
    outline(PANEL);
    circle([25, 15], 10);
    circle([60, 30], 8);
  });
  extrude(thickness);
}

function solidsOf(scene: Scene): Solid[] {
  return scene.getAllSceneObjects()
    .filter(o => !o.isContainer())
    .flatMap(o => o.getShapes())
    .filter(shape => shape.isSolid()) as Solid[];
}

function errorsOf(scene: Scene): string[] {
  return scene.getAllSceneObjects().flatMap(o => o.getError() ? [`${o.getType()}: ${o.getError()}`] : []);
}

function flatsOf(scene: Scene, args: unknown = { slabs: true }): FlatPatternView[] {
  return getSceneManager().query<FlatPatternView[]>(scene, "flat-patterns", args);
}

function run(scene: Scene, id: string, request: { format: string; args?: unknown; options?: unknown }) {
  const outcome = getSceneManager().runOutput(scene, id, { baseName: "kit", ...request });
  if (outcome.ok === false) {
    throw new Error(`${id}: ${outcome.reason}`);
  }
  return outcome;
}

/** The middle of a loop's points. */
function middleOf(loop: [number, number][]): [number, number] {
  const sum = loop.reduce((at, point) => [at[0] + point[0], at[1] + point[1]], [0, 0]);
  return [sum[0] / loop.length, sum[1] / loop.length];
}

/** The slab read of the scene's only solid: its model, or why it is none. */
function slabOf(scene: Scene): SheetModel | SlabRefusal {
  const solids = solidsOf(scene);
  expect(solids).toHaveLength(1);
  const holder = scene.getAllSceneObjects().find(o => !o.isContainer() && o.getShapes().includes(solids[0]))!;
  return SlabSheets.of(solids[0], holder);
}

describe("plain slabs", () => {
  setupOC();
  let project: string;

  beforeAll(() => {
    project = fs.mkdtempSync(join(os.tmpdir(), "fluidcad-plain-slabs-"));
    fs.mkdirSync(join(project, "imports"));
    setAssetProvider(rel => {
      const file = join(project, rel);
      return fs.existsSync(file) ? fs.readFileSync(file) : null;
    });
    const keep = (name: string, build: () => void) => {
      getSceneManager().startScene();
      build();
      const solids = solidsOf(render());
      expect(solids).toHaveLength(1);
      const bytes = new TextEncoder().encode(FileExport.exportShapes(exportable(solids), { format: "step" }).data as string);
      expect(FileImport.importFile(project, name, bytes).contents).toEqual({ solids: 1, surfaces: 0, curves: 0 });
    };
    // A folded L made with the sheet metal tools: the STEP file keeps the shape, not the record.
    keep("folded-l.step", () => {
      sheetMetal(2);
      const base = tab(sketch("xy", () => { testRect(60, 40); }) as Chain) as Chain;
      flange(20, base.endEdges(0));
    });
    keep("panel.step", () => panel());
    getSceneManager().startScene();
  });

  afterAll(() => {
    FlatPattern.clearCache();
    setAssetProvider(null);
    fs.rmSync(project, { recursive: true, force: true });
  });

  describe("an extruded panel with holes, a finger and a notch", () => {
    it("is left out unless the request asks for slabs", () => {
      panel();
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(FlatPatterns.of(scene)).toEqual([]);
      expect(FlatPatternViews.of(scene, "mm")).toEqual([]);
      expect(flatsOf(scene, null)).toEqual([]);
      expect(flatsOf(scene, {})).toEqual([]);
      // `slabs: false` is the request that never named it: one answer, kept once.
      expect(flatsOf(scene, { slabs: false })).toBe(flatsOf(scene, { fixed: [] }));
      expect(getSceneManager().runOutput(scene, "flat-pattern", { format: "dxf", baseName: "kit" }))
        .toEqual({ ok: false, status: 400, reason: "This model has no sheet metal part to unfold." });
    });

    it("unfolds as its outline: one wall, no bend, the holes as inner loops, the thickness found", () => {
      panel();
      const scene = render();
      const [flat, ...others] = flatsOf(scene);
      expect(others).toEqual([]);
      expect(flat).toMatchObject({
        label: "Extrude 1", partName: null, slab: true, unit: "mm", thickness: 3, error: null,
        fixed: { wall: 0, label: "Extrude 1", explicit: false, face: null },
        size: { width: 105, height: 60 },
        cuts: [], bends: [],
      });
      expect(flat.area).toBeCloseTo(PANEL_AREA, 3);
      expect(flat.walls).toHaveLength(1);
      expect(flat.walls[0].faces).toHaveLength(2);
      // The outline, then the two holes; the notch and the finger are corners of the outline.
      expect(flat.loops).toHaveLength(3);
      const [outer, ...holes] = [...flat.loops].sort((a, b) => b.length - a.length === 0 ? 0 : a.length === 12 ? -1 : 1);
      expect(outer).toHaveLength(12);
      expect(holes.map(loop => loop.length)).toEqual([32, 32]);
    });

    it("is drawn as it is seen from above, its lower-left corner at the origin", () => {
      panel();
      const scene = render();
      const [flat] = flatsOf(scene);
      const outer = flat.loops.find(loop => loop.length === 12)!;
      // The finger reaches x = −5 in the model: the flat starts there.
      const moved = PANEL.map(([x, y]) => [x + 5, y]);
      for (const corner of moved) {
        expect(outer.some(point => Math.abs(point[0] - corner[0]) < 1e-6 && Math.abs(point[1] - corner[1]) < 1e-6)).toBe(true);
      }
      const middles = flat.loops.filter(loop => loop !== outer).map(middleOf).sort((a, b) => a[0] - b[0]);
      expect(middles[0][0]).toBeCloseTo(30, 3);
      expect(middles[0][1]).toBeCloseTo(15, 3);
      expect(middles[1][0]).toBeCloseTo(65, 3);
      expect(middles[1][1]).toBeCloseTo(30, 3);
    });

    it("has the thickness it was extruded to, whichever way it stands", () => {
      for (const [plane, thickness] of [["xy", 3], ["xz", 4.5], ["yz", 12]] as const) {
        getSceneManager().startScene();
        panel(thickness, plane);
        const [flat] = flatsOf(render());
        expect(flat.error).toBeNull();
        expect(flat.thickness).toBeCloseTo(thickness, 9);
        expect(flat.size).toEqual({ width: 105, height: 60 });
        expect(flat.area).toBeCloseTo(PANEL_AREA, 3);
        // Drawn as its sketch was: seen from above, from the front, from the right — never mirrored.
        const low = flat.loops.filter(loop => loop.length === 32).map(middleOf).sort((a, b) => a[0] - b[0])[0];
        expect([Math.round(low[0]), Math.round(low[1])]).toEqual([30, 15]);
      }
    });

    it("lies on the face a request picks: the other face gives the same blank turned over", () => {
      panel();
      const scene = render();
      const [slab] = FlatPatterns.of(scene, [], { slabs: true });
      const model = slab.model!;
      expect([model.walls.length, model.bends.length, model.foreign.length, model.thickness]).toEqual([1, 0, 0, 3]);
      expect(model.rim).toHaveLength(14);
      const other = viewerFaceIndex(slab.solid, model.walls[0].facesB[0]);
      const [turned] = flatsOf(scene, { slabs: true, fixed: [{ face: other }] });
      expect(turned.fixed).toMatchObject({ wall: 0, explicit: true });
      expect(turned.size).toEqual({ width: 105, height: 60 });
      expect(turned.area).toBeCloseTo(PANEL_AREA, 3);
      const low = turned.loops.filter(loop => loop.length === 32).map(middleOf).sort((a, b) => a[1] - b[1])[0];
      // Turned over about the flat's y: the hole low on the left is low on the right.
      expect(low[0]).toBeCloseTo(105 - 30, 3);
      expect(low[1]).toBeCloseTo(15, 3);
      // A face on the thickness is no wall's, as on a sheet metal part.
      const [rim] = flatsOf(scene, { slabs: true, fixed: [{ face: viewerFaceIndex(slab.solid, model.rim[0]) }] });
      expect(rim.error).toMatchObject({ reason: "fixed-not-wall" });
    });

    it("is written as a DXF and an SVG with its outline and holes, and listed in the manifest", () => {
      panel();
      const scene = render();
      const dxf = run(scene, "flat-pattern", { format: "dxf", args: { slabs: true } });
      expect(dxf.files[0].fileName).toBe("kit-flat.dxf");
      expect(dxf.info).toEqual({ part: "Extrude 1" });
      const text = dxf.files[0].data as string;
      expect(text).toContain("OUTER");
      expect(text).toContain("INNER");
      // Twelve straight edges of the outline, the two holes as circles, and no bend line.
      expect(text.match(/^LINE\r?$/gm)).toHaveLength(12);
      expect(text.match(/^CIRCLE\r?$/gm)).toHaveLength(2);
      expect(text).not.toContain("BEND");
      const svg = run(scene, "flat-pattern", { format: "svg", args: { slabs: true } });
      expect(svg.files[0].fileName).toBe("kit-flat.svg");
      const manifest: FlatManifest = JSON.parse(run(scene, "flat-manifest", { format: "json", args: { slabs: true } }).files[0].data as string);
      expect(manifest).toEqual({
        unit: "mm",
        parts: [{
          part: "Extrude 1", file: "kit-flat.dxf", quantity: 1, material: null, properties: {},
          thickness: 3, size: { width: 105, height: 60 }, origin: [-5, 0],
        }],
      });
    });

    it("stays a slab through a cut that goes through it", () => {
      panel();
      sketch(select(face().onPlane("xy", 3)) as Chain, () => { testRect(10, 10, { at: [40, 40] }); });
      cut();
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const [flat] = flatsOf(scene);
      expect(flat.error).toBeNull();
      // Named after the feature that made the plate, whatever was cut from it since.
      expect(flat.label).toBe("Extrude 1");
      expect(flat.loops).toHaveLength(4);
      expect(flat.area).toBeCloseTo(PANEL_AREA - 100, 3);
    });

    it("is read the same from a STEP file", () => {
      load("panel.step");
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const [flat] = flatsOf(scene);
      expect(flat).toMatchObject({ slab: true, thickness: 3, error: null, size: { width: 105, height: 60 } });
      expect(flat.area).toBeCloseTo(PANEL_AREA, 3);
      expect(flat.loops).toHaveLength(3);
    });
  });

  describe("a body that is no slab is listed with why", () => {
    const WHAT = "A plain slab is a flat plate of one thickness, cut square through: two parallel flat sides, and every edge face square to them.";

    it("a wedge: its thickness is not the same everywhere", () => {
      // 100 long, 3 thick at one end and 6 at the other, 60 wide: a prism only along its width.
      sketch("xz", () => { outline([[0, 0], [100, 0], [100, 6], [0, 3]]); });
      extrude(60);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const refusal = slabOf(scene) as SlabRefusal;
      expect(refusal.cause).toBe("tapered");
      const [flat] = flatsOf(scene);
      expect(flat).toMatchObject({ label: "Extrude 1", slab: true, thickness: 0, size: null, area: null, loops: [], walls: [], bends: [] });
      expect(flat.fixed).toEqual({ wall: null, label: null, explicit: false, face: null });
      expect(flat.error).toEqual({
        reason: "not-a-slab",
        message: `This body is not a flat sheet: a face is tilted against its largest flat face, as a taper, a draft or a chamfer is, so it has no single thickness.\nHint: ${WHAT}`,
        hint: WHAT,
        // The faces that are neither in the plane of the largest one nor square to it.
        faces: [0, 2, 3],
      });
    });

    it("a stepped plate: more than one thickness", () => {
      sketch("xz", () => { outline([[0, 0], [100, 0], [100, 3], [50, 3], [50, 6], [0, 6]]); });
      extrude(60);
      const scene = render();
      expect((slabOf(scene) as SlabRefusal).cause).toBe("stepped");
      const [flat] = flatsOf(scene);
      expect(flat.error).toEqual({
        reason: "not-a-slab",
        message: "This body is not a flat sheet: it has a step or a pocket, so more than one thickness.\nHint: Cut a pocket through the whole plate, or make the stepped piece a part of its own: a slab has one thickness.",
        hint: "Cut a pocket through the whole plate, or make the stepped piece a part of its own: a slab has one thickness.",
        faces: [expect.any(Number)],
      });
    });

    it("a plate with a pocket that is not cut through", () => {
      panel();
      sketch(select(face().onPlane("xy", 3)) as Chain, () => { testRect(10, 10, { at: [40, 40] }); });
      cut(1);
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect((slabOf(scene) as SlabRefusal).cause).toBe("stepped");
      expect(flatsOf(scene)[0].error?.faces).toHaveLength(1);
    });

    it("a folded part imported from STEP: bent, and to be built with sheet metal tools", () => {
      load("folded-l.step");
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect((slabOf(scene) as SlabRefusal).cause).toBe("curved");
      const [flat] = flatsOf(scene);
      expect(flat.error).toMatchObject({
        reason: "not-a-slab",
        message: expect.stringMatching(/^This body is not a flat sheet: it has rounded faces that do not run straight through it, as a bend or a rounded edge has\.\nHint: /),
        hint: "A bent part unfolds when it is built with sheet metal tools: start it with tab() or contourFlange(). A flat plate is cut square through: take the fillet or the countersink off it.",
      });
      // The two faces of the bend.
      expect(flat.error!.faces).toHaveLength(2);
    });

    it("a plate with a rounded edge", () => {
      sketch("xy", () => { testRect(60, 40); });
      const plate = extrude(3) as Chain;
      fillet(1, plate.endEdges());
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect((slabOf(scene) as SlabRefusal).cause).toBe("curved");
    });

    it("a rod: thicker between its flat ends than they are wide; a disc of the same width is a slab", () => {
      sketch("xy", () => { circle([0, 0], 30); });
      extrude(50);
      const scene = render();
      expect((slabOf(scene) as SlabRefusal).cause).toBe("bar");
      expect(flatsOf(scene)[0].error).toMatchObject({
        reason: "not-a-slab",
        message: expect.stringMatching(/^This body is not a flat sheet: it is thicker between its two flat faces than those faces are wide, as a rod, a bar or a standoff is\./),
        faces: [],
      });
      getSceneManager().startScene();
      sketch("xy", () => { circle([0, 0], 30); });
      extrude(12);
      const [disc] = flatsOf(render());
      expect(disc).toMatchObject({ error: null, thickness: 12, size: { width: 30, height: 30 } });
      // A block cut to a cube is as thick as it is wide, and still a slab.
      getSceneManager().startScene();
      sketch("xy", () => { testRect(10, 10); });
      extrude(10);
      expect(flatsOf(render())[0]).toMatchObject({ error: null, thickness: 10 });
    });

    it("is refused by the flat pattern output in the same words, and written by none", () => {
      sketch("xz", () => { outline([[0, 0], [100, 0], [100, 6], [0, 3]]); });
      extrude(60);
      const scene = render();
      const reason = flatsOf(scene)[0].error!.message;
      expect(getSceneManager().runOutput(scene, "flat-pattern", { format: "dxf", baseName: "kit", args: { slabs: true } }))
        .toEqual({ ok: false, status: 422, reason });
      expect(getSceneManager().runOutput(scene, "flat-pattern", { format: "dxf", baseName: "kit", args: { slabs: true, part: "Extrude 1" } }))
        .toEqual({ ok: false, status: 422, reason });
      expect(getSceneManager().runOutput(scene, "flat-manifest", { format: "json", baseName: "kit", args: { slabs: true } }))
        .toEqual({ ok: false, status: 422, reason });
    });
  });

  describe("beside sheet metal parts", () => {
    it("a sheet metal part is unfolded as it always is, and a plate beside it as a slab", () => {
      const tray = part("tray", () => {
        sheetMetal(2);
        const base = tab(sketch("xy", () => { testRect(100, 60); }) as Chain) as Chain;
        flange(20, base.endEdges());
      });
      const cover = part("cover", () => {
        sketch("xy", () => { testRect(80, 40, { at: [0, 100] }); });
        extrude(1.5);
      });
      void tray;
      void cover;
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      const alone = flatsOf(scene, {});
      expect(alone.map(flat => flat.label)).toEqual(["tray"]);
      const both = flatsOf(scene);
      expect(both.map(flat => [flat.label, flat.slab, flat.thickness, flat.bends.length])).toEqual([["tray", undefined, 2, 4], ["cover", true, 1.5, 0]]);
      // The sheet metal part's answer does not change with the slabs asked for.
      expect(both[0]).toEqual(alone[0]);
      expect(run(scene, "flat-pattern", { format: "dxf", args: { slabs: true, part: "cover" } }).files[0].fileName).toBe("kit-cover-flat.dxf");
      expect(run(scene, "flat-pattern", { format: "dxf" }).files[0].fileName).toBe("kit-flat.dxf");
    });

    it("rejects a slabs that is no true or false", () => {
      panel();
      const scene = render();
      expect(() => flatsOf(scene, { slabs: "yes" })).toThrow("slabs must be true or false");
      for (const id of ["flat-pattern", "flat-manifest"]) {
        expect(getSceneManager().runOutput(scene, id, { format: id === "flat-pattern" ? "dxf" : "json", baseName: "kit", args: { slabs: 1 } }))
          .toMatchObject({ ok: false, status: 400, reason: expect.stringContaining("slabs must be true or false") });
      }
    });
  });

  describe("more parts than the engine once kept patterns of (#125)", () => {
    /** `count` plates 10 × 8 × 1 side by side, each its own body, rendered. */
    const plates = (count: number) => {
      for (let i = 0; i < count; i++) {
        sketch("xy", () => { testRect(10, 8, { at: [12 * i, 0] }); });
        extrude(1).new();
      }
      return render();
    };

    for (const count of [64, 65]) {
      it(`${count} plates in one request each have their flat, and again on the next request`, () => {
        const scene = plates(count);
        // The patterns a request holds, every one alive while it reads them: the first is not freed for the last.
        for (const pass of [1, 2]) {
          const parts = FlatPatterns.of(scene, [], { slabs: true });
          expect(parts, `pass ${pass}`).toHaveLength(count);
          for (const part of parts) {
            expect(part.error).toBeNull();
            expect(part.pattern!.faces[0].isReleased()).toBe(false);
          }
        }
        const first = FlatPatterns.of(scene, [], { slabs: true }).map(part => part.pattern);
        // Nothing is unfolded twice: the next request reads the same patterns.
        expect(FlatPatterns.of(scene, [], { slabs: true }).map(part => part.pattern)).toEqual(first);
        expect(FlatPatterns.of(scene, [], { slabs: true })[0].pattern).toBe(first[0]);
        const views = FlatPatternViews.of(scene, "mm", [], { slabs: true });
        expect(views).toHaveLength(count);
        for (const view of views) {
          expect(view).toMatchObject({ slab: true, error: null, thickness: 1, size: { width: 10, height: 8 } });
        }
        // Each is written: the first part's, which the 65th once freed, and the last.
        for (const view of [views[0], views[count - 1]]) {
          const svg = run(scene, "flat-pattern", { format: "svg", args: { slabs: true, part: view.shapeId } });
          expect(svg.files).toHaveLength(1);
        }
      });
    }
  });

  describe("parts whose names make the same file name", () => {
    /** A `width` × 8 plate 1 thick at `x`, a body of its own. */
    const plate = (x: number, width: number) => {
      sketch("xy", () => { testRect(width, 8, { at: [x, 0] }); });
      extrude(1).new();
    };

    /**
     * Every flat a request lists, written one run each as the CLI and the
     * export dialog do: the names, each file's flat told by its width, and
     * the manifest's rows as `[file, width]`.
     */
    const writeAll = (scene: Scene, format: "dxf" | "svg") => {
      const views = flatsOf(scene).filter(view => view.error === null);
      const written = views.map(view => {
        const { files } = run(scene, "flat-pattern", { format, args: { slabs: true, part: view.shapeId } });
        expect(files).toHaveLength(1);
        return [files[0].fileName, view.size!.width];
      });
      const manifest: FlatManifest = JSON.parse(run(scene, "flat-manifest", { format: "json", args: { slabs: true }, options: { files: format } }).files[0].data as string);
      expect(manifest.parts.map(row => [row.file, row.size.width])).toEqual(written);
      return written;
    };

    it("three plates of one part are three files, numbered from the second, and the manifest names each", () => {
      part("Plates", () => { plate(0, 10); plate(20, 11); plate(40, 12); });
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(flatsOf(scene).map(view => view.label)).toEqual(["Plates", "Plates", "Plates"]);
      expect(writeAll(scene, "svg")).toEqual([["kit-plates-flat.svg", 10], ["kit-plates-2-flat.svg", 11], ["kit-plates-3-flat.svg", 12]]);
      expect(writeAll(scene, "dxf")).toEqual([["kit-plates-flat.dxf", 10], ["kit-plates-2-flat.dxf", 11], ["kit-plates-3-flat.dxf", 12]]);
    });

    it("a number never takes another part's name, and a name one part alone makes is left as it is", () => {
      part("Plate", () => { plate(0, 10); plate(20, 11); });
      part("Plate 2", () => { plate(40, 12); });
      part("Side panel", () => { plate(60, 13); });
      part("side-panel", () => { plate(80, 14); });
      part("Lid", () => { plate(100, 15); });
      part("LID", () => { plate(120, 16); });
      part("Cover", () => { plate(140, 17); });
      const scene = render();
      expect(errorsOf(scene)).toEqual([]);
      expect(writeAll(scene, "svg")).toEqual([
        ["kit-plate-flat.svg", 10], ["kit-plate-3-flat.svg", 11], ["kit-plate-2-flat.svg", 12],
        ["kit-side-panel-flat.svg", 13], ["kit-side-panel-2-flat.svg", 14],
        ["kit-lid-flat.svg", 15], ["kit-lid-2-flat.svg", 16],
        ["kit-cover-flat.svg", 17],
      ]);
    });
  });

  describe("an assembly of panels modelled as plain extrudes", () => {
    /** A box of laser-cut panels: two sides, a base, and a standoff that is no panel. */
    function kit(): Scene {
      getSceneManager().startScene();
      const scene = getSceneManager().startAssemblyScene();
      const side = part("side", () => {
        panel(3, "xz");
        property("Grain", "grain", "x");
      }).material("fluidcad-aluminium-6061");
      const base = part("base", () => {
        sketch("xy", () => { testRect(100, 80); });
        extrude(3);
      });
      const standoff = part("standoff", () => {
        sketch("xy", () => { circle([0, 0], 8); });
        const post = extrude(20) as Chain;
        fillet(1, post.endEdges());
      });
      insert(base).grounded();
      insert(side).translate(0, 0, 3);
      insert(side).translate(0, 77, 3).name("far side");
      insert(standoff).translate(50, 40, 3);
      insert(standoff).translate(20, 40, 3);
      render();
      return scene;
    }

    it("has no flat unless slabs are asked for", () => {
      const scene = kit();
      expect(flatsOf(scene, {})).toEqual([]);
    });

    it("lists each panel once with its quantity, in the part's own frame, and the bodies that are no panel with why", () => {
      const scene = kit();
      const flats = flatsOf(scene);
      expect(flats.map(flat => [flat.label, flat.quantity, flat.slab, flat.error?.reason ?? null])).toEqual([
        ["base", 1, true, null],
        ["side", 2, true, null],
        ["standoff", 2, true, "not-a-slab"],
      ]);
      const [base, side] = flats;
      expect(side.instances).toEqual([{ id: "inst-1", name: "side" }, { id: "inst-2", name: "far side" }]);
      expect(side).toMatchObject({ thickness: 3, size: { width: 105, height: 60 } });
      expect(side.area).toBeCloseTo(PANEL_AREA, 3);
      expect(side.loops).toHaveLength(3);
      expect(base).toMatchObject({ thickness: 3, size: { width: 100, height: 80 }, area: 8000 });
    });

    it("writes a file a panel and a manifest of the panels, the other bodies left out with a warning", () => {
      const scene = kit();
      expect(getSceneManager().runOutput(scene, "flat-pattern", { format: "dxf", baseName: "kit", args: { slabs: true } })).toEqual({
        ok: false, status: 400, reason: "This model has 2 sheet metal parts; say which to export (part): base, side.", details: { parts: ["base", "side"] },
      });
      const side = run(scene, "flat-pattern", { format: "dxf", args: { slabs: true, part: "side" } });
      expect(side.files[0].fileName).toBe("kit-side-flat.dxf");
      expect(side.info).toEqual({ part: "side", quantity: 2 });
      expect(getSceneManager().runOutput(scene, "flat-pattern", { format: "dxf", baseName: "kit", args: { slabs: true, part: "standoff" } }))
        .toMatchObject({ ok: false, status: 422, reason: expect.stringContaining("This body is not a flat sheet") });
      const written = run(scene, "flat-manifest", { format: "json", args: { slabs: true } });
      const manifest: FlatManifest = JSON.parse(written.files[0].data as string);
      expect(manifest.parts.map(row => [row.part, row.file, row.quantity, row.material, row.properties, row.thickness])).toEqual([
        ["base", "kit-base-flat.dxf", 1, null, {}, 3],
        ["side", "kit-side-flat.dxf", 2, "fluidcad-aluminium-6061", { grain: "x" }, 3],
      ]);
      expect(written.info).toEqual({ parts: ["base", "side"] });
      expect(written.warnings).toEqual([
        expect.stringMatching(/^standoff is left out: This body is not a flat sheet: /),
      ]);
    });
  });
});
