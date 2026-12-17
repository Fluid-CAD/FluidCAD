// The handle RepeatBase.instance(k) returns: a lazy whole-geometry selection
// over the features repeated into slot k (the originals for the original's
// slot, their clones elsewhere), usable wherever a whole-geometry operand
// is accepted — `fillet(2, r.instance(1))`, `edge().from(r.instance(1))`.
// When the slot holds exactly one repeated feature the instance ALSO
// forwards that feature's bucket accessors, so `r.instance(1).endEdges()`
// is the clone's own end-edge bucket — the constant-free way to address
// one instance of a pattern. The standard accessors are written below; the
// buckets a custom feature declares (`tipEdges`) get a forwarder of their
// own on each instance, read off the repeated features' `bucketDefs()`. A
// custom feature's named frames forward the same way: `r.instance(1).frame('axis')`.

import { LazySelectionSceneObject } from "./lazy-scene-object.js";
import type { SceneObject } from "../common/scene-object.js";
import type { Shape, ShapeFilter } from "../common/shape.js";
import type { ShapeType } from "../common/shape-type.js";
import type { RepeatBase } from "./repeat-base.js";
import type { EdgeFilterBuilder } from "../filters/edge/edge-filter.js";
import type { FaceFilterBuilder } from "../filters/face/face-filter.js";

type EdgeAccessorArgs = (number | EdgeFilterBuilder)[];
type FaceAccessorArgs = (number | FaceFilterBuilder)[];

export class RepeatInstance extends LazySelectionSceneObject {

  constructor(
    private readonly instanceName: string,
    readonly owner: RepeatBase,
    readonly slot: number,
    /** The clones of the slot's features this copy addresses — see createCopy. */
    private readonly movedRoots: SceneObject[] | null = null,
  ) {
    // The resolver is never run — build() is a no-op and getShapes() reads
    // the slot's features live (see below).
    super(instanceName, () => [], owner);
    this.installDeclaredForwarders();
  }

  /** The repeated features the instance stands for: its slot's, or their clones on a copy. */
  getRoots(): SceneObject[] {
    return this.movedRoots ?? this.owner.getInstanceRoots(this.slot);
  }

  /** The slot's repeated features, not the repeat container: what the
   * selection is built from, and what a clone of a consumer must follow. */
  override getDependencies(): SceneObject[] {
    return this.getRoots();
  }

  // The instance never owns geometry: it reads the slot's features live and
  // forwards consumption to them. Holding copies of their solids would make
  // the instance shadow the feature as the solid's owner (consumers map
  // shape → latest holder), so a fillet on `r.instance(1)` would consume the
  // handle and leave the clone's untouched box in the scene.
  override build(): void {}

  override getShapes(filter?: ShapeFilter, type?: ShapeType, scope?: Set<SceneObject>): Shape[] {
    return this.getRoots().flatMap(root => root.getShapes(filter, type, scope));
  }

  override removeShape(shape: Shape, removedBy: SceneObject, successors?: Shape[]): void {
    for (const root of this.getRoots()) {
      const held = root.getShapes({ excludeMeta: false, excludeGuide: false });
      if (held.some(s => s === shape)) {
        root.removeShape(shape, removedBy, successors);
      }
    }
  }

  override removeShapes(removedBy: SceneObject, force?: boolean, successors?: (shape: Shape) => Shape[] | undefined): void {
    for (const root of this.getRoots()) {
      root.removeShapes(removedBy, force, successors);
    }
  }

  startFaces(...args: FaceAccessorArgs): LazySelectionSceneObject {
    return this.forward('startFaces', args);
  }

  endFaces(...args: FaceAccessorArgs): LazySelectionSceneObject {
    return this.forward('endFaces', args);
  }

  sideFaces(...args: FaceAccessorArgs): LazySelectionSceneObject {
    return this.forward('sideFaces', args);
  }

  internalFaces(...args: FaceAccessorArgs): LazySelectionSceneObject {
    return this.forward('internalFaces', args);
  }

  capFaces(...args: FaceAccessorArgs): LazySelectionSceneObject {
    return this.forward('capFaces', args);
  }

  /** A repeated sheet metal tool's bends. */
  bendFaces(...args: FaceAccessorArgs): LazySelectionSceneObject {
    return this.forward('bendFaces', args);
  }

  /** A repeated hole's walls. */
  faces(...args: FaceAccessorArgs): LazySelectionSceneObject {
    return this.forward('faces', args);
  }

  startEdges(...args: EdgeAccessorArgs): LazySelectionSceneObject {
    return this.forward('startEdges', args);
  }

  endEdges(...args: EdgeAccessorArgs): LazySelectionSceneObject {
    return this.forward('endEdges', args);
  }

  sideEdges(...args: EdgeAccessorArgs): LazySelectionSceneObject {
    return this.forward('sideEdges', args);
  }

  internalEdges(...args: EdgeAccessorArgs): LazySelectionSceneObject {
    return this.forward('internalEdges', args);
  }

  capEdges(...args: EdgeAccessorArgs): LazySelectionSceneObject {
    return this.forward('capEdges', args);
  }

  edges(...indices: number[]): LazySelectionSceneObject {
    return this.forward('edges', indices);
  }

  /**
   * One of the named frames of the slot's repeated feature, read as a plane
   * (`r.instance(1).frame('axis')`): the clone's own frame, where the clone
   * stands — what `g.frame('axis')` gives on the original.
   */
  frame(name: string): SceneObject {
    return this.forward<SceneObject>('frame', [name]);
  }

  /**
   * One forwarder for every bucket accessor the repeated features answer
   * that the instance has no method for — the buckets a custom feature
   * declares (`r.instance(2).tipEdges()`), asked of each feature through
   * its `bucketDefs()`, never guessed from method names. A slot holding
   * several features gets them too, so a call says the accessor is
   * ambiguous rather than failing as no function. Own, non-enumerable
   * properties; a copy of the instance installs its own (see createCopy).
   */
  private installDeclaredForwarders(): void {
    for (const root of this.getRoots()) {
      for (const def of [...root.bucketDefs('face'), ...root.bucketDefs('edge')]) {
        const accessor = def.accessor;
        if (accessor in this) {
          continue;
        }
        Object.defineProperty(this, accessor, {
          value: (...args: unknown[]) => this.forward(accessor, args),
          writable: true,
          configurable: true,
        });
      }
    }
  }

  /**
   * Forward a bucket accessor to the slot's single repeated feature. The
   * result is that feature's own lazy selection — exactly what `e.endEdges()`
   * gives on the original — so filters, indices and scope injection behave
   * identically on every instance.
   */
  private forward<R = LazySelectionSceneObject>(accessor: string, args: unknown[]): R {
    const roots = this.getRoots();
    const call = `repeat().instance(${this.slot}).${accessor}()`;
    if (roots.length !== 1) {
      throw new Error(
        `${call}: the repeat clones ${roots.length} features per instance, so the accessor is ambiguous — `
        + `repeat one feature per statement, or select through edge().from(r.instance(${this.slot}))`,
      );
    }
    const root = roots[0];
    const fn = (root as unknown as Record<string, unknown>)[accessor];
    if (typeof fn !== 'function') {
      throw new Error(`${call}: the repeated ${root.getType()}() has no ${accessor}() accessor`);
    }
    return (fn as (...a: unknown[]) => R).apply(root, args);
  }

  // A repeat is never copied — repeating one re-applies its features — so a
  // copy of the instance addresses the copies of its features: a consumer
  // cloned alongside it (`select(edge().from(r.instance(1)))` under a later
  // repeat) selects from its own instance, not from the one it was copied off.
  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    const roots = this.getRoots().map(root => remap.get(root) ?? root);
    return new RepeatInstance(this.instanceName, this.owner, this.slot, roots);
  }
}
