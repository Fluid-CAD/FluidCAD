// Sheet metal flats of an assembly (docs/workspace-panels-plan.md, WP 3.9):
// the `flat-patterns` provider lists each part template the assembly
// inserts once — a part as one insert() built it, so a configuration is its
// own — in the part's own frame, with `quantity`, the instances the tree
// holds. The `flat-pattern` output writes one file a part on an assembly
// too, and `flat-manifest` lists those files with how many to cut, the
// material, the part's property() values, the thickness, the size and where
// each flat sits from its part's origin. A part scene's answers are as
// they were.

import { describe, it, expect, afterAll } from "vitest";
import { setupOC, render } from "../../setup.js";
import { getSceneManager } from "../../../scene-manager.js";
import type { Scene } from "../../../rendering/scene.js";
import sketch from "../../../core/sketch.js";
import part from "../../../core/part.js";
import assembly from "../../../core/assembly.js";
import insert from "../../../core/insert.js";
import param from "../../../core/param.js";
import property from "../../../core/property.js";
import configurations from "../../../core/configurations.js";
import sheetMetal from "../../../core/sheet-metal/sheet-metal.js";
import tab from "../../../core/sheet-metal/tab.js";
import flange from "../../../core/sheet-metal/flange.js";
import { FlatPattern } from "../../../oc/sheet-metal/flat-pattern.js";
import { FlatPatterns } from "../../../features/sheet-metal/flat-pattern-service.js";
import type { FlatPatternView } from "../../../features/sheet-metal/flat-pattern-view.js";
import type { FlatManifest } from "../../../features/sheet-metal/flat-manifest-output.js";
import { viewerFaceIndex } from "../../helpers/sheet-metal-fixtures.js";
import { testRect } from "../../helpers/profiles.js";

/** A 100 × 60 tray, 2 thick, with a 20 flange round its outline, in steel and powder coated. */
function trayDefinition() {
  return part("tray", () => {
    sheetMetal(2);
    const base = tab(sketch("xy", () => { testRect(100, 60); })) as any;
    flange(20, base.endEdges());
    property("Finish", "finish", "powder");
    property("Holes", "holes", [6, 8]);
  }).material("fluidcad-steel-1020");
}

/** An 80 × 40 plate, 1.5 thick, its corner at (10, 5) from the part's origin, in aluminium. */
function plateDefinition() {
  return part("plate", () => {
    sheetMetal(1.5);
    tab(sketch("xy", () => { testRect(80, 40, { at: [10, 5] }); }));
    property("Grain", "grain", "x");
  }).material("fluidcad-aluminium-6061");
}

/** Two trays and a plate, placed and turned in the assembly. */
function rig(): Scene {
  getSceneManager().startScene();
  const scene = getSceneManager().startAssemblyScene();
  const tray = trayDefinition();
  const plate = plateDefinition();
  insert(tray).grounded();
  insert(tray).translate(200, 0, 0).rotate("z", 90).name("right tray");
  insert(plate).translate(0, 200, 50).rotate("x", 90);
  render();
  return scene;
}

function flatsOf(scene: Scene, args: unknown = {}): FlatPatternView[] {
  return getSceneManager().query<FlatPatternView[]>(scene, "flat-patterns", args);
}

function run(scene: Scene, id: string, request: { format: string; args?: unknown; options?: unknown }) {
  const outcome = getSceneManager().runOutput(scene, id, { baseName: "rig", ...request });
  if (outcome.ok === false) {
    throw new Error(`${id}: ${outcome.reason}`);
  }
  return outcome;
}

function manifestOf(scene: Scene, request: { args?: unknown; options?: unknown } = {}): FlatManifest {
  const { files } = run(scene, "flat-manifest", { format: "json", ...request });
  expect(files).toHaveLength(1);
  return JSON.parse(files[0].data as string);
}

describe("sheet metal flats of an assembly", () => {
  setupOC();
  afterAll(() => FlatPattern.clearCache());

  it("list each part once, in its own frame, with the instances the assembly holds", () => {
    const scene = rig();
    const flats = flatsOf(scene);
    expect(flats.map(flat => [flat.label, flat.quantity])).toEqual([["tray", 2], ["plate", 1]]);
    const [tray, plate] = flats;
    expect(tray.instances).toEqual([{ id: "inst-0", name: "tray" }, { id: "inst-1", name: "right tray" }]);
    expect(plate.instances).toEqual([{ id: "inst-2", name: "plate" }]);
    expect(tray).not.toHaveProperty("configuration");
    // In the part's own frame: wherever and however an instance sits, the flat is the part's.
    expect(plate.size).toEqual({ width: 80, height: 40 });
    expect(plate.thickness).toBe(1.5);
    expect(tray.thickness).toBe(2);
    expect(tray.error).toBeNull();
    expect(tray.bends).toHaveLength(4);
    expect(FlatPatterns.of(scene).map(flat => flat.inserted?.instances.length)).toEqual([2, 1]);
  });

  it("write the manifest: each part's file, quantity, material, properties, thickness, size and origin", () => {
    const scene = rig();
    const [tray, plate] = flatsOf(scene);
    const manifest = manifestOf(scene);
    expect(manifest.unit).toBe("mm");
    expect(manifest.parts).toEqual([
      {
        part: "tray",
        file: "rig-tray-flat.dxf",
        quantity: 2,
        instances: [{ id: "inst-0", name: "tray" }, { id: "inst-1", name: "right tray" }],
        material: "fluidcad-steel-1020",
        properties: { finish: "powder", holes: [6, 8] },
        thickness: 2,
        size: tray.size,
        origin: [expect.closeTo(-16.5553, 3), expect.closeTo(-16.5553, 3)],
      },
      {
        part: "plate",
        file: "rig-plate-flat.dxf",
        quantity: 1,
        instances: [{ id: "inst-2", name: "plate" }],
        material: "fluidcad-aluminium-6061",
        properties: { grain: "x" },
        thickness: 1.5,
        size: { width: 80, height: 40 },
        // The plate's corner is at (10, 5) from its part's origin, and the flat's lower-left corner is that corner.
        origin: [10, 5],
      },
    ]);
    const { files, info } = run(scene, "flat-manifest", { format: "json" });
    expect(files[0]).toMatchObject({ fileName: "rig-flat-manifest.json", mime: "application/json" });
    expect(info).toEqual({ parts: ["tray", "plate"] });
  });

  it("name each part's file as the flat pattern export names it, in the format the manifest is told", () => {
    const scene = rig();
    for (const files of ["dxf", "svg"] as const) {
      const manifest = manifestOf(scene, { options: { files } });
      for (const row of manifest.parts) {
        const written = run(scene, "flat-pattern", { format: files, args: { part: row.part } });
        expect(written.files[0].fileName).toBe(row.file);
        expect(written.info).toEqual({ part: row.part, quantity: row.quantity });
      }
    }
    expect(getSceneManager().runOutput(scene, "flat-manifest", { format: "json", baseName: "rig", options: { files: "step" } }))
      .toMatchObject({ ok: false, status: 400 });
  });

  it("write a flat pattern of an assembly a part at a time, the part named by its label", () => {
    const scene = rig();
    const [tray] = flatsOf(scene);
    expect(getSceneManager().runOutput(scene, "flat-pattern", { format: "dxf", baseName: "rig" })).toEqual({
      ok: false, status: 400, reason: "This model has 2 sheet metal parts; say which to export (part): tray, plate.", details: { parts: ["tray", "plate"] },
    });
    const byLabel = run(scene, "flat-pattern", { format: "dxf", args: { part: "Tray" } });
    const byId = run(scene, "flat-pattern", { format: "dxf", args: { part: tray.shapeId } });
    expect(byLabel.files[0].data).toBe(byId.files[0].data);
    expect(byLabel.files[0].data as string).toContain("BEND_UP");
  });

  it("list a configuration and values set at the insert as parts of their own, counted through nested assemblies", () => {
    getSceneManager().startScene();
    const scene = getSceneManager().startAssemblyScene();
    const tray = part("tray", () => {
      configurations({ Long: { Length: 150 } });
      const length = param("Length", 100);
      sheetMetal(2);
      const base = tab(sketch("xy", () => { testRect(length, 60); })) as any;
      flange(20, base.endEdges());
    });
    const plate = plateDefinition();
    const pair = assembly("pair", () => ({ plate: insert(plate), tray: insert(tray).translate(0, 0, 100) }));
    insert(tray).grounded();
    insert(tray, "Long").translate(300, 0, 0);
    insert(tray, { Length: 120 }).translate(600, 0, 0);
    insert(pair).translate(0, 300, 0);
    insert(pair).translate(0, 600, 0);
    render();
    const flats = flatsOf(scene);
    expect(flats.map(flat => [flat.label, flat.quantity, flat.configuration])).toEqual([
      ["tray", 3, undefined],
      ["tray (Long)", 1, "Long"],
      ["tray 2", 1, undefined],
      ["plate", 2, undefined],
    ]);
    expect(flats.map(flat => flat.size?.width)).toEqual([133.1106, 183.1106, 153.1106, 80]);
    expect(flats[0].instances!.map(instance => instance.id)).toEqual(["inst-0", "asm-0/inst-1", "asm-1/inst-1"]);
    const manifest = manifestOf(scene);
    expect(manifest.parts.map(row => [row.part, row.file, row.quantity])).toEqual([
      ["tray", "rig-tray-flat.dxf", 3],
      ["tray (Long)", "rig-tray-long-flat.dxf", 1],
      ["tray 2", "rig-tray-2-flat.dxf", 1],
      ["plate", "rig-plate-flat.dxf", 2],
    ]);
    expect(manifest.parts[1]).toMatchObject({ configuration: "Long", material: null, properties: {} });
    expect(run(scene, "flat-pattern", { format: "dxf", args: { part: "tray (long)" } }).files[0].fileName).toBe("rig-tray-long-flat.dxf");
  });

  it("name the file of each part apart where two labels make the same one, each part still once with its quantity", () => {
    getSceneManager().startScene();
    const scene = getSceneManager().startAssemblyScene();
    const plate = (name: string, width: number) => part(name, () => {
      sheetMetal(1.5);
      tab(sketch("xy", () => { testRect(width, 40); }));
    });
    const upper = plate("Side panel", 80);
    const lower = plate("side-panel", 90);
    const third = plate("Side panel 2", 100);
    insert(upper).grounded();
    insert(lower).translate(0, 100, 0);
    insert(upper).translate(0, 200, 0);
    insert(third).translate(0, 300, 0);
    render();
    for (const files of ["dxf", "svg"] as const) {
      const rows = manifestOf(scene, { options: { files } }).parts;
      expect(rows.map(row => [row.part, row.file, row.quantity, row.size.width])).toEqual([
        ["Side panel", `rig-side-panel-flat.${files}`, 2, 80],
        ["side-panel", `rig-side-panel-3-flat.${files}`, 1, 90],
        ["Side panel 2", `rig-side-panel-2-flat.${files}`, 1, 100],
      ]);
      for (const row of rows) {
        expect(run(scene, "flat-pattern", { format: files, args: { part: row.part } }).files[0].fileName).toBe(row.file);
      }
    }
  });

  it("lay the face a request names on the bench, and measure the origin along the flat it gives", () => {
    const scene = rig();
    const [part] = FlatPatterns.of(scene).filter(flat => flat.label === "plate");
    const top = viewerFaceIndex(part.solid, part.model.walls[0].facesB[0]);
    const fixed = [{ part: "plate", face: top }];
    const plate = flatsOf(scene, { fixed }).find(flat => flat.label === "plate")!;
    expect(plate.fixed.explicit).toBe(true);
    const turned = manifestOf(scene, { args: { fixed } }).parts.find(row => row.part === "plate")!;
    // Turned over, the flat's x runs the other way: the corner is (−90, 5) from the part's origin along it.
    expect(turned.origin).toEqual([-90, 5]);
    expect(turned.size).toEqual({ width: 80, height: 40 });
  });

  it("refuse a manifest for a model with no sheet metal part", () => {
    getSceneManager().startScene();
    const scene = getSceneManager().startAssemblyScene();
    insert(part("block", () => {
      sketch("xy", () => { testRect(10, 10); });
    }));
    render();
    expect(getSceneManager().runOutput(scene, "flat-manifest", { format: "json", baseName: "rig" }))
      .toEqual({ ok: false, status: 400, reason: "This model has no sheet metal part to unfold." });
    expect(getSceneManager().runOutput(scene, "flat-manifest", { format: "json", baseName: "rig", args: { face: 1 } }))
      .toMatchObject({ ok: false, status: 400, reason: "face is not an argument of flat-manifest: it takes fixed, the faces to lay on the bench, and slabs, true to list plain flat plates too." });
  });

  it("leave a part scene's flats as they were, and list its part once in a manifest", () => {
    trayDefinition();
    const scene = render();
    const [view] = flatsOf(scene);
    expect(Object.keys(view)).toEqual([
      "shapeId", "partName", "label", "unit", "thickness", "fixed", "error", "size", "area", "loops", "cuts", "walls", "bends",
    ]);
    expect(run(scene, "flat-pattern", { format: "dxf" }).info).toEqual({ part: "tray" });
    expect(manifestOf(scene).parts).toEqual([{
      part: "tray",
      file: "rig-flat.dxf",
      quantity: 1,
      material: "fluidcad-steel-1020",
      properties: { finish: "powder", holes: [6, 8] },
      thickness: 2,
      size: view.size,
      origin: [expect.closeTo(-16.5553, 3), expect.closeTo(-16.5553, 3)],
    }]);
  });
});
