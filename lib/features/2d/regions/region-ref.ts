// What a `region()` declaration names: the sketch statements on a region's
// outer loop, passed by value, each optionally wrapped in `far()`, plus at
// most one `crossing()` naming a corner of the region.
//
// A region declaration lists the entities that bound it — `region('r1', l6,
// l2, c1)` — as the live statement objects the sketch callback holds, the
// same way a constraint names them (`coincident(l6.end(), l2.start())`). The
// kernel therefore never recovers a variable name from source text: an
// entity is identified by the object it is, an edge of a multi-edge statement
// by its accessor (`r1.top()`, `prj.ref(2)`, `o.edge(0)`, `cp.edge(1)`), and
// the side by the `far()` wrapper — the region lies on the RIGHT of that
// edge's own direction (outside a counter-clockwise circle); a bare entity
// puts the region on its left (inside).
//
// Entities and sides do not always pin one region: a spline that weaves
// across a line cuts off several cells, each bounded by the same two
// entities on the same sides. `crossing(a, b, n)` tells them apart by one
// corner — the n-th point where `a` meets `b`, counted along `a`.

import { GeometrySceneObject } from "../geometry.js";
import { MacroEdgeRef } from "../solved/macros/refs.js";
import { ReferenceEntityRef } from "../solved/reference.js";
import { OffsetEdge } from "../offset-edge.js";
import { StatementEdge } from "../statement-edge.js";
import type { SceneObject } from "../../../common/scene-object.js";

/** A sketch entity, or one edge of a multi-edge statement, as a region boundary. */
export type RegionEdgeTarget = GeometrySceneObject | MacroEdgeRef | ReferenceEntityRef | OffsetEdge | StatementEdge;

/** `far(target)`: the region lies on the far side (the right) of the edge. */
export class RegionSideRef {
  constructor(readonly target: RegionEdgeTarget) {}
}

/**
 * `crossing(a, b, n)` as it was written: the arguments are kept raw and
 * checked by the declaration that takes it (region-declaration.ts), so a
 * bad one becomes that statement's build error like its other problems.
 */
export class RegionCornerRef {
  constructor(readonly a: unknown, readonly b: unknown, readonly n: unknown) {}
}

/** One argument of `region(name, ...targets)`. */
export type RegionTarget = RegionEdgeTarget | RegionSideRef | RegionCornerRef;

/**
 * Mark a boundary entity as one the region lies on the far side of: the
 * right of the edge's own direction, which for a counter-clockwise circle
 * is its outside. `region('ring', c1, far(c2))` is the ring inside `c1` and
 * outside `c2`; `region('lens', c1, c2)` the lens inside both.
 */
export function far(target: RegionEdgeTarget): RegionSideRef {
  if (target instanceof RegionSideRef) {
    throw new Error('far() takes a sketch entity, not another far()');
  }
  if (!isRegionEdgeTarget(target)) {
    throw new Error('far() takes a sketch entity or one of its edges (a line, a circle, r.top(), p.ref(i), s.edge(i))');
  }
  return new RegionSideRef(target);
}

/**
 * Name one corner of a region: the `n`-th point (from 1) where `a` meets
 * `b`, counted along `a` — through its edges in build order, each along its
 * own direction. `region('r2', l1, far(sp1), crossing(l1, sp1, 5))` is the
 * cell between the line and the spline that has their fifth meeting for a
 * corner. Never throws: the declaration it is written in checks it.
 */
export function crossing(a: unknown, b: unknown, n: unknown): RegionCornerRef {
  return new RegionCornerRef(a, b, n);
}

export function isRegionEdgeTarget(value: unknown): value is RegionEdgeTarget {
  return value instanceof GeometrySceneObject
    || value instanceof MacroEdgeRef
    || value instanceof ReferenceEntityRef
    || value instanceof OffsetEdge
    || value instanceof StatementEdge;
}

/**
 * One edge of the sketch as a declaration names it, without a side: the
 * statement that drew it and the edge's sub-key inside a multi-edge
 * statement (empty for a whole statement — it then stands for every edge of
 * the statement).
 */
export type RegionEdgeKey = {
  owner: GeometrySceneObject;
  /** Sub-keys inside the statement, outermost first: `['top']`, `['e3']`. */
  path: string[];
};

/**
 * The kernel's identity of a half-edge on a region boundary: the edge (see
 * {@link RegionEdgeKey}) and the side the region lies on.
 */
export type RegionItem = RegionEdgeKey & {
  /** The region lies on the right of the edge's direction. */
  right: boolean;
  /**
   * The edge's other name, on a half-edge the arrangement built: `e<n>` (its
   * build index) for an edge whose path is its macro slot, its role for an
   * edge whose path is its build index. A declared `r.edge(0)` or
   * `cp.edge('top')` matches through it.
   */
  alias?: string;
};

/**
 * One corner of a region, as `crossing(a, b, n)` declares it: the `n`-th
 * point (from 1) where `a` meets `b`, counted along `a`.
 */
export type RegionCrossing = { a: RegionEdgeKey; b: RegionEdgeKey; n: number };

/** The item a `region()` argument stands for. Throws on anything else. */
export function regionItemOf(target: RegionTarget): RegionItem {
  const right = target instanceof RegionSideRef;
  const edge = right ? (target as RegionSideRef).target : target as RegionEdgeTarget;
  const key = edgeKeyOf(edge);
  if (key) {
    return { ...key, right };
  }
  throw new Error(
    'region() takes sketch entities or their edges (a line, a circle, r.top(), p.ref(i), s.edge(i)), '
    + `optionally wrapped in far() — got ${describe(target)}`,
  );
}

/** The corner a `crossing(a, b, n)` argument stands for. Throws on a bad one. */
export function regionCrossingOf(corner: RegionCornerRef): RegionCrossing {
  if (corner.a instanceof RegionSideRef || corner.b instanceof RegionSideRef) {
    throw new Error('crossing() takes the two entities themselves, not far() — crossing(l1, c1, 2)');
  }
  const a = edgeKeyOf(corner.a);
  const b = edgeKeyOf(corner.b);
  if (!a || !b) {
    throw new Error(
      'crossing(a, b, n) takes two sketch entities or edges and a number (crossing(l1, c1, 2)) — '
      + `got ${describe(a ? corner.b : corner.a)}`,
    );
  }
  if (typeof corner.n !== 'number' || !Number.isInteger(corner.n) || corner.n < 1) {
    throw new Error(
      'crossing(a, b, n) counts the points where a meets b from 1, along a — '
      + `n is a positive whole number, got ${typeof corner.n === 'number' ? corner.n : describe(corner.n)}`,
    );
  }
  return { a, b, n: corner.n };
}

/** The edge a region target names, or null for anything that is not one. */
function edgeKeyOf(edge: unknown): RegionEdgeKey | null {
  if (edge instanceof GeometrySceneObject) {
    return { owner: edge, path: [] };
  }
  if (edge instanceof MacroEdgeRef) {
    return { owner: edge.owner, path: [edge.slot] };
  }
  if (edge instanceof ReferenceEntityRef) {
    const owner = edge.owner as unknown as GeometrySceneObject;
    return { owner, path: edge.index === null ? [] : [edgeSubKey(edge.index)] };
  }
  if (edge instanceof OffsetEdge) {
    return { owner: edge.offsetOwner as unknown as GeometrySceneObject, path: [edgeSubKey(edge.index)] };
  }
  if (edge instanceof StatementEdge) {
    // `s.edge(i)` is the i-th edge in build order — the builder's `e<i + 1>`;
    // `s.edge('top')` the edge wearing that role.
    const owner = edge.edgeOwner as GeometrySceneObject;
    const key = edge.edgeKey;
    return { owner, path: [typeof key === 'number' ? edgeSubKey(key) : `${key.role}${key.roleIndex ?? ''}`] };
  }
  return null;
}

/** The sub-key of the edge at 0-based build index `index`: `e1` for the first. */
export function edgeSubKey(index: number): string {
  return `e${index + 1}`;
}

/** The 0-based edge index a sub-key of the `e<n>` form names, or null. */
export function edgeIndexOfSubKey(subKey: string): number | null {
  const match = /^e(\d+)$/.exec(subKey);
  return match ? Number(match[1]) - 1 : null;
}

/** Whether a declared item names this half-edge: same statement and side,
 * and the item's path is a prefix of the half-edge's — a bare `r1` covers
 * `r1.top`. */
export function itemCovers(item: RegionItem, halfEdge: RegionItem): boolean {
  return item.right === halfEdge.right && keyCovers(item, halfEdge);
}

/**
 * Whether a declared edge names this edge of the arrangement, whatever the
 * side: same statement, and the declared path is a prefix of the edge's (a
 * bare statement covers every edge of it) or is the edge's other name.
 */
export function keyCovers(key: RegionEdgeKey, edge: RegionEdgeKey & { alias?: string }): boolean {
  if (key.owner !== edge.owner) {
    return false;
  }
  if (key.path.length === 1 && edge.alias !== undefined && key.path[0] === edge.alias) {
    return true;
  }
  if (key.path.length > edge.path.length) {
    return false;
  }
  for (let i = 0; i < key.path.length; i++) {
    if (key.path[i] !== edge.path[i]) {
      return false;
    }
  }
  return true;
}

export function sameKey(a: RegionEdgeKey, b: RegionEdgeKey): boolean {
  return a.owner === b.owner && a.path.join('.') === b.path.join('.');
}

export function sameItem(a: RegionItem, b: RegionItem): boolean {
  return a.owner === b.owner && a.right === b.right && a.path.join('.') === b.path.join('.');
}

/** Remap the statements of items after a clone (a sketch consumed twice). */
export function remapItems(items: RegionItem[], remap: Map<SceneObject, SceneObject>): RegionItem[] {
  return items.map(item => remapKey(item, remap));
}

/** Remap the statements a crossing names after a clone. */
export function remapCrossing(crossing: RegionCrossing | null, remap: Map<SceneObject, SceneObject>): RegionCrossing | null {
  return crossing && { a: remapKey(crossing.a, remap), b: remapKey(crossing.b, remap), n: crossing.n };
}

function remapKey<T extends RegionEdgeKey>(key: T, remap: Map<SceneObject, SceneObject>): T {
  return { ...key, owner: (remap.get(key.owner) as GeometrySceneObject | undefined) ?? key.owner };
}

function describe(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value !== 'object') {
    return typeof value === 'string' ? `the string '${value}'` : typeof value;
  }
  const type = (value as { getType?: () => string }).getType?.();
  return type ? `a ${type} object` : (value as object).constructor?.name ?? 'an object';
}
