import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { ExtrudeBase } from "./extrude-base.js";
import { disposeBuildTemporaries } from "./build-temporaries.js";
import { fuseWithSceneObjects, cutWithSceneObjects } from "../helpers/scene-helpers.js";
import { BooleanOps } from "../oc/boolean-ops.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { Explorer } from "../oc/explorer.js";
import { Edge } from "../common/edge.js";
import { Face } from "../common/face.js";
import { Shape } from "../common/shape.js";
import { Extrudable } from "../helpers/types.js";
import { FaceMaker2 } from "../oc/face-maker2.js";
import { EdgeOps } from "../oc/edge-ops.js";
import { Extruder } from "./simple-extruder.js";
import { ExtrudeExtent } from "./extrude-extent.js";
import { ExtrudeSurface } from "./extrude-surface.js";
import { ThinFaceMaker, ThinFaceResult } from "../oc/thin-face-maker.js";
import { Plane } from "../math/plane.js";
import { mmTol } from "../units/tolerance.js";

export class ExtrudeTwoDistances extends ExtrudeBase {

  constructor(
    public distance1: number,
    public distance2: number,
    source?: Extrudable | SceneObject) {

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

    let faces: Face[];
    let inwardEdges: Edge[] | undefined;
    let outwardEdges: Edge[] | undefined;

    let thinResult = null as ThinFaceResult | null;
    faces = p.record('Resolve faces', () => {
      if (this.isFaceSourced()) {
        if (this.isThin()) {
          throw new Error("thin() is not supported with a face-sourced extrude");
        }
        return pickedFaces ?? this.getSourceFaces();
      } else if (this.isThin()) {
        thinResult = ThinFaceMaker.make(this.extrudable.getGeometries(), plane, this._thin[0], this._thin[1]);
        inwardEdges = thinResult.inwardEdges;
        outwardEdges = thinResult.outwardEdges;
        return thinResult.faces;
      } else {
        return pickedFaces ?? FaceMaker2.getRegions(this.extrudable.getGeometries(), plane, this.getDrill());
      }
    });

    try {
      this.buildFromFaces(faces, plane, inwardEdges, outwardEdges, context);
    } finally {
      // The profiles built here (thin bands, region faces) are this build's
      // inputs, not scene shapes. Picked faces and a face-sourced extrude's
      // faces belong to their owners.
      if (thinResult) {
        ThinFaceMaker.release(thinResult);
      } else if (pickedFaces === null && !this.isFaceSourced()) {
        for (const face of faces) face.dispose();
      }
    }
  }

  /** Where the extrude runs: the first distance along the normal, the second against it. A cut sweeps the same two-sided tool. */
  private extent(): ExtrudeExtent {
    return ExtrudeExtent.twoWay(this.distance1, this.distance2, this.getEndOffset());
  }

  private buildFromFaces(
    faces: Face[],
    plane: Plane,
    inwardEdges: Edge[] | undefined,
    outwardEdges: Edge[] | undefined,
    context: BuildSceneObjectContext,
  ) {
    const p = context.getProfiler();
    const draft = this.getDraft();
    const draft1 = draft ? [draft[0], draft[0]] as [number, number] : undefined;
    const draft2 = draft ? [draft[1], draft[1]] as [number, number] : undefined;

    const extent = this.extent();
    const [along, against] = extent.legs;
    const extruder1 = new Extruder(faces, plane, along, draft1, extent.endOffset, p);
    const extrusions1 = p.record('Extrude direction 1', () => extruder1.extrude());
    const startFaces = extruder1.getEndFaces();

    const extruder2 = new Extruder(faces, plane, against, draft2, extent.endOffset, p);
    const extrusions2 = p.record('Extrude direction 2', () => extruder2.extrude());
    const endFaces = extruder2.getEndFaces();

    const all = [...extrusions1, ...extrusions2];
    const halvesFuse = p.record('Fuse halves', () => BooleanOps.fuse(all));
    // The fuse leaves every lateral edge split in two at the sketch-plane
    // seam; merge those pairs (and nothing else) so the two-sided extrude
    // reads as one continuous edge per lateral boundary. Caps keep their
    // TShape identity, which the IsSame re-find below depends on.
    let extrusions: Shape[];
    try {
      extrusions = p.record('Unify seam edges', () =>
        ShapeOps.unifySeamEdges(halvesFuse.result, plane));
    } finally {
      halvesFuse.dispose();
    }
    // The halves and any fused solid the seam merge replaced were only ever
    // inputs; the cap wrappers kept above share their TShapes with the result.
    for (const shape of all) shape.dispose();
    for (const shape of halvesFuse.result) {
      if (!extrusions.includes(shape)) shape.dispose();
    }

    const remainingFaces: Face[] = [];
    const fusedStartFaces: Face[] = [];
    const fusedEndFaces: Face[] = [];
    for (const solid of extrusions) {
      const allFaces = Explorer.findFacesWrapped(solid);
      for (const f of allFaces) {
        const isStart = startFaces.some(sf => f.getShape().IsSame(sf.getShape()));
        const isEnd = endFaces.some(ef => f.getShape().IsSame(ef.getShape()));
        if (isStart) {
          fusedStartFaces.push(f as Face);
        } else if (isEnd) {
          fusedEndFaces.push(f as Face);
        } else {
          remainingFaces.push(f as Face);
        }
      }
    }

    let sideFaces: Face[];
    let internalFaces: Face[];
    let capFaces: Face[] = [];

    if (inwardEdges && inwardEdges.length > 0) {
      const result = this.reclassifyThinFaces(
        remainingFaces, [...fusedStartFaces, ...fusedEndFaces], plane, inwardEdges, outwardEdges || []
      );
      sideFaces = result.sideFaces;
      internalFaces = result.internalFaces;
      capFaces = result.capFaces;
    } else {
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

      const fusedInnerEdges: Edge[] = [];
      if (preInnerEdges.length > 0) {
        const innerMids = preInnerEdges.map(e => plane.worldToLocal(EdgeOps.getEdgeMidPointRaw(e.getShape())));
        for (const sf of fusedStartFaces) {
          for (const sfe of sf.getEdges()) {
            const mid = plane.worldToLocal(EdgeOps.getEdgeMidPointRaw(sfe.getShape()));
            if (innerMids.some(im => mid.distanceTo(im) < mmTol(1e-4))) {
              fusedInnerEdges.push(sfe);
            }
          }
        }
      }

      sideFaces = [];
      internalFaces = [];
      for (const f of remainingFaces) {
        const isInternal = fusedInnerEdges.length > 0 && f.getEdges().some(fe =>
          fusedInnerEdges.some(ie => fe.getShape().IsPartner(ie.getShape()))
        );
        if (isInternal) {
          internalFaces.push(f);
        } else {
          sideFaces.push(f);
        }
      }
    }

    // Classification was the only consumer of the halves' own faces (bar the
    // caps that are the start/end buckets) and of the fused solid's cap
    // wrappers, whose role was the re-find above.
    extruder1.dispose(startFaces);
    extruder2.dispose(endFaces);
    for (const face of [...fusedStartFaces, ...fusedEndFaces]) face.dispose();

    this.setState('start-faces', startFaces);
    this.setState('end-faces', endFaces);
    this.setState('side-faces', sideFaces);
    this.setState('internal-faces', internalFaces);
    this.setState('cap-faces', capFaces);

    this.getSource()?.removeShapes(this);

    if (this._operationMode === 'remove') {
      const stock = p.record('Resolve fusion scope', () => this.resolveFusionStock(context.getSceneObjects()));
      try {
        p.record('Cut with scene objects', () => {
          cutWithSceneObjects(stock, extrusions, plane, this.distance1 + this.distance2, this, {
            recordHistoryFor: this,
            bidirectional: true,
          });
        });
      } finally {
        // The tool solids never reach the scene, and the cut records its
        // own internal faces over the tool's.
        for (const shape of extrusions) shape.dispose();
        for (const face of internalFaces) face.dispose();
      }
      this.setFinalShapes(this.getShapes());
      return;
    }

    const sceneObjects = p.record('Resolve fusion scope', () => this.resolveFusionScope(context.getSceneObjects()));

    if (extrusions.length === 0 || sceneObjects.length === 0) {
      this.addShapes(extrusions);
      this.recordShapeFacesAndEdgesAsAdditions(extrusions);
      this.classifyExtrudeEdges();
      this.setFinalShapes(this.getShapes());
      return;
    }

    const stock = this.resolveFusionStock(context.getSceneObjects());
    const fusionResult = p.record('Fuse with scene objects', () => fuseWithSceneObjects(stock, extrusions, {
      recordHistoryFor: this,
    }));

    for (const modifiedShape of fusionResult.modifiedShapes) {
      if (!modifiedShape.object) {
        continue;
      }

      modifiedShape.object.removeShape(modifiedShape.shape, this, modifiedShape.successors);
    }

    this.addShapes(fusionResult.newShapes);

    if (fusionResult.toolHistory) {
      this.remapClassifiedBuckets(fusionResult.toolHistory, fusionResult.newShapes);
    } else {
      this.classifyExtrudeEdges();
    }
    this.setFinalShapes(this.getShapes());
    // The tool solids the fuse consumed; an unfused one the state keeps stays.
    disposeBuildTemporaries(this, extrusions);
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
    return new ExtrudeTwoDistances(this.distance1, this.distance2, remapped).syncWith(this);
  }

  compareTo(other: ExtrudeTwoDistances): boolean {
    if (!(other instanceof ExtrudeTwoDistances)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    if (this.distance1 !== other.distance1 || this.distance2 !== other.distance2) {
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

    return true;
  }

  getUniqueType(): string {
    if (this._operationMode === 'remove') {
      return 'cut';
    }
    return 'extrude-by-two-distance';
  }

  serialize() {
    return {
      extrudable: this.getSource()?.serialize(),
      distance1: this.distance1,
      distance2: this.distance2,
      operationMode: this._operationMode !== 'add' ? this._operationMode : undefined,
      thin: this._thin,
      ...this.serializeResultKind(),
      ...this.serializePickFields(),
    }
  }
}
