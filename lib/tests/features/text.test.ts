import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import * as fs from "fs";
import { join } from "path";
import getSystemFonts from "get-system-fonts";
import { setupOC, render } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import select from "../../core/select.js";
import cylinder from "../../core/cylinder.js";
import helix from "../../core/helix.js";
import { arc, circle, text, line } from "../../core/2d/index.js";
import { edge } from "../../filters/index.js";
import { getBoundingBoxOfShapes } from "../utils.js";
import { Shape } from "../../common/shape.js";
import { Text } from "../../features/2d/text.js";
import { FontRegistry } from "../../io/font-registry.js";
import { horizontal } from "../../core/constraints/index.js";
import { getSceneManager } from "../../scene-manager.js";
import { setAssetProvider } from "../../io/file-import.js";
import { twoFontFiles, type FontFile } from "../helpers/font-files.js";

const normFamily = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

// The extruded solids produced by an extrude scene object (the real geometry,
// excluding helper shapes like the sketch plane that countShapes would include).
function solidsOf(e: unknown): Shape[] {
  return (e as { getShapes(): Shape[] }).getShapes();
}

describe("text", () => {
  setupOC();

  it("extrudes text on a plane into a solid", () => {
    sketch("xy", () => {
      text("A").size(20);
    });
    const e = extrude(5);
    render();

    const solids = solidsOf(e);
    expect(solids.length).toBeGreaterThanOrEqual(1);
    const bbox = getBoundingBoxOfShapes(solids);
    expect(bbox.maxX - bbox.minX).toBeGreaterThan(1);  // has width
    expect(bbox.maxY - bbox.minY).toBeGreaterThan(1);  // has height
    // ~5 (mesh bounding box overshoots exact geometry slightly).
    expect(bbox.maxZ - bbox.minZ).toBeCloseTo(5, 0);   // extruded depth

    // Orientation: baseline sits at the plane origin (y=0); an "A" (no
    // descender) must rise into +y and run in +x — i.e. upright, not flipped
    // or mirrored.
    expect(bbox.minY).toBeGreaterThan(-1);
    expect(bbox.maxY).toBeGreaterThan(5);
    expect(bbox.minX).toBeGreaterThan(-1);
    expect(bbox.maxX).toBeGreaterThan(5);
  });

  it("renders text inside a sketch", () => {
    sketch("xy", () => {
      text("Hi").size(12);
    });
    const e = extrude(3);
    render();

    const solids = solidsOf(e);
    expect(solids.length).toBeGreaterThanOrEqual(1);
    const bbox = getBoundingBoxOfShapes(solids);
    expect(bbox.maxZ - bbox.minZ).toBeCloseTo(3, 0); // ~3 (mesh bbox overshoot)
  });

  it("builds a letter with a counter (hole) such as 'o'", () => {
    // Outer + inner contours must both build; FaceMaker2 drills the counter.
    // We don't assert exact topology (font-dependent) — only a valid solid.
    sketch("xy", () => {
      text("o").size(20);
    });
    const e = extrude(4);
    render();
    expect(solidsOf(e).length).toBeGreaterThanOrEqual(1);
  });

  it("falls back to a default font when the named font is missing", () => {
    sketch("xy", () => {
      text("Z").size(20).font("NoSuchFont__XYZ");
    });
    const e = extrude(4);
    render();
    expect(solidsOf(e).length).toBeGreaterThanOrEqual(1);
  });

  it("honours font weight without throwing", () => {
    sketch("xy", () => {
      text("B").size(20).weight("bold");
    });
    const e = extrude(4);
    render();
    expect(solidsOf(e).length).toBeGreaterThanOrEqual(1);
  });

  it("resolves named system fonts (does not collapse every font to one fallback)", () => {
    const families = FontRegistry.availableFamilies();
    expect(families.length).toBeGreaterThan(0);
    // At least one installed family must resolve to itself. If openSync is
    // mis-called (passing a postscriptName as a variation arg), every lookup
    // throws and collapses to a single fallback font — this guards that.
    const matched = families.some(
      f => normFamily(FontRegistry.resolve({ font: f }).familyName) === normFamily(f),
    );
    expect(matched).toBe(true);
  });

  it("loads a project-relative .ttf font file", async () => {
    const files = await (getSystemFonts as any)();
    const src = (files as string[]).find(f => f.toLowerCase().endsWith(".ttf"));
    if (!src) {
      return; // no .ttf available to copy on this machine; skip
    }
    const root = process.env.FLUIDCAD_PROJECT_PATH!;
    fs.mkdirSync(join(root, "fonts"), { recursive: true });
    fs.copyFileSync(src, join(root, "fonts", "test.ttf"));

    sketch("xy", () => {
      text("A").size(20).font("fonts/test.ttf");
    });
    const e = extrude(5);
    render();
    expect(solidsOf(e).length).toBeGreaterThanOrEqual(1);
  });
});

describe("text with a project font file", () => {
  setupOC();

  let fonts: [FontFile, FontFile] | null = null;
  let root: string;

  /** Put `font` at fonts/brand.ttf, its mtime moved on so a same-tick rewrite still reads as a change. */
  function placeBrand(font: FontFile): void {
    fs.mkdirSync(join(root, "fonts"), { recursive: true });
    fs.copyFileSync(font.path, join(root, "fonts", "brand.ttf"));
    const later = new Date(Date.now() + 2000 + Math.random() * 1000);
    fs.utimesSync(join(root, "fonts", "brand.ttf"), later, later);
  }

  beforeAll(async () => {
    fonts = await twoFontFiles();
  });

  beforeEach(() => {
    // Fonts come from the project filesystem, as on the desktop.
    setAssetProvider(null);
    root = getSceneManager().rootPath;
  });

  it("notes the font file as a render input when .font() runs, whichever way the path is spelled", () => {
    if (!fonts) {
      return; // no two .ttf families on this machine to copy; skip
    }
    placeBrand(fonts[0]);
    sketch("xy", () => {
      text("A").size(20).font("./fonts//brand.ttf");
      text("B").size(20).font("Helvetica");
    });

    // Before any build: the scene compare may reuse the text's build, and
    // the render still has to know it read the file. For a family's name it
    // looked in the project's fonts first, so a file added there is a change.
    expect(getSceneManager().getRenderInputs()).toEqual([join(root, "fonts", "brand.ttf"), join(root, "fonts")]);
  });

  it("rebuilds the text and opens the new font once the file changes on disk", () => {
    if (!fonts) {
      return; // no two .ttf families on this machine to copy; skip
    }
    placeBrand(fonts[0]);
    const before = new Text("A").font("fonts/brand.ttf");
    expect(new Text("A").font("fonts/brand.ttf").compareTo(before)).toBe(true);
    expect(FontRegistry.resolve({ font: "fonts/brand.ttf" }).familyName).toBe(fonts[0].family);

    placeBrand(fonts[1]);
    expect(new Text("A").font("fonts/brand.ttf").compareTo(before)).toBe(false);
    expect(FontRegistry.resolve({ font: "fonts/brand.ttf" }).familyName).toBe(fonts[1].family);
  });
});

describe("text along a path", () => {
  setupOC();

  it("lays text upright along a straight sketch line", () => {
    const path = sketch("xy", () => {
        const sg1 = line([0, 0], [100, 0]);
        horizontal(sg1);
      });
    const t = text("Hi", path).size(10) as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const bbox = getBoundingBoxOfShapes(t.getShapes());
    // Upright on the line: baseline at y=0 rising into +y, running in +x.
    expect(bbox.minY).toBeGreaterThan(-1);
    expect(bbox.maxY).toBeGreaterThan(4);
    expect(bbox.minX).toBeGreaterThan(-1);
    expect(bbox.maxX).toBeLessThan(50);
    // Planar output in the sketch plane (z = 0); the bbox helper pads by 0.1.
    expect(Math.abs(bbox.minZ)).toBeLessThan(0.2);
    expect(Math.abs(bbox.maxZ)).toBeLessThan(0.2);
  });

  it("extrudes path text into a solid", () => {
    const path = sketch("xy", () => {
        const sg2 = line([0, 0], [100, 0]);
        horizontal(sg2);
      });
    const t = text("Hi", path).size(10);
    const e = extrude(5, t);
    render();

    const solids = solidsOf(e);
    expect(solids.length).toBeGreaterThanOrEqual(1);
    const bbox = getBoundingBoxOfShapes(solids);
    expect(bbox.maxZ - bbox.minZ).toBeCloseTo(5, 0);
  });

  it("keeps every glyph on the ring when following a circle", () => {
    const path = sketch("xy", () => {
        circle([0, 0], 100);
      });
    const t = text("FLUIDCAD", path).size(8).align("center") as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const shapes = t.getShapes();
    expect(shapes.length).toBeGreaterThan(0);
    // Each outline edge must hug the ring: its center stays within an
    // annulus around radius 50 (giving the glyph height some slack).
    for (const s of shapes) {
      const b = getBoundingBoxOfShapes([s]);
      const r = Math.hypot((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2);
      expect(r).toBeGreaterThan(38);
      expect(r).toBeLessThan(62);
    }
  });

  it("offsets the baseline away from the path", () => {
    const path = sketch("xy", () => {
        const sg3 = line([0, 0], [100, 0]);
        horizontal(sg3);
      });
    const t = text("Hi", path).size(10).offset(5) as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const bbox = getBoundingBoxOfShapes(t.getShapes());
    expect(bbox.minY).toBeGreaterThan(4);
  });

  it("flips text to the other side of the path", () => {
    const path = sketch("xy", () => {
        const sg4 = line([0, 0], [100, 0]);
        horizontal(sg4);
      });
    const t = text("Hi", path).size(10).flip() as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const bbox = getBoundingBoxOfShapes(t.getShapes());
    // Mirrored below the line.
    expect(bbox.maxY).toBeLessThan(1);
    expect(bbox.minY).toBeLessThan(-4);
  });

  it("starts at an arc-length distance along the path", () => {
    const path = sketch("xy", () => {
        const sg5 = line([0, 0], [100, 0]);
        horizontal(sg5);
      });
    const t = text("I", path).size(10).startAt(30) as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const bbox = getBoundingBoxOfShapes(t.getShapes());
    expect(bbox.minX).toBeGreaterThan(25);
    expect(bbox.maxX).toBeLessThan(45);
  });

  it("aligns right against the path end", () => {
    const path = sketch("xy", () => {
        const sg6 = line([0, 0], [100, 0]);
        horizontal(sg6);
      });
    const t = text("Hi", path).size(10).align("right") as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const bbox = getBoundingBoxOfShapes(t.getShapes());
    expect(bbox.maxX).toBeLessThan(101);
    expect(bbox.maxX).toBeGreaterThan(85);
  });

  it("follows a closed circular path and wraps around", () => {
    // Text much longer than the circumference must wrap, not error.
    const ring = sketch("xy", () => circle([0, 0], 30)); // radius 15, circumference ~94
    const t = text("WRAPPING ALL THE WAY AROUND", ring).size(8) as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const bbox = getBoundingBoxOfShapes(t.getShapes());
    expect(bbox.minX).toBeGreaterThan(-35);
    expect(bbox.maxX).toBeLessThan(35);
    expect(bbox.minY).toBeGreaterThan(-35);
    expect(bbox.maxY).toBeLessThan(35);
  });

  it("follows a circular edge selected from a solid", () => {
    cylinder(30, 50);
    const rim = select(edge().circle().onPlane("xy", { offset: 50 }));
    const t = text("RIM", rim).size(6) as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const shapes = t.getShapes();
    expect(shapes.length).toBeGreaterThan(0);
    // The fitted path plane is the rim's plane: all glyphs at z = 50
    // (the bbox helper pads by 0.1).
    const bbox = getBoundingBoxOfShapes(shapes);
    expect(bbox.minZ).toBeGreaterThan(49.7);
    expect(bbox.maxZ).toBeLessThan(50.3);
  });

  it("stacks multi-line text perpendicular to the path", () => {
    const path = sketch("xy", () => {
        const sg7 = line([0, 0], [100, 0]);
        horizontal(sg7);
      });
    const t = text("AB\nCD", path).size(10) as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const bbox = getBoundingBoxOfShapes(t.getShapes());
    // Two lines: total height exceeds a single line's cap height.
    expect(bbox.maxY - bbox.minY).toBeGreaterThan(10);
    expect(bbox.minY).toBeLessThan(-4); // second line below the baseline
  });

  it("rejects a non-planar path", () => {
    const h = helix("z").radius(20).pitch(10).turns(2);
    const t = text("Hi", h) as Text;
    render();

    expect(t.getError()).toMatch(/planar/i);
  });

  it("rejects path-only modifiers without a path", () => {
    let t: Text;
    sketch("xy", () => {
      t = text("Hi").offset(3) as Text;
    });
    render();

    expect(t!.getError()).toMatch(/offset/i);
  });

  it("sits on the outside of a closed circle by default", () => {
    const ring = sketch("xy", () => circle([0, 0], 100)); // radius 50
    const t = text("OUTSIDE", ring).size(8) as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const radii = t.getShapes().map((s) => {
      const b = getBoundingBoxOfShapes([s]);
      return Math.hypot((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2);
    });
    const mean = radii.reduce((a, b) => a + b, 0) / radii.length;
    expect(mean).toBeGreaterThan(50);
  });

  it("moves closed-path text inside with flip", () => {
    const ring = sketch("xy", () => circle([0, 0], 100)); // radius 50
    const t = text("INSIDE", ring).size(8).flip() as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const radii = t.getShapes().map((s) => {
      const b = getBoundingBoxOfShapes([s]);
      return Math.hypot((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2);
    });
    const mean = radii.reduce((a, b) => a + b, 0) / radii.length;
    expect(mean).toBeLessThan(50);
  });

  it("justifies text across the full path with space-between", () => {
    const path = sketch("xy", () => {
        const sg8 = line([0, 0], [100, 0]);
        horizontal(sg8);
      });
    const t = text("AB", path).size(10).align("space-between") as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const bbox = getBoundingBoxOfShapes(t.getShapes());
    expect(bbox.minX).toBeLessThan(12);
    expect(bbox.maxX).toBeGreaterThan(88);
  });

  it("leaves half a gap at each end with space-around", () => {
    const path = sketch("xy", () => {
        const sg9 = line([0, 0], [100, 0]);
        horizontal(sg9);
      });
    const t = text("AB", path).size(10).align("space-around") as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const bbox = getBoundingBoxOfShapes(t.getShapes());
    // Two glyphs each get half their leftover share at the run's ends, so
    // the text stays well clear of both path ends and centers on the path.
    expect(bbox.minX).toBeGreaterThan(10);
    expect(bbox.maxX).toBeLessThan(90);
    expect((bbox.minX + bbox.maxX) / 2).toBeCloseTo(50, 0);
  });

  it("accepts start/end alignment synonyms", () => {
    const path = sketch("xy", () => {
        const sg10 = line([0, 0], [100, 0]);
        horizontal(sg10);
      });
    const t = text("Hi", path).size(10).align("end") as Text;
    render();

    expect(t.getError()).toBeFalsy();
    const bbox = getBoundingBoxOfShapes(t.getShapes());
    expect(bbox.maxX).toBeLessThan(101);
    expect(bbox.maxX).toBeGreaterThan(85);
  });

  it("rejects space-between alignment without a path", () => {
    let t: Text;
    sketch("xy", () => {
      t = text("Hi").align("space-between") as Text;
    });
    render();

    expect(t!.getError()).toMatch(/space-between/i);
  });

  it("rejects space-around alignment without a path", () => {
    let t: Text;
    sketch("xy", () => {
      t = text("Hi").align("space-around") as Text;
    });
    render();

    expect(t!.getError()).toMatch(/space-around/i);
  });

  it("follows an arc drawn in the same sketch", () => {
    let t: Text;
    sketch("xy", () => {
      const a = arc([0, 0], [100, 0], [50, -200]).cw().guide();
      t = text("Marwan", a).size(15) as Text;
    });
    render();

    expect(t!.getError()).toBeFalsy();
    const bbox = getBoundingBoxOfShapes(t!.getShapes());
    // A shallow arc bulging up: text sits along it, above y = 0 won't hold
    // everywhere, but it must stay near the arc band and inside x ∈ [0, 100].
    expect(bbox.minX).toBeGreaterThan(-5);
    expect(bbox.maxX).toBeLessThan(105);
    expect(bbox.maxY).toBeGreaterThan(4);
    // Planar in the sketch plane; the bbox helper pads by 0.1.
    expect(Math.abs(bbox.minZ)).toBeLessThan(0.2);
    expect(Math.abs(bbox.maxZ)).toBeLessThan(0.2);
  });

  it("extrudes in-sketch path text whose guide path stays out of the profile", () => {
    sketch("xy", () => {
      const a = arc([0, 0], [100, 0], [50, -200]).cw().guide();
      text("Hi", a).size(12);
    });
    const e = extrude(4);
    render();

    const solids = solidsOf(e);
    expect(solids.length).toBeGreaterThanOrEqual(1);
    const bbox = getBoundingBoxOfShapes(solids);
    expect(bbox.maxZ - bbox.minZ).toBeCloseTo(4, 0);
  });

  it("multiple texts can share one path", () => {
    const ring = sketch("xy", () => circle([0, 0], 100));
    const outside = text("OUTSIDE", ring).size(8) as Text;
    const inside = text("INSIDE", ring).size(8).flip() as Text;
    render();

    expect(outside.getError()).toBeFalsy();
    expect(inside.getError()).toBeFalsy();
  });
});
