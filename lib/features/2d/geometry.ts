import { Sketch } from "./sketch.js";
import { SceneObject } from "../../common/scene-object.js";
import { LazyVertex } from "../lazy-vertex.js";
import { LazySelectionSceneObject } from "../lazy-scene-object.js";
import { StatementEdge } from "./statement-edge.js";
import { Edge } from "../../common/edge.js";
import { Wire } from "../../common/wire.js";
import { Shape } from "../../common/shape.js";
import { EdgeOps } from "../../oc/edge-ops.js";
import { EdgeQuery } from "../../oc/edge-query.js";
import { FilterBuilderBase } from "../../filters/filter-builder-base.js";
import { ShapeFilter } from "../../filters/filter.js";
import type { SketchInteractivity } from "../../rendering/scene.js";
import { IGeometry } from "../../core/interfaces.js";
import { mmTol } from "../../units/tolerance.js";

export type GeometryOrientation = "cw" | "ccw";

/**
 * What a 2D op accepts as an edge target: a feature/lazy accessor/selection
 * object, or an edge filter applied against the active sketch's edges.
 */
export type EdgeTargetArg = SceneObject | FilterBuilderBase<Shape>;

export abstract class GeometrySceneObject extends SceneObject implements IGeometry {

  /**
   * Every sketch statement must be clonable: repeat() / copy() of a feature
   * clone its whole sketch, statement by statement, and the SceneObject
   * default throws at module evaluation — a compile error on the user's
   * repeat line, found only when someone repeats a sketch holding the new
   * statement kind (bezier shipped that way; spline inherited it). Abstract
   * here so a new statement type cannot build without one.
   */
  abstract override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject;

  constructor() {
    super();
  }

  get sketch() {
    const parent = this.enclosingSketch();
    if (!parent) {
      console.warn('GeometrySceneObject is not contained within a Sketch');
      return null;
    }

    return parent;
  }

  protected enclosingSketch(): Sketch | null {
    let parent = this.getParent();
    while (parent && !(parent instanceof Sketch)) {
      parent = parent.getParent();
    }
    return parent instanceof Sketch ? parent : null;
  }

  // Default role stamp: any real sketch edge added without an explicit role
  // or provenance is this feature's 'body'. Features with richer roles (rect,
  // polygon, slot, circle) and derived-edge ops stamp before adding.
  override addShape(shape: Shape) {
    super.addShape(shape);
    if (shape instanceof Edge && !shape.isMetaShape() && !shape.isGuideShape()
        && shape.role === undefined && shape.provenance === undefined) {
      shape.setRole('body');
    }
  }

  /**
   * Uniform edge accessor: `edge('top')` selects by role (optionally
   * disambiguated by roleIndex, e.g. `edge('corner-arc', 2)`), `edge(1)`
   * selects by build-order index over this feature's real edges. The handle
   * remembers the statement and the edge it names, so a `region()`
   * declaration can take it as one boundary edge (`region('r1', cp.edge(1))`).
   */
  edge(roleOrIndex: string | number, roleIndex?: number): LazySelectionSceneObject {
    const suffix = typeof roleOrIndex === 'number'
      ? `${roleOrIndex}`
      : roleOrIndex + (roleIndex !== undefined ? `-${roleIndex}` : '');

    return new StatementEdge(this.generateUniqueName(`edge-${suffix}`), (parent) => {
      const edges = GeometrySceneObject.edgesInBuildOrder(parent);
      if (typeof roleOrIndex === 'number') {
        const indexed = edges[roleOrIndex];
        return indexed ? [indexed] : [];
      }

      let matches = edges.filter(e => e.role === roleOrIndex);
      if (roleIndex !== undefined) {
        matches = matches.filter(e => e.roleIndex === roleIndex);
      }
      return matches;
    }, this, typeof roleOrIndex === 'number' ? roleOrIndex : { role: roleOrIndex, roleIndex });
  }

  /**
   * A statement's real edges in build order — the list `edge(i)` indexes
   * (0-based) and a region boundary numbers (`e<i + 1>`, region-builder.ts),
   * so the two always name the same edge. Read against the live shape list;
   * when a consumer (extrude) has removed every live shape, what the build
   * added — a late resolution (e.g. a connector on a consumed profile) still
   * needs the edge the build produced. Guides count: naming an edge of a
   * `.guide()` primitive is as intentional as naming the primitive.
   */
  static edgesInBuildOrder(statement: SceneObject): Edge[] {
    const edges = statement.getShapes({ excludeGuide: false }).filter((s): s is Edge => s instanceof Edge);
    if (edges.length > 0) {
      return edges;
    }
    return statement.getAddedShapes().filter((s): s is Edge => s instanceof Edge && !s.isMetaShape());
  }

  /**
   * Resolves op targets (features, lazy accessor selections, select
   * statements, or edge filter builders) to their edges, mapped to the *real*
   * owning feature — reaching through indirection via the sketch's edge index
   * so removals hit the feature that renders the edge. Filter builders are
   * evaluated against the active sketch's non-guide edges; DIRECT object
   * targets include guide edges — explicitly naming a `.guide()` source is
   * intentional (the P7 offset pattern: guide the source, offset it).
   */
  protected resolveEdgeTargets(targets: EdgeTargetArg[]): Map<Edge, SceneObject> {
    const ownerByEdge = this.sketch.getEdgesWithOwner();
    const ownerByEdgeWithGuides = this.sketch.getEdgesWithOwner({ excludeGuide: false });
    const result = new Map<Edge, SceneObject>();

    for (const target of targets) {
      if (target instanceof FilterBuilderBase) {
        const universe = Array.from(ownerByEdge.keys());
        const matches = new ShapeFilter(universe, target).apply() as Edge[];
        for (const edge of matches) {
          result.set(edge, ownerByEdge.get(edge)!);
        }
        continue;
      }

      for (const shape of target.getShapes({ excludeMeta: true, excludeGuide: false })) {
        if (shape instanceof Edge) {
          result.set(shape, ownerByEdgeWithGuides.get(shape) ?? target);
        } else if (shape instanceof Wire) {
          for (const edge of shape.getEdges()) {
            result.set(edge, ownerByEdgeWithGuides.get(edge) ?? target);
          }
        }
      }
    }

    return result;
  }

  /**
   * An owner whose real edges were all consumed (offset with removeOriginal,
   * fillet) leaves its meta shapes (a polygon's base circle, a circle's
   * center vertex) orphaned — remove them along with the originals. Owners
   * that keep any real edge keep their meta shapes.
   */
  protected removeOrphanedMetaShapes(owners: Set<SceneObject>) {
    for (const owner of owners) {
      const remaining = owner.getShapes({ excludeMeta: true, excludeGuide: false });
      if (remaining.length > 0) {
        continue;
      }

      const metaShapes = owner.getShapes({ excludeMeta: false, excludeGuide: false })
        .filter(shape => shape.isMetaShape());
      for (const shape of metaShapes) {
        if (this.sketch) {
          this.sketch.removeShape(shape, this);
        } else {
          owner.removeShape(shape, this);
        }
      }
    }
  }

  /** The SceneObject members of a mixed target list (for dependencies). */
  protected static sceneObjectTargets(targets: EdgeTargetArg[] | null): SceneObject[] {
    return (targets ?? []).filter((t): t is SceneObject => t instanceof SceneObject);
  }

  /** Remaps SceneObject targets and filter builders for feature cloning. */
  protected static remapEdgeTargets(
    targets: EdgeTargetArg[] | null,
    remap: Map<SceneObject, SceneObject>,
  ): EdgeTargetArg[] {
    return (targets ?? []).map(t => t instanceof SceneObject
      ? (remap.get(t) ?? t)
      : t.remap(remap));
  }

  /** Structural equality over mixed SceneObject/filter target lists. */
  protected static compareEdgeTargets(a: EdgeTargetArg[] | null, b: EdgeTargetArg[] | null): boolean {
    const listA = a ?? [];
    const listB = b ?? [];
    if (listA.length !== listB.length) {
      return false;
    }

    for (let i = 0; i < listA.length; i++) {
      const targetA = listA[i];
      const targetB = listB[i];
      if (targetA instanceof SceneObject || targetB instanceof SceneObject) {
        if (!(targetA instanceof SceneObject) || !(targetB instanceof SceneObject)) {
          return false;
        }
        if (!targetA.compareTo(targetB)) {
          return false;
        }
        continue;
      }
      if (!targetA.equals(targetB)) {
        return false;
      }
    }

    return true;
  }

  /**
   * Best-effort identity recovery for op output edges: copies role/provenance
   * from the input edge that shares the output's TShape, or whose underlying
   * curve carries the output (trimmed segments stay on the source curve).
   * Returns the outputs no input could be matched to.
   */
  protected recoverEdgeRoles(outputs: Edge[], inputs: Edge[]): Edge[] {
    const unmatched: Edge[] = [];
    for (const output of outputs) {
      const source = GeometrySceneObject.findRoleSource(output, inputs);
      if (source) {
        output.copyRoleFrom(source);
      } else {
        unmatched.push(output);
      }
    }
    return unmatched;
  }

  /**
   * The input edge that accounts for an op output — same TShape, partner, or
   * the same underlying curve — or null for geometry the op invented (a
   * fillet's corner arc). Public because the fillet2d ghost classifies its
   * result edges with the very test the build uses.
   */
  static findRoleSource(output: Edge, inputs: Edge[]): Edge | null {
    for (const input of inputs) {
      if (output.isSame(input) || output.isPartner(input)) {
        return input;
      }
    }
    for (const input of inputs) {
      if (GeometrySceneObject.sharesCurveSupport(output, input)) {
        return input;
      }
    }
    return null;
  }

  private static sharesCurveSupport(a: Edge, b: Edge): boolean {
    const curveType = EdgeQuery.getEdgeCurveType(a);
    if (curveType !== EdgeQuery.getEdgeCurveType(b)) {
      return false;
    }

    const eps = mmTol(1e-6);
    if (curveType === 'line') {
      const aStart = a.getFirstPoint();
      const aMid = EdgeOps.getEdgeMidPoint(a);
      const bStart = b.getFirstPoint();
      const bEnd = b.getLastPoint();

      const dirA = aStart.vectorTo(aMid);
      const dirB = bStart.vectorTo(bEnd);
      if (dirA.length() < eps || dirB.length() < eps) {
        return false;
      }
      // unit: angular
      if (!dirA.normalize().isParallelTo(dirB.normalize(), 1e-6)) {
        return false;
      }

      // a's midpoint must lie on b's infinite line.
      const toMid = bStart.vectorTo(aMid);
      return toMid.cross(dirB.normalize()).length() < eps;
    }

    if (curveType === 'circle') {
      const circleA = EdgeQuery.getCircleDataFromEdge(a);
      const circleB = EdgeQuery.getCircleDataFromEdge(b);
      return circleA.center.distanceTo(circleB.center) < eps
        && Math.abs(circleA.radius - circleB.radius) < eps;
    }

    return false;
  }

  /** Server-driven viewport classification. Solver entities override this
   * with 'draggable'; everything else is an operation target only. */
  getSketchInteractivity(): SketchInteractivity {
    return 'selectable';
  }

  start(): LazyVertex {
    return new LazyVertex(this.generateUniqueName('start-vertex'), () => {
      const start = this.getState('start');
      if (start) {
        return [start];
      }
      return [];
    });
  }

  end(): LazyVertex {
    return new LazyVertex(this.generateUniqueName('end-vertex'), () => {
      const end = this.getState('end');
      if (end) {
        return [end];
      }
      return [];
    });
  }
}
