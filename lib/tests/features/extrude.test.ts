import { describe, it, expect } from "vitest";
import { setupOC, render, addToScene } from "../setup.js";
import sketch from "../../core/sketch.js";
import extrude from "../../core/extrude.js";
import { circle, line, region } from "../../core/2d/index.js";
import { rect } from "../../core/shapes/index.js";
import { Solid } from "../../common/solid.js";
import { Extruder } from "../../features/simple-extruder.js";
import { Extrude } from "../../features/extrude.js";
import { exp } from "three/tsl";
import { Sketch } from "../../features/2d/sketch.js";
import { face } from "../../filters/index.js";
import cylinder from "../../core/cylinder.js";
import { Cylinder } from "../../features/cylinder.js";
import { countShapes } from "../utils.js";
import { ShapeOps } from "../../oc/shape-ops.js";
import { ShapeProps } from "../../oc/props.js";
import { Explorer } from "../../oc/explorer.js";
import select from "../../core/select.js";
import { edge } from "../../filters/index.js";
import { testRect } from "../helpers/profiles.js";

describe("extrude", () => {
  setupOC();

  describe("extrudable", () => {
    it("should extrude last extrudable by default", () => {
      const s = sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;;

      expect(e.extrudable).toBe(s);
    });

    it("should extrude given extrudable", () => {
      const s1 = sketch("xy", () => {
          circle([0, 0], 40);
        });

      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(50, s1) as Extrude;;

      render();

      expect(e.extrudable).toBe(s1);
    });

    it("should hide the extrudable from the render, keeping it for readers", () => {
      const s = sketch("xy", () => {
          testRect(100, 50);
        }) as Sketch;

      extrude();

      const scene = render();

      // Display-only consumption: the scoped (render) read is empty, the
      // scope-less (feature) read still serves the wires.
      expect(s.getShapes(undefined, undefined, new Set(scene.getAllSceneObjects()))).toHaveLength(0);
      expect(s.getShapes().length).toBeGreaterThan(0);
      expect(scene.getRenderedObject(s)!.visible).toBe(false);
    });
  });

  describe("fuse", () => {
    it("should fuse intersecting faces by default", () => {
      sketch("xy", () => {
        circle([-25, 0], 100);
        circle([25, 0], 100);
      }) as Sketch;

      const e = extrude() as Extrude;

      render();

      const shapes = e.getShapes();
      expect(shapes).toHaveLength(1);
      expect(shapes[0].getType()).toBe('solid');
    });

    it("should fuse with existing scene objects by default", () => {
      cylinder(50, 50) as Cylinder;

      sketch("xy", () => {
          circle([25, 0], 100);
        }) as Sketch;

      extrude() as Extrude;

      const scene = render();

      expect(countShapes(scene)).toBe(1);
    });

    it("should not fuse with existing scene objects if it does not intersect", () => {
      cylinder(50, 50) as Cylinder;

      sketch("xy", () => {
          circle([250, 0], 100);
        }) as Sketch;

      extrude() as Extrude;

      const scene = render();

      expect(countShapes(scene)).toBe(2);
    });

    it("should not fuse with existing scene objects if fuse is none", () => {
      cylinder(50, 50) as Cylinder;

      sketch("xy", () => {
          circle([0, 0], 100);
        }) as Sketch;

      extrude().new() as Extrude;

      const scene = render();

      expect(countShapes(scene)).toBe(2);
    });

    it("should only fuse with scene objects the new extrusion actually touches", () => {
      // C1: cylinder at origin, z = 0..50
      sketch("top", () => {
          circle([0, 0], 50);
        });
      const e = extrude(50) as Extrude;

      // C2: cylinder stacked on C1, z = 50..100, kept as a separate scene object
      sketch(e.endFaces(), () => {
        circle([0, 0], 50);
      });
      extrude(50).new();

      // C3: cylinder at [100, 0] radius 50, externally tangent to C1, doesn't touch C2 at all
      sketch("top", () => {
        circle([100, 0], 50);
      });
      extrude();

      const scene = render();

      // C1 and C2 must remain separate solids — the third extrude should not
      // pull them into a fusion with each other.
      expect(countShapes(scene)).toBe(3);
    });
  });

  describe("startFaces / endFaces", () => {
    it("should expose start face", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const sf = e.startFaces();
      addToScene(sf);

      render();

      const startFaces = sf.getShapes();
      expect(startFaces).toHaveLength(1);
      expect(startFaces[0].getType()).toBe("face");
    });

    it("should expose end face", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const ef = e.endFaces();
      addToScene(ef);

      render();

      const endFaces = ef.getShapes();
      expect(endFaces).toHaveLength(1);
      expect(endFaces[0].getType()).toBe("face");
    });

    it("start and end faces should be different", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const sf = e.startFaces();
      const ef = e.endFaces();
      addToScene(sf);
      addToScene(ef);

      render();

      const startFace = sf.getShapes()[0];
      const endFace = ef.getShapes()[0];
      expect(startFace.isSame(endFace)).toBe(false);
    });

    it("start face should be at z=0 and end face at z=distance", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const sf = e.startFaces();
      const ef = e.endFaces();
      addToScene(sf);
      addToScene(ef);

      render();

      const startBBox = ShapeOps.getBoundingBox(sf.getShapes()[0]);
      expect(startBBox.minZ).toBeCloseTo(0);
      expect(startBBox.maxZ).toBeCloseTo(0);

      const endBBox = ShapeOps.getBoundingBox(ef.getShapes()[0]);
      expect(endBBox.minZ).toBeCloseTo(30);
      expect(endBBox.maxZ).toBeCloseTo(30);
    });

    it("should expose multiple start and end faces for separate regions", () => {
      sketch("xy", () => {
          circle([0, 0], 40);
          circle([100, 0], 40);
        });

      const e = extrude(30) as Extrude;
      const sf = e.startFaces(0, 1);
      const ef = e.endFaces(0, 1);
      addToScene(sf);
      addToScene(ef);

      render();

      expect(sf.getShapes()).toHaveLength(2);
      expect(ef.getShapes()).toHaveLength(2);
    });

    it("should expose specific start face by index", () => {
      sketch("xy", () => {
          circle([0, 0], 40);
          circle([100, 0], 40);
        });

      const e = extrude(30) as Extrude;
      const face0 = e.startFaces(0);
      const face1 = e.startFaces(1);
      addToScene(face0);
      addToScene(face1);

      render();

      expect(face0.getShapes()).toHaveLength(1);
      expect(face1.getShapes()).toHaveLength(1);
      expect(face0.getShapes()[0].isSame(face1.getShapes()[0])).toBe(false);
    });

    it("should expose specific end face by index", () => {
      sketch("xy", () => {
          circle([0, 0], 40);
          circle([100, 0], 40);
        });

      const e = extrude(30) as Extrude;
      const face0 = e.endFaces(0);
      const face1 = e.endFaces(1);
      addToScene(face0);
      addToScene(face1);

      render();

      expect(face0.getShapes()).toHaveLength(1);
      expect(face1.getShapes()).toHaveLength(1);
      expect(face0.getShapes()[0].isSame(face1.getShapes()[0])).toBe(false);
    });

    it("start face should be at z=0 and end face at z=-distance for negative extrude", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(-20) as Extrude;
      const sf = e.startFaces();
      const ef = e.endFaces();
      addToScene(sf);
      addToScene(ef);

      render();

      const startBBox = ShapeOps.getBoundingBox(sf.getShapes()[0]);
      expect(startBBox.minZ).toBeCloseTo(0);
      expect(startBBox.maxZ).toBeCloseTo(0);

      const endBBox = ShapeOps.getBoundingBox(ef.getShapes()[0]);
      expect(endBBox.minZ).toBeCloseTo(-20);
      expect(endBBox.maxZ).toBeCloseTo(-20);
    });
  });

  describe("sideFaces", () => {
    it("should expose side faces", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const sf = e.sideFaces(0, 1, 2, 3);
      addToScene(sf);

      render();

      const sideFaces = sf.getShapes();
      expect(sideFaces).toHaveLength(4);
      for (const face of sideFaces) {
        expect(face.getType()).toBe("face");
      }
    });

    it("should return all side faces by default", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const allSf = e.sideFaces();
      const firstSf = e.sideFaces(0);
      addToScene(allSf);
      addToScene(firstSf);

      render();

      const allFaces = allSf.getShapes();
      expect(allFaces).toHaveLength(4);

      const firstFace = firstSf.getShapes();
      expect(allFaces[0].isSame(firstFace[0])).toBe(true);
    });

    it("should expose specific side face by index", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const face0 = e.sideFaces(0);
      const face1 = e.sideFaces(1);
      addToScene(face0);
      addToScene(face1);

      render();

      expect(face0.getShapes()).toHaveLength(1);
      expect(face1.getShapes()).toHaveLength(1);
      expect(face0.getShapes()[0].isSame(face1.getShapes()[0])).toBe(false);
    });

    it("side faces should span from z=0 to z=distance", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const sf = e.sideFaces(0);
      addToScene(sf);

      render();

      const bbox = ShapeOps.getBoundingBox(sf.getShapes()[0]);
      expect(bbox.minZ).toBeCloseTo(0, 0);
      expect(bbox.maxZ).toBeCloseTo(30, 0);
    });

    it("reverse-direction extrude classifies side/internal faces correctly", () => {
      sketch("xy", () => {
          testRect(7, 5, { at: [-3.5, -2.5] });
        });

      const e = extrude(-1.5) as Extrude;
      const sf = e.sideFaces();
      const inf = e.internalFaces();
      const se = e.sideEdges();
      const ine = e.internalEdges();
      addToScene(sf);
      addToScene(inf);
      addToScene(se);
      addToScene(ine);

      render();

      expect(sf.getShapes()).toHaveLength(4);
      expect(inf.getShapes()).toHaveLength(0);
      expect(se.getShapes()).toHaveLength(4);
      expect(ine.getShapes()).toHaveLength(0);
    });
  });

  describe("startEdges / endEdges", () => {
    it("should expose start edges", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const se = e.startEdges();
      addToScene(se);

      render();

      const startEdges = se.getShapes();
      expect(startEdges).toHaveLength(4);
      for (const edge of startEdges) {
        expect(edge.getType()).toBe("edge");
      }
    });

    it("should expose end edges", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const ee = e.endEdges();
      addToScene(ee);

      render();

      const endEdges = ee.getShapes();
      expect(endEdges).toHaveLength(4);
      for (const edge of endEdges) {
        expect(edge.getType()).toBe("edge");
      }
    });

    it("start edges should be at z=0 and end edges at z=distance", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const se = e.startEdges();
      const ee = e.endEdges();
      addToScene(se);
      addToScene(ee);

      render();

      const startBBox = ShapeOps.getBoundingBox(se.getShapes()[0]);
      expect(startBBox.minZ).toBeCloseTo(0, 0);
      expect(startBBox.maxZ).toBeCloseTo(0, 0);

      const endBBox = ShapeOps.getBoundingBox(ee.getShapes()[0]);
      expect(endBBox.minZ).toBeCloseTo(30, 0);
      expect(endBBox.maxZ).toBeCloseTo(30, 0);
    });

    it("should expose specific start edge by index", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const edge0 = e.startEdges(0);
      const edge1 = e.startEdges(1);
      addToScene(edge0);
      addToScene(edge1);

      render();

      expect(edge0.getShapes()).toHaveLength(1);
      expect(edge1.getShapes()).toHaveLength(1);
      expect(edge0.getShapes()[0].isSame(edge1.getShapes()[0])).toBe(false);
    });

    it("should expose specific end edge by index", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const edge0 = e.endEdges(0);
      const edge1 = e.endEdges(1);
      addToScene(edge0);
      addToScene(edge1);

      render();

      expect(edge0.getShapes()).toHaveLength(1);
      expect(edge1.getShapes()).toHaveLength(1);
      expect(edge0.getShapes()[0].isSame(edge1.getShapes()[0])).toBe(false);
    });
  });

  describe("endOffset", () => {
    it("should shorten the extrusion by the offset", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30).endOffset(5) as Extrude;
      const ef = e.endFaces();
      addToScene(ef);

      render();

      const endBBox = ShapeOps.getBoundingBox(ef.getShapes()[0]);
      expect(endBBox.minZ).toBeCloseTo(25);
      expect(endBBox.maxZ).toBeCloseTo(25);
    });

    it("should shorten negative extrusion by the offset", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(-30).endOffset(5) as Extrude;
      const ef = e.endFaces();
      addToScene(ef);

      render();

      const endBBox = ShapeOps.getBoundingBox(ef.getShapes()[0]);
      expect(endBBox.minZ).toBeCloseTo(-25);
      expect(endBBox.maxZ).toBeCloseTo(-25);
    });
  });

  describe("draft", () => {
    it("should taper outward with positive draft angle", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30).draft(10) as Extrude;
      const sf = e.startFaces();
      const ef = e.endFaces();
      addToScene(sf);
      addToScene(ef);

      render();

      const startBBox = ShapeOps.getBoundingBox(sf.getShapes()[0]);
      const endBBox = ShapeOps.getBoundingBox(ef.getShapes()[0]);

      const startWidth = startBBox.maxX - startBBox.minX;
      const endWidth = endBBox.maxX - endBBox.minX;
      expect(endWidth).toBeGreaterThan(startWidth);
    });

    it("should taper inward with negative draft angle", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30).draft(-5) as Extrude;
      const sf = e.startFaces();
      const ef = e.endFaces();
      addToScene(sf);
      addToScene(ef);

      render();

      const startBBox = ShapeOps.getBoundingBox(sf.getShapes()[0]);
      const endBBox = ShapeOps.getBoundingBox(ef.getShapes()[0]);

      const startWidth = startBBox.maxX - startBBox.minX;
      const endWidth = endBBox.maxX - endBBox.minX;
      expect(endWidth).toBeLessThan(startWidth);
    });

    it("should produce correct end face dimensions for a given angle", () => {
      const width = 100;
      const height = 50;
      const distance = 30;
      const angleDeg = 10;

      sketch("xy", () => {
          testRect(width, height);
        });

      const e = extrude(distance).draft(angleDeg) as Extrude;
      const ef = e.endFaces();
      addToScene(ef);

      render();

      const endBBox = ShapeOps.getBoundingBox(ef.getShapes()[0]);
      const endWidth = endBBox.maxX - endBBox.minX;
      const endHeight = endBBox.maxY - endBBox.minY;

      // Each side expands by distance * tan(angle)
      const expansion = distance * Math.tan(angleDeg * Math.PI / 180);
      expect(endWidth).toBeCloseTo(width + 2 * expansion, 0);
      expect(endHeight).toBeCloseTo(height + 2 * expansion, 0);
    });

    it("zero draft should not change end face dimensions", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30).draft(0) as Extrude;
      const sf = e.startFaces();
      const ef = e.endFaces();
      addToScene(sf);
      addToScene(ef);

      render();

      const startBBox = ShapeOps.getBoundingBox(sf.getShapes()[0]);
      const endBBox = ShapeOps.getBoundingBox(ef.getShapes()[0]);

      const startWidth = startBBox.maxX - startBBox.minX;
      const endWidth = endBBox.maxX - endBBox.minX;
      expect(endWidth).toBeCloseTo(startWidth, 0);
    });
  });

  describe("shape filtering", () => {
    it("should not include meta shapes in getShapes()", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;

      render();

      const shapes = e.getShapes();
      for (const shape of shapes) {
        expect(shape.isMetaShape()).toBe(false);
      }
    });

    it("should not include guide shapes in getShapes()", () => {
      sketch("xy", () => {
          testRect(100, 50);
          circle([50, 25], 20).guide();
        });

      const e = extrude(30) as Extrude;

      render();

      // The guide circle is excluded from the extrusion — the result is a
      // plain box (6 faces), not a box with a circular hole (8 faces).
      const shapes = e.getShapes();
      expect(shapes).toHaveLength(1);
      expect((shapes[0] as Solid).getFaces()).toHaveLength(6);
    });

    it("should include meta shapes when filter is disabled", () => {
      const s = sketch("xy", () => {
          const r = rect([0, 0], 100, 50);
          region('r', r);
        });

      const e = extrude(30, s).region('r') as Extrude;

      render();

      const defaultShapes = e.getShapes();
      const allShapes = e.getShapes({ excludeMeta: false, excludeGuide: false });
      expect(allShapes.length).toBeGreaterThan(defaultShapes.length);
    });
  });

  describe("region", () => {
    it("should only extrude the picked region", () => {
      sketch("xy", () => {
          const a = circle([0, 0], 60);
          circle([100, 0], 60);
          region('a', a);
        });

      // The first circle's region only
      const e = extrude(20).region('a') as Extrude;

      render();

      const shapes = e.getShapes();
      expect(shapes).toHaveLength(1);
      expect(shapes[0].getType()).toBe("solid");
    });

    it("should extrude multiple picked regions", () => {
      sketch("xy", () => {
          const a = circle([0, 0], 60);
          const b = circle([100, 0], 60);
          region('a', a);
          region('b', b);
        });

      // Both circles' regions
      const e = extrude(20).region('a', 'b') as Extrude;

      render();

      const shapes = e.getShapes();
      expect(shapes).toHaveLength(2);
    });

    it("should extrude only the intersection region of two overlapping circles", () => {
      sketch("xy", () => {
        const a = circle([-20, 0], 80);
        const b = circle([20, 0], 80);
        region('lens', a, b);
      });

      // The lens: on the left (inside) of both circles
      const e = extrude(20).region('lens') as Extrude;

      render();

      const shapes = e.getShapes();
      expect(shapes).toHaveLength(1);

      // The intersection region should be narrower than either full circle
      const bbox = ShapeOps.getBoundingBox(shapes[0]);
      const solidWidth = bbox.maxX - bbox.minX;
      expect(solidWidth).toBeLessThan(80);
    });

    it("should produce no solid when the key names no region", () => {
      sketch("xy", () => {
          circle([0, 0], 60);
        });

      const e = extrude(20).region('gone') as Extrude;

      render();

      const shapes = e.getShapes();
      expect(shapes).toHaveLength(0);
    });

    it("should add meta shapes for all cells", () => {
      sketch("xy", () => {
          const a = circle([0, 0], 60);
          circle([100, 0], 60);
          region('a', a);
        });

      const e = extrude(20).region('a') as Extrude;

      render();

      const allShapes = e.getAddedShapes();
      const metaShapes = allShapes.filter(s => s.isMetaShape());
      expect(metaShapes.length).toBeGreaterThan(0);

      const selected = metaShapes.filter(s => s.metaType === "pick-region-selected");
      const unselected = metaShapes.filter(s => s.metaType === "pick-region");
      expect(selected.length).toBeGreaterThan(0);
      expect(unselected.length).toBeGreaterThan(0);
    });
  });

  describe("drill", () => {
    it("should drill hole when inner shape is nested (default)", () => {
      sketch("xy", () => {
          circle([0, 0], 100);
          circle([0, 0], 40);
        });

      const e = extrude(30) as Extrude;

      render();

      const shapes = e.getShapes();
      expect(shapes).toHaveLength(1);

      const solid = shapes[0] as Solid;
      // A cylinder with a hole has more faces than a simple cylinder
      expect(solid.getFaces().length).toBeGreaterThan(3);
    });

    it("should not drill hole when drill is false", () => {
      sketch("xy", () => {
          circle([0, 0], 100);
          circle([0, 0], 40);
        });

      const e = extrude(30).drill(false) as Extrude;

      render();

      const shapes = e.getShapes();
      expect(shapes).toHaveLength(1);

      const solid = shapes[0] as Solid;
      // Without drilling, inner circle fills in — result is a simple cylinder with 3 faces
      expect(solid.getFaces()).toHaveLength(3);
    });
  });

  describe("internalFaces / internalEdges", () => {
    it("should expose internal faces for concentric circles (tube)", () => {
      sketch("xy", () => {
          circle([0, 0], 80);
          circle([0, 0], 40);
        });

      const e = extrude(30) as Extrude;
      const inf = e.internalFaces();
      addToScene(inf);

      render();

      const internal = inf.getShapes();
      expect(internal.length).toBeGreaterThan(0);
      // Internal face is the inner cylinder
      for (const f of internal) {
        expect(f.getType()).toBe("face");
      }
    });

    it("should expose internal edges for concentric circles", () => {
      sketch("xy", () => {
          circle([0, 0], 80);
          circle([0, 0], 40);
        });

      const e = extrude(30) as Extrude;
      const ine = e.internalEdges();
      addToScene(ine);

      render();

      const internalEdges = ine.getShapes();
      expect(internalEdges.length).toBeGreaterThan(0);
      for (const edge of internalEdges) {
        expect(edge.getType()).toBe("edge");
      }
    });

    it("should return empty internal faces for simple extrusion", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const inf = e.internalFaces();
      addToScene(inf);

      render();

      const internal = inf.getShapes();
      expect(internal).toHaveLength(0);
    });

    it("should filter internal faces by index", () => {
      sketch("xy", () => {
          circle([0, 0], 80);
          circle([0, 0], 40);
        });

      const e = extrude(30) as Extrude;
      const allInternal = e.internalFaces();
      const first = e.internalFaces(0);
      addToScene(allInternal);
      addToScene(first);

      render();

      const allShapes = allInternal.getShapes();
      expect(allShapes.length).toBeGreaterThan(0);
      expect(first.getShapes()).toHaveLength(1);
      expect(first.getShapes()[0].isSame(allShapes[0])).toBe(true);
    });
  });

  describe("filter support", () => {
    it("should filter side faces with face filter builder", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(30) as Extrude;
      const allSf = e.sideFaces();
      const parallelXY = e.sideFaces(face().parallelTo("xy"));
      addToScene(allSf);
      addToScene(parallelXY);

      render();

      const allSideFaces = allSf.getShapes();
      expect(allSideFaces.length).toBeGreaterThan(0);

      // Filter by a plane-parallel filter — all side faces of a rect extrude
      // are vertical, so filtering parallel to XY should return none
      expect(parallelXY.getShapes()).toHaveLength(0);
    });
  });

  describe("face-source extrudable", () => {
    it("should extrude from a face selection built on an existing solid", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });
      const base = extrude(20) as Extrude;

      const selection = select(face().onPlane("xy"));
      const e = extrude(10, selection) as Extrude;

      render();

      expect(e.extrudable).not.toBe(base.extrudable);
      const shapes = e.getShapes();
      expect(shapes.length).toBeGreaterThan(0);
      const bbox = ShapeOps.getBoundingBox(shapes[0]);
      // base is z=0..20; face-xy selection is at z=0, extruding +10 should fuse back into base
      // so the total solid stays z=0..20 (the new +10 is inside the base)
      expect(bbox.maxZ).toBeCloseTo(20, 0);
    });

    it("should extrude from endFaces() of a previous extrude", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });
      const e1 = extrude(10) as Extrude;

      const e2 = extrude(50, e1.endFaces()) as Extrude;

      render();

      const shapes = e2.getShapes();
      expect(shapes).toHaveLength(1);
      const bbox = ShapeOps.getBoundingBox(shapes[0]);
      expect(bbox.minZ).toBeCloseTo(0, 0);
      expect(bbox.maxZ).toBeCloseTo(60, 0);
    });

    it("should use all faces when the source has multiple", () => {
      // two separate rectangles on xy plane -> two faces on xy
      sketch("xy", () => {
          testRect(40, 40);
        });
      extrude(5).new();

      sketch("xy", () => {
          testRect(40, 40, { at: [100, 0] });
        });
      extrude(5).new();

      // This selects both z=0 base faces.
      const selection = select(face().onPlane("xy"));
      const e = extrude(10, selection) as Extrude;

      render();

      const shapes = e.getShapes();
      // two disjoint prisms -> fused with existing solids, still two solids
      expect(shapes.length).toBeGreaterThanOrEqual(2);
    });

    it("should set an error on the extrude when combined with .thin()", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });
      const e1 = extrude(10) as Extrude;

      const e2 = extrude(20, e1.endFaces()).thin(2) as Extrude;

      render();

      expect(e2.getError()).toMatch(/thin\(\) is not supported/);
    });

    it("should set an error on the extrude when the selection holds edges and no face", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });
      extrude(10);

      // An edge selection is a source .surface() extrudes; a solid has no face to take from it.
      const e = extrude(20, select(edge())) as Extrude;

      render();

      expect(e.getError()).toMatch(/^extrude: the source has no face to extrude\./);
    });
  });

  // A profile is read as regions, not as a curve: lines that branch are
  // ordinary there, and the fork a curve argument is refused for is none.
  describe("a profile whose lines branch", () => {
    const built = (e: Extrude) => e.getShapes().map(shape => {
      const faces = Explorer.findFacesWrapped(shape);
      try {
        return { type: shape.getType(), volume: +ShapeProps.getProperties(shape.getShape()).volumeMm3.toFixed(6), faces: faces.length };
      } finally {
        faces.forEach(f => f.dispose());
      }
    });

    it("extrudes a rectangle with a dividing line as the whole rectangle", () => {
      sketch("xy", () => {
          testRect(20, 10);
          line([10, 0], [10, 10]);
        });

      const e = extrude(5) as Extrude;
      render();

      expect(e.getError()).toBeNull();
      expect(built(e)).toEqual([{ type: "solid", volume: 1000, faces: 6 }]);
    });

    it("extrudes a rectangle with a tail on its corner and a stub inside it, the loose lines left out", () => {
      sketch("xy", () => {
          testRect(20, 10);
          line([20, 10], [30, 20]);
          line([10, 0], [10, 5]);
        });

      const e = extrude(5) as Extrude;
      render();

      expect(e.getError()).toBeNull();
      expect(built(e)).toEqual([{ type: "solid", volume: 1000, faces: 6 }]);
    });
  });

  // #103: a zero-length sweep is a volume-less solid later booleans hang on.
  describe("zero distance", () => {
    it("should fail the build for a zero-distance add", () => {
      sketch("xy", () => {
          testRect(100, 50);
        });

      const e = extrude(0) as Extrude;
      render();

      expect(e.getError()).toMatch(/zero distance/);
      expect(e.getShapes()).toHaveLength(0);
    });
  });
});
