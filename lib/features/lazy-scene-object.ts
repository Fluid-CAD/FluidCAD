import { SceneObject, type ModificationRecord } from "../common/scene-object.js";
import type { Face } from "../common/face.js";
import type { Edge } from "../common/edge.js";
import { Shape } from "../common/shape.js";
import { FilterBuilderBase, checkChainSeeds } from "../filters/filter-builder-base.js";
import { AnchorableSelection } from "./anchored-vertex.js";
import { withUnit } from "../units/registry.js";

export type LazySelectionArg = number | FilterBuilderBase<Shape>;

export class LazySelectionSceneObject extends AnchorableSelection {

  private _originalParent: SceneObject | null = null;

  /**
   * @param wholeBodies - Whether the selection reads a bucket of whole
   *   bodies (`BucketDef.bodies`, a split's pieces) — or how to tell, asked
   *   of the parent it reads (a repeat's copy, once remapped) when someone
   *   asks: see {@link namesWholeBodies}.
   */
  constructor(
    private uniqueName: string,
    private getShapesFn: (parent: SceneObject) => Shape[],
    private sourceParent: SceneObject,
    private selectionArgs: LazySelectionArg[] = [],
    private readonly wholeBodies: boolean | ((parent: SceneObject) => boolean) = false,
  ) {
    super();
    // A withChain() builder with no seed is refused where the accessor is written.
    checkChainSeeds(selectionArgs);
  }

  // Resolvable ahead of the render loop's own build slot (the P6 reference
  // pre-pass builds projection sources early) — the latch makes the second
  // build a no-op instead of double-adding the shapes.
  private _resolved = false;

  build() {
    this.buildWithin(undefined);
  }

  /**
   * Builds the selection as of a world holding only `scope`'s objects: what
   * a feature outside it made of the members has not happened there. The
   * resolver's read of an accessor before a boundary.
   */
  buildWithin(scope: Set<SceneObject> | undefined) {
    if (this._resolved) {
      return;
    }
    this._resolved = true;
    const shapes = this.getShapesFn(this.sourceParent)
    this.addShapes(LazySelectionSceneObject.asTheyStand(shapes, this.sourceParent, scope));
  }

  /**
   * The parent's bucket members as the features built since left them. A
   * bucket lists faces and edges as its feature built them; a later feature
   * that reshapes one — a fill sewn along a surface's rim, a fuse that trims
   * a wall, a fillet beside a face — records what it made of it on the body's
   * holder, and takes the body. Each member is followed through those
   * records, holder to holder, to the faces or edges standing for it now.
   * A member no feature reshaped is answered as it is, and so is one a
   * feature removed: it names nothing any more, which its reader says.
   * `scope` bounds whose records count (a world before a boundary).
   */
  private static asTheyStand(shapes: Shape[], parent: SceneObject, scope?: Set<SceneObject>): Shape[] {
    const holders = [parent];
    const recordsOf = (holder: SceneObject, shape: Shape): ModificationRecord<Face | Edge>[] =>
      shape.isFace() ? holder.getModifiedFaces(scope) : shape.isEdge() ? holder.getModifiedEdges(scope) : [];
    const imagesOf = (shape: Shape): Shape[] | null => {
      for (const holder of holders) {
        for (const record of recordsOf(holder, shape)) {
          if (record.sources.some(source => source.isSame(shape)) && !record.results.some(result => result.isSame(shape))) {
            if (!holders.includes(record.modifiedBy)) {
              holders.push(record.modifiedBy);
            }
            return record.results;
          }
        }
      }
      return null;
    };
    if (parent.getModifiedFaces(scope).length === 0 && parent.getModifiedEdges(scope).length === 0) {
      return shapes;
    }
    const out: Shape[] = [];
    const follow = (shape: Shape, depth: number) => {
      const images = depth < 64 ? imagesOf(shape) : null;
      if (!images) {
        if (!out.some(kept => kept === shape || (kept.getType() === shape.getType() && kept.isSame(shape)))) {
          out.push(shape);
        }
        return;
      }
      images.forEach(image => follow(image, depth + 1));
    };
    shapes.forEach(shape => follow(shape, 0));
    return out;
  }

  override isLazy(): boolean {
    return true;
  }

  /**
   * The selection reads a bucket of whole bodies (`BucketDef.bodies`, a
   * split's pieces, as its parent built them): it stands for those bodies
   * as they are — a split's cut reads such faces as the surfaces they make,
   * never as the plane they may lie on.
   */
  get namesWholeBodies(): boolean {
    return typeof this.wholeBodies === 'function' ? this.wholeBodies(this.sourceParent) : this.wholeBodies;
  }

  /**
   * Resolve the lazy selections `object` reaches through lazy references —
   * itself, an anchor's selection, an accessor's accessor — for a consumer
   * about to read them. A reference handed over in a chained call
   * (`.connect(e.endEdges().start())`, `.along(e.sideEdges(0))`) is created
   * after its consumer's statement and has no earlier build slot in the
   * scene. Only lazy selections are resolved, never the features that
   * produce them; the build latch makes the render loop's own slot, where
   * there is one, a no-op.
   */
  static resolveReachable(object: SceneObject, seen = new Set<SceneObject>()): void {
    if (seen.has(object)) {
      return;
    }
    seen.add(object);
    for (const dependency of object.getDependencies()) {
      if (dependency.isLazy()) {
        LazySelectionSceneObject.resolveReachable(dependency, seen);
      }
    }
    if (object instanceof LazySelectionSceneObject) {
      withUnit(object.getUnit(), () => object.build());
    }
  }

  override getDependencies(): SceneObject[] {
    return [this.sourceParent];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const remappedParent = remap.get(this.sourceParent) || this.sourceParent;
    const copy = this.cloneOnto(remappedParent);
    if (remappedParent !== this.sourceParent) {
      copy._originalParent = this._originalParent || this.sourceParent;
    }
    return copy;
  }

  /** The same selection read from `parent` — a subclass answers with its own kind. */
  protected cloneOnto(parent: SceneObject): LazySelectionSceneObject {
    return new LazySelectionSceneObject(this.uniqueName, this.getShapesFn, parent, this.selectionArgs, this.wholeBodies);
  }

  compareTo(other: LazySelectionSceneObject): boolean {
    if (!(other instanceof LazySelectionSceneObject)) {
      return false;
    }

    if (this.uniqueName !== other.uniqueName) {
      return false;
    }

    if (!this.compareSelectionArgs(other)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    if (!this.sourceParent.compareTo(other.sourceParent)) {
      return false;
    }

    return true;
  }

  // The unique name only encodes numeric args (filter builders all collapse to
  // 'f'), so filter-based selections must be compared structurally too.
  private compareSelectionArgs(other: LazySelectionSceneObject): boolean {
    if (this.selectionArgs.length !== other.selectionArgs.length) {
      return false;
    }

    for (let i = 0; i < this.selectionArgs.length; i++) {
      const a = this.selectionArgs[i];
      const b = other.selectionArgs[i];

      if (typeof a === 'number' || typeof b === 'number') {
        if (a !== b) {
          return false;
        }
        continue;
      }

      if (!a.equals(b)) {
        return false;
      }
    }

    return true;
  }

  getType(): string {
    return "select";
  }

  getUniqueType(): string {
      return 'lazy-select';
  }

  serialize() {
    return {
    }
  }
}
