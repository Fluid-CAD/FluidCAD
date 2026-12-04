// How a region boundary travels between the kernel, the server and the UI.
//
// The kernel holds a boundary as statement objects (region-ref.ts); nothing
// outside the kernel can hold those. Over the wire each half-edge names its
// statement the way every other sketch edit does — by the source line of the
// statement (plus its run index when a loop executed the call site more than
// once) — with the sub-edge and the side beside it. The server turns such an
// item back into source (`l6`, `far(c1)`, `r1.top()`) through the same
// binding rail that writes constraint targets, and the kernel turns it back
// into statement objects by looking the line up among the sketch's children.

import type { SceneObject } from "../../../common/scene-object.js";
import type { GeometrySceneObject } from "../geometry.js";
import type { Sketch } from "../sketch.js";
import type { RegionCrossing, RegionEdgeKey, RegionItem } from "./region-ref.js";
import { StatementLabels, statementCallee } from "./statement-label.js";
import type { SketchRegion } from "./region-builder.js";
import { matchItems } from "./region-match.js";

/** One edge of the sketch, by source location. */
export type RegionEdgeRef = {
  /** 1-indexed line of the statement that drew the edge. */
  line: number;
  /** 0-based run index when the statement's call site executed more than once (a loop). */
  occurrence?: number;
  /** The statement's callee (`line`, `circle`, `rect`, `project`) — the server verifies the line still holds it. */
  callee: string;
  /** Sub-edge of a multi-edge statement: a macro slot (`top`), or `e<n>` (the n-th edge, 1-based). */
  edge?: string;
};

/** One half-edge of a region boundary, by source location. */
export type RegionItemRef = RegionEdgeRef & {
  /** The region lies on the far side (the right) of the edge's direction. */
  far: boolean;
};

/** One corner of a region, by source location: meeting `n` (from 1) of `a` with `b`, counted along `a`. */
export type RegionCrossingRef = { a: RegionEdgeRef; b: RegionEdgeRef; n: number };

/**
 * One region a dialog picked: by the name a declaration already gave it
 * (the statement's own picks in edit mode), by its boundary (a region the
 * picker clicked, declared or not), or both (a clicked region that a
 * declaration already describes — the apply reuses the name). A boundary
 * that reads the same as another region's carries the corner that tells
 * them apart.
 */
export type RegionPick = {
  name?: string;
  items?: RegionItemRef[];
  crossing?: RegionCrossingRef;
};

/**
 * The wire form of an edge of `sketch`, or null when the statement has no
 * source location (a TypeScript test) — such a region cannot be picked.
 */
export function edgeRefOf(key: RegionEdgeKey, sketch: Sketch): RegionEdgeRef | null {
  const location = key.owner.getSourceLocation();
  if (!location) {
    return null;
  }
  const siblings = sameCallSite(key.owner, sketch);
  const occurrence = siblings.length > 1 ? siblings.indexOf(key.owner) : undefined;
  return {
    line: location.line,
    ...(occurrence !== undefined && occurrence >= 0 ? { occurrence } : {}),
    callee: statementCallee(key.owner),
    ...(key.path.length > 0 ? { edge: key.path.join('.') } : {}),
  };
}

/** The wire form of a half-edge of `sketch`, or null — see {@link edgeRefOf}. */
export function itemRefOf(item: RegionItem, sketch: Sketch): RegionItemRef | null {
  const ref = edgeRefOf(item, sketch);
  return ref && { ...ref, far: item.right };
}

/** The wire form of a corner of `sketch`, or null — see {@link edgeRefOf}. */
export function crossingRefOf(crossing: RegionCrossing, sketch: Sketch): RegionCrossingRef | null {
  const a = edgeRefOf(crossing.a, sketch);
  const b = edgeRefOf(crossing.b, sketch);
  return a && b && { a, b, n: crossing.n };
}

/** The kernel edge a wire edge names in `sketch`, or null when no statement sits there any more. */
export function edgeOfRef(ref: RegionEdgeRef, sketch: Sketch): RegionEdgeKey | null {
  const owner = statementAt(sketch, ref.line, ref.occurrence ?? 0, ref.callee);
  return owner && { owner, path: ref.edge ? ref.edge.split('.') : [] };
}

/** The kernel item a wire item names in `sketch`, or null when no statement sits there any more. */
export function itemOfRef(ref: RegionItemRef, sketch: Sketch): RegionItem | null {
  const key = edgeOfRef(ref, sketch);
  return key && { ...key, right: ref.far };
}

/** The kernel corner a wire corner names in `sketch`, or null when one of its statements is gone. */
export function crossingOfRef(ref: RegionCrossingRef, sketch: Sketch): RegionCrossing | null {
  const a = edgeOfRef(ref.a, sketch);
  const b = edgeOfRef(ref.b, sketch);
  return a && b && { a, b, n: ref.n };
}

/**
 * The statements of the sketch at a source line, in statement order. A call
 * site a loop ran several times contributes one statement per run.
 */
export function statementsAt(sketch: Sketch, line: number): GeometrySceneObject[] {
  return statements(sketch).filter(child => child.getSourceLocation()?.line === line);
}

function statementAt(sketch: Sketch, line: number, occurrence: number, callee: string): GeometrySceneObject | null {
  // A call can leave more than its own statement at its site (`mirror('y',
  // c)` adds the axis it mirrors about): the callee says which one is meant.
  const everyAtLine = statementsAt(sketch, line);
  const called = everyAtLine.filter(child => statementCallee(child) === callee);
  const atLine = called.length > 0 ? called : everyAtLine;
  if (atLine.length === 0) {
    return null;
  }
  // Several distinct call sites can share a line (`const a = circle(), b =
  // circle()`); the run index counts within one call site.
  const first = atLine[0];
  const site = callSiteOf(first);
  const sameSite = atLine.filter(child => callSiteOf(child) === site);
  return sameSite[occurrence] ?? (atLine.length === 1 ? first : null);
}

/** The runs of a statement's call site: the statements of its kind stamped with the same location. */
function sameCallSite(statement: SceneObject, sketch: Sketch): SceneObject[] {
  const site = callSiteOf(statement);
  const callee = statementCallee(statement);
  return site === null
    ? [statement]
    : statements(sketch).filter(child => callSiteOf(child) === site && statementCallee(child) === callee);
}

function callSiteOf(statement: SceneObject): string | null {
  const location = statement.getSourceLocation();
  return location ? `${location.filePath}:${location.line}:${location.column}` : null;
}

function statements(sketch: Sketch): GeometrySceneObject[] {
  return (sketch.getChildren() as GeometrySceneObject[]).filter(child => !child.isLazy() && !child.isSelection());
}

/** What a pick of a region writes into a `region()` declaration. */
export type WritableBoundary = {
  items: RegionItem[];
  /** The corner that tells the region from its look-alikes, when its entities cannot. */
  crossing: RegionCrossing | null;
};

/**
 * The boundary a pick of `region` writes into a `region()` declaration —
 * the form the picker hands the apply: the smallest one that resolves back
 * to this region through the matcher the feature uses.
 *
 *   1. whole statements with their sides, in loop order (`c1, far(c2)`);
 *   2. the same with one multi-edge statement narrowed to one of its edges,
 *      where two regions differ only in which edge of that statement bounds
 *      them (`cp.edge(1)` for one instance of a copy, one edge of a text
 *      glyph) — one telling edge is enough for the matcher's subset rule;
 *   3. every edge of the loop (two cells a projected figure closes on its
 *      own);
 *   4. either of the first and the third with one corner named
 *      (`crossing(l1, sp1, 5)`), for regions that read the same edge by
 *      edge — the cells a wavy spline cuts off a line. The corner is one of
 *      the region's own, named as a meeting of two entities of its loop and
 *      counted along the one whose numbering drifts least (see
 *      `RegionMeetings.namesOf`).
 *
 * A region nothing tells apart comes back as its full loop, and the feature
 * consuming it reports the ambiguity.
 */
export function writableBoundary(
  region: SketchRegion,
  regions: SketchRegion[],
  labels: StatementLabels = new StatementLabels([]),
): WritableBoundary {
  const resolves = (items: RegionItem[], crossing: RegionCrossing | null = null) =>
    matchItems(items, regions, labels, '', crossing).region === region;

  const whole = collapseToStatements(region.items);
  if (resolves(whole)) {
    return { items: whole, crossing: null };
  }
  for (let i = 0; i < whole.length; i++) {
    const edges = region.items.filter(edge =>
      edge.owner === whole[i].owner && edge.right === whole[i].right && edge.path.length > 0);
    for (const edge of edges) {
      const narrowed = whole.map((item, j) => (j === i ? { owner: edge.owner, path: edge.path, right: edge.right } : item));
      if (resolves(narrowed)) {
        return { items: narrowed, crossing: null };
      }
    }
  }
  if (resolves(region.items)) {
    return { items: region.items, crossing: null };
  }
  for (const items of [whole, region.items]) {
    for (const crossing of region.meetings.namesOf(region.corners, items)) {
      if (resolves(items, crossing)) {
        return { items, crossing };
      }
    }
  }
  return { items: region.items, crossing: null };
}

/** The entities of {@link writableBoundary} alone — the boundary without its corner. */
export function writableItems(region: SketchRegion, regions: SketchRegion[], labels?: StatementLabels): RegionItem[] {
  return writableBoundary(region, regions, labels).items;
}

function collapseToStatements(items: RegionItem[]): RegionItem[] {
  const out: RegionItem[] = [];
  for (const item of items) {
    if (!out.some(o => o.owner === item.owner && o.right === item.right)) {
      out.push({ owner: item.owner, path: [], right: item.right });
    }
  }
  return out;
}
