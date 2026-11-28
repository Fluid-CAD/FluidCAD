import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { Extruder } from "./simple-extruder.js";
import { ExtrudeExtent } from "./extrude-extent.js";
import { ExtrudeSurface } from "./extrude-surface.js";
import { Profiler } from "../common/profiler.js";
import { cutWithSceneObjects } from "../helpers/scene-helpers.js";
import { Extrudable } from "../helpers/types.js";
import { ClassifiedFaces, ExtrudeBase } from "./extrude-base.js";
import { Edge } from "../common/edge.js";
import { Face } from "../common/face.js";
import { Shape } from "../common/shape.js";
import { FaceMaker2 } from "../oc/face-maker2.js";
import { BooleanOps } from "../oc/boolean-ops.js";
import { EdgeOps } from "../oc/edge-ops.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { Explorer } from "../oc/explorer.js";
import { ThinFaceMaker, ThinFaceResult } from "../oc/thin-face-maker.js";
import { Plane } from "../math/plane.js";
import { throughAllLength } from "../helpers/through-all.js";
import { mmTol } from "../units/tolerance.js";

export class Extrude extends ExtrudeBase {
  constructor(public distance: number, source?: Extrudable | SceneObject) {
    super(source);
  }

  build(context: BuildSceneObjectContext) {
    const p = context.getProfiler();

    if (this.isSurface()) {
      p.record('Extrude surface', () => ExtrudeSurface.build(this, this.extent()));
      this.setFinalShapes(this.getShapes());
      return;
    }

    this.requireFillableSource();
    const plane = p.record('Get source plane', () => this.getSourcePlane());

    const pickedFaces = p.record('Resolve picked faces', () => this.resolveRegionFaces(plane));
    if (pickedFaces !== null && pickedFaces.length === 0) {
      return;
    }

    if (this.isThin()) {
      if (this.isFaceSourced()) {
        throw new Error("thin() is not supported with a face-sourced extrude");
      }
      const thinResult = p.record('Resolve thin faces', () =>
        ThinFaceMaker.make(this.extrudable.getGeometries(), plane, this._thin[0], this._thin[1]),
      );

      try {
        if (this._operationMode === 'remove') {
          // Thin + remove: use the thin profile faces as the cut tool source,
          // but the cut path doesn't apply thin face reclassification.
          this.buildRemove(thinResult.faces, plane, context);
        } else if (this._symmetric) {
          this.buildSymmetricThin(thinResult, plane, context);
        } else {
          this.buildAddThin(thinResult, plane, context);
        }
      } finally {
        // The thin profile faces (and the wires they were offset from) are
        // this build's inputs only; the solids carry their own faces.
        ThinFaceMaker.release(thinResult);
      }
    } else {
      const faces = p.record('Resolve faces', () => this.resolveSourceFaces(plane, pickedFaces));

      try {
        if (this._operationMode === 'remove') {
          this.buildRemove(faces, plane, context);
        } else if (this._symmetric) {
          this.buildSymmetric(faces, plane, context);
        } else {
          this.buildAdd(faces, plane, context);
        }
      } finally {
        // Region faces FaceMaker2 built here are this build's profiles, not
        // scene shapes: free them once the solids exist. Picked faces and a
        // face-sourced extrude's faces belong to their owners.
        if (pickedFaces === null && !this.isFaceSourced()) {
          for (const face of faces) face.dispose();
        }
      }
    }

    this.setFinalShapes(this.getShapes());
  }

  /**
   * Where the extrude runs: one sweep along the normal, or half the distance
   * each way when symmetric. A cut's tool runs the other way, into the
   * material. `throughAll` is the reach of a through-all cut, which has no
   * distance of its own: one sweep runs it whole, and so does each half of a
   * symmetric one.
   */
  private extent(throughAll?: number): ExtrudeExtent {
    const endOffset = this.getEndOffset();
    const extent = !this._symmetric
      ? ExtrudeExtent.oneWay(throughAll ?? this.distance, endOffset)
      : throughAll === undefined
        ? ExtrudeExtent.symmetric(this.distance, endOffset)
        : ExtrudeExtent.twoWay(throughAll, throughAll, endOffset);
    return this._operationMode === 'remove' ? extent.reversed() : extent;
  }

  /** The extruder of one sweep of the extent: `faces` swept by `leg`, with the statement's draft and end offset. */
  private extruderAlong(leg: number, faces: Face[], plane: Plane, profiler?: Profiler): Extruder {
    return new Extruder(faces, plane, leg, this.getDraft(), this.getEndOffset(), profiler);
  }

  /** Resolve the source faces for a non-thin extrude (add / symmetric / remove). */
  private resolveSourceFaces(plane: Plane, pickedFaces: Face[] | null): Face[] {
    if (this.isFaceSourced()) {
      return pickedFaces ?? this.getSourceFaces();
    }
    return pickedFaces ?? FaceMaker2.getRegions(
      this.extrudable.getGeometries(),
      plane,
      this.getDrill(),
    );
  }

  /** Plain extrude: one direction, regular face classification. */
  private buildAdd(faces: Face[], plane: Plane, context: BuildSceneObjectContext) {
    const p = context.getProfiler();
    const extruder = this.extruderAlong(this.extent().legs[0], faces, plane, p);
    const extrusions = p.record('Extrude faces', () => extruder.extrude());

    const classified: ClassifiedFaces = {
      startFaces: extruder.getStartFaces(),
      endFaces: extruder.getEndFaces(),
      sideFaces: extruder.getSideFaces(),
      internalFaces: extruder.getInternalFaces(),
      capFaces: [],
    };

    this.getSource()?.removeShapes(this);
    this.finalizeAndFuse(extrusions, classified, context, {
      glue: this.isFaceSourced() ? 'full' : undefined,
    });
  }

  /** Thin extrude: shell-like profile with inward/outward offsets. */
  private buildAddThin(thinResult: ThinFaceResult, plane: Plane, context: BuildSceneObjectContext) {
    const p = context.getProfiler();
    const extruder = this.extruderAlong(this.extent().legs[0], thinResult.faces, plane, p);
    const extrusions = p.record('Extrude thin faces', () => extruder.extrude());

    const classified = this.classifyThinExtrusion(
      extruder.getStartFaces(),
      extruder.getEndFaces(),
      extruder.getSideFaces(),
      extruder.getInternalFaces(),
      extruder.getStartFaces(),
      plane,
      thinResult,
    );

    this.getSource()?.removeShapes(this);
    this.finalizeAndFuse(extrusions, classified, context, {
      glue: this.isFaceSourced() ? 'full' : undefined,
    });
  }

  /**
   * Classify a thin extrusion's faces. For OPEN profiles (`inwardEdges`
   * non-empty) we reclassify side/internal/cap via the inward/outward edge
   * matching. For CLOSED profiles (no inward edges, e.g. a rect with `thin(5)`
   * creating an annulus) the Extruder's own inner-wire detection already
   * separated start/end/side/internal correctly — keep it as-is.
   */
  private classifyThinExtrusion(
    startFaces: Face[],
    endFaces: Face[],
    sideFaces: Face[],
    internalFaces: Face[],
    referenceFaces: Face[],
    plane: Plane,
    thinResult: ThinFaceResult,
  ): ClassifiedFaces {
    if (thinResult.inwardEdges.length === 0) {
      return {
        startFaces,
        endFaces,
        sideFaces,
        internalFaces,
        capFaces: [],
      };
    }

    const reclass = this.reclassifyThinFaces(
      [...sideFaces, ...internalFaces],
      referenceFaces,
      plane,
      thinResult.inwardEdges,
      thinResult.outwardEdges,
    );

    return {
      startFaces,
      endFaces,
      sideFaces: reclass.sideFaces,
      internalFaces: reclass.internalFaces,
      capFaces: reclass.capFaces,
    };
  }


  /** Symmetric extrude: two halves fused together, regular face classification. */
  private buildSymmetric(faces: Face[], plane: Plane, context: BuildSceneObjectContext) {
    const halves = this.buildSymmetricHalves(faces, plane, context);
    let classified: ClassifiedFaces;
    try {
      classified = this.classifySymmetricByInnerWires(halves, plane);
    } finally {
      halves.release();
    }
    this.getSource()?.removeShapes(this);
    this.finalizeAndFuse(halves.extrusions, classified, context);
  }

  /**
   * Classify symmetric-extrusion remaining faces using inner-wire detection.
   * Used by both `buildSymmetric` and the closed-profile fallback in
   * `buildSymmetricThin`. Faces of the fused solid that share an edge with a
   * detected inner wire (a hole) are internal; the rest are side.
   */
  private classifySymmetricByInnerWires(
    halves: ReturnType<Extrude['buildSymmetricHalves']>,
    plane: Plane,
  ): ClassifiedFaces {
    const fusedInnerEdges = this.detectFusedInnerEdges(halves.extruder1, halves.fusedStartFaces, plane);

    const sideFaces: Face[] = [];
    const internalFaces: Face[] = [];
    for (const f of halves.remainingFaces) {
      const isInternal = fusedInnerEdges.length > 0 && f.getEdges().some(fe =>
        fusedInnerEdges.some(ie => fe.getShape().IsPartner(ie.getShape()))
      );
      if (isInternal) {
        internalFaces.push(f);
      } else {
        sideFaces.push(f);
      }
    }

    return {
      startFaces: halves.startFaces,
      endFaces: halves.endFaces,
      sideFaces,
      internalFaces,
      capFaces: [],
    };
  }

  /** Symmetric thin extrude: two halves of a shell-like profile fused. */
  private buildSymmetricThin(thinResult: ThinFaceResult, plane: Plane, context: BuildSceneObjectContext) {
    const halves = this.buildSymmetricHalves(thinResult.faces, plane, context);

    let classified: ClassifiedFaces;

    try {
      if (thinResult.inwardEdges.length > 0) {
        // Open profile: reclassify side/internal/cap via inward/outward edge matching.
        const reclass = this.reclassifyThinFaces(
          halves.remainingFaces,
          [...halves.fusedStartFaces, ...halves.fusedEndFaces],
          plane,
          thinResult.inwardEdges,
          thinResult.outwardEdges,
        );

        classified = {
          startFaces: halves.startFaces,
          endFaces: halves.endFaces,
          sideFaces: reclass.sideFaces,
          internalFaces: reclass.internalFaces,
          capFaces: reclass.capFaces,
        };
      } else {
        // Closed profile (e.g. rect.thin(5) producing an annulus): fall back to
        // the regular symmetric inner-wire detection — the Extruder's wire
        // orientation already encoded the hole correctly.
        classified = this.classifySymmetricByInnerWires(halves, plane);
      }
    } finally {
      halves.release();
    }

    this.getSource()?.removeShapes(this);
    this.finalizeAndFuse(halves.extrusions, classified, context);
  }

  /**
   * Build the two half-extrusions for a symmetric op, fuse them together, and
   * remap start/end faces onto the fused solid. The "remaining" faces (not
   * start, not end) are returned for the caller to classify per-mode (regular
   * inner-wire detection vs thin reclassification).
   */
  private buildSymmetricHalves(faces: Face[], plane: Plane, context: BuildSceneObjectContext) {
    const p = context.getProfiler();

    const [along, against] = this.extent().legs;
    const extruder1 = this.extruderAlong(along, faces, plane, p);
    const extrusions1 = p.record('Extrude direction 1', () => extruder1.extrude());
    const startFaces = extruder1.getEndFaces();

    const extruder2 = this.extruderAlong(against, faces, plane, p);
    const extrusions2 = p.record('Extrude direction 2', () => extruder2.extrude());
    const endFaces = extruder2.getEndFaces();

    const all = [...extrusions1, ...extrusions2];
    const halvesFuse = p.record('Fuse halves', () => BooleanOps.fuse(all));
    // The fuse leaves every lateral edge split in two at the mid-plane seam;
    // merge those pairs (and nothing else) so a symmetric extrude reads as one
    // continuous edge per lateral boundary. Caps keep their TShape identity,
    // which the IsSame re-find below depends on.
    let extrusions: Shape[];
    try {
      extrusions = p.record('Unify seam edges', () =>
        ShapeOps.unifySeamEdges(halvesFuse.result, plane));
    } finally {
      halvesFuse.dispose();
    }
    // The halves and any fused solid the seam merge replaced were only ever
    // inputs; the cap wrappers kept above share their TShapes with the result.
    Extrude.disposeAll(all);
    Extrude.disposeAll(halvesFuse.result.filter(s => !extrusions.includes(s)));

    // Re-find start/end faces in the fused solid (NonDestructive preserves
    // their TShape, so IsSame matching works) and collect everything else as
    // "remaining" for per-mode classification.
    const remainingFaces: Face[] = [];
    const fusedStartFaces: Face[] = [];
    const fusedEndFaces: Face[] = [];
    for (const solid of extrusions) {
      for (const f of Explorer.findFacesWrapped(solid)) {
        const raw = f.getShape();
        if (startFaces.some(sf => raw.IsSame(sf.getShape()))) {
          fusedStartFaces.push(f as Face);
        } else if (endFaces.some(ef => raw.IsSame(ef.getShape()))) {
          fusedEndFaces.push(f as Face);
        } else {
          remainingFaces.push(f as Face);
        }
      }
    }

    return {
      extrusions,
      extruder1,
      extruder2,
      startFaces,
      endFaces,
      fusedStartFaces,
      fusedEndFaces,
      remainingFaces,
      /**
       * Free what classification was the only consumer of: the halves' own
       * faces (bar the caps that become the start/end buckets) and the
       * fused solid's cap wrappers, whose role was the re-find above.
       */
      release: () => {
        extruder1.dispose(startFaces);
        extruder2.dispose(endFaces);
        Extrude.disposeAll([...fusedStartFaces, ...fusedEndFaces]);
      },
    };
  }

  private static disposeAll(shapes: Shape[]): void {
    for (const shape of shapes) shape.dispose();
  }

  /**
   * Find post-fusion edges that came from inner wires of the start face's
   * pre-fusion profile (holes). Used to classify the symmetric fused solid's
   * remaining faces into side vs internal. Inner wires are detected as
   * counter-clockwise wires on the sketch plane; their edges are mapped onto
   * the fused solid by 2D midpoint matching (SimplifyResult breaks TShape
   * identity for merged half-faces).
   */
  private detectFusedInnerEdges(extruder1: Extruder, fusedStartFaces: Face[], plane: Plane): Edge[] {
    const preInnerEdges: Edge[] = [];
    for (const sf of extruder1.getStartFaces()) {
      for (const wire of (sf as Face).getWires()) {
        if (!wire.isCW(plane.normal)) {
          for (const edge of wire.getEdges()) {
            preInnerEdges.push(edge as Edge);
          }
        }
      }
    }

    if (preInnerEdges.length === 0) {
      return [];
    }

    const innerMids = preInnerEdges.map(e => plane.worldToLocal(EdgeOps.getEdgeMidPointRaw(e.getShape())));
    const fusedInnerEdges: Edge[] = [];
    for (const sf of fusedStartFaces) {
      for (const sfe of sf.getEdges()) {
        const mid = plane.worldToLocal(EdgeOps.getEdgeMidPointRaw(sfe.getShape()));
        if (innerMids.some(im => mid.distanceTo(im) < mmTol(1e-4))) {
          fusedInnerEdges.push(sfe);
        }
      }
    }

    return fusedInnerEdges;
  }

  private buildRemove(faces: Face[], plane: Plane, context: BuildSceneObjectContext) {
    const stock = this.resolveFusionStock(context.getSceneObjects());

    let toolShapes: any[];
    const isThroughAll = this.distance === 0;

    if (isThroughAll && this.isFaceSourced()) {
      throw new Error("through-all is not supported with a face-sourced extrude");
    }

    // Through-all is sized to the stock this cut will actually run against —
    // the same solids `cutWithSceneObjects` picks up. A fixed stand-in for
    // infinity blows up the boolean's tolerances; see `throughAllLength`.
    const throughAll = isThroughAll
      ? throughAllLength(stock.map(held => held.solid), faces, plane)
      : 0;

    // The tool prisms, their classified faces and the halves a symmetric
    // tool was fused from never reach the scene: the cut's own output is the
    // stock it carves. Everything made here is freed once the cut has run.
    const extruders = this.extent(isThroughAll ? throughAll : undefined).legs
      .map(leg => this.extruderAlong(leg, faces, plane));
    const scratch: Shape[] = [];
    try {
      if (this._symmetric) {
        // Symmetric cut: the tool is centered on the sketch plane, fused from
        // two halves, one on each side.
        const all = extruders.flatMap(extruder => extruder.extrude());
        scratch.push(...all);
        const halvesFuse = BooleanOps.fuse(all);
        scratch.push(...halvesFuse.result);
        try {
          // Merge the tool's mid-plane seam edges so the cavity walls the cut
          // carves don't inherit lateral edges split in two at the sketch plane.
          toolShapes = ShapeOps.unifySeamEdges(halvesFuse.result, plane);
        } finally {
          halvesFuse.dispose();
        }
        scratch.push(...toolShapes.filter(s => !halvesFuse.result.includes(s)));
      } else {
        toolShapes = extruders[0].extrude();
        scratch.push(...toolShapes);
      }

      this.getSource()?.removeShapes(this);

      cutWithSceneObjects(stock, toolShapes, plane, this.distance, this, {
        recordHistoryFor: this,
        bidirectional: this._symmetric,
      });
    } finally {
      for (const extruder of extruders) extruder.dispose();
      Extrude.disposeAll(scratch);
    }
  }

  protected override hasSurfaceMode(): boolean {
    return true;
  }

  override getDependencies(): SceneObject[] {
    return this.getSourceDependencies();
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const source = this.getSource();
    const remapped = source ? (remap.get(source) || source) : undefined;
    return new Extrude(this.distance, remapped).syncWith(this);
  }

  compareTo(other: Extrude): boolean {
    if (!(other instanceof Extrude)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    const thisSource = this.getSource();
    const otherSource = other.getSource();
    if (!thisSource !== !otherSource) {
      return false;
    }
    if (thisSource && otherSource && !thisSource.compareTo(otherSource)) {
      return false;
    }

    if (this.distance !== other.distance) {
      return false;
    }

    return true;
  }

  getUniqueType(): string {
    if (this._operationMode === 'remove') {
      if (this._symmetric) {
        return 'cut-symmetric';
      }
      return 'cut';
    }
    if (this._symmetric) {
      return 'extrude-symmetric';
    }
    return 'extrude-by-distance';
  }

  serialize() {
    return {
      extrudable: this.getSource()?.serialize(),
      distance: this.distance,
      operationMode: this._operationMode !== 'add' ? this._operationMode : undefined,
      symmetric: this._symmetric || undefined,
      draft: this.getDraft(),
      endOffset: this.getEndOffset(),
      thin: this._thin,
      ...this.serializeResultKind(),
      ...this.serializePickFields(),
    }
  }
}
