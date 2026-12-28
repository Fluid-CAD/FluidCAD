// The contract of a dialog's live geometry: what a feature dialog asks the
// kernel to preview (one request per feature, every value already a number)
// and what it gets back. `feature-ghost.ts` builds the answers.

import type { FeatureScalar } from "../sdk/feature-inputs.js";
import type { DeleteFaceMode } from "../oc/delete-face-ops.js";
import type { LoftSide } from "../features/sheet-metal/lofted-flange.js";
import type { HemPosition, HemType } from "../oc/sheet-metal/hem-section.js";
import type { CutoutThrough } from "../features/sheet-metal/cutout.js";
import type { CutoutExtent } from "../oc/sheet-metal/cutout-ops.js";
import type { ContourSide } from "../oc/sheet-metal/contour-section.js";
import type { FlangeMeasure, FlangePosition } from "../features/sheet-metal/flange-geometry.js";
import type { BendReliefShape } from "../oc/sheet-metal/relief-ops.js";
import type { CornerReliefType } from "../features/sheet-metal/rules.js";
import type { RepeatGhostSweep } from "../features/repeat-ghost.js";
import type { RegionPick } from "../features/2d/regions/region-wire.js";
import type { ShellJoinType } from "../core/interfaces.js";
import type { StandardAxis } from "../math/axis.js";
import type { PlaneRotationAxes } from "../math/plane.js";
import type { SceneObjectMesh } from "./scene.js";
import type { CustomGhostRequest } from "./custom-feature-ghost.js";

/**
 * A dialog's live geometry request, every value already resolved to a number
 * (expression resolution is the server's job — the kernel never parses code).
 * Discriminated on `feature` so later features add a branch, not an endpoint.
 */
export type FeatureGhostRequest =
  | ExtrudeGhostRequest
  | RibGhostRequest
  | TabGhostRequest
  | FlangeGhostRequest
  | ContourFlangeGhostRequest
  | LoftedFlangeGhostRequest
  | HemGhostRequest
  | BendGhostRequest
  | JogGhostRequest
  | CutoutGhostRequest
  | UnbendGhostRequest
  | RebendGhostRequest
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

export type { CustomGhostRequest, GhostCustomRef } from "./custom-feature-ghost.js";

export type ExtrudeGhostRequest = {
  feature: 'extrude';
  op: 'add' | 'remove' | 'new';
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
   * picked on a scene solid — `extrude(d, <face>)`, which sweeps the face
   * itself and so takes no regions and no thin offsets. In surface mode, a
   * sketch or a curve by its statement, or picked edges.
   */
  profile: GhostExtrudeProfileRef;
  /**
   * Surface mode — `extrude(…).surface()`: the answer is the surfaces the
   * profile's curves sweep, as bodies of kind `surface`, built by the call
   * the feature's build makes. `distance`, `distance2`, `symmetric` and
   * `endOffset` are read as for a solid. `op` and `drill` are not read: a
   * surface is always a body of its own, and the dialog has no way to say
   * the statement wrote either. What the build refuses is refused here in
   * its words: thin offsets, a draft, region picks, an up-to-face target, a
   * face as the profile.
   *
   * (This flag asks for a surface. The `surface` field of a refused answer
   * is another thing: it marks a reason worth showing to the user.)
   */
  surface?: boolean;
  /**
   * The dialog's region picks: the declared names and/or boundaries of the
   * regions to build. Absent builds every region; an empty list is the
   * argument-less `.region()`, which builds nothing.
   */
  regions?: RegionPick[];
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
 * Where an up-to-face extrude ends, as the dialog addresses it: a picked face
 * on a scene solid, or the `'first-face'` / `'last-face'` literal the
 * statement writes — resolved here against every face in the rendered scene,
 * the way the kernel resolves it at build time.
 */
export type GhostExtrudeTargetRef =
  | { kind: 'first-face' }
  | { kind: 'last-face' }
  | { kind: 'face'; shapeId: string; index: number };

export type TabGhostRequest = {
  feature: 'tab';
  op: 'add' | 'new';
  flip: boolean;
  symmetric: boolean;
  /** The producing statement of the profile sketch. */
  profile: { filePath: string; line: number };
  /** The dialog's region picks, as an extrude's. */
  regions?: RegionPick[];
  /**
   * The thickness the dialog asks for while the part states no rules: it
   * will write the `sheetMetal()` with the tab. Null reads the thickness
   * from the rules the part states.
   */
  thickness: number | null;
  /**
   * Edit mode: the edited tab's own call site. The wall its sketch was
   * drawn on has since merged with the tab, so it is read from what that
   * tab found when it built.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The flange — `flange(length, edges)`: the bends and the walls the
 * statement would sweep along the picked edges, each over the part of its
 * edge the width options leave, with their corners as the build makes
 * them: mitred or ending square, and the bends cut back where a corner
 * relief takes them. The trim of the wall the edges are on and the reliefs
 * cut from it are the build's alone. What the build refuses of these values
 * is refused here in its words.
 *
 * The answer's `derived` carries each edge as the flange reads it, for the
 * dialog's dimensions on the model: `edgeCount`, then per edge `i` (in the
 * request's order) `frame<i>.originX/Y/Z` (the edge's start),
 * `frame<i>.alongX/Y/Z`, `frame<i>.outwardX/Y/Z`, `frame<i>.upX/Y/Z`,
 * `frame<i>.edgeLength`, `frame<i>.spanStart` and `frame<i>.spanLength`;
 * the first edge's are also given without the prefix.
 */
export type FlangeGhostRequest = {
  feature: 'flange';
  op: 'add' | 'new';
  /** The picked edges of a wall, or narrow faces of one, on the solid they were picked on: one or more. */
  edges: GhostEntityRef[];
  /** The length as written; null for a flange that ends on `upTo`. */
  length: number | null;
  /** The target the wall ends on; null for a flange with a length. */
  upTo: GhostPlaneRef | null;
  angle: number;
  flip: boolean;
  position: FlangePosition;
  from: FlangeMeasure;
  /** The statement's own radius and K-factor; null follows the rules. */
  radius: number | null;
  kFactor: number | null;
  /** The width options as the statement writes them; all null is the whole edge. */
  width: number | null;
  offset: number | null;
  offsetFrom: 'start' | 'end';
  inset: [number, number] | null;
  /** The statement's own bend relief; null follows the rules. */
  relief: BendReliefShape | null;
  reliefDepth: number | null;
  reliefWidth: number | null;
  /** Whether walls meeting at an outside corner are mitred (true, the default) or end square. */
  miter: boolean;
  /** The statement's own gap between walls that meet at a corner; null follows the rules. */
  gap: number | null;
  /** The statement's own corner relief; null follows the rules. */
  cornerRelief: CornerReliefType | null;
};

/**
 * The hem — `hem(length, edges)`: the fold and the returning flat the
 * statement would sweep along the picked edges, each over the part of its
 * edge the width options leave, with their corners as the build makes them.
 * The trim of the wall and the reliefs are the build's alone. What the
 * build refuses of these values is refused here in its words. `derived`
 * carries each edge's frame and span as the flange's does.
 */
export type HemGhostRequest = {
  feature: 'hem';
  /** The picked edges of a wall, or narrow faces of one, on the solid they were picked on: one or more. */
  edges: GhostEntityRef[];
  /** The length as written; null for a rolled hem. */
  length: number | null;
  type: HemType;
  /** The statement's own gap, radius and roll angle; null takes the type's default. A value the type does not use is ignored. */
  gap: number | null;
  radius: number | null;
  angle: number | null;
  flip: boolean;
  position: HemPosition;
  /** The statement's own K-factor; null follows the rules. */
  kFactor: number | null;
  /** The width options as the statement writes them; all null is the whole edge. */
  width: number | null;
  offset: number | null;
  offsetFrom: 'start' | 'end';
  inset: [number, number] | null;
  /** The statement's own bend relief; null follows the rules. */
  relief: BendReliefShape | null;
  reliefDepth: number | null;
  reliefWidth: number | null;
  /** Whether hems meeting at an outside corner are mitred (true, the default) or end square. */
  miter: boolean;
};

/**
 * The contour flange — `contourFlange(profile)` or `contourFlange(profile,
 * edges)`: the section folded from the open profile, swept along the
 * sketch plane's normal for one that starts a part, or along the picked
 * edges with their corners as the build makes them. What the build refuses
 * is refused here in its words.
 *
 * Along edges the answer's `derived` carries each edge's frame as the
 * flange's does, for the dialog's dimensions on the model.
 */
export type ContourFlangeGhostRequest = {
  feature: 'contour-flange';
  op: 'add' | 'new';
  /** The producing statement of the profile sketch. */
  profile: { filePath: string; line: number };
  /** The picked edges of a wall, or narrow faces of one, on the solid they were picked on; empty for a contour flange that starts a part. */
  edges: GhostEntityRef[];
  /** Starting a part: the distance as written — along the normal; with `distance2`, against it too. */
  distance: number | null;
  distance2: number | null;
  symmetric: boolean;
  /** Starting a part: the side of the profile the sheet goes to; null is the left. */
  side: ContourSide | null;
  /** The statement's own radius of the sharp corners; null follows the rules. */
  radius: number | null;
  /**
   * Starting a part while the part states no rules: the thickness the
   * dialog will write the `sheetMetal()` with. Null reads the rules.
   */
  thickness: number | null;
  /** Along edges: the width options as the statement writes them; all null is the whole edge. */
  width: number | null;
  offset: number | null;
  offsetFrom: 'start' | 'end';
  inset: [number, number] | null;
  miter: boolean;
  gap: number | null;
  cornerRelief: CornerReliefType | null;
};

/**
 * The lofted flange — `loftedFlange(a, b)`: the transition between two
 * profile sketches as the build makes it, walls, bends and the rip. What
 * the build refuses is refused here in its words. The answer's `derived`
 * carries `ripX`, `ripY`, `ripZ`, the point of the first profile where the
 * sheet is split (absent for open profiles) — the default place while the
 * dialog names none — and `warning` when a curved region asked rolled
 * stays faceted.
 */
export type LoftedFlangeGhostRequest = {
  feature: 'lofted-flange';
  op: 'add' | 'new';
  /** The producing statement of the first profile's sketch. */
  profile: { filePath: string; line: number };
  /** The producing statement of the second profile's sketch. */
  second: { filePath: string; line: number };
  /** Bends per curved region; null takes them from the tolerance. */
  facets: number | null;
  /** How far a facet may stand off its curve; null is the default. */
  tolerance: number | null;
  rolled: boolean;
  /** Which side of the profiles the thickness goes to; null is outside. */
  side: LoftSide | null;
  /** A point of the first profile where the sheet is split, in the model; null is the default place. */
  rip: [number, number, number] | null;
  /**
   * While the part states no rules: the thickness the dialog will write
   * the `sheetMetal()` with. Null reads the rules.
   */
  thickness: number | null;
};

/**
 * The bend — `bend(lines)`: the wall folded along each line, as the build
 * folds it. The answer is every face the statement makes or moves (the
 * bends and the sides that moved, in their folded place), as one body.
 * What the build refuses is refused here in its words.
 *
 * The answer's `derived` carries each line as the build read it, for the
 * dialog's glyph on the model: `lineCount`, then per line `i` (in the
 * request's order) `line<i>.middleX/Y/Z` (the middle of the line carried
 * across the wall), `line<i>.fixedX/Y/Z` (in the wall's plane, square to
 * the line, towards the side that stays), `line<i>.normalX/Y/Z` (out of
 * the face the line is on) and `line<i>.length`; the first line's are also
 * given without the prefix.
 *
 * In edit mode `exclude` names the edited bend's own call site: the lines
 * and the wall read as of just before it — the applied bend took the
 * lines and folded the wall the scene now holds.
 */
export type BendGhostRequest = {
  feature: 'bend';
  /**
   * The line row's picks, in pick order: a sketch line by its own
   * statement (the line inside a sketch drawn on a wall's face), or a
   * straight edge of a wall by its viewport address.
   */
  lines: GhostOperandRef[];
  angle: number;
  flip: boolean;
  keep: 'larger' | 'other';
  align: 'center' | 'start' | 'end';
  /** The statement's own radius and K-factor; null follows the rules. */
  radius: number | null;
  kFactor: number | null;
  /** Edit mode: the edited bend's own call site. */
  exclude?: { filePath: string; line: number };
};

/**
 * The jog — `jog(line, offset)`: the wall stepped along the line, as the
 * build steps it. The answer is every face the statement makes or moves
 * (the two bends, the middle wall and the far side, in their place), as one
 * body. What the build refuses — an offset too small for the two bends
 * (naming the smallest), a jog that runs off its wall or into a bend
 * (naming the offset or the side that fits) — is refused here in its words.
 *
 * The answer's `derived` carries the line as the build read it, for the
 * dialog's glyph on the model, as a bend's does for one line: `lineCount`
 * (1), `middleX/Y/Z`, `fixedX/Y/Z`, `normalX/Y/Z`, `length` (also with the
 * `line0.` prefix), and the layout: `minimum` (the smallest offset of this
 * measure), `added` (how much longer the flat grows, 0 while material is
 * preserved).
 *
 * In edit mode `exclude` names the edited jog's own call site: the line
 * and the wall read as of just before it.
 */
export type JogGhostRequest = {
  feature: 'jog';
  /** The line row's pick: one sketch line by its own statement, or a straight edge of a wall by its viewport address. */
  line: GhostOperandRef[];
  offset: number;
  measure: 'inside' | 'outside' | 'overall';
  angle: number;
  flip: boolean;
  keep: 'larger' | 'other';
  fixedLength: boolean;
  /** The statement's own radius and K-factor; null follows the rules. */
  radius: number | null;
  kFactor: number | null;
  /** Edit mode: the edited jog's own call site. */
  exclude?: { filePath: string; line: number };
};

/**
 * The unbend — `unbend(bends)`: the part with the bends laid flat, as the
 * build lays them, drawn as one body. What the build refuses (a face that
 * is no bend's, bends of two parts, a part with no bend, a side that would
 * run into the part once flat) is refused here in its words. The answer's
 * `derived` carries `bendCount`, the bends laid flat.
 *
 * In edit mode `exclude` names the edited unbend's own call site: the part
 * is read as of just before it.
 */
export type UnbendGhostRequest = {
  feature: 'unbend';
  /** The Bends row's picks: faces of bends, by viewport address. */
  bends: { shapeId: string; index: number }[];
  /** Every bend of the part: the statement names none. */
  all: boolean;
  /** The face to keep in place; null for the part's first wall. */
  fixed: { shapeId: string; index: number } | null;
  /** Edit mode: the edited unbend's own call site. */
  exclude?: { filePath: string; line: number };
};

/**
 * The rebend — `rebend(u)`: the part with the unbend's bends folded back,
 * as the build folds them, drawn as one body; what the build refuses (a
 * strip that is no longer a flat strip one sheet thick, a side that runs
 * into the part) is refused here in its words.
 */
export type RebendGhostRequest = {
  feature: 'rebend';
  /** The unbend to fold back, by its statement; null when there is none. */
  unbend: { filePath: string; line: number } | null;
  /** Edit mode: the edited rebend's own call site. */
  exclude?: { filePath: string; line: number };
};

/**
 * The cut-out — `cutout(profile)`: the material it would remove, the
 * profile projected along its sketch's normal onto the walls it meets and
 * cut through each square to the sheet. What the build refuses (an open
 * profile, a profile that meets no wall, a cut that would reach a bend) is
 * refused here in its words.
 *
 * The answer's `derived` carries `tilted`: whether the sketch is tilted to
 * a wall the cut goes through, where the dialog offers its Extent row.
 */
export type CutoutGhostRequest = {
  feature: 'cutout';
  /** The producing statement of the profile sketch. */
  profile: { filePath: string; line: number };
  extent: CutoutExtent;
  through: CutoutThrough;
  /** The `.scope(…)` solids by producing statement; empty means every part in the scene. */
  scope: { filePath: string; line: number }[];
  /** Edit mode: the edited cut-out's own call site — its cut is unwound before the walls are read. */
  exclude?: { filePath: string; line: number };
};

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
  /**
   * The `.scope(…)` solids by producing statement; empty means the rib
   * conforms to every solid in the scene (the kernel's own default).
   */
  scope: { filePath: string; line: number }[];
  /**
   * Edit mode: the edited rib statement's own call site. The scene already
   * contains that rib — built and fused — so the scope solids are read as of
   * just before it (its consumption and its own body unwound); conforming
   * the new prism against a body that already contains the applied rib
   * leaves only boundary slivers.
   */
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
  /**
   * `.fasten(…)`: the tap-drill diameter of one more bore per placement, into
   * the next solid along its axis past the clearance (see fastenedAxis) —
   * through that solid, or to `depth` from the face the axis enters it
   * through. The clearance tool stops where that solid begins.
   */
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
   * profile's curves turn into, as bodies of kind `surface`, built by the
   * call the feature's build makes. `angle`, `symmetric` and `axis` are
   * read as for a solid; an angle of zero shows nothing. `op` is not read:
   * a surface is always a body of its own. What the build refuses is
   * refused here in its words: thin offsets, region picks, a profile with
   * no curve, one that forks, lies on the axis or crosses it.
   *
   * (This flag asks for a surface. The `surface` field of a refused answer
   * is another thing: it marks a reason worth showing to the user.)
   */
  surface?: boolean;
  /**
   * The dialog's region picks: the declared names and/or boundaries of the
   * regions to build. Absent builds every region; an empty list is the
   * argument-less `.region()`, which builds nothing.
   */
  regions?: RegionPick[];
};

/**
 * An axis slot on the wire (revolve, helix, repeat, rotate, copy): a world
 * axis clicked in the viewport, an `axis()` statement by call site, an edge
 * picked in the viewport, or a connector — by its `connector()` statement's
 * call site, plus the pattern slot for one of its copies
 * (`bolt.instance(2)`) — standing for its Z axis through its origin
 * ({@link ConnectorAxis}): the things every axis slot can hold, mirrored
 * from the apply request's own axis ref. "Keep the current axis" never
 * reaches here; the client resolves it to what the edited statement's own
 * axis names first.
 */
export type GhostAxisRef =
  | { kind: 'standard'; axis: StandardAxis }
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
   * profile's curves leave along the path, as bodies of kind `surface`,
   * built by the call the feature's build makes. `path`, `extendStart` and
   * `extendEnd` are read as for a solid. `op` is not read: a surface is
   * always a body of its own. What the build refuses is refused here in its
   * words: thin offsets, region picks, a profile with no curve or one that
   * forks, a path with a sharp corner.
   *
   * (This flag asks for a surface. The `surface` field of a refused answer
   * is another thing: it marks a reason worth showing to the user.)
   */
  surface?: boolean;
  /**
   * The dialog's region picks: the declared names and/or boundaries of the
   * regions to build. Absent builds every region; an empty list is the
   * argument-less `.region()`, which builds nothing.
   */
  regions?: RegionPick[];
};

/**
 * The sweep dialog's path slot on the wire: a wire statement by call site — a
 * sketch or a helix, the two things the slot accepts as a named source — or
 * the edges picked in the viewport, which the apply writes as a selector. As
 * with the revolve's axis, "keep the current path" never reaches here; the
 * client resolves it to one of the two first.
 */
export type GhostPathRef =
  | { kind: 'wire'; filePath: string; line: number }
  | { kind: 'edges'; entities: { shapeId: string; index: number }[] };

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
   * through the profiles' curves, as a body of kind `surface`, built by the
   * call the feature's build makes. Each section is a statement read as
   * curves — a sketch, a curve, one entity of a sketch by its own line — or
   * picked edges, one profile each; `guides`, `connections` and the
   * conditions are read as for a solid. `op` is not read: a surface is
   * always a body of its own. What the build refuses is refused here in its
   * words: thin offsets, a face as a profile, a profile with no curve, one
   * of several chains or one that forks, open and closed profiles mixed.
   *
   * (This flag asks for a surface. The `surface` field of a refused answer
   * is another thing: it marks a reason worth showing to the user.)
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
 * The edge-modifying features. They ghost differently from the swept ones:
 * there is no standalone body to build, only the surfaces the feature lays
 * along edges of a solid that already exists — see `buildFilletGhostBands`.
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
 * create — see `buildShellGhostWalls`.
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

/** A viewport face pick: a scene shape and the face's index in its mesh order. */
export type GhostFaceRef = { shapeId: string; index: number };

/**
 * The helix. It sweeps nothing and modifies nothing: the feature IS a curve,
 * so its ghost is that curve, and it carries neither an `op` nor a profile —
 * just the source it coils around and the dialog's dimensions, each null when
 * the field is empty and the API default applies.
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
 * What the helix dialog's source slot holds, on the wire. The first four are
 * the axis family ({@link GhostAxisRef}) — a world axis, an `axis()`
 * statement, a connector, and an edge the dialog turns into `axis(<edge>)`. The last two
 * are the helix's own: a cylindrical or conical face (the From-face tab), and
 * a bare edge used as the source directly, which only an edit dialog produces
 * — `helix(select(edge().circle()))` coils in that circle's frame, and reading
 * it as an axis instead would ghost a different curve, or none at all.
 */
export type GhostHelixSourceRef =
  | { kind: 'standard'; axis: StandardAxis }
  | { kind: 'axis'; filePath: string; line: number }
  | { kind: 'connector'; filePath: string; line: number; slot?: number }
  | { kind: 'axis-edge'; shapeId: string; index: number }
  | { kind: 'edge'; shapeId: string; index: number }
  | { kind: 'face'; shapeId: string; index: number };

/**
 * The intersection curve — `intersect(first, second)` outside a sketch: the
 * curve where the two rows' picks meet, built by the call the feature's
 * build makes. Each row lists its picks in pick order, the order the
 * statement writes them in.
 */
export type IntersectionCurveGhostRequest = {
  feature: 'intersection-curve';
  first: GhostOperandRef[];
  second: GhostOperandRef[];
};

/**
 * The projected curve — `project(source, target)` outside a sketch: the
 * source row's curves thrown onto the target row's faces, built by the call
 * the feature's build makes. Each row lists its picks in pick order, the
 * order the statement writes them in. `direction` is what `.direction()`
 * holds, null when it is left out (the normal of the plane the source lies
 * in); with mode `'normal'` it must be null, and a direction sent with it is
 * refused as the build refuses it.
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
 * The offset curve — `offset(distance, edges, { on })` outside a sketch: a
 * curve beside the `edges` row's curves at `distance` (signed: positive to
 * the left), lying on the `on` row's faces, built by the call the feature's
 * build makes. Each row lists its picks in pick order, the order the
 * statement writes them in. A zero distance is refused as the build
 * refuses it.
 */
export type OffsetCurveGhostRequest = {
  feature: 'offset-curve';
  distance: number;
  edges: GhostOperandRef[];
  on: GhostOperandRef[];
};

/**
 * The bridge — `bridge(from, to)`: a smooth curve between two ends, built by
 * the call the feature's build makes. Each end as the dialog picked it
 * ({@link GhostEndRef}), with the continuity it meets that end at. The
 * magnitudes are checked as the build checks them, whatever the
 * continuity: a magnitude that is not above zero is refused.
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
 * The composite curve — `curve(...parts)`: the picks of its one row joined
 * into one curve, built by the call the feature's build makes. The picks
 * come in pick order, the order the statement writes them in — it is the
 * order the curve is walked in. A fork, or a pick that is not a curve (a
 * face, a solid), is refused as the build refuses it.
 */
export type CompositeCurveGhostRequest = {
  feature: 'curve';
  parts: GhostOperandRef[];
};

/**
 * One end of a bridge on the wire:
 *
 * - `edge-end` — the start or the end of an edge of a solid, a surface, a
 *   curve or a sketch, by its viewport address, `end` in the edge's own
 *   sense (`.start()` / `.end()`, the anchors the hover rail offers); the
 *   statement writes the edge's selector with that accessor;
 * - `curve-end` — where a curve object starts or ends (`c.start()`,
 *   `c.end()`), by its statement;
 * - `vertex` — a picked vertex, read as the point synthesis writes it: a
 *   solid's as the end of the edge that names it (`e.endEdges(0).start()`,
 *   so with that edge's tangent), a sketch's as its sketch point.
 */
export type GhostEndRef =
  | { kind: 'edge-end'; shapeId: string; index: number; end: 'start' | 'end' }
  | { kind: 'curve-end'; filePath: string; line: number; end: 'start' | 'end' }
  | { kind: 'vertex'; shapeId: string; index: number };

/**
 * A direction slot on the wire: the axis forms of {@link GhostAxisRef} — a
 * world axis, an `axis()` statement, a connector, a picked straight edge —
 * plus the plane forms, each standing for its normal: an origin plane, a
 * `plane()` statement, a picked planar face. Mirrors the server's
 * `GhostDirectionRef`.
 */
export type GhostDirectionRef =
  | GhostAxisRef
  | { kind: 'standard-plane'; plane: 'xy' | 'xz' | 'yz' }
  | { kind: 'plane'; filePath: string; line: number }
  | { kind: 'face'; shapeId: string; index: number };

/**
 * One pick of a curve or surface operand row on the wire: a whole object by
 * its statement's call site — a solid, a surface, a face selection, a curve,
 * a sketch, or (on the intersection's second row) a `plane()` — or an edge
 * or a face of a body by its viewport address.
 */
export type GhostOperandRef =
  | { kind: 'statement'; filePath: string; line: number }
  | { kind: 'edge' | 'face'; shapeId: string; index: number };

/**
 * The thicken — `thicken(thickness, surfaces)`: the surfaces row's picks
 * given the thickness, built by the call the feature's build makes. A
 * statement pick stands for the faces the build reads off it (a whole
 * surface, a face selection, the faces of a solid), a picked face for that
 * face; picked faces that meet are thickened as one. The solid comes back
 * drawn as removed material for `op` 'remove', as added material for 'add'
 * and 'new'. A refusal of the build — a zero thickness, a closed surface, a
 * thickness past a bend — is said.
 */
export type ThickenGhostRequest = {
  feature: 'thicken';
  op: 'add' | 'remove' | 'new';
  /** Signed: positive along the faces' normals, negative against them. */
  thickness: number;
  /** Half the thickness to each side. */
  symmetric: boolean;
  /** The surfaces row's picks, in pick order. */
  surfaces: GhostOperandRef[];
  /**
   * Edit mode: the edited statement's own call site. The surfaces are read
   * as of just before it, so a surface the applied statement consumed is
   * read as the surface it was.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The offset surface — `offset(distance, ...faces)` outside a sketch: the
 * faces row's picks given the distance, built by the call the feature's
 * build makes. A statement pick stands for the faces the build reads off it
 * (a face selection, every face of a surface or a solid), a picked face for
 * that face; picked faces that meet are offset as one surface. A refusal of
 * the build — a distance past a bend — is said.
 */
export type OffsetSurfaceGhostRequest = {
  feature: 'offset-surface';
  /** Signed: positive along the faces' normals, negative against them, 0 for a copy. */
  distance: number;
  /** The faces row's picks, in pick order. */
  faces: GhostOperandRef[];
  /**
   * Edit mode: the edited statement's own call site. The faces are read as
   * of just before it, so a body a later feature changed is read as the
   * body the statement offsets.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The fill — `fill(...boundary)`: the boundary row's picks filled with a
 * surface, built by the call the feature's build makes. The boundary comes
 * in pick order, each pick one piece: a statement pick stands for the
 * curves the build reads off it (a sketch, a curve, an edge selection), a
 * picked edge for that edge. `adjacent` is the faces to be continuous with,
 * empty where the row is: the faces along a surface's rim are then matched
 * as the build matches them. A refusal of the build — several loops, a
 * surface the kernel cannot fit — is said. What the build would warn of
 * comes back beside the surface, as `warnings`. A boundary still open is
 * drawn closed by a straight segment across each gap, as feedback while it
 * is picked, with the build's refusal beside it (`approximate`); where no
 * such stand-in can be fitted, the refusal alone. Joined to the surfaces
 * whose rim the boundary runs along (`operation` `add`), the fill is still
 * drawn alone, and a join the build would refuse is said the same way.
 */
export type FillGhostRequest = {
  feature: 'fill';
  /**
   * `add` (the default): the fill is sewn into the surfaces whose rim it
   * runs along, as the statement does; `new`: it stands apart (`.new()`).
   */
  operation?: 'add' | 'new';
  /** The boundary row's picks, in pick order. */
  boundary: GhostOperandRef[];
  continuity: 'g0' | 'g1' | 'g2';
  /** The adjacent faces row's picks: single faces, or statements that hold faces. */
  adjacent: GhostOperandRef[];
  /** The guides row's picks, in pick order. */
  guides: GhostGuideRef[];
  /**
   * Edit mode: the edited statement's own call site. The bodies beside the
   * boundary are read as of just before it.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The delete face — `deleteFace(...faces).mode(mode)`: the faces row's
 * picks deleted from the bodies that own them, built by the call the
 * feature's build makes. A statement pick stands for the faces the build
 * reads off it (a face selection, an accessor such as `e.endFaces()`), a
 * picked face for that face. What comes back: the faces to delete, kind
 * `remove`; in cap mode the faces that would close the openings, kind
 * `surface`; in open mode the rim left open, kind `wire`. No picks is an
 * empty preview. A refusal of the build — a feature that will not heal
 * because some of its faces are left out, an opening no face fits, every
 * face of a body — comes back as the faces alone, with the refusal as
 * `approximate`.
 */
export type DeleteFaceGhostRequest = {
  feature: 'delete-face';
  /** The faces row's picks, in pick order. */
  faces: GhostOperandRef[];
  mode: DeleteFaceMode;
  /**
   * Edit mode: the edited statement's own call site. The bodies are read
   * as of just before it, so a body the applied statement changed is read
   * as the body it changes.
   */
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
 * The repeat. Alone among the features it builds nothing: the instances it
 * places are the target features themselves, moved — so the ghost stamps the
 * targets' *already meshed* shapes at each instance transform instead of
 * replaying the feature per instance, which would cost what the apply costs.
 *
 * That makes it honest about position and approximate about the result: a
 * repeated cut ghosts its tool body at each new place rather than the material
 * it removes, which is both what SolidWorks shows for a pattern preview and
 * the thing the dialog's numbers actually steer.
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
  /** Linear: count and spacing per direction, parallel to {@link axes}. */
  directions: GhostRepeatDirection[];
  /** Linear: center the pattern on the original instead of starting there. */
  centered: boolean;
  /** Circular: instances around the axis, the original included. */
  count: number | null;
  /** Circular: the whole sweep to distribute, or the step between neighbours. */
  sweep: RepeatGhostSweep | null;
  /** Rotate: how far the single clone turns, in degrees. */
  angle: number | null;
};

/**
 * One linear direction on the wire: how many instances, and how far apart —
 * either directly (`offset`) or as the span they share (`length`), the two
 * forms the dialog's spacing mode writes. Shared with the copy, which states a
 * direction exactly as the repeat does.
 */
export type GhostRepeatDirection = {
  count: number;
  offset: number | null;
  length: number | null;
};

/**
 * The copy — the repeat's quieter twin, and the second feature whose ghost
 * builds no geometry of its own.
 *
 * Where a repeat *replays* the features it names, `copy()` clones the shapes
 * its targets already hold and moves them (`CopyBase.build`): what an
 * instance puts on screen IS the target's body, no boolean and no re-run. So
 * the ghost stamps that body — whole, a boss fused into its plate included,
 * because that whole fused body is precisely what the apply will clone.
 *
 * A copy also takes solids rather than timeline rows, and the ghost reads that
 * literally: `targets` name the statements whose solids are being cloned, and
 * their meshes (made by the last render) are stamped at each instance
 * transform. Per keystroke that is N array transforms and no OCC work.
 *
 * The origin instance is never drawn — it is the geometry already on screen.
 *
 * A copy that follows a repeat (`kind: 'pattern'`, `copy(holes, bolt)`)
 * states no instances of its own: they are the repeat's, read off it at its
 * call site, and its targets are connectors only — the ghost answers frames.
 */
export type CopyGhostRequest = {
  feature: 'copy';
  kind: 'linear' | 'circular' | 'pattern';
  /**
   * The statements being copied, by call site: solid-bearing ones, whose
   * bodies are stamped, and `connector()` statements, whose frames come back
   * as {@link GhostFrame}s — a connector copy is its seed's frame moved.
   */
  targets: { filePath: string; line: number }[];
  /** Linear: one per direction (1–2). Circular: one. */
  axes: GhostAxisRef[];
  /** Linear: count and spacing per direction, parallel to {@link axes}. */
  directions: GhostRepeatDirection[];
  /** Linear: center the copies on the original instead of starting there. */
  centered: boolean;
  /** Circular: instances around the axis, the original included. */
  count: number | null;
  /** Circular: the whole sweep to divide, or the step between neighbours. */
  sweep: RepeatGhostSweep | null;
  /**
   * Instances the copy leaves out, one index per direction — the statement's
   * own `skip` option (`CopyLayout.linear`, `CopyLayout.circular`). A circular
   * copy's entries carry a single index each; absent skips none.
   */
  skip?: number[][];
  /**
   * Pattern: the `repeat()` the copies follow, by call site — each copy lands
   * where the repeat put its instance (`CopyLayout.follow`). Only the pattern
   * kind carries one, and it carries no axes, directions, count or sweep.
   */
  pattern?: { filePath: string; line: number };
  /**
   * Edit mode: the edited statement's own call site. Its targets are read as
   * of just before it — a body it (or anything after it) took from a target
   * stays where it stood then — since the applied statement is in the scene
   * mid-edit and would otherwise hand the ghost its own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The mirror — the copy's reflected sibling, and like it a ghost that builds
 * no geometry of its own. `mirror()` clones the solids its targets hold and
 * reflects them across the plane (mirror-shape.ts:78-86), so the ghost stamps
 * those bodies verbatim under the one reflection matrix — the same
 * `Matrix4.mirrorPlane` the apply hands OCC, so the preview cannot diverge
 * from the render. The original bodies are never drawn: they are the geometry
 * already on screen.
 */
export type MirrorGhostRequest = {
  feature: 'mirror';
  /** How the reflected bodies land: fused (the default), cut, or standalone. */
  op: 'add' | 'remove' | 'new';
  /** The solid-bearing statements being mirrored, by call site. */
  targets: { filePath: string; line: number }[];
  /** The plane to mirror across. */
  plane: GhostPlaneRef;
  /**
   * Edit mode: the edited statement's own call site. Its targets are read as
   * of just before it — a body it (or anything after it) took from a target
   * stays where it stood then — since the applied statement is in the scene
   * mid-edit and would otherwise hand the ghost its own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The split — the modifier that cuts solids or divides faces along a cut;
 * the targets decide which (`SplitStock`). Its ghost is the cut itself,
 * with its front marked (the `plane` frame's normal points to the front
 * side): the plane quad `split()` would cut along or a sketched curve's
 * sheet, sized to the bodies it reaches; a cutting surface's faces; a
 * curve's edges, drawn as lines (`wire`). Then what the cut makes:
 *
 * - solids: when one side is dropped, the pieces that go, in the cut's red
 *   — the kept pieces are never drawn, they are the geometry already on
 *   screen;
 * - a solid's faces: the division, the edges the cut draws on them, as
 *   lines (`wire`) — the solid itself does not change;
 * - a surface's faces: every surface it falls into (one, its faces
 *   divided, where the cut does not part it), as surface previews
 *   (`surface`), and the faces a kept side drops in red (`remove`).
 *
 * A refusal of the build — a surface or a curve given solids, solids mixed
 * with faces, a side kept on a solid's faces, a curve given no faces or
 * ones it does not lie on, a surface cutting itself — is said. When faces
 * are divided and the cut divides none of them, the build's warning comes
 * back beside the cut (`warnings`).
 */
export type SplitGhostRequest = {
  feature: 'split';
  /** The pieces the split keeps. */
  keep: 'both' | 'front' | 'back';
  /**
   * The targets, in the order written; empty for every solid in the scene.
   * A statement by call site — written `{ filePath, line }` or `{ kind:
   * 'statement', filePath, line }` — stands for what it holds: solids to
   * cut, or a surface or a face selection to divide. A face picked on a
   * body (`{ kind: 'face', shapeId, index }`) is a face to divide.
   */
  targets: SplitGhostTarget[];
  /** The plane to cut along, or the sketched edge seeding the cut. Absent when `cut` names the cut. */
  plane?: GhostPlaneRef;
  /**
   * The cut row's picks, when the cut is a surface or a curve — read as the
   * build reads its cut argument (`SplitCutSource`): a statement as what it
   * holds (a surface, a curve, a sketch, a face or an edge selection), a
   * picked face or edge as itself. Faces of selections and picked faces all
   * flat on one plane stand for that plane, as a planar face selection
   * does. Absent when `plane` names the cut.
   */
  cut?: GhostOperandRef[];
  /**
   * Edit mode: the edited statement's own call site. Its targets are read as
   * of just before it — a body it (or anything after it) took from a target
   * stays where it stood then — since the applied statement is in the scene
   * mid-edit and would otherwise hand the ghost its own result.
   */
  exclude?: { filePath: string; line: number };
};

/** One target of a split preview: a statement by call site (bare, or as an operand ref), or a picked face. */
export type SplitGhostTarget = { filePath: string; line: number } | GhostOperandRef;

/**
 * The rotate — the transform sibling of the mirror, and like it a ghost that
 * builds no geometry of its own. `rotate()` transforms the bodies its targets
 * hold around the axis (rotate.ts:63-78), so the ghost stamps those bodies
 * verbatim under the one rotation matrix — the same
 * `Matrix4.fromRotationAroundAxis` the apply hands OCC, so the preview cannot
 * diverge from the render. Whether the statement moves or copies makes no
 * visual difference here: either way the stamp is where the bodies land.
 */
export type RotateGhostRequest = {
  feature: 'rotate';
  /** The solid-bearing statements being rotated, by call site. */
  targets: { filePath: string; line: number }[];
  /** The axis to rotate around. */
  axis: GhostAxisRef;
  /** The rotation angle in degrees. */
  angle: number;
  /**
   * Edit mode: the edited statement's own call site. Its targets are read as
   * of just before it — a body it (or anything after it) took from a target
   * stays where it stood then — since the applied statement is in the scene
   * mid-edit and would otherwise hand the ghost its own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The translate — the rotate's straight-line sibling, and like it a ghost
 * that builds no geometry of its own. `translate()` moves the solids its
 * targets hold by one world-space vector (translate.ts:50-58), so the ghost
 * stamps those bodies verbatim under the same `Matrix4.fromTranslation` the
 * apply hands OCC. Unlike a rotate's zero turn, a zero translation still
 * stamps the bodies — exactly where they stand: the dialog slides its ghost
 * rigidly under a gizmo drag, and the first drag starts from rest.
 */
export type TranslateGhostRequest = {
  feature: 'translate';
  /** The solid-bearing statements being moved, by call site. */
  targets: { filePath: string; line: number }[];
  /** The world-space distance along X, Y and Z. */
  translation: [number, number, number];
  /**
   * Edit mode: the edited statement's own call site. Its targets are read as
   * of just before it — a body it (or anything after it) took from a target
   * stays where it stood then — since the applied statement is in the scene
   * mid-edit and would otherwise hand the ghost its own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The mirror dialog's plane slot on the wire, the plane sibling of
 * {@link GhostAxisRef}: an origin plane from its viewport quad, a `plane()`
 * statement by call site, or a planar face picked in the viewport. As with the
 * axis, "keep the current plane" never travels — the client resolves it first.
 */
export type GhostPlaneRef =
  | { kind: 'standard'; plane: 'xy' | 'xz' | 'yz' }
  | { kind: 'plane'; filePath: string; line: number }
  | { kind: 'face'; shapeId: string; index: number }
  /**
   * A sketched edge, by its statement's call site inside its sketch — the
   * split dialog's seed: what it stands for is what the edge sweeps out of
   * its sketch (`sketchEdgeCutter`) — a line its plane, a curve its sheet,
   * which only the split reads. `column` tells two edges written on one
   * source line apart.
   */
  | { kind: 'sketchEdge'; filePath: string; line: number; column?: number };

/**
 * The construction plane, and the second feature (after the helix) whose ghost
 * is the feature itself rather than material: a plane adds nothing and removes
 * nothing, so what comes back is the quad `plane()` would render, drawn in the
 * same yellow the settled plane wears.
 *
 * The bases arrive resolved, in argument order — one for the offset and edge
 * forms, two for a mid plane — and the numbers already evaluated, as everywhere
 * else on this wire.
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
  rotationAxes: PlaneRotationAxes;
  /** Edge form: the normalized 0–1 position along the curve. */
  position: number | null;
};

/**
 * What the plane dialog's base slot holds, on the wire. The first three are
 * the mirror plane's family ({@link GhostPlaneRef}) — an origin plane, a
 * `plane()` statement, a picked planar face. The last two are the edge form's
 * own: a picked edge, and a statement drawing a single curve (a helix, or a
 * sketch holding one curve), which `plane(<statement>, position)` resolves to
 * that curve. As everywhere else, a keep chip resolves to one of these
 * client-side, so "keep" never travels.
 */
export type GhostPlaneBaseRef =
  | GhostPlaneRef
  | { kind: 'wire'; filePath: string; line: number }
  | { kind: 'edge'; shapeId: string; index: number };

/**
 * The 2D offset — the first sketch-op ghost, and the third feature (after the
 * helix and the plane) that puts no material anywhere: what an `offset()`
 * adds is curves, so its ghost is the offset wires themselves, drawn in the
 * same blue a ghost helix wears.
 *
 * The targets are the dialog's picked sketch edges, addressed the way every
 * sketch-op apply addresses them: one `shapeId` names one sketch edge (the
 * Stage 0 emission invariant — no sub-shape indices in 2D). An empty list is
 * the `offset(d)` form, which offsets the whole active sketch; only the edit
 * dialog produces it, for a statement that names no targets of its own.
 */
export type OffsetGhostRequest = {
  feature: 'offset';
  /** Signed offset distance — the kernel's own side convention. Nonzero. */
  distance: number;
  /** `.close()` — cap an open offset back onto its source with two straight edges. */
  close: boolean;
  /** The picked sketch edges (1 shapeId = 1 edge); empty offsets the whole sketch. */
  entities: { shapeId: string }[];
};

/**
 * The 2D fillet — the second sketch-op ghost, keyed `fillet2d` on the wire
 * because plain `fillet` already names the 3D band ghost. What comes back is
 * only the new corner arcs, in the same blue every curve ghost wears: the
 * trimmed survivors lie on the sketch's own lines, so ghosting them would
 * just repaint the profile — the arcs ARE the change, the way the 3D fillet
 * ghosts its band and not its whole result.
 *
 * The targets are addressed the way every sketch-op apply addresses them:
 * one `shapeId` names one sketch edge (the Stage 0 emission invariant — no
 * sub-shape indices in 2D). An empty list is the `fillet(r)` form, which
 * fillets the whole active sketch; only the edit dialog produces it, for a
 * statement that names no targets of its own.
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
 * curves, moved (copy-linear2d.ts:82-100), so the ghost stamps those curves'
 * meshes at each instance transform, drawn in the blue every curve ghost
 * wears.
 *
 * The targets are addressed the way every sketch-op apply addresses them
 * (1 shapeId = 1 sketch edge), and each pick stands for its whole producing
 * primitive — the statement the apply will name, whose every edge the copy
 * clones. An empty list is the target-less statement form, which copies the
 * whole active sketch; only the edit dialog produces it.
 */
export type Copy2DGhostRequest = {
  feature: 'copy2d';
  kind: 'linear' | 'circular';
  /** The picked sketch edges; empty copies the whole active sketch. */
  entities: { shapeId: string }[];
  /** Linear: one per direction (1–2). Circular: none — the center serves. */
  axes: GhostSketchAxisRef[];
  /** Linear: count and spacing per direction, parallel to {@link axes}. */
  directions: GhostRepeatDirection[];
  /** Linear: center the copies on the original instead of starting there. */
  centered: boolean;
  /** Circular: the rotation center, in sketch coordinates. */
  center: [number, number] | null;
  /** Circular: instances around the center, the original included. */
  count: number | null;
  /** Circular: the whole sweep to divide, or the step between neighbours. */
  sweep: RepeatGhostSweep | null;
  /**
   * Instances the copy leaves out, one index per direction — the statement's
   * own `skip` option. A circular copy's entries carry a single index each;
   * absent skips none.
   */
  skip?: number[][];
};

/**
 * The 2D copy dialog's direction slot on the wire: a sketch-local axis from
 * the Sketch X / Sketch Y quick buttons (`xAxis()`), or a picked sketch line
 * the apply writes as `axis(<var>)`. A top-level `axis()` statement never
 * appears here — it cannot bind into a sketch body — and "keep the current
 * axis" only travels once the client reads it back as a local form; a kept
 * `axis(v)` text is unaddressable and simply draws no ghost.
 */
export type GhostSketchAxisRef =
  | { kind: 'local'; axis: 'x' | 'y' }
  | { kind: 'edge'; shapeId: string };

/**
 * The in-sketch mirror — keyed `mirror2d` on the wire because plain `mirror`
 * names the 3D body-reflecting ghost. Like the 2D copy it builds nothing:
 * the reflection a `mirror()` places inside a sketch is its targets' own
 * curves through one mirror matrix (mirror-shape2d.ts), so the ghost stamps
 * those curves' meshes once, reflected, in the blue every curve ghost wears.
 * Targets are addressed like every sketch-op apply's (1 shapeId = 1 edge,
 * each pick standing for its whole producing primitive); the empty list is
 * the target-less form, which mirrors the whole active sketch. The axis is
 * the 2D copy's direction slot: a sketch-plane datum, or a picked line.
 */
export type Mirror2DGhostRequest = {
  feature: 'mirror2d';
  /** The picked sketch edges; empty mirrors the whole active sketch. */
  entities: { shapeId: string }[];
  /** The line to reflect across. */
  axis: GhostSketchAxisRef;
};

/**
 * One ghost body, in the same mesh wire format a rendered solid uses. `kind`
 * overrides the overlay's per-dialog color for this body alone — a fillet's
 * picks can take material away at one edge and put it back at the next, so the
 * two have to be told apart within a single answer. The swept features leave it
 * unset and the whole ghost takes the dialog's own add/remove color.
 */
export type GhostSolid = {
  meshes: SceneObjectMesh[];
  /**
   * `wire` draws the meshes as lines: a curve tool's result, or a curve a
   * move or a copy carries along with the bodies. `surface` draws a surface
   * tool's result: a body with no inside, seen from both sides.
   */
  kind?: 'add' | 'remove' | 'wire' | 'surface';
  /** Loft side-edge polylines, packed xyz. */
  matchLines?: number[][];
  /**
   * A construction plane's own frame: its normal, and the point its quad is
   * centered on. Only the plane ghost carries it — the overlay draws the
   * normal arrow from these, the way a rendered `plane()` draws its own.
   */
  plane?: { normal: Vector3Wire; center: Vector3Wire };
};

/** A point or direction on the wire, in the shape the scene already sends. */
export type Vector3Wire = { x: number; y: number; z: number };

/**
 * One connector frame a ghost places — a copy of a connector, where the copy
 * would put it. The same four vectors a rendered connector serializes, so the
 * overlay draws it with the connector's own triad.
 */
export type GhostFrame = {
  origin: Vector3Wire;
  xDirection: Vector3Wire;
  yDirection: Vector3Wire;
  normal: Vector3Wire;
};

export type FeatureGhostResult =
  | {
    ok: true;
    solids: GhostSolid[];
    /** Connector frames the ghost places — only a copy of connectors has any. */
    frames?: GhostFrame[];
    /** A custom feature's values its `derive()` fixed from the picks, by name — the dialog locks their rows; a tab's `onWall` when its sketch lies on a wall. Absent when nothing was fixed. */
    derived?: Record<string, FeatureScalar>;
    /** What the build of these values would warn of (`SceneObject.getWarnings`), for the dialog to show beside the preview. Absent when there is nothing. */
    warnings?: string[];
    /**
     * The bodies are a stand-in, not what the build would make: the build
     * refuses these values, in these words (a fill's boundary still open,
     * drawn closed by straight segments). The dialog shows the bodies as
     * feedback and the refusal beside them. Absent for a true preview.
     */
    approximate?: string;
  }
  | {
    ok: false;
    reason: string;
    /**
     * This refusal is worth putting in front of the user. Almost none are:
     * a scene that moved on, a pick that went stale, values still being typed
     * — all ordinary mid-composition states a dialog would only flash noise
     * about. It is set for a *limit* instead, something the user can act on
     * by changing a number, where a silently blank viewport reads as a bug.
     */
    surface?: boolean;
    /**
     * The ghost took longer than its budget to build (a custom feature's):
     * the dialog stops asking for one on every keystroke and says so. Its
     * geometry is not sent — a preview that slow lags what is typed.
     */
    paused?: boolean;
  };
