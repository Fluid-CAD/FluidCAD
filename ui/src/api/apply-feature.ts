// Select → apply feature: picked geometry, connectors, projections and the
// sketch operations.

import type { Vec3Data } from '../types';
import { engineFetch } from '../engine-transport/engine-transport';
import type { NewVariable, ValueExpr } from './wire';
import { JSON_HEADERS } from './internal/http';
import { postApplyFeature } from './internal/apply-feature-request';
import type { RegionPick, SurfaceRequestFlag } from './ghost';
import type { SketchPositionEditParam } from './drag';
import type { OperandInputRef } from './feature-create';
import type { EditSessionFields, FeatureEditTarget } from './feature-edit';
import type { FeatureExprValue, FeatureRefValue } from './custom-features';

export type ApplyFeatureEntity = {
  shapeId: string;
  sub: { type: 'edge' | 'face' | 'vertex'; index: number };
};

/**
 * A chain a right-click group keeps whole: the right-clicked pick plus the
 * group's members. `kind` says how it is written: `'tangent'` (the default)
 * with `.withTangents()`, `'loop'` (a `loop` group) as a loop.
 */
export type ApplyFeatureChain = {
  seed: ApplyFeatureEntity;
  members: ApplyFeatureEntity[];
  kind?: 'tangent' | 'loop';
};

/**
 * A pick owned by a part other than the one the statement lands in. Apply
 * publishes it from its owner with `expose()` (unless `existing`) and
 * references it as `<owner>.features.<exposeName>`.
 */
export type ForeignPick = ApplyFeatureEntity & {
  partName: string;
  exposeName: string;
  /** True when the owner already exposes the geometry — nothing is written there. */
  existing: boolean;
};

export type ApplyFeatureResponse = {
  success: boolean;
  preview?: string;
  /** The selector argument list alone (preview requests). */
  args?: string;
  /** Verified alternative renderings of the argument list (preview requests). */
  alternatives?: string[];
  reason?: string;
  /**
   * Picks belonging to other parts (a projection's cross-part sources) —
   * on a preview, and on an apply refused for want of `confirmForeign`.
   */
  foreign?: { picks: ForeignPick[] };
};

/** How a shell's inner-wall offset closes corners; 'arc' is the default. */
export type ShellJoinType = 'arc' | 'intersection' | 'tangent';

export type ApplyFeatureOptions = {
  chains?: ApplyFeatureChain[];
  /** User-edited argument list; replaces the synthesized selectors verbatim. */
  selectorOverride?: string;
  /**
   * Pick-less sketch only (empty `entities`): the origin plane the statement
   * targets — `sketch('<plane>', () => {})`.
   */
  plane?: 'xy' | 'xz' | 'yz';
  /**
   * Pick-less sketch only (empty `entities`): an existing `plane(…)` feature
   * the statement targets, by call site — `sketch(<planeVar>, () => {})`.
   * Mutually exclusive with `plane`.
   */
  planeRef?: SketchSourceRef;
  /**
   * Sketch only: rewrite the target argument of the sketch statement at this
   * location instead of appending a new one — the sketch dialog's re-pick
   * ("move the sketch"). The body callback is preserved verbatim.
   */
  retarget?: SketchSourceRef;
  /** Shell only: writes a `.join('<type>')` chain; 'arc' writes none; an expression writes `.join(<expr>)`. */
  joinType?: ShellJoinType | FeatureRefValue | FeatureExprValue;
  /** Chamfer only: second distance (or angle) — `chamfer(d1, d2, …)`. */
  distance2?: ValueExpr | null;
  /** Chamfer only: `distance2` is an angle in degrees — `chamfer(d, a, true, …)`. */
  isAngle?: boolean;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Synthesize only — return the expression preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to synthesize (and, unless `preview` is set, apply) a
 * feature for the picked entities. `value` is the numeric parameter
 * (radius/distance/thickness); pass null for sketch, which has none. Unlike
 * `postJson`, failure bodies are surfaced — a 422 carries the human-readable
 * reason the selection couldn't be expressed as code.
 */
export async function applyFeature(
  feature: 'fillet' | 'chamfer' | 'shell' | 'sketch',
  value: ValueExpr | null,
  entities: ApplyFeatureEntity[],
  options: ApplyFeatureOptions = {},
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature,
    value: value ?? undefined,
    entities,
    chains: options.chains,
    selectorOverride: options.selectorOverride,
    plane: options.plane,
    planeRef: options.planeRef,
    edit: options.retarget,
    joinType: options.joinType,
    distance2: options.distance2,
    isAngle: options.isAngle,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * The two sketch-reference statements the projection dialog writes:
 * `project()` flattens its sources along the sketch normal, `intersect()`
 * cuts the sketch plane through them. Same picks, same dialog.
 */
export type ProjectionOp = 'project' | 'intersect';

/**
 * Ask the server to synthesize (and, unless `preview` is set, apply) a
 * `project(<sources>)` — or, under `op: 'intersect'`, an
 * `intersect(<sources>)` — statement inside the body of the sketch at
 * `sketch`. The picks are ordinary 3D edges and faces — the same synthesis
 * the modify tools use — but the emitted call lands in the sketch, not beside
 * the features it names.
 */
export async function applyProject(
  entities: ApplyFeatureEntity[],
  sketch: SketchSourceRef,
  options: {
    /** The statement's callee; defaults to `project`. */
    op?: ProjectionOp;
    chains?: ApplyFeatureChain[];
    /**
     * Previous sketches projected whole (`project(s1)`), by call site —
     * bound like an extrude's profile. Either this or `entities` may be
     * empty, not both.
     */
    sketches?: SketchSourceRef[];
    selectorOverride?: string;
    /**
     * The user confirmed the cross-part sources the preview reported: Apply
     * may write `expose()` into their owners. Without it an apply carrying
     * such sources is refused (its response repeats them under `foreign`).
     */
    confirmForeign?: boolean;
    preview?: boolean;
    signal?: AbortSignal;
  } = {},
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'project',
    entities,
    sketch,
    op: options.op,
    chains: options.chains,
    sketches: options.sketches,
    selectorOverride: options.selectorOverride,
    confirmForeign: options.confirmForeign,
    preview: options.preview,
  }, options.signal);
}

/** A well-known point on the connector's source face/edge (`.center()` etc.). */
export type ConnectorAnchor =
  | { kind: 'center' | 'start' | 'end' }
  | { kind: 'offset'; mode: 'relative' | 'absolute'; value: number };

export type ConnectorRotateAxis = 'x' | 'y' | 'z';

/**
 * The `.rotate(axis, angle)` chain as the dialog writes it: the axis one of
 * the three names or the expression computing it (`flipped ? 'x' : 'y'`), the
 * angle in degrees — a number, or bare expression text like any number row's.
 */
export type ConnectorRotateSpec = { axis: ConnectorRotateAxis | FeatureExprValue; angle: ValueExpr };

/** The `.offset(x, y, z)` chain as the dialog writes it: each component a number or bare expression text. */
export type ConnectorOffsetSpec = [ValueExpr, ValueExpr, ValueExpr];

export type ConnectorApplyOptions = {
  /** Identifier the connector registers under — `/^[A-Za-z_$][A-Za-z0-9_$]*$/`, ≤64 chars. */
  name: string;
  /** Exactly one face or edge — the connector's source geometry. */
  entities: ApplyFeatureEntity[];
  anchor?: ConnectorAnchor;
  /** Degrees around one of the connector's local axes — rendered as `.rotate('<axis>', n)`, an expression bare. */
  rotate?: ConnectorRotateSpec;
  /** Frame-local offset [x, y, z] — rendered as `.offset(...)`, an expression bare. */
  offset?: ConnectorOffsetSpec;
  selectorOverride?: string;
  preview?: boolean;
  signal?: AbortSignal;
};

export async function applyConnector(o: ConnectorApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'connector',
    name: o.name,
    entities: o.entities,
    anchor: o.anchor,
    rotate: o.rotate,
    offset: o.offset,
    selectorOverride: o.selectorOverride,
    preview: o.preview,
  }, o.signal);
}

/**
 * The connector edit payload. `name`, `rotate` and `offset` are always
 * explicit — a cleared field drops that chain rather than keeping the
 * statement's own. The source slot follows the keep-or-re-pick contract:
 * omitting `entities` and `selectorOverride` leaves the statement's own
 * expression byte for byte; re-picking carries the pick and its `anchor`.
 */
export type ConnectorEditOptions = EditSessionFields & {
  name: string;
  rotate: ConnectorRotateSpec | null;
  offset: ConnectorOffsetSpec | null;
  /** Edited source expression; omitted keeps the statement's verbatim. */
  selectorOverride?: string;
  /** Re-picked source — exactly one face or edge; omitted keeps the args. */
  entities?: ApplyFeatureEntity[];
  /** The anchor a re-picked source narrows to (`.center()`, …). */
  anchor?: ConnectorAnchor;
  /** Declarations the angle or offset fields committed (`ang = 45`), written before the statement. */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the `connector()` statement at `edit` in place. */
export async function applyConnectorEdit(
  edit: FeatureEditTarget,
  options: ConnectorEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'connector',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    name: options.name,
    rotate: options.rotate,
    offset: options.offset,
    selectorOverride: options.selectorOverride,
    entities: options.entities,
    anchor: options.anchor,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** One connector frame the hover tool can snap to, with its exact axes. */
export type ConnectorAnchorCandidate = {
  anchor: ConnectorAnchor;
  /** `.center()` etc. — appended to `args` for the full source expression. */
  suffix: string;
  frame: { origin: Vec3Data; xDirection: Vec3Data; yDirection: Vec3Data; normal: Vec3Data };
  /**
   * The point the cursor is measured against to pick this anchor — an arc's
   * center() stands in at the arc's midpoint. Absent from older kernels,
   * which mean the frame origin.
   */
  hoverPoint?: Vec3Data;
  /**
   * A connector of the part that already stands on this anchor — same
   * origin, same axes — by the name source code gives it, and the slot of a
   * copy. A mate that picks the anchor takes it. Absent when none does, and
   * from kernels that predate the question.
   */
  existing?: { name: string; slot?: number };
};

export type ConnectorAnchorsResult =
  | {
    ok: true;
    /** Whether committing the anchor creates a connector in its part (always, for a connector). */
    inPart: boolean;
    /** A connector name unique within the enclosing part (`c1`, `c2`, …); null outside a part. */
    defaultName: string | null;
    /**
     * Synthesized source selector (no anchor suffix), e.g. `e.endFaces(0)`;
     * null on a frames-only answer.
     */
    args: string | null;
    anchors: ConnectorAnchorCandidate[];
  }
  | { ok: false; reason: string | null };

/** What a picked anchor becomes: a connector (inside a part only) or a hole placement (anywhere). */
export type AnchorPurpose = 'connector' | 'hole';

/**
 * The connector anchors a hovered face/edge supports — the suggestion the
 * tool draws before the user clicks. `framesOnly` skips the source
 * expression (`args` comes back null): the anchors answer in milliseconds,
 * where the expression is a selector search over the whole part. Refusals
 * (geometry outside a part() for a connector, an unresolvable pick) come
 * back as `ok: false` with the reason to show.
 */
export async function fetchConnectorAnchors(
  entity: ApplyFeatureEntity,
  signal?: AbortSignal,
  purpose: AnchorPurpose = 'connector',
  framesOnly = false,
  /**
   * The anchors are for a mate side picked on the model: an engine that
   * cannot make a connector from one refuses here, before anything is
   * offered, with the reason to show.
   */
  forMate = false,
): Promise<ConnectorAnchorsResult> {
  const res = await engineFetch('api/selection/connector-anchors', {
    method: 'POST',
    headers: JSON_HEADERS,
    signal,
    body: JSON.stringify({ entity, purpose, ...(framesOnly ? { frames: true } : {}), ...(forMate ? { mate: true } : {}) }),
  });
  const body = await res.json().catch(() => null);
  if (res.ok && body?.success === true) {
    return {
      ok: true, inPart: body.inPart ?? true, defaultName: body.defaultName ?? null,
      args: body.args ?? null, anchors: body.anchors ?? [],
    };
  }
  return { ok: false, reason: body?.reason ?? body?.error ?? null };
}

export type ProjectEditOptions = EditSessionFields & {
  /** Edited source argument list; omitted keeps the statement's verbatim. */
  selectorOverride?: string;
  /**
   * Re-picked 3D sources; omitted (together with `sketches`) keeps the
   * statement's own arguments. A re-sourced edit sends both lists, either
   * of which may be empty.
   */
  entities?: ApplyFeatureEntity[];
  chains?: ApplyFeatureChain[];
  /** Re-picked whole-sketch sources (`project(s1)`), by call site. */
  sketches?: SketchSourceRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the `project()` / `intersect()` statement at `edit` in place (the callee is kept). */
export async function applyProjectEdit(
  edit: FeatureEditTarget,
  options: ProjectEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'project',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    entities: options.entities,
    chains: options.chains,
    sketches: options.sketches,
    selectorOverride: options.selectorOverride,
    preview: options.preview,
  }, options.signal);
}

/** A sketch-edge pick: 1 shapeId = 1 edge (no sub refs in 2D). */
export type SketchApplyEntity = { shapeId: string };

/** The 2D operations the sketch-branch apply supports. */
export type SketchOpFeature = 'fillet' | 'offset';

/**
 * The offset dialog's toggle: `close` chains `.close()` to cap an open
 * offset onto its source profile.
 */
export type OffsetOptionValues = {
  close: boolean;
};

/**
 * Ask the server to synthesize (and, unless `preview` is set, apply) a 2D
 * operation for the picked sketch edges. The synthesized statement lands
 * inside the sketch body (`fillet(4, r.edge('top'), l)`,
 * `offset(2, r.edge('top'))`); offset carries its own toggles.
 */
export async function applySketchOp(
  feature: SketchOpFeature,
  value: ValueExpr | undefined,
  entities: SketchApplyEntity[],
  options: {
    offset?: OffsetOptionValues;
    selectorOverride?: string;
    newVariables?: NewVariable[];
    preview?: boolean;
    signal?: AbortSignal;
  } = {},
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature,
    value,
    sketchEntities: entities,
    close: options.offset?.close,
    selectorOverride: options.selectorOverride,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** One 2D copy direction's axis: a sketch-plane axis datum (xAxis()/yAxis()) or a picked sketch edge. */
export type SketchCopyAxis = { kind: 'local'; axis: 'x' | 'y' } | { kind: 'edge' };

/**
 * The in-sketch copy dialog's option payload: the kind plus its inputs —
 * linear directions (each a sketch-plane axis or an edge pick, with its own
 * count and value, sharing one offset/length spacing mode) or a center
 * point with count and sweep for circular. Target picks travel separately
 * as sketch entities; each edge-kind direction consumes one axis pick, in
 * direction order.
 */
export type SketchCopyOptions = {
  kind: 'linear' | 'circular';
  directions?: { axis: SketchCopyAxis; count: ValueExpr; value: ValueExpr }[];
  spacingMode?: 'offset' | 'length';
  centered?: boolean;
  center?: [ValueExpr, ValueExpr];
  count?: ValueExpr;
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  skip?: number[][];
};

/**
 * Ask the server to synthesize (and, unless `preview` is set, apply) a 2D
 * copy for the picked sketch geometry: `copy('linear', xAxis(), { count:
 * 3, offset: 20 }, r)` inside the sketch body — targets rendered as bare
 * variables, an edge-picked direction as `axis(<var>)`, a circular kind
 * around its `[x, y]` center.
 */
export async function applySketchCopy(
  entities: SketchApplyEntity[],
  options: SketchCopyOptions & {
    axisEntities?: SketchApplyEntity[];
    newVariables?: NewVariable[];
    preview?: boolean;
    signal?: AbortSignal;
  },
): Promise<ApplyFeatureResponse> {
  const { axisEntities, newVariables, preview, signal, ...copy2d } = options;
  return postApplyFeature({
    feature: 'copy',
    sketchEntities: entities,
    sketchAxisEntities: axisEntities,
    copy2d,
    newVariables,
    preview,
  }, signal);
}

/** One axis slot of an edited 2D copy: keep by position, or re-source. */
export type SketchCopyEditAxis = { kind: 'keep'; sourceIndex: number } | SketchCopyAxis;

export type SketchCopyEditOptions = EditSessionFields & {
  kind: 'linear' | 'circular';
  directions?: { axis: SketchCopyEditAxis; count: ValueExpr; value: ValueExpr }[];
  spacingMode?: 'offset' | 'length';
  centered?: boolean;
  center?: [ValueExpr, ValueExpr];
  count?: ValueExpr;
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  skip?: number[][];
  /** Re-picked targets replacing the whole list; omitted keeps the statement's. */
  entities?: SketchApplyEntity[];
  /** One pick per edge-kind direction, in direction order. */
  axisEntities?: SketchApplyEntity[];
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the 2D `copy()` statement (inside a sketch body) at `edit` in place. */
export async function applySketchCopyEdit(
  edit: FeatureEditTarget,
  options: SketchCopyEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'copy',
    edit,
    expectedStatement: options.expectedStatement,
    kind: options.kind,
    directions: options.directions?.map(d => ({
      // The picked-edge kind travels as 'sketch-edge' — the 3D copy edit
      // already claims 'edge' for viewport picks with sub refs.
      axis: d.axis.kind === 'edge' ? { kind: 'sketch-edge' } : d.axis,
      count: d.count,
      value: d.value,
    })),
    spacingMode: options.spacingMode,
    centered: options.centered,
    center: options.center,
    count: options.count,
    sweep: options.sweep,
    skip: options.skip,
    sketchTargets: options.entities,
    sketchAxisEntities: options.axisEntities,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** The 2D mirror's line: a sketch-plane axis datum (xAxis()/yAxis()) or a picked sketch line. */
export type SketchMirrorAxis = SketchCopyAxis;

/**
 * Ask the server to synthesize (and, unless `preview` is set, apply) a 2D
 * mirror for the picked sketch geometry: `mirror(yAxis(), r, c)` inside the
 * sketch body — targets rendered as bare variables, an edge-picked line as
 * its own bare variable (`mirror(l, r)`), the documented kernel form.
 */
export async function applySketchMirror(
  entities: SketchApplyEntity[],
  options: {
    axis: SketchMirrorAxis;
    /** The single line pick of an edge-kind axis. */
    axisEntities?: SketchApplyEntity[];
    preview?: boolean;
    signal?: AbortSignal;
  },
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'mirror',
    sketchEntities: entities,
    sketchAxisEntities: options.axisEntities,
    mirror2d: { axis: options.axis },
    preview: options.preview,
  }, options.signal);
}

/** The axis slot of an edited 2D mirror: keep the statement's own line, or re-source. */
export type SketchMirrorEditAxis = { kind: 'keep' } | SketchMirrorAxis;

export type SketchMirrorEditOptions = EditSessionFields & {
  axis: SketchMirrorEditAxis;
  /** Re-picked targets replacing the whole list; omitted keeps the statement's. */
  entities?: SketchApplyEntity[];
  /** The single line pick of an edge-kind axis. */
  axisEntities?: SketchApplyEntity[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the 2D `mirror()` statement (inside a sketch body) at `edit` in place. */
export async function applySketchMirrorEdit(
  edit: FeatureEditTarget,
  options: SketchMirrorEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'mirror',
    edit,
    expectedStatement: options.expectedStatement,
    // The 2D form's chain-less op; the picked-line kind travels as
    // 'sketch-edge' like the copy edit's, keeping 'edge' for 3D picks.
    op: 'add',
    axis: options.axis.kind === 'edge' ? { kind: 'sketch-edge' } : options.axis,
    sketchTargets: options.entities,
    sketchAxisEntities: options.axisEntities,
    preview: options.preview,
  }, options.signal);
}

export type OffsetEditOptions = OffsetOptionValues & EditSessionFields & {
  value: ValueExpr;
  /** Edited target argument list; omitted keeps the statement's verbatim. */
  selectorOverride?: string;
  /** Re-picked sketch edges; omitted keeps the statement's own targets. */
  entities?: SketchApplyEntity[];
  /** Declarations the dialog's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Resolve the offset statement's target arguments onto the active (paused)
 * sketch's edges — the edit dialog seeds them as highlighted picks. A
 * refusal (`ok: false`) means the args use forms the resolver doesn't
 * cover; the dialog then keeps its keep chip unseeded.
 */
export async function fetchSketchFeatureSources(
  edit: FeatureEditTarget,
  expectedStatement?: string,
): Promise<{ ok: true; shapeIds: string[] } | { ok: false; reason: string }> {
  try {
    const res = await engineFetch('api/sketch/feature-sources', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ edit, expectedStatement }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.ok !== true) {
      return { ok: false, reason: body?.error ?? `Request failed (${res.status})` };
    }
    return { ok: true, shapeIds: body.shapeIds ?? [] };
  } catch {
    return { ok: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/** Rewrite the 2D `offset()` statement at `edit` in place. */
export async function applyOffsetEdit(
  edit: FeatureEditTarget,
  options: OffsetEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'offset',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    value: options.value,
    close: options.close,
    selectorOverride: options.selectorOverride,
    sketchEntities: options.entities,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type Fillet2DEditOptions = EditSessionFields & {
  value: ValueExpr;
  /** Edited target argument list; omitted keeps the statement's verbatim. */
  selectorOverride?: string;
  /** Re-picked sketch edges; omitted keeps the statement's own targets. */
  entities?: SketchApplyEntity[];
  /** Declarations the dialog's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the 2D `fillet()` statement (inside a sketch body) at `edit` in place. */
export async function applyFillet2DEdit(
  edit: FeatureEditTarget,
  options: Fillet2DEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'fillet',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    value: options.value,
    selectorOverride: options.selectorOverride,
    sketchEntities: options.entities,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** One target of a solved-sketch constraint statement (P4): a statement
 * addressed by source line (+role), or an implicit sketch datum rendered
 * as its accessor call (origin()/xAxis()/yAxis()). */
export type SketchConstraintTargetParam = {
  line?: number;
  /** Loop-instance targeting: the picked object's 0-based execution index
   * when its statement produced multiple objects. Absent for single-instance
   * statements and datum targets. */
  occurrence?: number;
  role?: 'start' | 'end' | 'center' | 'mid';
  featureType?: 'line' | 'arc' | 'circle' | 'point' | 'project' | 'intersect' | 'copy' | 'mirror'
    | 'ellipse' | 'eArc' | 'text' | 'bezier' | 'spline';
  datum?: 'origin' | 'x-axis' | 'y-axis';
  /**
   * Mirror-image targets: the mirrored statement whose image on the 2D
   * mirror() statement at `line` was picked — a nested line-addressed
   * target with no role (an entity statement, a copy instance, another
   * mirror's instance); the server renders `m.instance(<source>)`. Rides
   * `featureType: 'mirror'`.
   */
  source?: SketchConstraintTargetParam;
  /**
   * Fixed reference targets (P6): the `.ref(i)` edge index of a
   * project()/intersect() statement — null for the terse single-entity form.
   * Presence marks the target as a reference.
   */
  refIndex?: number | null;
  /**
   * Copy-duplicate targets: the `instance()` slot of a 2D copy()
   * statement's duplicate. Rides `featureType: 'copy'` — never combined
   * with `datum` or `refIndex` (v1).
   */
  instanceIndex?: number;
  /**
   * Anchor-point targets (P8): a bezier literal control point's 0-based
   * index — the server renders `bz.point(i)`. Rides `featureType:
   * 'bezier'`; `'ellipse'`/`'text'` targets render `.center()` /
   * `.anchor()` with no index.
   */
  pointIndex?: number;
};

/**
 * Emit a constraint statement into a solved sketch: the server hoists
 * unbound entity statements to `const` bindings and appends the statement at
 * the sketch body's end, one edit, riding the apply-feature-edit round trip.
 */
export async function applySketchConstraint(options: {
  sketchLine: number;
  filePath?: string;
  kind: string;
  targets: SketchConstraintTargetParam[];
  valueExpr?: string;
  axis?: 'x' | 'y';
  /** distance only: far-side circle/arc measurement — renders `.max()`. */
  tangency?: 'max';
  /** Dimensions only: where the value was placed as the dimension was
   * drawn, in the dimension's own frame — renders `.labelAt(u, v)`. */
  label?: [number, number];
  /** Declarations riding the commit (`name = value` typed in the value
   * input): a `param()` initializer lands at the top of the part body. */
  newVariables?: { name: string; initializer: string }[];
}): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/sketch/add-constraint', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(options),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/**
 * Rewrite a distance dimension's tangency condition (the timeline's
 * "Use min/max tangent"): strips any chained `.max()`/`.min()` on the
 * statement and appends `.max()` when the far side is requested.
 */
export async function setDistanceTangency(options: {
  line: number;
  filePath?: string;
  tangency: 'min' | 'max';
}): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/sketch/set-distance-tangency', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(options),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/**
 * Place a dimension's label (dragging it in the sketcher): writes or moves
 * the statement's chained `.labelAt(u, v)`, the position being in the
 * dimension's own frame. A null position strips the chain and hands the
 * label back to the automatic layout. `kind` is the dimension command the
 * UI saw on that line — the server refuses when the source says otherwise.
 */
export async function setDimensionLabel(options: {
  line: number;
  filePath?: string;
  kind?: string;
  position: [number, number] | null;
}): Promise<{ success: boolean; reason?: string }> {
  try {
    const res = await engineFetch('api/sketch/set-dimension-label', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(options),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/** One target of a solved-emission constraint: an existing statement by
 * 1-indexed line, a geometry entry of the same emission by index, or an
 * implicit sketch datum (rendered as origin()/xAxis()/yAxis()). */
export type SolvedEmissionTargetParam = {
  line?: number;
  /** Loop-instance targeting: the referenced object's 0-based execution
   * index when its statement produced multiple objects. */
  occurrence?: number;
  newIndex?: number;
  role?: 'start' | 'end' | 'center' | 'mid';
  featureType?: 'line' | 'arc' | 'circle' | 'point' | 'copy' | 'mirror' | 'ellipse' | 'eArc' | 'text' | 'bezier' | 'spline'
    | 'project' | 'intersect';
  datum?: 'origin' | 'x-axis' | 'y-axis';
  /** Mirror-image targets: the mirrored statement (a nested line-addressed
   * target, no role) whose image on the 2D mirror() statement at `line` is
   * addressed — rides `featureType: 'mirror'`. */
  source?: SolvedEmissionTargetParam;
  /** Fixed reference targets (P6): the `.ref(i)` edge index on the
   * project()/intersect() statement at `line`; null = the terse
   * single-entity form. Rides `featureType: 'project' | 'intersect'`. */
  refIndex?: number | null;
  /** Copy-duplicate targets: the `instance()` slot of a 2D copy()
   * statement's duplicate — rides `featureType: 'copy'`. */
  instanceIndex?: number;
  /** Anchor-point targets (P8): a bezier literal control point's 0-based
   * index — rides `featureType: 'bezier'`; the text anchor carries none
   * (its accessor is fixed). */
  pointIndex?: number;
};

export type SolvedGeometryParam = {
  /** An entity statement — the ellipse included: a solver entity whose
   * `center` role is its one point accessor — or a bezier/spline,
   * addressed only through its literal points (`featureType: 'bezier' |
   * 'spline'` + `pointIndex` on a `newIndex` target). */
  kind: 'line' | 'arc' | 'circle' | 'point' | 'ellipse' | 'eArc' | 'bezier' | 'spline';
  /** Rendered call text without binding or `;` — `line([0, 0], [40, 0])`. */
  text: string;
  guide?: boolean;
};

/**
 * A `text()` statement riding a solved emission — a drawing import's text.
 * The server puts the call together: the string, the path when the text is
 * written along a statement of the same emission, then the options.
 */
export type SolvedTextParam = {
  /** The string, as its literal: `"Plate A"`. */
  string: string;
  /** The options chained after the call: `.font('Arial').size(5).at([10, 20])`. */
  chain: string;
  /** The index in `geometry` of the statement the text follows. */
  path?: number;
  /** Fix the text's anchor where it is written. */
  fix?: boolean;
};

export type SolvedConstraintParam = {
  kind: string;
  targets: SolvedEmissionTargetParam[];
  valueExpr?: string;
  axis?: 'x' | 'y';
};

/**
 * The solved-sketch drawing-tool emission (sketch-rewrite P5): geometry +
 * constraint statements in ONE edit — geometry before the body's first
 * constraint statement, constraints appended at the body end, unbound
 * targets hoisted. Resolves with each geometry statement's final source
 * line so a drawing chain can reference its previous segment.
 */
export async function insertSolvedGeometry(options: {
  sketchLine: number;
  filePath?: string;
  geometry: SolvedGeometryParam[];
  constraints: SolvedConstraintParam[];
  /** Text statements, written after the constraints. */
  texts?: SolvedTextParam[];
  newVariables?: { name: string; initializer: string }[];
  /** Constraint statements to DELETE in the same edit, by 1-indexed line —
   * the constraint bar swaps out a replaced orientation and deletes the
   * coincident(s) behind a vertex pick. */
  removals?: { line: number }[];
  /** The sketch's drifted literals, settled on their solved positions first. */
  settle?: SketchPositionEditParam[];
}): Promise<{
  success: boolean;
  reason?: string;
  geometryLines?: number[];
  names?: (string | null)[];
  /** The sketch statement's post-edit line — added imports shift it, and a
   * chained follow-up emission before the next render must target it. */
  sketchLine?: number;
}> {
  try {
    const res = await engineFetch('api/sketch/insert-solved', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(options),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` };
    }
    return body ?? { success: false, reason: 'Empty server response' };
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/** The solved geometry of the entity the Split tool cuts (sketch-local). */
export type SplittableEntityParam =
  | { kind: 'line'; start: [number, number]; end: [number, number] }
  | { kind: 'arc'; start: [number, number]; end: [number, number]; center: [number, number]; cw: boolean }
  | { kind: 'circle'; center: [number, number]; radius: number };

export type SplitSketchEntityResult = {
  success: boolean;
  reason?: string;
  /** The split point on the entity. */
  at?: [number, number];
  /** Constraint statements the split deleted — nothing could carry them. */
  removed?: { line: number; kind: string }[];
  /** The pieces' binding names, first piece first. */
  names?: string[];
  /** The sketch statement's post-edit line (an added import shifts it). */
  sketchLine?: number;
};

/**
 * Sketch Split tool: cut the entity statement at `line` where the click
 * projects onto it. The kernel does the geometry; the route resolves each
 * hint (where a whole-entity constraint touches the entity) to the piece
 * that keeps it, and the statement transform rewrites the source.
 */
export function splitSketchEntity(options: {
  sketchLine: number;
  filePath?: string;
  line: number;
  entity: SplittableEntityParam;
  at: [number, number];
  hints?: { line: number; locus: [number, number] }[];
  /** The sketch's drifted literals, settled on their solved positions first. */
  settle?: SketchPositionEditParam[];
}): Promise<SplitSketchEntityResult> {
  return postSketchCut('api/sketch/split', options);
}

export type TrimSketchEntityResult = {
  success: boolean;
  reason?: string;
  /** Constraint statements the trim deleted — their geometry is gone. */
  removed?: { line: number; kind: string }[];
  /** The surviving pieces' binding names, in travel order. */
  names?: string[];
  /** The entity statement itself was deleted (nothing survived). */
  deleted?: boolean;
  /** The sketch statement's post-edit line (an added import shifts it). */
  sketchLine?: number;
};

/**
 * Sketch Trim tool: cut the entity statement at `line` at `cuts` (the
 * nearest crossings around the click, in travel order — none deletes the
 * whole entity) and delete piece `removed` of the result. The kernel does
 * the geometry; the route resolves each hint to the piece it touches (a
 * constraint on the removed piece goes with it); the statement transform
 * rewrites the source as what survives.
 */
export function trimSketchEntity(options: {
  sketchLine: number;
  filePath?: string;
  line: number;
  entity: SplittableEntityParam;
  cuts: [number, number][];
  /** Per cut, the entity crossing there — the cut end is pinned to it — or null. */
  cutters?: (SolvedEmissionTargetParam | null)[];
  removed: number;
  hints?: { line: number; locus: [number, number] }[];
  /** The sketch's drifted literals, settled on their solved positions first. */
  settle?: SketchPositionEditParam[];
}): Promise<TrimSketchEntityResult> {
  return postSketchCut('api/sketch/trim', options);
}

/** One edge's end at a fillet corner, by the edge statement's line. */
export type SketchFilletEndParam = {
  line: number;
  featureType: 'line' | 'arc';
  /** The end that sits at the corner. */
  role: 'start' | 'end';
};

/** A corner the Fillet tool rounds, planned on the solved sketch. */
export type SketchFilletCornerParam = {
  /** The edge the arc starts on. */
  a: SketchFilletEndParam;
  /** The edge the arc ends on. */
  b: SketchFilletEndParam;
  /** The corner itself — where a virtual sharp keeps whatever pinned it. */
  at: [number, number];
  /** The arc's guess: `start` is the tangent point on `a`, `end` the one on `b`. */
  start: [number, number];
  end: [number, number];
  center: [number, number];
  cw: boolean;
};

export type FilletSketchCornersResult = {
  success: boolean;
  reason?: string;
  /** The fillet arcs' binding names, in corner order. */
  names?: string[];
  /** The virtual sharps' binding names. */
  sharps?: string[];
  /** The sketch statement's post-edit line (an added import shifts it). */
  sketchLine?: number;
};

/**
 * Sketch Fillet tool (constraint-native): round `corners` with arcs of the
 * dimensioned radius. The statement transform moves each edge's corner end
 * to its tangent point, swaps the corner coincident for the arc recipe and
 * keeps every other constraint on the corner through a virtual sharp — the
 * rounded shape keeps its size and place.
 */
export function filletSketchCorners(options: {
  sketchLine: number;
  filePath?: string;
  corners: SketchFilletCornerParam[];
  radiusExpr: string;
  newVariables?: NewVariable[];
  /** The sketch's drifted literals, settled on their solved positions first. */
  settle?: SketchPositionEditParam[];
}): Promise<FilletSketchCornersResult> {
  return postSketchCut('api/sketch/fillet', options);
}

/** A statement the delete took along, by its line in the source BEFORE the edit. */
export type SweptStatementParam = { line: number; kind: string };

export type DeleteSketchEntitiesResult = {
  success: boolean;
  reason?: string;
  /** Constraint statements deleted because they named a deleted entity. */
  removed?: SweptStatementParam[];
  /** Statements deleted because they consumed a deleted entity (a derived op, text on a path). */
  dependents?: SweptStatementParam[];
};

/**
 * Sketcher Delete key: remove the entity statements at `lines` from the
 * sketch in one edit, with the constraints naming them and the statements
 * that consumed them; geometry that borrowed one of their points keeps its
 * place. The statement transform rewrites the source as what survives.
 */
export function deleteSketchEntities(options: {
  sketchLine: number;
  filePath?: string;
  lines: number[];
  /** The sketch's drifted literals, settled on their solved positions first. */
  settle?: SketchPositionEditParam[];
}): Promise<DeleteSketchEntitiesResult> {
  return postSketchCut('api/sketch/delete', options);
}

/** The Split/Trim round trip: the route's body, or a `reason` for a refusal or a failed request. */
async function postSketchCut<Result extends { success: boolean; reason?: string }>(
  path: string,
  options: object,
): Promise<Result> {
  try {
    const res = await engineFetch(path, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(options),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { success: false, reason: body?.reason ?? body?.error ?? `Request failed (${res.status})` } as Result;
    }
    return body ?? ({ success: false, reason: 'Empty server response' } as Result);
  } catch {
    return { success: false, reason: 'Could not reach the FluidCAD server' } as Result;
  }
}

/**
 * The profile an extrude consumes: a sketch addressed by its source
 * location, or a face picked on a solid — synthesized into a face selector
 * server-side and swept as it stands (`extrude(25, e.endFaces())`).
 */
export type ExtrudeProfileRef = ExtrudeSketchProfileRef | { mode: 'face'; entity: ApplyFeatureEntity } | CurvesProfileRef;

/**
 * The profile of a surface given as curves, where it is no one sketch:
 * curve objects and sketches whole, each by its statement, and edges of
 * bodies — the picks of a curve operand row ({@link OperandInputRef}), as
 * many as the row holds — and single entities of a sketch
 * ({@link ProfilePickRef}). The statement takes each whole object as an
 * argument of its own and the edges as the selectors the engine names them
 * by, and the engine reads the curves of them all as one profile. An edit
 * may name, among them, arguments of the statement kept as written. A
 * solid takes none: curves enclose nothing to fill.
 */
export type CurvesProfileRef = { mode: 'curves'; picks: (ProfilePickRef | { kind: 'verbatim'; sourceIndex: number })[] };

/**
 * One pick of a `curves` profile: a curve operand row's pick
 * ({@link OperandInputRef}) — a sketch or a curve whole, an edge of a body
 * — or one entity of a sketch on its own, by its sketch's call site and its
 * own statement's. The server exports the entity through the sketch
 * callback's return value and names it there (`s.geometries.l1`).
 */
export type ProfilePickRef = OperandInputRef;

/** A sketch profile, addressed by its source location. */
export type ExtrudeSketchProfileRef = {
  /** `active` consumes the sketch implicitly; `bound` binds it to a variable. */
  mode: 'active' | 'bound';
  filePath: string;
  line: number;
  column: number;
};

/** The extrude options the dialog edits, shared by create and edit applies. */
export type ExtrudeOptionValues = {
  op: 'add' | 'remove' | 'new';
  /** Extrusion distance; null is a through-all remove. */
  distance: ValueExpr | null;
  /** Second (opposite-direction) distance — `extrude(d1, d2)`; excludes symmetric. */
  distance2: ValueExpr | null;
  /** `.symmetric()` — the distance splits equally across the sketch plane. */
  symmetric: boolean;
  /** `.draft(angle)` taper in degrees, or null for a straight extrude. */
  draft: ValueExpr | null;
  /**
   * `.endOffset(value)` — pulls the swept end back by that much (negative
   * pushes it past), the target face of an up-to-face extrude included. Null
   * writes no chain.
   */
  endOffset: ValueExpr | null;
  /** False writes `.drill(false)` — inner closed regions extrude as solid; an expression writes `.drill(<expr>)`. */
  drill: boolean | FeatureExprValue;
  /** `.thin()` offsets, or null for a plain extrude. */
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
} & SurfaceRequestFlag;

/**
 * The face an up-to-face extrude ends on when it is not a picked one: the
 * nearest or the farthest face the extrusion runs into, written as that
 * literal and resolved by the kernel.
 */
export type ExtrudeFaceTarget = 'first-face' | 'last-face';

export type ExtrudeApplyOptions = ExtrudeOptionValues & {
  profile: ExtrudeProfileRef;
  /** Up-to-face target replacing the distance(s): a picked face, or first/last. */
  toFace?: ApplyFeatureEntity | ExtrudeFaceTarget;
  /** The solid statements the `.scope(…)` chain names; empty writes no chain. */
  scope?: SketchSourceRef[];
  /** The picked profile regions — declared in the sketch and named in `.region(…)`; empty writes no chain. */
  regions?: RegionPick[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) an extrude/cut
 * statement consuming a sketch profile or a picked face. Same endpoint and
 * response shape as {@link applyFeature}; the picks involved — a face
 * profile, a picked up-to-face target — are synthesized into face selectors
 * server-side.
 */
export async function applyExtrude(options: ExtrudeApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'extrude',
    op: options.op,
    distance: options.distance,
    distance2: options.distance2,
    symmetric: options.symmetric,
    draft: options.draft,
    endOffset: options.endOffset,
    drill: options.drill,
    thin: options.thin,
    surface: options.surface,
    newVariables: options.newVariables,
    profile: options.profile,
    toFace: options.toFace,
    scope: options.scope,
    regions: options.regions,
    preview: options.preview,
  }, options.signal);
}

/** A sketch input addressed by its rendered source location. */
export type SketchSourceRef = { filePath: string; line: number; column: number };

/** The rib options the dialog edits, shared by create and edit applies. */
export type RibOptionValues = {
  op: 'add' | 'remove' | 'new';
  /** Wall thickness; the sign picks the side of the sketch plane. */
  thickness: ValueExpr;
  /** `.parallel()` — extrude in-plane, perpendicular to the spine. */
  parallel: boolean;
  /** `.extend()` — push the spine endpoints out into the surrounding walls. */
  extend: boolean;
  /** `.draft(angle)` taper in degrees, or null for straight walls. */
  draft: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
};

export type RibApplyOptions = RibOptionValues & {
  spine: ExtrudeSketchProfileRef;
  /** The solid statements the rib's `.scope(…)` names; empty writes no chain. */
  scope: SketchSourceRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a rib statement
 * consuming a sketch spine. Same endpoint and response shape as
 * {@link applyFeature}; no picks are involved — the scope targets are
 * whole-solid statements addressed by call site.
 */
export async function applyRib(options: RibApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'rib',
    op: options.op,
    thickness: options.thickness,
    parallel: options.parallel,
    extend: options.extend,
    draft: options.draft,
    newVariables: options.newVariables,
    spine: options.spine,
    scope: options.scope,
    preview: options.preview,
  }, options.signal);
}
