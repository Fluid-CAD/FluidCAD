// The handle `stmt.edge(i)` / `stmt.edge('top')` returns on a sketch
// statement: still the lazy edge selection the uniform accessor always gave
// (fillet/offset operands, projections and filters read it as before), but
// it also remembers WHICH edge of WHICH statement it names. A `region()`
// declaration reads that to name one edge of a multi-edge statement that has
// no accessor of its own — a copy instance, a text glyph, a mirrored figure —
// the way `r.top()` names a rect's and `p.ref(i)` a projection's.

import { LazySelectionSceneObject } from "../lazy-scene-object.js";
import type { SceneObject } from "../../common/scene-object.js";
import type { Shape } from "../../common/shape.js";

/** Which edge: its 0-based build-order index, or its role (and role index). */
export type StatementEdgeKey = number | { role: string; roleIndex?: number };

export class StatementEdge extends LazySelectionSceneObject {

  constructor(
    private readonly edgeName: string,
    private readonly resolveEdges: (parent: SceneObject) => Shape[],
    readonly edgeOwner: SceneObject,
    readonly edgeKey: StatementEdgeKey,
  ) {
    super(edgeName, resolveEdges, edgeOwner);
  }

  protected override cloneOnto(parent: SceneObject): LazySelectionSceneObject {
    return new StatementEdge(this.edgeName, this.resolveEdges, parent, this.edgeKey);
  }
}
