import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { ShellOps } from "../oc/shell-ops.js";
import { SelectSceneObject } from "./select.js";
import { Face, Shape, Solid, Edge } from "../common/shapes.js";
import { LazySelectionSceneObject } from "./lazy-scene-object.js";
import { ShellInterior } from "./shell-interior.js";
import { BucketSelection, type EdgeBucketArgs, type FaceBucketArgs } from "./bucket-selection.js";
import { IShell, ShellJoinType } from "../core/interfaces.js";
import { refuseSurfaceParts, requireShapes } from "../common/operand-check.js";
import { sameObjects } from "../helpers/same-list.js";

export class Shell extends SceneObject implements IShell {

  private _faceSelections: SelectSceneObject[] = [];
  private _joinType: ShellJoinType = 'arc';

  constructor(private thickness: number, faceSelections?: SelectSceneObject[]) {
    super();
    this._faceSelections = faceSelections ?? [];
  }

  get faceSelections(): SelectSceneObject[] {
    return this._faceSelections;
  }

  join(type: ShellJoinType): this {
    this._joinType = type;
    return this;
  }

  override validate() {
    for (let i = 0; i < this._faceSelections.length; i++) {
      requireShapes(this._faceSelections[i], `face selection ${i + 1}`, "shell");
    }
  }

  build(context: BuildSceneObjectContext): void {
    this.faceSelections.forEach((selection, i) => refuseSurfaceParts(
      "shell", i, selection.getShapes(), context.getSceneObjects()));

    const shapeObjMap = new Map<Shape, SceneObject>();
    for (const obj of context.getSceneObjects()) {
      if (obj.id === this.parentId) {
        continue;
      }

      const shapes = obj.getShapes({ excludeMeta: false }, 'solid');
      for (const shape of shapes) {
        shapeObjMap.set(shape, obj);
      }
    }

    const allFaceShapes: Shape[] = [];
    for (const sel of this.faceSelections) {
      allFaceShapes.push(...sel.getShapes());
    }
    const faces = allFaceShapes as Face[];

    if (faces.length === 0) {
      // Accessor selections are lazy, so validate() can't see their
      // emptiness — the build itself must surface it.
      this.setError(
        this._faceSelections.length === 0
          ? "shell: no faces selected — nothing was shelled."
          : "shell: the selection resolved to no faces — nothing was shelled.\n" +
            "Hint: a later operation may have removed the selected faces, or " +
            "the filter matched nothing. Re-select on the final model or " +
            "widen the filter."
      );
    }

    if (!shapeObjMap.size) {
      return;
    }

    const newShapes: Shape[] = [];
    const allTargetShapes = Array.from(shapeObjMap.keys());
    let unmatchedFaces = faces;

    for (const shape of allTargetShapes) {
      const solid = shape as Solid;
      const targetFaces = unmatchedFaces.filter(f => solid.hasFace(f.getShape()));
      if (!targetFaces.length) {
        continue;
      }

      unmatchedFaces = unmatchedFaces.filter(f => !targetFaces.includes(f));

      const originalObj = shapeObjMap.get(shape);
      const colors = originalObj.getFaceColors(shape);
      try {
        const { shape: newShape, colors: carried } = ShellOps.makeThickSolid({ shape, colors }, targetFaces, this.thickness, this._joinType);
        newShapes.push(newShape);
        this.recordCarriedColors(carried);

        originalObj.removeShape(shape, this, [newShape]);
      } catch {
        // OCCT's MakeThickSolid could not offset the inner wall — it said
        // so, or handed the solid back unchanged. Keep the original
        // (un-shelled) solid in the scene so downstream features still have
        // geometry to work with, but surface the failure instead of silently
        // serving an unchanged part.
        newShapes.push(shape);
        this.carryFaceColors(originalObj, shape);
        console.warn("Shell: Failed to create thick solid.");
        this.setError(
          "shell: could not hollow the solid — wall offset failed.\n" +
          "Hint: the wall may be thicker than a nearby feature or radius of " +
          "curvature, or a cut/groove may open onto a removed face. Try a " +
          "thinner wall, fewer/simpler open faces, or shelling before cutting " +
          "small features. Walls that meet at a corner at one end and blend " +
          "smoothly at the other (a square-to-round loft) may hollow only " +
          "when opened at the cornered end."
        );
      } finally {
        colors.delete();
      }
    }

    if (unmatchedFaces.length > 0) {
      this.setError(
        `shell: ${unmatchedFaces.length} selected face(s) matched no solid in ` +
        "the scene and were skipped.\n" +
        "Hint: a later operation may have consumed them — re-select on the " +
        "final model."
      );
    }

    for (const sel of this.faceSelections) {
      sel.removeShapes(this);
    }

    this.addShapes(newShapes);

    // The result's faces and edges that the stock never had are the inner
    // walls (an edge on an opening's plane is the rim, not a wall) — the same
    // classification the shell ghost draws, so the preview and the applied
    // feature cannot drift apart. Only the wrappers classified as internal
    // reach the state; the rest are this build's temporaries.
    const interior = new ShellInterior(allTargetShapes, faces);
    const internalFaces: Face[] = [];
    const internalEdges: Edge[] = [];
    for (const shape of newShapes) {
      internalFaces.push(...interior.faces(shape));
      internalEdges.push(...interior.edges(shape));
    }

    this.setState('internal-faces', internalFaces);
    this.setState('internal-edges', internalEdges);
  }

  internalFaces(...args: FaceBucketArgs): LazySelectionSceneObject {
    const name = this.generateUniqueName(BucketSelection.suffix('internal-faces', args));
    return BucketSelection.faces(this, name, 'internal-faces', args);
  }

  internalEdges(...args: EdgeBucketArgs): LazySelectionSceneObject {
    const name = this.generateUniqueName(BucketSelection.suffix('internal-edges', args));
    return BucketSelection.edges(this, name, 'internal-edges', args);
  }

  compareTo(other: SceneObject): boolean {
    if (!(other instanceof Shell)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    if (this.thickness !== other.thickness) {
      return false;
    }

    if (this._joinType !== other._joinType) {
      return false;
    }

    if (!sameObjects(this._faceSelections, other._faceSelections)) {
      return false;
    }

    return true;
  }

  override getDependencies(): SceneObject[] {
    return [...this._faceSelections];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const faceSelections = this._faceSelections.map(
      sel => (remap.get(sel) || sel) as SelectSceneObject
    );
    const copy = new Shell(this.thickness, faceSelections.length > 0 ? faceSelections : undefined);
    copy._joinType = this._joinType;
    return copy;
  }

  getType(): string {
    return 'shell';
  }

  serialize() {
    return {
      thickness: this.thickness,
      joinType: this._joinType !== 'arc' ? this._joinType : undefined
    }
  }
}
