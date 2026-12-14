// Feature ghost (live preview) requests, their geometry references, and the sketch-region preview contracts.

import type { BendGhostRequest, ContourFlangeGhostRequest, CutoutGhostRequest, FlangeGhostRequest, HemGhostRequest, JogGhostRequest, LoftedFlangeGhostRequest, RebendGhostRequest, UnbendGhostRequest } from '../../../lib/dist/rendering/feature-ghost.js';
import type { RegionCrossingRefSpec, RegionItemRefSpec, RegionPickSpec } from '../apply-feature-edit/value-expr.ts';

export type { BendGhostRequest, ContourFlangeGhostRequest, CutoutGhostRequest, FlangeGhostRequest, HemGhostRequest, JogGhostRequest, LoftedFlangeGhostRequest, RebendGhostRequest, UnbendGhostRequest };

/**
 * A live dialog geometry request ("ghost"), every dialog value already
 * resolved to a number — expression resolution happens in the route, where
 * the file's source is. The kernel builds the bodies the statement would
 * produce and meshes them; nothing is written back to the model.
 */
export type FeatureGhostRequest =
  | ExtrudeGhostRequest
  | RibGhostRequest
  | TabGhostRequest
  | FlangeGhostRequest
  | ContourFlangeGhostRequest
  | LoftedFlangeGhostRequest
  | HemGhostRequest
  | CutoutGhostRequest
  | UnbendGhostRequest
  | RebendGhostRequest
  | BendGhostRequest
  | JogGhostRequest
  | HoleGhostRequest
  | RevolveGhostRequest
  | SweepGhostRequest
  | LoftGhostRequest
  | FilletGhostRequest
  | ShellGhostRequest
  | HelixGhostRequest
  | IntersectionCurveGhostRequest
  | ProjectedCurveGhostRequest
  | OffsetCurveGhostRequest
  | BridgeGhostRequest
  | CompositeCurveGhostRequest
  | ThickenGhostRequest
  | OffsetSurfaceGhostRequest
  | FillGhostRequest
  | DeleteFaceGhostRequest
  | RepeatGhostRequest
  | CopyGhostRequest
  | MirrorGhostRequest
  | SplitGhostRequest
  | RotateGhostRequest
  | TranslateGhostRequest
  | PlaneGhostRequest
  | OffsetGhostRequest
  | Fillet2DGhostRequest
  | Copy2DGhostRequest
  | Mirror2DGhostRequest
  | CustomGhostRequest;

export type ExtrudeGhostRequest = {
  feature: 'extrude';
  op: 'add' | 'remove' | 'new';
  /** Extrusion distance; null is a through-all cut (`remove` only). */
  distance: number | null;
  distance2: number | null;
  symmetric: boolean;
  draft: number | null;
  /** `.endOffset()` — pulls each swept end back by this much; null for none. */
  endOffset: number | null;
  drill: boolean;
  thin: [number] | [number, number] | null;
  /**
   * The profile to extrude: a sketch by its producing statement, or a face
   * picked on a scene solid, swept as it stands (`extrude(d, <face>)`). In
   * surface mode, a sketch or a curve by its statement, or picked edges.
   */
  profile: GhostExtrudeProfileRef;
  /**
   * Surface mode — `extrude(…).surface()`: the answer is the surfaces the
   * profile's curves sweep, as bodies of kind `surface`. The distances,
   * `symmetric` and `endOffset` are read as for a solid; `op` and `drill`
   * are not read. What the build refuses beside `.surface()` — thin
   * offsets, a draft, region picks (the field present at all), a target
   * face, a face as the profile — the kernel refuses in the build's words,
   * as a reason marked for the user. Absent asks for a solid.
   *
   * This is the REQUEST's flag: it asks for a surface. It is not
   * {@link FeatureGhostOutcome.surface}, the mark on a refused ANSWER that
   * says its reason is worth showing — an older name that means "surface
   * this reason to the user", whatever kind of body was asked for.
   */
  surface?: boolean;
  /**
   * The dialog's region picks — declared names and/or boundaries of the
   * regions to build. Absent builds every region; an empty list is the bare
   * `.region()`, which builds nothing.
   */
  regions?: RegionPickSpec[];
  /**
   * The "Up to face" directions: the extrusion ends on this target and the
   * distance fields are not read. Absent is the distance form.
   */
  toFace?: GhostExtrudeTargetRef;
};

/**
 * An extrude's profile: a statement by its call site — a sketch, or in
 * surface mode a curve as well — a picked face of a scene solid, or, for
 * surface mode, picked edges of the scene's bodies and curves.
 */
export type GhostExtrudeProfileRef =
  | GhostCurveProfileRef
  | { kind: 'face'; shapeId: string; index: number };

/**
 * The profile of a feature that sweeps a sketch, or in surface mode its
 * curves: a statement by its call site — a sketch, or in surface mode a
 * curve as well — or, for surface mode, picked edges of the scene's bodies
 * and curves, or several of these read as one profile (`curves`): the
 * statements — a sketch, a curve, one entity of a sketch by its own line —
 * and the picked edges together.
 */
export type GhostCurveProfileRef =
  | { filePath: string; line: number }
  | { kind: 'edges'; edges: { shapeId: string; index: number }[] }
  | { kind: 'curves'; statements: { filePath: string; line: number }[]; edges: { shapeId: string; index: number }[] };

/**
 * Where an up-to-face extrude ends: a picked face on a scene solid, or the
 * `'first-face'` / `'last-face'` literal the statement writes, which the
 * kernel resolves against every face in the rendered scene.
 */
export type GhostExtrudeTargetRef =
  | { kind: 'first-face' }
  | { kind: 'last-face' }
  | { kind: 'face'; shapeId: string; index: number };

export type RibGhostRequest = {
  feature: 'rib';
  op: 'add' | 'remove' | 'new';
  /** Wall thickness; the sign picks the side of the sketch plane. Nonzero. */
  thickness: number;
  parallel: boolean;
  extend: boolean;
  draft: number | null;
  /** The producing statement of the spine sketch. */
  spine: { filePath: string; line: number };
  /** The `.scope(…)` solids by producing statement; empty means every solid. */
  scope: { filePath: string; line: number }[];
  /** Edit mode: the edited rib's call site — its fusion is unwound. */
  exclude?: { filePath: string; line: number };
};

export type TabGhostRequest = {
  feature: 'tab';
  op: 'add' | 'new';
  flip: boolean;
  symmetric: boolean;
  /** The producing statement of the profile sketch. */
  profile: { filePath: string; line: number };
  /** The dialog's region picks, as an extrude's. */
  regions?: RegionPickSpec[];
  /**
   * The thickness the dialog asks for while the part states no rules: it
   * will write the `sheetMetal()` with the tab. Null reads the thickness
   * from the rules the part states.
   */
  thickness: number | null;
  /** Edit mode: the edited tab's own call site — the wall it merged with is read as that tab found it. */
  exclude?: { filePath: string; line: number };
};

export type HoleGhostRequest = {
  feature: 'hole';
  /** One frame per placement: the surface point and the outward normal, world space. */
  frames: { origin: [number, number, number]; normal: [number, number, number] }[];
  diameter: number;
  /** Blind depth to the shoulder; null is through all. */
  depth: number | null;
  tipAngle: number | null;
  counterbore: { diameter: number; depth: number } | null;
  countersink: { diameter: number; angle: number } | null;
  /** The `.scope(…)` solids by producing statement; empty sizes a through hole to every solid. */
  scope: { filePath: string; line: number }[];
  /** Edit mode: the edited hole's own call site — its cut is unwound before the stock is measured. */
  exclude?: { filePath: string; line: number };
  /** `.fasten(…)`: the tap-drill diameter of the bore the next solid along the axis takes, its blind depth (null is through) and tip angle. */
  fasten?: { diameter: number; depth?: number | null; tipAngle?: number | null } | null;
};

export type RevolveGhostRequest = {
  feature: 'revolve';
  op: 'add' | 'remove' | 'new';
  /** Sweep angle in degrees. */
  angle: number;
  /** `.symmetric()` — the sweep splits equally across the sketch plane. */
  symmetric: boolean;
  thin: [number] | [number, number] | null;
  /**
   * The profile to revolve: a sketch by its producing statement. In surface
   * mode, a sketch or a curve by its statement, or picked edges.
   */
  profile: GhostCurveProfileRef;
  axis: GhostAxisRef;
  /**
   * Surface mode — `revolve(…).surface()`: the answer is the surfaces the
   * profile's curves turn into, as bodies of kind `surface`. `angle`,
   * `symmetric` and `axis` are read as for a solid; an angle of zero shows
   * nothing. `op` is not read. What the build refuses beside `.surface()` —
   * thin offsets, region picks (the field present at all) — and a profile
   * with no curve, one that forks, lies on the axis or crosses it, the
   * kernel refuses in the build's words, as a reason marked for the user.
   * Absent asks for a solid.
   *
   * This is the REQUEST's flag, as {@link ExtrudeGhostRequest.surface} is;
   * not {@link FeatureGhostOutcome.surface}, the mark on a refused ANSWER.
   */
  surface?: boolean;
  /**
   * The dialog's region picks — declared names and/or boundaries of the
   * regions to build. Absent builds every region; an empty list is the bare
   * `.region()`, which builds nothing.
   */
  regions?: RegionPickSpec[];
};

/**
 * An axis slot on the wire (revolve, helix, repeat, rotate, copy): a world
 * axis clicked in the viewport, an `axis()` statement by call site, an edge
 * picked in the viewport, or a connector — its `connector()` call site, plus
 * a copy's slot — standing for its Z axis through its origin. "Keep the
 * current axis" never travels — the client resolves it to what the edited
 * statement's own axis names first.
 */
export type GhostAxisRef =
  | { kind: 'standard'; axis: 'x' | 'y' | 'z' }
  | { kind: 'axis'; filePath: string; line: number }
  | { kind: 'edge'; shapeId: string; index: number }
  | { kind: 'connector'; filePath: string; line: number; slot?: number };

export type SweepGhostRequest = {
  feature: 'sweep';
  op: 'add' | 'remove' | 'new';
  thin: [number] | [number, number] | null;
  /**
   * The profile to sweep: a sketch by its producing statement. In surface
   * mode, a sketch or a curve by its statement, or picked edges.
   */
  profile: GhostCurveProfileRef;
  path: GhostPathRef;
  /** `.extend('start', …)` lead-in before the path, or null. */
  extendStart?: number | null;
  /** `.extend('end', …)` run-out past the path, or null. */
  extendEnd?: number | null;
  /**
   * Surface mode — `sweep(…).surface()`: the answer is the surfaces the
   * profile's curves trace along the path, as bodies of kind `surface`.
   * `path` and the extend amounts are read as for a solid. `op` is not
   * read. What the build refuses beside `.surface()` — thin offsets, region
   * picks (the field present at all) — and a profile with no curve or one
   * that forks, or a path with a sharp corner, the kernel refuses in the
   * build's words, as a reason marked for the user. Absent asks for a solid.
   *
   * This is the REQUEST's flag, as {@link ExtrudeGhostRequest.surface} is;
   * not {@link FeatureGhostOutcome.surface}, the mark on a refused ANSWER.
   */
  surface?: boolean;
  /**
   * The dialog's region picks — declared names and/or boundaries of the
   * regions to build. Absent builds every region; an empty list is the bare
   * `.region()`, which builds nothing.
   */
  regions?: RegionPickSpec[];
};

/**
 * The sweep dialog's path slot on the wire: a wire statement by call site — a
 * sketch or a helix — or the edges picked in the viewport, which the apply
 * writes as a selector. As with the revolve's axis, "keep the current path"
 * never travels: the client resolves it to one of the two first.
 */
export type GhostPathRef =
  | { kind: 'wire'; filePath: string; line: number }
  | { kind: 'edges'; entities: { shapeId: string; index: number }[] };

/**
 * One pick of a curve or surface operand on the wire, as the dialog's row
 * holds it: a whole object by its statement's call site — a sketch, a curve
 * object, an object holding a surface — or an edge or a face of a body by
 * its viewport address. A kept chip the client could not address never
 * travels.
 */
export type GhostOperandRef =
  | { kind: 'statement'; filePath: string; line: number }
  | { kind: 'edge' | 'face'; shapeId: string; index: number };

/**
 * A direction slot on the wire: the axis forms of {@link GhostAxisRef} — a
 * world axis, an `axis()` statement, a connector, a picked straight edge —
 * plus the plane forms, each standing for its normal: an origin plane, a
 * `plane()` statement, a picked planar face.
 */
export type GhostDirectionRef =
  | GhostAxisRef
  | { kind: 'standard-plane'; plane: 'xy' | 'xz' | 'yz' }
  | { kind: 'plane'; filePath: string; line: number }
  | { kind: 'face'; shapeId: string; index: number };

export type LoftGhostRequest = {
  feature: 'loft';
  op: 'add' | 'remove' | 'new';
  thin: [number] | [number, number] | null;
  /** The sections to skin through, in the loft's argument order. */
  profiles: GhostSectionRef[];
  /** Side rails, by producing statement — a sketch or a helix. */
  guides: { filePath: string; line: number }[];
  startCondition: GhostLoftCondition | null;
  endCondition: GhostLoftCondition | null;
  /** World-space points, one per profile in each connection. */
  connections?: [number, number, number][][];
  /**
   * Surface mode — `loft(…).surface()`: the answer is the surface skinned
   * through the sections' curves, as a body of kind `surface`. Each section
   * is one profile: a statement read as its curves, or picked edges;
   * `guides`, `connections` and the conditions are read as for a solid.
   * `op` is not read. What the build refuses — thin offsets, a face as a
   * profile, a profile that is no one curve, open and closed profiles
   * mixed, a guide, a connection or a tangent takeoff with open profiles —
   * the kernel refuses in the build's words, as a reason marked for the
   * user. Absent asks for a solid.
   *
   * This is the REQUEST's flag, as {@link ExtrudeGhostRequest.surface} is;
   * not {@link FeatureGhostOutcome.surface}, the mark on a refused ANSWER.
   */
  surface?: boolean;
};

/**
 * One loft section on the wire: a sketch by call site, or faces picked in the
 * viewport. A chip holds a single pick, but an edit dialog's kept argument
 * resolves to whatever faces its `select()` named — hence the list. In
 * surface mode, the statement is any that holds curves (a sketch, a curve,
 * one entity of a sketch by its own line), and the edges picked in the
 * viewport are one profile.
 */
export type GhostSectionRef =
  | { kind: 'sketch'; filePath: string; line: number }
  | { kind: 'faces'; entities: { shapeId: string; index: number }[] }
  | { kind: 'edges'; entities: { shapeId: string; index: number }[] };

/** A takeoff condition as the dialog states it (`.startCondition(type, mag)`). */
export type GhostLoftCondition = { type: 'normal' | 'tangent'; magnitude: number };

/**
 * The edge-modifying features. They carry no `op` and no profile: a fillet
 * modifies a solid that is already in the scene, and what the ghost draws is
 * the surfaces it would lay along the picked edges.
 */
export type FilletGhostRequest = {
  feature: 'fillet' | 'chamfer';
  /** Fillet radius, or the chamfer's first distance. */
  value: number;
  /** The chamfer's second value; null is the equal-distance overload. */
  distance2: number | null;
  /** The chamfer's second value is an angle in degrees, not a distance. */
  isAngle: boolean;
  /** The picks, each by the solid it was made on and its index there. */
  edges: GhostEntityRef[];
};

/**
 * A viewport pick: a scene shape, which kind of subshape was clicked, and its
 * index in that shape's mesh order. A face pick means "every edge of that
 * face" — the edge features explode faces at build time.
 */
export type GhostEntityRef = { shapeId: string; index: number; kind: 'edge' | 'face' };

/**
 * The shell. It modifies a solid the scene already holds, like a fillet, so
 * it carries no `op` and no profile: the dialog's thickness and join, and the
 * faces to leave open. What comes back is the walls the hollowing would
 * create, each told apart as material leaving (an inward shell) or arriving
 * (an outward one).
 */
export type ShellGhostRequest = {
  feature: 'shell';
  /** Wall thickness: negative hollows inward, positive builds the wall outside the solid. */
  thickness: number;
  /** How the offset walls meet at a corner — `shell().join()`. */
  joinType: ShellJoinType;
  /** The faces to open, each by the solid it was picked on and its index there. */
  faces: GhostFaceRef[];
};

/** How a shell's wall offset closes corners; 'arc' is the kernel's default. */
export type ShellJoinType = 'arc' | 'intersection' | 'tangent';

/** A viewport face pick: a scene shape and the face's index in its mesh order. */
export type GhostFaceRef = { shapeId: string; index: number };

/**
 * The helix. It sweeps nothing and modifies nothing — the feature IS a curve,
 * so its ghost is that curve: no `op`, no profile, just the source it coils
 * around and the dialog's dimensions, each null when the field is empty.
 */
export type HelixGhostRequest = {
  feature: 'helix';
  source: GhostHelixSourceRef;
  radius: number | null;
  endRadius: number | null;
  pitch: number | null;
  turns: number | null;
  height: number | null;
  startOffset: number | null;
  endOffset: number | null;
};

/**
 * The intersection curve — `intersect(first, second)` outside a sketch. Like
 * the helix it is a curve, so its ghost is that curve: no `op`, just the
 * picks of its two rows in pick order, each a surface (or, on the second
 * row, a `plane()`) by its statement or a face by its viewport address.
 */
export type IntersectionCurveGhostRequest = {
  feature: 'intersection-curve';
  first: GhostOperandRef[];
  second: GhostOperandRef[];
};

/**
 * The projected curve — `project(source, target)` outside a sketch. A curve,
 * like the intersection curve: no `op`, the picks of its source row (a
 * sketch or a curve by its statement, an edge by its viewport address) and
 * its target row (a surface by its statement, a face by its viewport
 * address) in pick order, then its options. `direction` is null when left
 * out — the normal of the plane the source lies in — and must be null with
 * mode `'normal'`, as the engine refuses the pair.
 */
export type ProjectedCurveGhostRequest = {
  feature: 'projected-curve';
  source: GhostOperandRef[];
  target: GhostOperandRef[];
  mode: 'direction' | 'normal';
  direction: GhostDirectionRef | null;
  keep: 'nearest' | 'all';
};

/**
 * The offset curve — `offset(distance, edges, { on: faces })` outside a
 * sketch. A curve, like the projected curve: no `op`, its distance resolved
 * to a number (signed: positive to the left of the edges), and the picks of
 * its edges row (a sketch or a curve by its statement, an edge by its
 * viewport address) and its `on` row (a surface by its statement, a face by
 * its viewport address) in pick order. The engine refuses a zero distance,
 * and says why.
 */
export type OffsetCurveGhostRequest = {
  feature: 'offset-curve';
  distance: number;
  edges: GhostOperandRef[];
  on: GhostOperandRef[];
};

/**
 * The bridge — `bridge(from, to)`. A curve: no `op`; each end as the dialog
 * picked it ({@link GhostEndRef}), how the bridge meets each, and the two
 * magnitudes resolved to numbers. The engine checks both magnitudes above
 * zero whatever the continuity, so an end met at `'g0'` — where its
 * magnitude does nothing and the statement writes none — is sent one the
 * engine takes. It refuses two ends at one point, and says why.
 */
export type BridgeGhostRequest = {
  feature: 'bridge';
  from: GhostEndRef;
  to: GhostEndRef;
  startContinuity: 'g0' | 'g1' | 'g2';
  endContinuity: 'g0' | 'g1' | 'g2';
  startMagnitude: number;
  endMagnitude: number;
};

/**
 * The composite curve — `curve(...parts)`. A curve: no `op`; the picks of
 * its one row (a sketch or a curve by its statement, an edge by its
 * viewport address) in pick order, which is the order the statement writes
 * them in and the curve is walked in. The engine refuses pieces that fork,
 * and says where.
 */
export type CompositeCurveGhostRequest = {
  feature: 'curve';
  parts: GhostOperandRef[];
};

/**
 * The thicken — `thicken(thickness, surfaces)`. A solid: its operation, its
 * thickness resolved to a number (signed: positive along the faces'
 * normals), whether half goes to each side, and the picks of its surfaces
 * row (a surface or a solid's face selection by its statement, a face by
 * its viewport address) in pick order. The solid comes back drawn as added
 * material, or removed for `'remove'`. An edit's preview names its own
 * statement in `exclude`, so the surface the applied statement consumed is
 * read as the surface it was. The engine refuses a zero thickness, a closed
 * surface and a thickness past a bend, and says why.
 */
export type ThickenGhostRequest = {
  feature: 'thicken';
  op: 'add' | 'remove' | 'new';
  thickness: number;
  symmetric: boolean;
  surfaces: GhostOperandRef[];
  exclude?: { filePath: string; line: number };
};

/**
 * The offset surface — `offset(distance, ...faces)` outside a sketch. A
 * surface: no `op`; its distance resolved to a number (signed: positive
 * along the faces' normals, zero a copy) and the picks of its faces row (a
 * surface or a solid's face selection by its statement, a face by its
 * viewport address) in pick order. An edit's preview names its own
 * statement in `exclude`, so the faces are read as they were just before
 * it. The engine refuses edges, a distance past the faces' tightest bend
 * and an offset it cannot make, and says why.
 */
export type OffsetSurfaceGhostRequest = {
  feature: 'offset-surface';
  distance: number;
  faces: GhostOperandRef[];
  exclude?: { filePath: string; line: number };
};

/**
 * The fill — `fill(...boundary)`. Its `operation`: `add` (the default)
 * joins it to the surfaces whose rim it runs along, as the statement does,
 * `new` keeps it apart (`.new()`); the boundary row's picks in pick order,
 * each one piece (a sketch, a curve or an edge selection by its statement,
 * an edge by its viewport address), how the fill meets the faces beside
 * it, the faces to be continuous with (none matches the faces along a
 * surface's rim, as the build does) and the guides. An edit's preview
 * names its own statement in `exclude`, so the bodies beside the boundary
 * are read as they were just before it. The engine refuses an open
 * boundary, several loops and a surface it cannot fit, and says why; what
 * the build would warn of comes back beside the surface. The surface is
 * drawn alone either way; a join the build would refuse comes back with it
 * as `approximate`.
 */
export type FillGhostRequest = {
  feature: 'fill';
  operation?: 'add' | 'new';
  boundary: GhostOperandRef[];
  continuity: 'g0' | 'g1' | 'g2';
  adjacent: GhostOperandRef[];
  guides: GhostGuideRef[];
  exclude?: { filePath: string; line: number };
};

/**
 * The delete face — `deleteFace(...faces).mode(mode)`. A modifier: no
 * `op`; the faces row's picks in pick order (a face by its viewport
 * address, a statement naming faces by its call site) and what happens to
 * the gap they leave. An edit's preview names its own statement in
 * `exclude`, so the bodies are read as they were just before it. What
 * comes back: the faces to delete (kind `remove`), the caps in cap mode
 * (kind `surface`), the rim in open mode (kind `wire`); no picks is an
 * empty preview. A refusal of the build — an incomplete heal, an opening
 * no face fits, every face of a body — comes back as the faces alone with
 * the refusal as `approximate`; a pick not in the scene, and any other
 * refusal, as a failure (the latter to be said out loud).
 */
export type DeleteFaceGhostRequest = {
  feature: 'delete-face';
  faces: GhostOperandRef[];
  mode: 'heal' | 'cap' | 'open';
  exclude?: { filePath: string; line: number };
};

/**
 * One guide of a fill on the wire: a curve as a pick of a curve row is
 * ({@link GhostOperandRef}), or a vertex by its viewport address, read as
 * the point it lies at.
 */
export type GhostGuideRef =
  | GhostOperandRef
  | { kind: 'vertex'; shapeId: string; index: number };

/**
 * One end of a bridge on the wire: the start or the end of an edge (of a
 * solid, a surface, a curve or a sketch) by its viewport address, `end` in
 * the edge's own sense; where a curve object starts or ends, by its
 * statement; or a picked vertex, read as the point synthesis writes it.
 */
export type GhostEndRef =
  | { kind: 'edge-end'; shapeId: string; index: number; end: 'start' | 'end' }
  | { kind: 'curve-end'; filePath: string; line: number; end: 'start' | 'end' }
  | { kind: 'vertex'; shapeId: string; index: number };

/**
 * The helix dialog's source slot on the wire: the axis family (a world axis,
 * an `axis()` statement, a connector, and a picked edge the dialog writes as
 * `axis(<edge>)`), plus the helix's own two — a cylindrical/conical face, and
 * a bare edge source, which only an edit dialog over `helix(select(edge()))`
 * produces.
 */
export type GhostHelixSourceRef =
  | { kind: 'standard'; axis: 'x' | 'y' | 'z' }
  | { kind: 'axis'; filePath: string; line: number }
  | { kind: 'connector'; filePath: string; line: number; slot?: number }
  | { kind: 'axis-edge'; shapeId: string; index: number }
  | { kind: 'edge'; shapeId: string; index: number }
  | { kind: 'face'; shapeId: string; index: number };

/**
 * The repeat. It builds nothing: the instances it places are the target
 * features themselves, moved — so the ghost stamps the targets' already-meshed
 * shapes at each instance transform rather than replaying the feature, which
 * would cost what the apply costs.
 */
export type RepeatGhostRequest = {
  feature: 'repeat';
  kind: 'linear' | 'circular' | 'mirror' | 'rotate';
  /** The timeline rows being replayed, by call site — the repeat's targets. */
  targets: { filePath: string; line: number }[];
  /** Linear: one per direction (1–2). Circular and rotate: one. Mirror: none. */
  axes: GhostAxisRef[];
  /** The mirror plane; null for every other kind. */
  plane: GhostPlaneRef | null;
  /** Linear: count and spacing per direction, parallel to `axes`. */
  directions: GhostRepeatDirection[];
  /** Linear: center the pattern on the original instead of starting there. */
  centered: boolean;
  /** Circular: instances around the axis, the original included. */
  count: number | null;
  /** Circular: the whole sweep to distribute, or the step between neighbours. */
  sweep: { mode: 'angle' | 'offset'; value: number } | null;
  /** Rotate: how far the single clone turns, in degrees. */
  angle: number | null;
};

/**
 * One linear direction on the wire: how many instances, and how far apart —
 * either directly (`offset`) or as the span they share (`length`). Shared with
 * the copy, which states a direction exactly as the repeat does.
 */
export type GhostRepeatDirection = {
  count: number;
  offset: number | null;
  length: number | null;
};

/**
 * The copy. It builds nothing either, but where a repeat replays the features
 * it names, a copy clones the bodies its targets already hold — so the ghost
 * stamps those bodies whole, which is exactly what the apply will clone.
 */
export type CopyGhostRequest = {
  feature: 'copy';
  /** `pattern` follows a repeat (`copy(holes, bolt)`): its instances are the repeat's. */
  kind: 'linear' | 'circular' | 'pattern';
  /**
   * The statements being copied, by call site: solid-bearing ones, stamped,
   * and `connector()` statements, whose copies come back as frames.
   */
  targets: { filePath: string; line: number }[];
  /** Linear: one per direction (1–2). Circular: one. */
  axes: GhostAxisRef[];
  /** Linear: count and spacing per direction, parallel to `axes`. */
  directions: GhostRepeatDirection[];
  /** Linear: center the copies on the original instead of starting there. */
  centered: boolean;
  /** Circular: instances around the axis, the original included. */
  count: number | null;
  /** Circular: the whole sweep to divide, or the step between neighbours. */
  sweep: { mode: 'angle' | 'offset'; value: number } | null;
  /**
   * Instances the copy leaves out, one index per direction — a circular
   * copy's entries carry a single index each. Absent skips none.
   */
  skip?: number[][];
  /** Pattern only: the `repeat()` the copies follow, by call site. */
  pattern?: { filePath: string; line: number };
  /** Edit mode: the edited statement's own call site — its targets read as of just before it. */
  exclude?: { filePath: string; line: number };
};

/**
 * The mirror — the copy's reflected sibling: the target solids' own bodies
 * stamped once, under the same reflection matrix the apply hands OCC.
 */
export type MirrorGhostRequest = {
  feature: 'mirror';
  /** How the reflected bodies land: fused (the default), cut, or standalone. */
  op: 'add' | 'remove' | 'new';
  /** The solid-bearing statements being mirrored, by call site. */
  targets: { filePath: string; line: number }[];
  /** The plane to mirror across. */
  plane: GhostPlaneRef;
  /** Edit mode: the edited statement's own call site — its targets read as of just before it. */
  exclude?: { filePath: string; line: number };
};

/**
 * The split — the cut `split()` would part the bodies along, sized to them,
 * then the pieces: a solid's dropped side in the cut's red; a surface's
 * kept pieces as surfaces, its dropped ones red; a solid's faces divided in
 * place as the cut's edges on them (`wire`). A build that would divide no
 * face answers its warning; one the build refuses (solids mixed with faces,
 * a side kept on a solid's faces) its refusal.
 */
export type SplitGhostRequest = SplitGhostCut & {
  feature: 'split';
  /** The pieces the split keeps. */
  keep: 'both' | 'front' | 'back';
  /**
   * The targets, in the order written: solid statements by call site,
   * empty for every solid in the scene; or the faces divided — surfaces
   * and face selections by statement, faces of bodies by viewport address.
   */
  targets: SplitGhostTarget[];
  /** Edit mode: the edited statement's own call site — its targets read as of just before it. */
  exclude?: { filePath: string; line: number };
};

/** One target of a split preview: a statement by call site (bare, or as an operand ref), or a picked face. */
export type SplitGhostTarget = { filePath: string; line: number } | GhostOperandRef;

/**
 * The cut of a split preview, named once: `plane`, the plane to cut along or
 * the sketched edge seeding the cut; or `cut`, the cut row's picks of a
 * surface or a curve — read as the build reads its cut argument.
 */
export type SplitGhostCut =
  | { plane: GhostPlaneRef; cut?: undefined }
  | { cut: GhostOperandRef[]; plane?: undefined };

/**
 * The rotate — the transform sibling of the mirror: the target solids' own
 * bodies stamped once, under the same rotation matrix the apply hands OCC.
 */
export type RotateGhostRequest = {
  feature: 'rotate';
  /** The solid-bearing statements being rotated, by call site. */
  targets: { filePath: string; line: number }[];
  /** The axis to rotate around. */
  axis: GhostAxisRef;
  /** The rotation angle in degrees. */
  angle: number;
  /** Edit mode: the edited statement's own call site — its targets read as of just before it. */
  exclude?: { filePath: string; line: number };
};

/**
 * The translate — the rotate's straight-line sibling: the target solids' own
 * bodies stamped once, under the same translation the apply hands OCC — at a
 * zero translation too, where they stand, so the dialog can slide them live.
 */
export type TranslateGhostRequest = {
  feature: 'translate';
  /** The solid-bearing statements being moved, by call site. */
  targets: { filePath: string; line: number }[];
  /** The world-space distance along X, Y and Z. */
  translation: [number, number, number];
  /** Edit mode: the edited statement's own call site — its targets read as of just before it. */
  exclude?: { filePath: string; line: number };
};

/**
 * The mirror dialog's plane slot on the wire, the plane sibling of
 * {@link GhostAxisRef}: an origin plane from its viewport quad, a `plane()`
 * statement by call site, or a planar face picked in the viewport. As with the
 * axis, "keep the current plane" never travels.
 */
export type GhostPlaneRef =
  | { kind: 'standard'; plane: 'xy' | 'xz' | 'yz' }
  | { kind: 'plane'; filePath: string; line: number }
  | { kind: 'face'; shapeId: string; index: number }
  /** A sketched edge by its statement's call site inside its sketch — the split's seed (a line's plane, a curve's sheet). */
  | { kind: 'sketchEdge'; filePath: string; line: number; column?: number };

/**
 * The construction plane. Like the helix it neither adds nor removes material
 * — the ghost is the quad `plane()` would render, in the plane's own yellow —
 * and its bases arrive resolved, in argument order: one for the offset and edge
 * forms, two for a mid plane.
 */
export type PlaneGhostRequest = {
  feature: 'plane';
  type: 'offset' | 'mid' | 'edge';
  bases: GhostPlaneBaseRef[];
  /** Offset along the base normal; null when the field is empty. */
  offset: number | null;
  rotateX: number | null;
  rotateY: number | null;
  rotateZ: number | null;
  /** The axes the rotations turn around: the plane's own, or the world's. */
  rotationAxes: 'local' | 'world';
  /** Edge form: the normalized 0–1 position along the curve. */
  position: number | null;
};

/**
 * The plane dialog's base slot on the wire: the mirror plane's three forms
 * ({@link GhostPlaneRef}), plus the edge form's own two — an edge picked in the
 * viewport, and a statement drawing a single curve (a helix, or a sketch
 * holding one). "Keep the current base" never travels.
 */
export type GhostPlaneBaseRef =
  | GhostPlaneRef
  | { kind: 'wire'; filePath: string; line: number }
  | { kind: 'edge'; shapeId: string; index: number };

/**
 * The 2D offset — the first sketch-op ghost. What an `offset()` adds is
 * curves, so its ghost is the offset wires themselves. The targets are the
 * dialog's picked sketch edges, addressed the way every sketch-op apply
 * addresses them: one shapeId names one sketch edge. An empty list is the
 * `offset(d)` form, which offsets the whole active sketch.
 */
export type OffsetGhostRequest = {
  feature: 'offset';
  /** Signed offset distance. Nonzero. */
  distance: number;
  /** `.close()` — cap an open offset back onto its source with two straight edges. */
  close: boolean;
  /** The picked sketch edges (1 shapeId = 1 edge); empty offsets the whole sketch. */
  entities: { shapeId: string }[];
};

/**
 * The 2D fillet — keyed `fillet2d` on the wire because plain `fillet` already
 * names the 3D band ghost. What comes back is only the new corner arcs: the
 * trimmed survivors lie on the sketch's own lines. The targets are the
 * dialog's picked sketch edges (one shapeId names one sketch edge); an empty
 * list is the `fillet(r)` form, which fillets the whole active sketch.
 */
export type Fillet2DGhostRequest = {
  feature: 'fillet2d';
  /** Corner radius. Positive. */
  radius: number;
  /** The picked sketch edges (1 shapeId = 1 edge); empty fillets the whole sketch. */
  entities: { shapeId: string }[];
};

/**
 * The in-sketch copy — keyed `copy2d` on the wire because plain `copy`
 * already names the 3D body-stamping ghost. Like its 3D twin it builds
 * nothing: the clones a `copy()` places inside a sketch are its targets' own
 * curves, moved, so the ghost stamps those curves' meshes at each instance
 * transform. Targets travel as on every sketch-op path (1 shapeId = 1 sketch
 * edge), each pick standing for its whole producing primitive; an empty list
 * is the target-less statement form, which copies the whole active sketch.
 */
export type Copy2DGhostRequest = {
  feature: 'copy2d';
  kind: 'linear' | 'circular';
  /** The picked sketch edges; empty copies the whole active sketch. */
  entities: { shapeId: string }[];
  /** Linear: one per direction (1–2). Circular: none — the center serves. */
  axes: GhostSketchAxisRef[];
  /** Linear: count and spacing per direction, parallel to `axes`. */
  directions: GhostRepeatDirection[];
  /** Linear: center the copies on the original instead of starting there. */
  centered: boolean;
  /** Circular: the rotation center, in sketch coordinates. */
  center: [number, number] | null;
  /** Circular: instances around the center, the original included. */
  count: number | null;
  /** Circular: the whole sweep to divide, or the step between neighbours. */
  sweep: { mode: 'angle' | 'offset'; value: number } | null;
  /**
   * Instances the copy leaves out, one index per direction — a circular
   * copy's entries carry a single index each. Absent skips none.
   */
  skip?: number[][];
};

/**
 * The 2D copy dialog's direction slot on the wire: a sketch-plane axis from
 * the Sketch X / Sketch Y quick buttons (`xAxis()`), or a picked sketch line
 * the apply writes as `axis(<var>)`. A top-level `axis()` statement never
 * appears here, and "keep the current axis" only travels once it reads back
 * as a datum form.
 */
export type GhostSketchAxisRef =
  | { kind: 'local'; axis: 'x' | 'y' }
  | { kind: 'edge'; shapeId: string };

/**
 * The in-sketch mirror — keyed `mirror2d` on the wire because plain `mirror`
 * already names the 3D body-reflecting ghost. Like the 2D copy it builds
 * nothing: the reflection is its targets' own curves through one mirror
 * matrix, stamped once. Targets travel as on every sketch-op path (1 shapeId
 * = 1 sketch edge), each pick standing for its whole producing primitive; an
 * empty list is the target-less form, which mirrors the whole active sketch.
 */
export type Mirror2DGhostRequest = {
  feature: 'mirror2d';
  /** The picked sketch edges; empty mirrors the whole active sketch. */
  entities: { shapeId: string }[];
  /** The line to reflect across. */
  axis: GhostSketchAxisRef;
};

/**
 * One element of a custom feature's picked value: a statement by call site,
 * faces or edges picked in the viewport (one element, as the dialog writes
 * them in one selector), or a world axis or an origin plane.
 */
export type GhostCustomRef =
  | { kind: 'statement'; filePath: string; line: number }
  | { kind: 'entities'; entities: GhostEntityRef[] }
  | { kind: 'standard'; name: 'x' | 'y' | 'z' | 'xy' | 'xz' | 'yz' }
  /** A connector by its statement — a copy by its seed's statement and its slot. */
  | { kind: 'connector'; filePath: string; line: number; slot?: number }
  /** A vertex picked in the viewport: a point value's. */
  | { kind: 'point'; shapeId: string; index: number }
  /** A face or an edge picked in the viewport and the point taken on it: an anchor value's. */
  | { kind: 'anchor'; entity: GhostEntityRef; anchor: GhostAnchor }
  /** Edit mode: the edited statement's own element of the value, by position. */
  | { kind: 'kept'; index: number };

/** The well-known point an anchor takes on a face or an edge. */
export type GhostAnchor =
  | { kind: 'center' | 'start' | 'end' }
  | { kind: 'offset'; mode: 'relative' | 'absolute'; value: number };

/**
 * A custom feature's ghost. The feature is named by its builder — the
 * module the catalog found it in and the name it is exported by — which the
 * server loads and hands the kernel; the kernel constructs the feature's
 * class from the values and draws it.
 */
export type CustomGhostRequest = {
  feature: 'custom';
  /** The feature module's absolute path. */
  modulePath: string;
  /** The name the module exports the builder by. */
  exportName: string;
  /** Typed-in values by name, numbers resolved; one left out takes its default. */
  values: Record<string, number | string | boolean | (string | number)[]>;
  /** Picked values by name, one ref per element. */
  refs: Record<string, GhostCustomRef[]>;
  /** The operation the dialog shows; null applies the feature's default. */
  operation: 'add' | 'remove' | 'new' | null;
  /** Edit mode: the edited statement's call site — the kernel reads the scene as it stood before it. */
  exclude?: { filePath: string; line: number };
};

/**
 * A custom feature's ghost as the kernel takes it: the builder itself,
 * loaded from the module, and the time the build may take (null: no limit;
 * left out: the kernel's own budget).
 */
export type KernelCustomGhostRequest = Omit<CustomGhostRequest, 'modulePath' | 'exportName'> & {
  builder: Function;
  budgetMs?: number | null;
};

/** What the kernel's ghost builder takes: every request as the route sent it, a custom one with its builder loaded. */
export type KernelGhostRequest = Exclude<FeatureGhostRequest, CustomGhostRequest> | KernelCustomGhostRequest;

/**
 * One ghost body's meshes, in the same wire format a rendered solid uses.
 * `kind` overrides the overlay's per-dialog color for this body alone — a
 * fillet takes material away at one edge and puts it back at the next; `plane`
 * carries a construction plane's own frame, which the overlay draws its normal
 * arrow from.
 */
export type GhostSolid = {
  meshes: any[];
  /**
   * `wire` draws the meshes as lines: a curve tool's result, or a curve a
   * move or a copy carries along with the bodies. `surface` draws a surface
   * tool's result: a body with no inside, seen from both sides.
   */
  kind?: 'add' | 'remove' | 'wire' | 'surface';
  /** Loft side-edge polylines, packed xyz. */
  matchLines?: number[][];
  plane?: { normal: { x: number; y: number; z: number }; center: { x: number; y: number; z: number } };
};

/**
 * One connector frame a ghost places — a copy of a connector, where the copy
 * would put it — in the four vectors a rendered connector serializes.
 */
export type GhostFrame = {
  origin: { x: number; y: number; z: number };
  xDirection: { x: number; y: number; z: number };
  yDirection: { x: number; y: number; z: number };
  normal: { x: number; y: number; z: number };
};

/**
 * A ghost outcome plus the status the route should answer with. `solids`
 * present is the success case; otherwise `reason` says why, and a refusal the
 * dialog hits while simply typing (a superseded request, a profile not in the
 * scene yet) stays a 200 the client silently clears on rather than an error.
 */
/** The region picker's request: a profile by call site and the dialog's current picks. */
export type SketchRegionsRequest = {
  profile: { filePath: string; line: number };
  picks: RegionPickSpec[];
};

/** One region of the profile as the picker draws it — see lib `SketchRegionPreview`. */
export type SketchRegionPreview = {
  key: string;
  index: number;
  /** The name a declaration of the sketch already gives this boundary, or null. */
  name: string | null;
  /** The boundary a pick writes into a `region()` declaration. */
  items: RegionItemRefSpec[];
  /** The corner a pick writes beside it, for a region its boundary does not tell from another. */
  crossing?: RegionCrossingRefSpec;
  selected: boolean;
  meshes: any[];
};

/** The sketcher's constrained Offset plan request — see lib `SketchOffsetPlanRequest`. */
export type SketchOffsetPlanRequest = {
  entities: { shapeId: string }[];
  /** Signed distance in the sketch's unit (negative = the other side / inward). Nonzero. */
  distance: number;
  close: boolean;
};

export type SketchOffsetPlanJoin = 'corner' | 'tangent';

/** One offset primitive of the plan, sketch-local — see lib `OffsetPlanEdge`. */
export type SketchOffsetPlanEdge =
  | { kind: 'line'; source: number; start: [number, number]; end: [number, number]; joinNext: SketchOffsetPlanJoin | null }
  | {
    kind: 'arc'; source: number; start: [number, number]; end: [number, number]; center: [number, number];
    radius: number; cw: boolean; joinNext: SketchOffsetPlanJoin | null;
  }
  | { kind: 'circle'; source: number; center: [number, number]; radius: number; joinNext: null };

export type SketchOffsetPlanChain = {
  closed: boolean;
  edges: SketchOffsetPlanEdge[];
  caps?: { start: [number, number]; end: [number, number] }[];
};

export type SketchOffsetPlanOutcome = {
  status: number;
  chains?: SketchOffsetPlanChain[];
  /** The offset wires (and caps) meshed for the dialog's ghost. */
  solids?: GhostSolid[];
  reason?: string;
};

export type SketchRegionsOutcome = {
  status: number;
  regions?: SketchRegionPreview[];
  reason?: string;
};

export type FeatureGhostOutcome = {
  status: number;
  solids?: GhostSolid[];
  /** Connector frames the ghost places, beside its solids — a copy of connectors. */
  frames?: GhostFrame[];
  /** A custom feature's values its `derive()` fixed from the picks, by name: the dialog locks their rows. */
  derived?: Record<string, number | string | boolean>;
  /** What the build of these values would warn of, for the dialog to show beside the preview. Absent when there is nothing. */
  warnings?: string[];
  /** The bodies are a stand-in for what the build refuses, in these words (a fill's boundary still open): the dialog shows both. */
  approximate?: string;
  reason?: string;
  /**
   * The reason is worth putting in front of the user — a limit they can act
   * on, not one of the many ordinary mid-composition refusals a dialog would
   * only flash noise about. Unset means the client clears and says nothing.
   *
   * "Surface" as in "bring to the surface": the mark says nothing of the
   * kind of body asked for. The request's flag that asks for a surface body
   * is {@link ExtrudeGhostRequest.surface} / {@link RevolveGhostRequest.surface} /
   * {@link SweepGhostRequest.surface} / {@link LoftGhostRequest.surface};
   * a refused solid preview is marked by this field too.
   */
  surface?: boolean;
  /** The build took longer than a live preview may: the dialog pauses its previews. */
  paused?: boolean;
};
