---
id: api/sdk-kernel
title: "fluidcad/sdk/kernel — the geometry a custom feature builds with (unstable)"
summary: "The engine's own shape wrappers and operations, exported for custom features' buildTool() and for providers' measures: Shape, Solid, Sheet (a surface), BodyShape, Face, Edge, Wire, Vertex, ShapeFactory (raw OpenCascade shapes into wrappers), Primitives (makeCylinder, makeSphere), BooleanOps (cutShapes), ShapeOps (transform, transformTracking, bounding boxes, orientedBox: the smallest turned box, sides longest first, with axes and center), ShapeProps (volume, area, centroid), Mesh.of (a shape's triangles). Unstable: names and signatures will change. Every shape they make is the caller's: what buildTool() returns belongs to the feature, every intermediate you build and drop is freed with dispose(), and a shape read from a reference is never disposed."
tags: [api, sdk, custom-feature, kernel, type]
symbols: [Primitives, BooleanOps, ShapeOps, ShapeProps, Mesh, ShapeFactory, Shape, Solid, Sheet, BodyShape, Face, Edge, Wire]
seeAlso: [api/feature, api/sdk-occt, concepts/custom-features, concepts/coordinate-system, concepts/providers-and-outputs]
---

# fluidcad/sdk/kernel

```ts
import { Primitives, BooleanOps, ShapeOps, ShapeProps, Mesh, ShapeFactory, Shape, Solid, Sheet, BodyShape, Face, Edge, Wire, Vertex } from 'fluidcad/sdk/kernel';

Primitives.makeCylinder(radius: number, height: number): Solid    // standing on the XY plane, from z = 0 up
Primitives.makeSphere(radius: number, angle: number): Solid       // centred on the origin; angle in radians (2π: whole)
BooleanOps.cutShapes(shape: Shape, tool: Shape): Shape            // a new shape; both inputs stay yours
ShapeOps.transform(shape: Shape, matrix: Matrix4): Shape          // a moved copy
ShapeOps.transformTracking(shape: Shape, matrix: Matrix4, subShapes: T[]): { shape: Shape; images: (T | null)[] }
ShapeOps.getBoundingBox(shape) / ShapeOps.getExactBoundingBox(shape): BoundingBox   // minX … maxZ
ShapeOps.unionBoundingBoxes(boxes: BoundingBox[]): BoundingBox   // the box round several; getBoundingBox's is padded, getExactBoundingBox's is not
ShapeFactory.fromShape(raw: TopoDS_Shape): Shape                  // a raw OpenCascade shape, wrapped by its type

// Measures, in the shape's own unit; they make no shape
ShapeOps.orientedBox(shape, { deflection? }): { size: [l, w, t], axes: [Vec3, Vec3, Vec3], center: Vec3 }   // Vec3 = [x, y, z]
ShapeProps.volume(solid: Solid): number      // unit³
ShapeProps.area(shape: Shape): number        // unit²: every face's; 0 for an edge
ShapeProps.centroid(solid: Solid): Vec3      // the centre of the volume
Mesh.of(shape, { deflection? }): { vertices: number[], indices: number[] }   // x, y, z per vertex; 3 indices per triangle, wound outward

shape.getSubShapes('face'): Face[]      shape.getSubShapes('edge'): Edge[]
shape.getShape(): TopoDS_Shape          // the raw handle (fluidcad/sdk/occt)
shape.dispose()
face.getPlane(): Plane    face.center(): Point    face.calculateNormal(): Vector3d
face.getBoundingBox(): BoundingBox      face.getOuterWire(): Wire | null    face.getHoleWires(): Wire[]
edge.getFirstVertex(): Vertex    edge.getLastVertex(): Vertex    vertex.toPoint(): Point
```

**Unstable.** These are the engine's own kernel classes, exported as they
are so custom features can be written at all. Their names and signatures will
change without notice while the SDK settles. Build on `fluidcad/sdk` and
`fluidcad/math` (`Matrix4`, `Plane`, `Point`, `Vector3d`, `Axis`) wherever
they reach. For anything the curated kernel can't build — a loft, a sweep,
a box, an offset — see raw OpenCascade in [[api/sdk-occt]].

A body is a `Solid` or a `Sheet`: `Sheet` is the kernel's class for a
surface, connected faces that enclose no volume ([[concepts/curves-and-surfaces]]),
and `BodyShape` what the two share (`getFaces()`, `getEdges()`). A raw shell
comes back through `ShapeFactory.fromShape(raw)` as a `Sheet`, and
`facesOf()` reads a picked surface's faces as it reads a solid's.

## Building a tool

`buildTool()` (see [[api/feature]]) builds its solids standing on the XY
plane, where sorting their faces into buckets is easy (`z = 0` is the start,
`z = height` the end), then places them with `ShapeOps.transformTracking`
and a frame from `fluidcad/math`:

```js
const frame = Matrix4.fromBasis(plane.xDirection, plane.yDirection, plane.normal, origin);
const placed = ShapeOps.transformTracking(tube, frame, all);   // all = tube.getSubShapes('face')
tube.dispose();
const endFaces = end.map(f => placed.images[all.indexOf(f)]).filter(f => f !== null);
```

`images[i]` is where `subShapes[i]` went in the moved shape, or `null` for one
the shape doesn't hold. The buckets a tool names must be faces and edges of
the shapes it returns: name the images, not the faces of the unplaced shape.

## Who owns what

- **Every shape these functions make belongs to the caller.**
- **A shape `buildTool()` returns belongs to the feature** from then on:
  never dispose it.
- **Dispose every intermediate you build and drop** — the cylinders a cut
  consumed, the shape a transform moved:

  ```js
  const boss = Primitives.makeCylinder(outer / 2, height);
  const bore = Primitives.makeCylinder(hole / 2, height);
  const tube = BooleanOps.cutShapes(boss, bore);
  boss.dispose();
  bore.dispose();
  ```

  A feature builds on every render whose cache misses it, and in the
  dialog's preview on every change, so a leak grows the engine's heap for
  the whole session.
- **Never dispose a shape read from a reference** (`facesOf()`,
  `shapesOf()`, `edgesOf()`): the scene owns it, and the model reads it
  after the feature.
- **The preview** frees whatever `ghost()` returns once it is drawn (a shape
  the scene holds is spared), and the bucket members a preview build
  declared.

## Measuring

A provider measures the model's solids ([[concepts/providers-and-outputs]])
with these; nothing they return needs disposing.

- **`ShapeOps.orientedBox(shape)`** is the smallest box round the shape,
  turned to fit it: a board modelled at an angle measures along the board,
  not its footprint. `size` is its sides, longest first; `axes[i]` the unit
  direction `size[i]` runs along (each signed so its largest component is
  positive, the third the cross product of the first two); `center` its
  middle. It stands the box on each of the shape's ten largest flat faces
  and on the world axes, and keeps the one of least volume (of least
  surface when volumes tie, as a flat shape's do).
- **Measured on triangles.** `orientedBox` and `Mesh.of` read the shape's
  triangles at `deflection`, the largest gap between a triangle and the
  surface (default: 1/10 000 of the shape's box diagonal). A size across
  curved sides reads short by up to the deflection on each; flat sides read
  exactly. The shape's own triangulation (the render's) is read when it is
  at least as fine; otherwise the shape is meshed again and keeps the finer
  triangulation, as an export does. A shape with no face measures
  `[0, 0, 0]` at the origin.
- **`ShapeProps.volume`, `area`, `centroid`** are exact integrations, the
  numbers the Properties panel shows. Volume is in the unit cubed and area
  squared: from a model in mm to an answer in cm, multiply a volume by
  `convertLength(1, model.unit, unit) ** 3`.
- **Mass** is the volume times the material's density: a provider reads
  the density from `context.materials[part.material]`, with its
  `densityUnit`; turn the volume into that unit's cube first
  ([[concepts/providers-and-outputs]]).

```js
const [length, width, thickness] = ShapeOps.orientedBox(solid).size;   // the board a part is cut from
const volume = ShapeProps.volume(solid);
```

## Raw shapes

`shape.getShape()` is a wrapper's raw OpenCascade handle, and
`ShapeFactory.fromShape(raw)` wraps a raw shape by its type (a solid as a
`Solid`, a face as a `Face`, …), as do `Solid.fromTopoDSSolid`,
`Face.fromTopoDSFace`, `Edge.fromTopoDSEdge`, `Wire.fromTopoDSWire` and
`Vertex.fromTopoDSVertex`. Those are the shapes `buildTool()` returns and
`setBuckets()` names. See [[api/sdk-occt]].
