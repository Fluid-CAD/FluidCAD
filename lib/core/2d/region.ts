import { registerBuilder, SceneParserContext } from "../../index.js";
import { SketchRegionDeclaration } from "../../features/2d/regions/region-declaration.js";
import { far as farRef, crossing as crossingRef, RegionTarget } from "../../features/2d/regions/region-ref.js";
import { IRegionCrossing, IRegionEdge, IRegionSide, IRegionTarget, ISceneObject } from "../interfaces.js";

interface RegionFunction {
  /**
   * Declares a named region of the sketch: the closed area bounded by the
   * listed entities, which a 3D operation on the sketch selects with
   * `.region(name)`. List the entities on the region's outer loop (holes
   * never count); wrap an entity in `far()` when the region lies on its far
   * side — outside a circle, or on the right of a line's own direction.
   * One edge of a statement with several is named by its accessor
   * (`r.top()`, `p.ref(i)`) or by `s.edge(i)`, its 0-based position among
   * the statement's edges — an edge of one instance of a copy, of one
   * outline of a text.
   * Where several regions still read the same (the cells a wavy spline cuts
   * off a line), add one `crossing(a, b, n)` naming a corner of the region.
   * Clicking a region in the viewport while an extrude, revolve, sweep or
   * wrap dialog is open writes these declarations.
   * @param name - The region's name, unique within the sketch
   * @param entities - The sketch entities (or edges: `r.top()`, `p.ref(i)`, `s.edge(i)`) on the region's outer loop, each optionally wrapped in `far()`, and at most one `crossing()`
   */
  (name: string, ...entities: IRegionTarget[]): ISceneObject;
}

function build(context: SceneParserContext): RegionFunction {
  return function region(name: string, ...entities: IRegionTarget[]): ISceneObject {
    const declaration = new SketchRegionDeclaration(name);
    context.addSceneObject(declaration);
    declaration.register(context.getActiveSketch(), entities as unknown as RegionTarget[]);
    return declaration;
  } as RegionFunction;
}

export default registerBuilder(build);

/**
 * Marks an entity of a `region()` declaration as one the region lies on the
 * far side of: outside a circle or an arc's circle, on the right of a line's
 * own direction. `region('ring', c1, far(c2))` is the ring inside `c1` and
 * outside `c2`; without `far()` the region lies inside, on the entity's left.
 * @param entity - A sketch entity or one of its edges
 */
export function far(entity: IRegionEdge): IRegionSide {
  return farRef(entity as never) as unknown as IRegionSide;
}

/**
 * Names one corner of a `region()` declaration: the `n`-th point where `a`
 * meets `b`, counted from 1 along `a` — through its edges in the order they
 * were built, each along its own direction. Needed only where entities and
 * sides leave several regions reading the same: a spline that weaves across
 * a line cuts off several cells that are all `l1, far(sp1)`, and
 * `region('r2', l1, far(sp1), crossing(l1, sp1, 5))` is the one with their
 * fifth meeting for a corner. A declaration takes one `crossing()` at most.
 * The count follows the geometry: it shifts when an edit adds or removes a
 * meeting before it along `a`, and along a full circle when a meeting
 * passes the circle's start point — count along a line, an arc, a spline or
 * an ellipse where there is one.
 * @param a - The sketch entity (or edge) the meetings are counted along
 * @param b - The sketch entity (or edge) it meets
 * @param n - Which meeting, from 1
 */
export function crossing(a: IRegionEdge, b: IRegionEdge, n: number): IRegionCrossing {
  return crossingRef(a, b, n) as unknown as IRegionCrossing;
}
