// Feature statement editing (timeline double-click → edit dialog), with the
// selection expansions its dialogs read.

import { engineFetch } from '../engine-transport/engine-transport';
import type { NewVariable, ValueExpr } from './wire';
import type { Material } from './common-types';
import { getJson, JSON_HEADERS, postJson } from './internal/http';
import { hemOptionFields } from './internal/hem-fields';
import { postApplyFeature } from './internal/apply-feature-request';
import type { TextOptionValues } from './text';
import type {
  BridgeContinuity,
  CutoutExtent,
  CutoutThrough,
  DeleteFaceMode,
  FaceRef,
  FillContinuity,
  FillOpKind,
  PlaneRotationAxes,
  ProjectionKeep,
  ProjectionMode,
  RegionPick,
  SurfaceRequestFlag,
} from './ghost';
import type {
  ApplyFeatureChain,
  ApplyFeatureEntity,
  ApplyFeatureResponse,
  ConnectorOffsetSpec,
  ConnectorRotateAxis,
  CurvesProfileRef,
  ExtrudeFaceTarget,
  ExtrudeOptionValues,
  ProjectionOp,
  RibOptionValues,
  ShellJoinType,
  SketchSourceRef,
} from './apply-feature';
import type {
  BendAlign,
  BendKeep,
  BendOptionValues,
  ContourFlangeOptionValues,
  ContourSide,
  CutoutOptionValues,
  FlangeEdgeRef,
  FlangeMeasure,
  FlangeOptionValues,
  FlangePosition,
  HemOptionValues,
  HemPosition,
  HemType,
  JogKeep,
  JogMeasure,
  JogOptionValues,
  LoftedFlangeOptionValues,
  LoftSide,
  RipPoint,
  TabOptionValues,
  TabSide,
} from './sheet-metal';
import type {
  BooleanKind,
  CopyAxisRef,
  DirectionRef,
  EndInputRef,
  GuideEditRef,
  HelixOptionValues,
  HelixSourceRef,
  HoleFastenerSpec,
  HoleFastenRef,
  HoleSizeSpec,
  HoleStyleSpec,
  LoftConditionRef,
  LoftConnectionRef,
  LoftProfileRef,
  OperandEditRef,
  OperandInputRef,
  PlaneBaseRef,
  RepeatPlaneRef,
  RevolveAxisRef,
  RevolveOptionValues,
  SplitCutKind,
  SplitKeepSide,
  SplitMode,
  SplitPlaneRef,
  SweepOptionValues,
  SweepPathRef,
  Translation,
  WrapOptionValues,
} from './feature-create';
import type { FeatureExprValue, FeatureListValue, FeatureRefValue } from './custom-features';

/** The statement a double-clicked timeline row edits, by source location. */
export type FeatureEditTarget = SketchSourceRef;

/**
 * The edited statement as a selection boundary: its timeline row plus its
 * call site. Selection queries carrying one resolve against the scene
 * objects strictly before it — the world that statement's arguments see at
 * build time. The server validates the row still holds that call site and
 * refuses stale ones.
 */
export type SelectionBoundaryRef = {
  index: number;
  type: string;
  line: number;
  column: number;
};

/**
 * One source slot of the edited statement, resolved for dialog seeding: a
 * sketch input by call site, a selection input as pick entities on the
 * pre-statement solids, or `opaque` — real but not representable as picks
 * (inline sketches, clones, loop call sites, to-face targets), so the dialog
 * keeps that slot's verbatim text.
 */
export type SourceSlotRef =
  | { kind: 'sketch'; filePath: string; line: number; column: number }
  | { kind: 'entities'; entities: ApplyFeatureEntity[] }
  /** An axis that is a connector, by its site: its `connector()` statement, and a copy's slot. */
  | { kind: 'connector'; filePath: string; line: number; column: number; slot?: number }
  | { kind: 'opaque' };

/**
 * One end of an edited bridge, resolved for dialog seeding: the start or
 * the end of an edge — of a pre-statement solid or surface, or of a curve
 * or a sketch — as a viewport entity with the end in the edge's own sense;
 * where a curve object starts or ends (`c.start()`, `c.end()`), by the
 * curve's call site; or `opaque` — a point (a sketch point, a corner the
 * statement names as an edge's end the scene no longer shows), so the
 * dialog keeps the end's verbatim text (the parsed `fromText` / `toText`).
 */
export type EndSourceSlotRef =
  | { kind: 'edge-end'; entity: ApplyFeatureEntity; end: 'start' | 'end' }
  | { kind: 'curve-end'; filePath: string; line: number; column: number; end: 'start' | 'end' }
  | { kind: 'opaque' };

export type FeatureSourcesResult =
  /** `profiles`: of a surface, every profile the statement gives, in the order written; `profile` is the first. */
  | { ok: true; feature: 'extrude' | 'cut'; profile: SourceSlotRef; profiles?: SourceSlotRef[]; toFace?: SourceSlotRef }
  /**
   * A rib: its spine sketch, plus the solid statements its `.scope(…)` names
   * — empty when the rib fuses with the whole scene.
   */
  | { ok: true; feature: 'rib'; spine: SourceSlotRef; scope: SourceSlotRef[] }
  /** A tab: its profile sketch, plus the solid statements its `.scope(…)` names. */
  | { ok: true; feature: 'tab'; profile: SourceSlotRef; scope: SourceSlotRef[] }
  /**
   * A flange: the edges it grows from — or the narrow faces picked for
   * them —, every edge of its argument, as viewport entities on the
   * pre-statement solid, and the target of its
   * `.upTo(…)` when the scene holds it: a `plane()` by its call site, a face
   * as an entity, else `opaque`.
   */
  | { ok: true; feature: 'flange'; edge: SourceSlotRef; target?: SourceSlotRef }
  /** A contour flange: its profile sketch, and along edges the edges it runs along as viewport entities on the pre-statement solid. */
  | { ok: true; feature: 'contour-flange'; profile: SourceSlotRef; edges?: SourceSlotRef }
  /** A lofted flange: its two profile sketches, in the statement's order. */
  | { ok: true; feature: 'lofted-flange'; profile: SourceSlotRef; second: SourceSlotRef }
  /** A hem: the edges it folds, as a flange's, as viewport entities on the pre-statement solid. */
  | { ok: true; feature: 'hem'; edges: SourceSlotRef }
  /** A cut-out: its profile sketch, and the solid statements its `.scope(…)` names. */
  | { ok: true; feature: 'cutout'; profile: SourceSlotRef; scope: SourceSlotRef[] }
  /**
   * An unbend: the bends it laid flat — one face per bend as viewport
   * entities on the pre-statement solid —, `all` when it wrote none (every
   * bend), and the face its `.fixed(…)` names, or null.
   */
  | { ok: true; feature: 'unbend'; bends: SourceSlotRef; all: boolean; fixed: SourceSlotRef | null }
  /** A rebend: the unbend it folds back, by call site; null when there was none. */
  | { ok: true; feature: 'rebend'; unbend: SourceSlotRef | null }
  /**
   * A bend: one slot per line operand, in argument order — a sketch line by
   * its own statement, a curve by its statement, edges as viewport entities
   * on the pre-statement solid.
   */
  | { ok: true; feature: 'bend'; lines: SourceSlotRef[] }
  /** A jog: its line, one slot in a list as a bend's lines are — a sketch line by its own statement, a curve by its statement, an edge as viewport entities on the pre-statement solid. */
  | { ok: true; feature: 'jog'; line: SourceSlotRef[] }
  /**
   * A hole: its placements in argument order — a connector by its statement,
   * anything else opaque — plus the solid statements its `.scope(…)` names.
   */
  | { ok: true; feature: 'hole'; placements: SourceSlotRef[]; scope: SourceSlotRef[] }
  | { ok: true; feature: 'sweep'; profile: SourceSlotRef; profiles?: SourceSlotRef[]; path: SourceSlotRef }
  | { ok: true; feature: 'wrap'; sketch: SourceSlotRef; face: SourceSlotRef }
  | { ok: true; feature: 'loft'; profiles: SourceSlotRef[]; guides: SourceSlotRef[]; connections: [number, number, number][][] }
  | { ok: true; feature: 'revolve'; profile: SourceSlotRef; profiles?: SourceSlotRef[]; axis: SourceSlotRef }
  | { ok: true; feature: 'helix'; source: SourceSlotRef }
  /**
   * An intersection curve: one slot per operand of each argument, in its
   * order — a face selection as entities on the pre-statement solids and
   * surfaces, a solid, a surface or a `plane()` by its statement's call site.
   */
  | { ok: true; feature: 'intersection-curve'; first: SourceSlotRef[]; second: SourceSlotRef[] }
  /**
   * A projected curve: one slot per operand of each argument, in its order —
   * a sketch or a curve by its statement's call site, an edge selection as
   * entities on the pre-statement solids and surfaces; the target as an
   * intersection curve's row — and the direction `.direction()` holds, null
   * when it is left out: an `axis()` or a `plane()` by call site, a
   * connector, a picked edge or face as entities, and a world axis or origin
   * plane literal `opaque` (read it off the parsed `directionText`).
   */
  | { ok: true; feature: 'projected-curve'; source: SourceSlotRef[]; target: SourceSlotRef[]; direction: SourceSlotRef | null }
  /**
   * An offset curve: one slot per operand of its edges argument and of its
   * `{ on }`, in its order — the edges as a projected curve's source, the
   * faces as its target. The distance is read off the parsed statement.
   */
  | { ok: true; feature: 'offset-curve'; edges: SourceSlotRef[]; on: SourceSlotRef[] }
  /**
   * A bridge: each end ({@link EndSourceSlotRef}). The continuities and the
   * magnitudes are read off the parsed statement.
   */
  | { ok: true; feature: 'bridge'; from: EndSourceSlotRef; to: EndSourceSlotRef }
  /**
   * A composite curve: one slot per piece, in the order written — the order
   * the curve is walked in, and the order of the parsed `partsTexts`. A
   * sketch or a curve by the statement that built it, an edge selection as
   * entities on the pre-statement solids and surfaces.
   */
  | { ok: true; feature: 'curve'; parts: SourceSlotRef[] }
  /**
   * A thicken: one slot per operand of its surfaces argument, in the order
   * written — a surface by the statement that built it, a face selection as
   * entities on the pre-statement solids and surfaces — and one per
   * `.scope(…)` argument. The thickness, the operation and `.symmetric()`
   * are read off the parsed statement.
   */
  | { ok: true; feature: 'thicken'; surfaces: SourceSlotRef[]; scope: SourceSlotRef[] }
  /**
   * An offset surface: one slot per face operand, in the order written — a
   * surface by the statement that built it, a face selection as entities on
   * the pre-statement solids and surfaces — the order of the parsed
   * `facesTexts`. A statement of no faces (the `select(…)` before it) has
   * one slot, the selection, and empty parsed lists. The distance is read
   * off the parsed statement.
   */
  | { ok: true; feature: 'offset-surface'; faces: SourceSlotRef[] }
  /**
   * A fill: one slot per piece of its boundary, per `.adjacent(…)` operand
   * and per `.guides(…)` operand, each in the order written — the order of
   * the parsed `boundaryTexts`, `adjacentTexts` and `guidesTexts`: a sketch,
   * a curve or a surface by the statement that built it, an edge or a face
   * selection as entities on the pre-statement bodies, a guide point
   * `opaque` (kept as written). The continuity is read off the parsed
   * statement.
   */
  | { ok: true; feature: 'fill'; boundary: SourceSlotRef[]; adjacent: SourceSlotRef[]; guides: SourceSlotRef[] }
  /**
   * A delete face: one slot per face operand, in the order written — a face
   * selection as entities on the pre-statement solids and surfaces, a
   * statement by the call that built it — the order of the parsed
   * `facesTexts`. A statement of no faces (the `select(…)` before it) has
   * one slot, the selection, and empty parsed lists: the row shows
   * "Last selection". The mode is read off the parsed statement.
   */
  | { ok: true; feature: 'delete-face'; faces: SourceSlotRef[] }
  | { ok: true; feature: 'shell' | 'fillet' | 'chamfer'; selection: SourceSlotRef }
  /**
   * A colour: the faces it paints, as entities on the pre-statement solids
   * (`opaque` when it paints whole objects or nothing pickable), plus the
   * objects it paints whole, by call site.
   */
  | { ok: true; feature: 'color'; selection: SourceSlotRef; targets: SourceSlotRef[] }
  | {
    ok: true;
    feature: 'projection' | 'intersect';
    selection: SourceSlotRef;
    /**
     * Whole sketch statements the projection references (`project(s1)`), by
     * call site, in argument order; `selection` covers the other sources.
     * Absent on a project kernel predating sketch sources.
     */
    sketches?: SourceSlotRef[];
  }
  /**
   * A repeat: the features it replays, by call site, plus what it replays them
   * along — an axis per linear direction (one for circular and rotate), or the
   * mirror plane. A world-axis or origin-plane literal is `opaque`: it names no
   * statement, and the dialog reads it straight off the argument text.
   */
  | { ok: true; feature: 'repeat'; targets: SourceSlotRef[]; axes: SourceSlotRef[]; plane?: SourceSlotRef }
  /**
   * A copy: the solids it clones, by call site, plus the axis each direction
   * walks (one for circular). A world-axis literal is `opaque` as it is for a
   * repeat, and an implicit copy — one naming no targets at all — reports an
   * empty target list. A copy along a repeat walks no axis: it reports the
   * repeat it follows as its `pattern`.
   */
  | { ok: true; feature: 'copy'; targets: SourceSlotRef[]; axes: SourceSlotRef[]; pattern?: SourceSlotRef }
  /**
   * A standalone mirror: the solids it reflects, by call site, plus the plane
   * it reflects them across. An origin-plane literal is `opaque` as it is for
   * a repeat, and an implicit mirror — one naming no targets at all — reports
   * an empty target list.
   */
  | { ok: true; feature: 'mirror'; targets: SourceSlotRef[]; plane: SourceSlotRef }
  /**
   * A split: what it does (`mode`, the dialog's tab) — `solid`, its targets
   * the solids it cuts by call site (empty for an implicit split of every
   * solid in scope); `face`, its targets the faces it divides as a surface
   * row's picks resolve (a surface by the statement that built it, a face
   * selection as viewport entities on the pre-statement solids and
   * surfaces) — plus the cut, in `plane` whatever it is: a plane the way a
   * mirror's resolves, the sketched edge seeding it by the edge's call
   * site, a surface or a curve by the statement that built it, a face or an
   * edge selection as viewport entities; what the cut was built as
   * (`cutKind`): a `plane` or a sketched edge's `sheet` is the dialog's
   * plane slot, sent back as `plane`; a `surface` or a `curve` its operand
   * picks, sent back as `cut`; and the side kept (`keep`), whichever form
   * wrote it (`.keep()` or the deprecated `{ keep }` object).
   */
  | { ok: true; feature: 'split'; mode: SplitMode; targets: SourceSlotRef[]; plane: SourceSlotRef; cutKind: SplitCutKind; keep: SplitKeepSide }
  /**
   * A standalone rotate: the solids it turns, by call site, plus the axis it
   * turns them around. A world-axis literal is `opaque` as it is for a
   * repeat, and an implicit rotate — one naming no targets at all — reports
   * an empty target list.
   */
  | { ok: true; feature: 'rotate'; targets: SourceSlotRef[]; axis: SourceSlotRef }
  /**
   * A standalone translate: the solids it moves, by call site — its distances
   * are the dialog's own, read off the statement — and an implicit translate,
   * one naming no targets at all, reports an empty target list.
   */
  | { ok: true; feature: 'translate'; targets: SourceSlotRef[] }
  /**
   * A construction plane, by its bases in argument order — one for the offset
   * and edge forms, two for a mid plane. An origin-plane literal is `opaque`:
   * it names no statement and holds no pick, and the dialog reads it straight
   * off the argument text.
   */
  | { ok: true; feature: 'plane'; bases: SourceSlotRef[] }
  /**
   * A custom feature, by its catalog id: each picked value's source, keyed by
   * its name — one slot for a single value, one per element (in order) for a
   * list. Typed-in values and picks the statement leaves out have none.
   */
  | { ok: true; feature: 'custom'; id: string; slots: Record<string, SourceSlotRef | SourceSlotRef[]> }
  | { ok: false; reason: string };

/** Current sources of the statement at `before`, for edit-dialog seeding. */
export async function fetchFeatureSources(before: SelectionBoundaryRef): Promise<FeatureSourcesResult> {
  try {
    const res = await engineFetch('api/feature/sources', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ before }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.ok !== true) {
      return { ok: false, reason: body?.error ?? `Request failed (${res.status})` };
    }
    return body;
  } catch {
    return { ok: false, reason: 'Could not reach the FluidCAD server' };
  }
}

export type FeatureOpKind = 'add' | 'remove' | 'new';

/**
 * One base argument of a parsed plane statement. `kind` is what the base
 * READS AS: 'plane' for a plane-like (an origin-plane literal, a plane
 * variable, a nested `plane(…)`), 'edge' for an edge source (an edge
 * selector or a helix variable), 'face' for anything else — it decides which
 * dialog types can keep the base.
 */
export type ParsedPlaneBase = {
  /** Argument text, verbatim. */
  text: string;
  kind: 'plane' | 'face' | 'edge';
  /** The origin plane when the text is a standard plane literal. */
  standard: 'xy' | 'xz' | 'yz' | null;
  /**
   * Source location of the statement a plain-identifier base references, or
   * null when the expression doesn't resolve to one — seeds the base as its
   * plane/helix row.
   */
  ref: { line: number; column: number } | null;
};

/**
 * A statement's parsed `.scope(…)` chain (mirror of the server's
 * `ParsedScopeChain`), shared by every feature that writes one — rib,
 * extrude, sweep, loft and revolve.
 */
export type ParsedScopeChain = {
  /** `.scope(…)` argument texts, verbatim; empty when the chain is absent. */
  scopeTexts: string[];
  /**
   * Source location of the statement each scope argument references, or
   * null when it names none. Same length as `scopeTexts`; seeds the scope
   * chips as their solid rows.
   */
  scopeRefs: ({ line: number; column: number } | null)[];
};

/**
 * An existing statement's dialog-editable reading (mirror of the server's
 * `ParsedFeatureStatement`). Expressions the dialogs don't edit (profiles,
 * paths, selector args) arrive as verbatim source text.
 */
/** The `.region(…)` chain of a parsed swept statement — the declared region names. */
export type ParsedRegionChain = {
  /** Empty when the chain is absent or bare. */
  regions: string[];
};

export type ParsedFeatureStatement =
  | (ParsedScopeChain & ParsedRegionChain & {
      feature: 'extrude';
      op: FeatureOpKind;
      distance: ValueExpr | null;
      distance2: ValueExpr | null;
      symmetric: boolean;
      draft: ValueExpr | null;
      /** `.endOffset(value)` pull-back, or null when the chain is absent. */
      endOffset: ValueExpr | null;
      /** `.drill(flag)`: the flag, or the expression computing it; true when the chain is absent or bare. */
      drill: boolean | FeatureExprValue;
      thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
      /**
       * `.surface()`: the statement makes a surface. Present, and true, only
       * on a surface — a solid's reading carries no such field.
       */
      surface?: true;
      /**
       * The profile argument as written — a sketch's or a curve's variable,
       * a selection of faces (a solid) or of edges (a surface) — or null for
       * the last sketch, taken implicitly. Of a surface given several
       * profiles, all of them as the statement writes them.
       */
      profileText: string | null;
      /** Of a surface given several profiles, the arguments one by one, in the order written; absent for one profile or none. */
      profileTexts?: string[];
      /** Up-to-face target argument text, or null for a distance extrude. */
      toFaceText: string | null;
      /**
       * The target's kind — a picked face's selector, or the first/last-face
       * literal; null for a distance extrude.
       */
      toFaceKind: 'selector' | ExtrudeFaceTarget | null;
    })
  | (ParsedScopeChain & {
      feature: 'rib';
      op: FeatureOpKind;
      /** Wall thickness; the sign picks the side of the sketch plane. */
      thickness: ValueExpr;
      parallel: boolean;
      extend: boolean;
      draft: ValueExpr | null;
      /** Trailing spine argument text (`s`), or null for implicit consumption. */
      spineText: string | null;
    })
  | (ParsedScopeChain & {
      feature: 'hole';
      size: HoleSizeSpec;
      fastener: HoleFastenerSpec | null;
      style: HoleStyleSpec | null;
      depth: ValueExpr | null;
      tipAngle: ValueExpr | null;
      /** Placement argument texts, verbatim, in argument order. */
      placementTexts: string[];
      /**
       * The `connector()` statement each placement argument names — plus
       * `slot` for one of its copies (`bolt.instance(2)`) — or null when it
       * is neither a bare connector variable nor a copy read off one. Same
       * length as `placementTexts`.
       */
      placementRefs: ({ line: number; column: number; slot?: number } | null)[];
      /**
       * The `.fasten(…)` chain: the pitch (null is coarse), the blind depth
       * (null is through all) and its tip angle (null is a flat bottom); null
       * without the chain. Absent on older servers.
       */
      fasten?: HoleFastenRef | null;
    })
  | (ParsedScopeChain & ParsedRegionChain & {
      feature: 'sweep';
      op: FeatureOpKind;
      thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
      /** `.extend('start', …)` lead-in, or null when the chain is absent. */
      extendStart: ValueExpr | null;
      /** `.extend('end', …)` run-out, or null when the chain is absent. */
      extendEnd: ValueExpr | null;
      /**
       * `.surface()`: the statement makes a surface. Present, and true, only
       * on a surface — a solid's reading carries no such field.
       */
      surface?: true;
      pathText: string;
      /**
       * The profile argument as written — a sketch's or a curve's variable,
       * a sketch's entity (`s.geometries.l1`) or a selection of edges (a
       * surface) — or null for the last sketch, taken implicitly. Of a
       * surface given several profiles, all of them as the statement writes
       * them.
       */
      profileText: string | null;
      /** Of a surface given several profiles, the arguments one by one, in the order written; absent for one profile or none. */
      profileTexts?: string[];
    })
  | (ParsedRegionChain & {
      feature: 'wrap';
      op: FeatureOpKind;
      /** Pad thickness along the surface normal (always positive). */
      thickness: ValueExpr;
      /** Sketch argument text, verbatim (`s`). */
      sketchText: string;
      /** Target face argument text, verbatim (`e.sideFaces(0)`). */
      faceText: string;
    })
  | (ParsedScopeChain & ParsedRegionChain & {
      feature: 'revolve';
      op: FeatureOpKind;
      /** Sweep angle in degrees; null = omitted (the 360° API default). */
      angle: ValueExpr | null;
      /** `.symmetric()` chained on the statement. */
      symmetric: boolean;
      thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
      /**
       * `.surface()`: the statement makes a surface. Present, and true, only
       * on a surface — a solid's reading carries no such field.
       */
      surface?: true;
      /** Axis argument text, verbatim (`'z'`, `a`, `axis(e.edges(3))`). */
      axisText: string;
      /**
       * The profile argument as written — a sketch's or a curve's variable,
       * or a selection of edges (a surface) — or null for the last sketch,
       * taken implicitly. Of a surface given several profiles, all of them
       * as the statement writes them.
       */
      profileText: string | null;
      /** Of a surface given several profiles, the arguments one by one, in the order written; absent for one profile or none. */
      profileTexts?: string[];
    })
  | {
      feature: 'helix';
      /** Source argument text, verbatim (`'z'`, `a`, `axis(e.edges(3))`, `e.sideFaces(0)`). */
      sourceText: string;
      /** The tab the dialog opens on — a face selector reads 'face', all else 'axis'. */
      sourceMode: 'axis' | 'face';
      radius: ValueExpr | null;
      endRadius: ValueExpr | null;
      pitch: ValueExpr | null;
      turns: ValueExpr | null;
      height: ValueExpr | null;
      startOffset: ValueExpr | null;
      endOffset: ValueExpr | null;
    }
  | {
      feature: 'intersection-curve';
      /** The first argument's operands, verbatim: a list's elements, or the bare expression. */
      firstTexts: string[];
      /** The statement each first operand names, by call site, or null (same length). */
      firstRefs: ({ line: number; column: number } | null)[];
      /** The second argument's operands, verbatim. */
      secondTexts: string[];
      /** The statement each second operand names, or null (same length). */
      secondRefs: ({ line: number; column: number } | null)[];
      /** The first argument as written — what a kept row writes back. */
      firstArg: string;
      /** The second argument as written. */
      secondArg: string;
    }
  | {
      feature: 'projected-curve';
      /** The source argument's operands, verbatim: a list's elements, or the bare expression. */
      sourceTexts: string[];
      /** The statement each source operand names, by call site, or null (same length). */
      sourceRefs: ({ line: number; column: number } | null)[];
      /** The target argument's operands, verbatim. */
      targetTexts: string[];
      /** The statement each target operand names, or null (same length). */
      targetRefs: ({ line: number; column: number } | null)[];
      /** The source argument as written — what a kept row writes back. */
      sourceArg: string;
      /** The target argument as written. */
      targetArg: string;
      /** `.mode(…)`: 'direction' when the chain is absent. */
      mode: ProjectionMode;
      /** The `.direction(…)` argument, verbatim, or null when the chain is absent. */
      directionText: string | null;
      /** `.keep(…)`: 'nearest' when the chain is absent. */
      keep: ProjectionKeep;
    }
  | {
      feature: 'offset-curve';
      /** The distance — a number, or the expression computing it; its sign picks the side. */
      distance: ValueExpr;
      /** The distance argument as written. */
      distanceArg: string;
      /** The edges argument's operands, verbatim: a list's elements, or the bare expression. */
      edgesTexts: string[];
      /** The statement each edges operand names, by call site, or null (same length). */
      edgesRefs: ({ line: number; column: number } | null)[];
      /** The `on` option's operands, verbatim; a shorthand `{ on }` reads as its variable. */
      onTexts: string[];
      /** The statement each `on` operand names, or null (same length). */
      onRefs: ({ line: number; column: number } | null)[];
      /** The edges argument as written — what a kept row writes back. */
      edgesArg: string;
      /** The `on` option's value as written (`on` for the shorthand). */
      onArg: string;
    }
  | {
      /** The composite curve, `curve(...parts)`. */
      feature: 'curve';
      /** The pieces, verbatim, one per argument, in the order written: the order the curve is walked in. */
      partsTexts: string[];
      /** The statement each piece names, by call site, or null (same length). */
      partsRefs: ({ line: number; column: number } | null)[];
      /** The argument list as written, from the first piece to the last — what an edit that keeps the pieces writes back. */
      partsArg: string;
    }
  | (ParsedScopeChain & {
      /** The thicken, `thicken(thickness, surfaces)`. */
      feature: 'thicken';
      /** The operation its chains name; an add when neither `.remove()` nor `.new()` (`.add()` reads as it). */
      op: FeatureOpKind;
      /** The thickness — a number, or the expression computing it; its sign picks the side (positive along the faces' normals). */
      thickness: ValueExpr;
      /** The thickness argument as written. */
      thicknessArg: string;
      /** `.symmetric()` chained on the statement: half the thickness to each side. */
      symmetric: boolean;
      /** The surfaces argument's operands, verbatim: a list's elements, or the bare expression. */
      surfacesTexts: string[];
      /** The statement each surfaces operand names, by call site, or null (same length). */
      surfacesRefs: ({ line: number; column: number } | null)[];
      /** The surfaces argument as written — what a kept row writes back. */
      surfacesArg: string;
    })
  | {
      /** The offset surface, `offset(distance, ...faces)` outside a sketch. */
      feature: 'offset-surface';
      /** The distance — a number, or the expression computing it; its sign picks the side (positive along the faces' normals), zero a copy. */
      distance: ValueExpr;
      /** The distance argument as written. */
      distanceArg: string;
      /**
       * The faces, verbatim: each argument after the distance, a list's
       * elements; none for a statement that offsets the `select(…)`
       * written before it.
       */
      facesTexts: string[];
      /** The statement each face operand names, by call site, or null (same length). */
      facesRefs: ({ line: number; column: number } | null)[];
      /** The arguments after the distance as written, empty for none — what a kept row writes back. */
      facesArg: string;
    }
  | {
      /** The delete face, `deleteFace(...faces)`. */
      feature: 'delete-face';
      /** What happens to the gap the faces leave: 'heal' when `.mode()` is absent. */
      mode: DeleteFaceMode;
      /**
       * The faces, verbatim: each argument, a list's elements; none for a
       * statement that deletes the `select(…)` written before it.
       */
      facesTexts: string[];
      /** The statement each face operand names, by call site, or null (same length). */
      facesRefs: ({ line: number; column: number } | null)[];
      /** The arguments as written, empty for none — what a kept row writes back. */
      facesArg: string;
    }
  | {
      /** The fill, `fill(...boundary)`. */
      feature: 'fill';
      /** How the fill meets the faces beside its boundary: 'g0' when `.continuity()` is absent. */
      continuity: FillContinuity;
      /** 'new' when it chains `.new()` (a surface of its own), else 'add' (joined to the surfaces whose rim it runs along). */
      op: FillOpKind;
      /** The boundary's pieces, verbatim: each argument, a list's elements. */
      boundaryTexts: string[];
      /** The statement each boundary piece names, by call site, or null (same length). */
      boundaryRefs: ({ line: number; column: number } | null)[];
      /** The arguments as written, from the first piece to the last — what a kept row writes back. */
      boundaryArg: string;
      /** The `.adjacent(…)` faces, verbatim: each argument, a list's elements; none when the chain is absent. */
      adjacentTexts: string[];
      /** The statement each adjacent operand names, by call site, or null (same length). */
      adjacentRefs: ({ line: number; column: number } | null)[];
      /** The `.adjacent(…)` arguments as written, empty when the chain is absent. */
      adjacentArg: string;
      /** The `.guides(…)` points and curves, verbatim, in the order written; none when the chain is absent. */
      guidesTexts: string[];
      /** The statement each guide names, by call site, or null (same length). */
      guidesRefs: ({ line: number; column: number } | null)[];
      /** The `.guides(…)` arguments as written, empty when the chain is absent. */
      guidesArg: string;
    }
  | ({ feature: 'sheet-metal-rules' } & SheetMetalRulesValues)
  | (ParsedScopeChain & ParsedRegionChain & {
      feature: 'tab';
      op: 'add' | 'new';
      side: TabSide;
      /** The profile argument as written, or null for the last sketch, taken implicitly. */
      profileText: string | null;
      /** The `.rules(…)` argument as written, or null when the tab follows the part's rules. */
      rulesText: string | null;
    })
  | {
      feature: 'flange';
      op: 'add' | 'new';
      /** The edge argument, verbatim: one edge's selector, a selection of several, or a list. */
      edgeText: string;
      /** The length as written; null for a flange that ends on its `.upTo(…)` target. */
      lengthText: string | null;
      /** The `.upTo(…)` argument, verbatim; null for a flange with a length. */
      upToText: string | null;
      /** The `.angle(…)` argument as written; null at the default 90. */
      angleText: string | null;
      flip: boolean;
      position: FlangePosition;
      from: FlangeMeasure;
      radiusText: string | null;
      kFactorText: string | null;
      placement:
        | { kind: 'full' }
        | { kind: 'centred'; widthText: string }
        | { kind: 'start' | 'end'; widthText: string; offsetText: string }
        | { kind: 'both'; startText: string; endText: string };
      /** The statement's own `.relief(…)`: its type and the sizes its object gives; null when it follows the rules. */
      relief: { type: BendRelief; depthText: string | null; widthText: string | null } | null;
      /** False for `.miter(false)`. */
      miter: boolean;
      /** The `.gap(…)` argument as written; null when the flange follows the rules. */
      gapText: string | null;
      /** The `.cornerRelief(…)` type; null when the flange follows the rules. */
      cornerRelief: CornerRelief | null;
      /** The `.rules(…)` argument as written, or null when the flange follows the part's rules. */
      rulesText: string | null;
    }
  | {
      feature: 'contour-flange';
      op: 'add' | 'new';
      /** The profile argument as written. */
      profileText: string;
      /** The edge argument, verbatim; null for one that starts a part. */
      edgeText: string | null;
      /** The distance chains as the one extent they make, each value as written; null along edges. */
      extent:
        | { kind: 'one'; distanceText: string }
        | { kind: 'two'; distanceText: string; distance2Text: string }
        | { kind: 'symmetric'; distanceText: string }
        | null;
      side: ContourSide;
      radiusText: string | null;
      kFactorText: string | null;
      placement:
        | { kind: 'full' }
        | { kind: 'centred'; widthText: string }
        | { kind: 'start' | 'end'; widthText: string; offsetText: string }
        | { kind: 'both'; startText: string; endText: string };
      miter: boolean;
      gapText: string | null;
      cornerRelief: CornerRelief | null;
      rulesText: string | null;
    }
  | {
      /** The lofted flange, `loftedFlange(a, b)`. */
      feature: 'lofted-flange';
      op: 'add' | 'new';
      /** The two profile arguments as written. */
      profileText: string;
      secondText: string;
      /** The arguments of `.facets(…)` and `.tolerance(…)` as written; null when the chain is absent. Never both. */
      facetsText: string | null;
      toleranceText: string | null;
      rolled: boolean;
      /** The argument of `.rip(…)` as written; null when the chain is absent. */
      ripText: string | null;
      /** The rip as the point it names when written as three plain numbers; null otherwise. */
      rip: RipPoint | null;
      side: LoftSide;
      kFactorText: string | null;
      rulesText: string | null;
    }
  | {
      /** The hem, `hem(length, edges)` or `hem(edges)` for a roll. */
      feature: 'hem';
      /** The edge argument, verbatim: one edge's selector, a selection of several, or a list. */
      edgeText: string;
      /** The length as written; null for a roll, which takes none. */
      lengthText: string | null;
      /** 'closed' when `.type()` is absent. */
      type: HemType;
      gapText: string | null;
      radiusText: string | null;
      /** The `.angle(…)` argument as written; null when absent (270). */
      angleText: string | null;
      flip: boolean;
      /** 'inside' when `.position()` is absent. */
      position: HemPosition;
      kFactorText: string | null;
      placement:
        | { kind: 'full' }
        | { kind: 'centred'; widthText: string }
        | { kind: 'start' | 'end'; widthText: string; offsetText: string }
        | { kind: 'both'; startText: string; endText: string };
      /** The statement's own `.relief(…)`; null when it follows the rules. */
      relief: { type: BendRelief; depthText: string | null; widthText: string | null } | null;
      /** False for `.miter(false)`. */
      miter: boolean;
      /** The `.rules(…)` argument as written, or null when the hem follows the part's rules. */
      rulesText: string | null;
    }
  | (ParsedScopeChain & {
      /** The cut-out, `cutout(s)` or `cutout()` for the last sketch. */
      feature: 'cutout';
      /** The profile argument as written, or null for the last sketch, taken implicitly. */
      profileText: string | null;
      /** 'union' when `.extent()` is absent. */
      extent: CutoutExtent;
      /** 'all' when `.through()` is absent. */
      through: CutoutThrough;
    })
  | {
      /** The unbend, `unbend()` or `unbend(<bends>)`. */
      feature: 'unbend';
      /** The bends argument as written, or null for every bend. */
      bendsText: string | null;
      /** The `.fixed(…)` face as written, or null without the chain. */
      fixedText: string | null;
      /** The `.rules(…)` argument as written, or null when the unbend follows the part's rules. */
      rulesText: string | null;
    }
  | {
      /** The rebend, `rebend(ub)` or `rebend()` for the nearest open unbend. */
      feature: 'rebend';
      /** The unbend argument as written, or null. */
      unbendText: string | null;
    }
  | {
      /** The bend, `bend(line)` or `bend([l1, l2])`. */
      feature: 'bend';
      /** The lines, verbatim: the one argument, or a list's elements. */
      linesTexts: string[];
      /** The statement each line operand names, by call site, or null (same length). */
      linesRefs: ({ line: number; column: number } | null)[];
      /** The argument as written — what a kept row writes back. */
      linesArg: string;
      /** The `.angle()` argument as written; null when absent (90). */
      angleText: string | null;
      flip: boolean;
      /** The side that stays: 'larger' when `.keep()` is absent. */
      keep: BendKeep;
      /** Where the bend sits on the line: 'center' when `.align()` is absent. */
      align: BendAlign;
      radiusText: string | null;
      kFactorText: string | null;
      /** The `.rules(…)` argument as written, or null when the bend follows the part's rules. */
      rulesText: string | null;
    }
  | {
      /** The jog, `jog(line, offset)`. */
      feature: 'jog';
      /** The line, verbatim: the first argument, one operand. */
      lineTexts: string[];
      /** The statement the line names, by call site, or null (same length). */
      lineRefs: ({ line: number; column: number } | null)[];
      /** The argument as written — what a kept row writes back. */
      lineArg: string;
      /** The offset — a number, or the expression computing it — and as written. */
      offset: ValueExpr;
      offsetArg: string;
      /** What the offset is measured between: 'inside' when `.measure()` is absent. */
      measure: JogMeasure;
      /** The `.angle()` argument as written; null when absent (90). */
      angleText: string | null;
      flip: boolean;
      /** The side that stays: 'larger' when `.keep()` is absent. */
      keep: JogKeep;
      /** `.fixedLength()`; false preserves material. */
      fixedLength: boolean;
      radiusText: string | null;
      kFactorText: string | null;
      /** The `.rules(…)` argument as written, or null when the jog follows the part's rules. */
      rulesText: string | null;
    }
  | {
      feature: 'bridge';
      /** The from end, verbatim: an edge's or a curve's `.start()` / `.end()`, or a point. */
      fromText: string;
      /** The to end, verbatim. */
      toText: string;
      /** The statement a bare-variable from end names, by call site, or null. */
      fromRef: { line: number; column: number } | null;
      /** The statement a bare-variable to end names, by call site, or null. */
      toRef: { line: number; column: number } | null;
      /** How the bridge meets its start: 'g1' when `.continuity()` is absent; one value there sets both ends. */
      startContinuity: BridgeContinuity;
      /** How the bridge meets its end. */
      endContinuity: BridgeContinuity;
      /** `.startMagnitude(…)` — a number, or the expression computing it; 1 when the chain is absent. */
      startMagnitude: ValueExpr;
      /** `.endMagnitude(…)`; 1 when the chain is absent. */
      endMagnitude: ValueExpr;
      /** The `.startMagnitude(…)` argument as written, or null when absent. */
      startMagnitudeArg: string | null;
      /** The `.endMagnitude(…)` argument as written, or null when absent. */
      endMagnitudeArg: string | null;
    }
  | (ParsedScopeChain & {
      feature: 'loft';
      op: FeatureOpKind;
      /** `.surface()` ends the statement; absent on a solid. */
      surface?: boolean;
      thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
      profileTexts: string[];
      guideTexts: string[];
      connectionTexts: string[][];
      connectionArgs: string[];
      startCondition: LoftConditionRef | null;
      endCondition: LoftConditionRef | null;
    })
  | {
      feature: 'shell';
      value: ValueExpr;
      argsText: string;
      /** `.join()` type — an option, or the reference or expression computing it; 'arc' (the kernel default) when the chain is absent. */
      joinType: ShellJoinType | FeatureRefValue | FeatureExprValue;
    }
  | { feature: 'fillet'; value: ValueExpr; argsText: string }
  | {
      feature: 'offset';
      /** The offset distance; negative offsets inward. */
      value: ValueExpr;
      /** Target argument list after the value slot, verbatim (`''` when absent). */
      argsText: string;
      /** `.close()` chains the offset back onto its source profile. */
      close: boolean;
    }
  | {
      feature: 'slot';
      /** The end-cap radius. */
      value: ValueExpr;
      /** The `deleteSource` argument (kernel default true) — the source is removed. */
      removeOriginal: boolean;
      /** The source-geometry argument, verbatim (a bound variable). */
      argsText: string;
    }
  | {
      feature: 'project';
      /** Which callee the statement uses — `project()` or `intersect()`. */
      op: ProjectionOp;
      /** The projected source argument list, verbatim (`''` when absent). */
      argsText: string;
    }
  | {
      feature: 'connector';
      /** The identifier the statement registers the connector under. */
      name: string;
      /**
       * The source argument, verbatim — anchor suffix included, since
       * `.center()` is part of the expression the source row shows.
       */
      argsText: string;
      /**
       * `.rotate('<axis>', deg)` — the axis a name, a variable's `{ ref }` or
       * the expression computing it, the angle a number or bare expression
       * text; null when the chain is absent.
       */
      rotate: { axis: ConnectorRotateAxis | FeatureRefValue | FeatureExprValue; angle: ValueExpr } | null;
      /** `.offset(x[, y, z])`, omitted components read as 0, each a number or bare expression text; null when absent. */
      offset: ConnectorOffsetSpec | null;
    }
  | {
      feature: 'chamfer';
      value: ValueExpr;
      argsText: string;
      /** Second distance (or angle) argument; null for the equal-distance form. */
      distance2: ValueExpr | null;
      /** The literal `true` third argument — `distance2` is an angle in degrees. */
      isAngle: boolean;
    }
  | {
      feature: 'sketch';
      /** Plane/face target argument text, verbatim; null for the bare form. */
      targetText: string | null;
      /** The body callback argument text, verbatim — never dialog-edited. */
      bodyText: string;
    }
  | ({
      feature: 'text';
      /** Path argument text, verbatim; null for plain (non-path) text. */
      pathText: string | null;
    } & TextOptionValues)
  | {
      feature: 'repeat';
      kind: 'linear' | 'circular' | 'mirror' | 'rotate';
      /**
       * Axis argument texts, verbatim — one per linear direction, a single
       * entry for circular/rotate, empty for mirror.
       */
      axisTexts: string[];
      /** Mirror plane argument text, verbatim; null for the axis kinds. */
      planeText: string | null;
      /** Linear per-direction count and value, in axis order. */
      directions: { count: ValueExpr; value: ValueExpr }[] | null;
      /** Linear spacing semantics shared by every direction. */
      spacingMode: 'offset' | 'length' | null;
      /** Linear only: the pattern is centered on the original instance — the flag, or the expression computing it. */
      centered: boolean | FeatureExprValue;
      /** Circular instance count, original included. */
      count: ValueExpr | null;
      /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
      sweep: { mode: 'angle' | 'offset'; value: ValueExpr } | null;
      /** Rotate angle in degrees; null = omitted (the 90° API default). */
      angle: ValueExpr | null;
      /** Trailing target texts, verbatim; empty replays the previous feature. */
      targetTexts: string[];
      /**
       * Per-target source location of the feature statement a plain-identifier
       * target references, or null when the expression doesn't resolve to one.
       * Same length as `targetTexts` — seeds each target as its timeline row.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'copy';
      /** `pattern` is the follow form, `copy(holes, bolt)` — no axis, no options. */
      kind: 'linear' | 'circular' | 'pattern';
      /**
       * Axis argument texts, verbatim — one per linear direction, a single
       * entry for circular, none for the follow form.
       */
      axisTexts: string[];
      /**
       * Per-axis source location of the statement an axis names — a bound
       * `axis()` or `connector()`, plus `slot` for one of a connector's
       * copies — or null for a world axis or another expression. Absent on
       * servers predating it; empty for the 2D center form.
       */
      axisRefs?: ({ line: number; column: number; slot?: number } | null)[];
      /** Linear per-direction count and value, in axis order. */
      directions: { count: ValueExpr; value: ValueExpr }[] | null;
      /** Linear spacing semantics shared by every direction. */
      spacingMode: 'offset' | 'length' | null;
      /** Linear only: the copies are centered on the original instance — the flag, or the expression computing it. */
      centered: boolean | FeatureExprValue;
      /** Circular instance count, original included. */
      count: ValueExpr | null;
      /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
      sweep: { mode: 'angle' | 'offset'; value: ValueExpr } | null;
      /**
       * The 2D in-sketch circular form's center point, parsed from its
       * `[x, y]` argument; null for every axis form.
       */
      center: [ValueExpr, ValueExpr] | null;
      /**
       * Instances the statement leaves out, one index per direction (a
       * circular copy's entries carry one each); null when it names none.
       */
      skip: number[][] | null;
      /** The follow form's repeat argument, verbatim (`holes`); null otherwise. Absent on older servers. */
      patternText?: string | null;
      /**
       * The statement the follow form's repeat argument names — the bound
       * `repeat()` call's own position, its timeline row's location — or
       * null when it names none.
       */
      patternRef?: { line: number; column: number } | null;
      /** Trailing target texts, verbatim; empty copies every active solid. */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'mirror';
      /** The op the statement's chain names — `.remove()`, `.new()`, or add. */
      op: 'add' | 'remove' | 'new';
      /** Mirror plane argument text, verbatim. */
      planeText: string;
      /** Trailing target texts, verbatim; empty mirrors the previous feature. */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'split';
      /** The cut argument text — a plane, a seed edge, a surface or a curve — verbatim; what it is, the sources' `cutKind` says. */
      planeText: string;
      /**
       * The pieces the statement keeps — a side, or the reference or
       * expression computing it — from its `.keep()` chain or the
       * deprecated `{ keep }` object (an edit rewrites it as the chain);
       * `both` when it names none.
       */
      keep: SplitKeepSide | FeatureRefValue | FeatureExprValue;
      /** Trailing target texts, verbatim — solids, or faces and surfaces (the sources' `mode` says which); empty splits every solid in scope. */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'rotate';
      /** Rotation axis argument text, verbatim. */
      axisText: string;
      /** The rotation angle in degrees. */
      angle: ValueExpr;
      /** The `true` third argument — copy instead of move. */
      copy: boolean;
      /** Trailing target texts, verbatim; empty rotates every active object. */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'translate';
      /**
       * The distance along X, Y and Z — every statement form (`translate(x)`,
       * `translate(x, y, z)`, `translate([x, y, z])`) read as three values,
       * the missing ones zero.
       */
      translation: Translation;
      /** The `true` after the distances — copy instead of move. */
      copy: boolean;
      /** Trailing target texts, verbatim; empty moves every active object. */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'plane';
      /**
       * The form the dialog opens on: two bases read as a mid plane, a lone
       * edge base carrying a position as the edge form, everything else as
       * an offset plane.
       */
      type: 'offset' | 'mid' | 'edge';
      /** The base arguments, in argument order: one, or two for a mid plane. */
      bases: ParsedPlaneBase[];
      /** Offset along the base normal; null when the statement writes none. */
      offset: ValueExpr | null;
      rotateX: ValueExpr | null;
      rotateY: ValueExpr | null;
      rotateZ: ValueExpr | null;
      /** The axes the rotations turn around — a choice, or the reference or expression computing it; `local` when the statement writes none. */
      rotationAxes: PlaneRotationAxes | FeatureRefValue | FeatureExprValue;
      /** Normalized 0–1 position along the edge; null for the other forms. */
      position: ValueExpr | null;
    }
  | {
      feature: 'color';
      /** The CSS colour the statement writes, as its string literal spells it — or the expression computing it. */
      value: string | FeatureExprValue;
      /** Target argument list after the colour, verbatim (`''` when absent). */
      argsText: string;
      /** Target texts, verbatim, in argument order; empty paints the last selection, or every face in scope. */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | {
      feature: 'boolean';
      /** The statement's own callee — fuse, subtract or common. */
      kind: BooleanKind;
      /**
       * Target texts, verbatim, in argument order; empty operates on every
       * active shape.
       */
      targetTexts: string[];
      /**
       * Per-target source location of the statement a plain-identifier target
       * references, or null when the expression doesn't resolve to one. Same
       * length as `targetTexts` — seeds each target as its solid option.
       */
      targetRefs: ({ line: number; column: number } | null)[];
    }
  | (ParsedScopeChain & {
      /**
       * A custom feature's statement, read back by its call shape. The
       * dialog for it is the one whose catalog id is `id`.
       */
      feature: 'custom';
      id: string;
      /** The callee as written — an import alias included. */
      callee: string;
      /** The typed-in values the statement writes, a select of several's as its list, a choice naming a variable as `{ ref }`, any kind's computed value as `{ expr }`; one it leaves out is absent. */
      values: Record<string, ValueExpr | boolean | string | FeatureListValue | FeatureRefValue | FeatureExprValue>;
      /** The picked values it writes, element by element; one it leaves out is absent. */
      picks: Record<string, ParsedCustomPick[]>;
      operation: FeatureOpKind;
    });

/** One element of a parsed custom feature's picked value. */
export type ParsedCustomPick = {
  /** The element's text, verbatim. */
  text: string;
  /** Character offsets of the text in the file. */
  start: number;
  end: number;
  /**
   * The statement a plain variable names (`s` bound to `sketch(…)`), by call
   * site — a connector copy's seed statement, with the copy's `slot`
   * (`bolt.instance(2)`).
   */
  ref?: { line: number; column: number; slot?: number };
};

export type ParseFeatureResult =
  | { ok: true; parsed: ParsedFeatureStatement; statement: string }
  | { ok: false; reason: string };

/**
 * Read the feature statement at a timeline row's source location into its
 * dialog-editable options. A refusal (`ok: false`) carries the reason the
 * statement can't be edited in a dialog.
 */
export async function parseFeatureAt(target: { filePath: string; line: number }): Promise<ParseFeatureResult> {
  try {
    const res = await engineFetch('api/feature/parse', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ filePath: target.filePath, line: target.line }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.ok !== true) {
      return { ok: false, reason: body?.error ?? `Request failed (${res.status})` };
    }
    return { ok: true, parsed: body.parsed, statement: body.statement };
  } catch {
    return { ok: false, reason: 'Could not reach the FluidCAD server' };
  }
}

/**
 * Session fields every edit apply carries: the statement text captured at
 * dialog-open (the transform refuses when the code drifted under the
 * session) and the boundary re-picked geometry resolves against.
 */
export type EditSessionFields = {
  expectedStatement?: string;
  before?: SelectionBoundaryRef;
};

/**
 * One target of an edited `.scope(…)` chain, in argument order: an untouched
 * target by its position in the statement's own argument list, or a re-picked
 * solid statement by call site. Shared by every dialog that writes the chain
 * (rib, extrude, sweep, loft, revolve).
 */
export type ScopeTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

/** An edit's profile re-sourced to a sketch by call site. */
export type BoundSketchProfileRef = { mode: 'bound' } & SketchSourceRef;

/** An edit's profile kept: the statement's own argument, written back as it was. */
export type KeptProfileRef = { mode: 'keep' };

export type ExtrudeEditOptions = ExtrudeOptionValues & EditSessionFields & {
  /**
   * Re-sourced profile — a sketch by call site, a
   * face picked on the pre-statement scene, or a surface's curves (`before`
   * carries the boundary a picked face or edge resolves against); omitted,
   * or `keep`, keeps the statement's own argument as written.
   */
  profile?: BoundSketchProfileRef
    | { mode: 'face'; entity: ApplyFeatureEntity }
    | CurvesProfileRef
    | KeptProfileRef;
  /**
   * Up-to-face target: `keep` re-emits the statement's own target text,
   * `face` re-picks it, `first-face`/`last-face` swap it for that literal.
   * Omitted writes the distance form (dropping any target the statement had).
   */
  toFace?: { kind: 'keep' | ExtrudeFaceTarget } | { kind: 'face'; entity: ApplyFeatureEntity };
  /**
   * Full replacement scope list; omitted keeps the statement's own chain,
   * an empty list drops it (back to whole-scene fusion).
   */
  scope?: ScopeTargetRef[];
  /**
   * Full replacement region pick list; omitted keeps the statement's own
   * chain, an empty list drops it (back to every region). New boundaries
   * are declared in `regionSketch`, the statement's profile sketch.
   */
  regions?: RegionPick[];
  /** The profile sketch the picks belong to — needed when the list changes. */
  regionSketch?: { filePath: string; line: number };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the extrude/cut statement at `edit` in place. */
export async function applyExtrudeEdit(
  edit: FeatureEditTarget,
  options: ExtrudeEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'extrude',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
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
    regionSketch: options.regionSketch,
    preview: options.preview,
  }, options.signal);
}

export type RibEditOptions = RibOptionValues & EditSessionFields & {
  /** Re-sourced spine sketch; omitted keeps the statement's own. */
  spine?: { mode: 'bound' } & SketchSourceRef;
  /**
   * Full replacement scope list; omitted keeps the statement's own chain,
   * an empty list drops it (back to whole-scene fusion).
   */
  scope?: ScopeTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the rib statement at `edit` in place. */
export async function applyRibEdit(
  edit: FeatureEditTarget,
  options: RibEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'rib',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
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

export type TabEditOptions = TabOptionValues & EditSessionFields & {
  /** Re-sourced profile sketch; omitted keeps the statement's own. */
  profile?: BoundSketchProfileRef;
  /** Full replacement scope list, as an extrude edit's: an empty list drops the chain. */
  scope?: ScopeTargetRef[];
  /** Full replacement region pick list, as an extrude edit's: an empty list drops the chain. */
  regions?: RegionPick[];
  /** The profile sketch the picks belong to — needed when the list changes. */
  regionSketch?: { filePath: string; line: number };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the tab statement at `edit` in place. */
export async function applyTabEdit(
  edit: FeatureEditTarget,
  options: TabEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'tab',
    edit,
    expectedStatement: options.expectedStatement,
    op: options.op,
    side: options.side,
    profile: options.profile,
    scope: options.scope,
    regions: options.regions,
    regionSketch: options.regionSketch,
    preview: options.preview,
  }, options.signal);
}

export type FlangeEditOptions = FlangeOptionValues & EditSessionFields & {
  /** The re-picked edges (needs `before`); omitted keeps the statement's own edge argument as written. */
  edges?: FlangeEdgeRef[];
  /** The new length; omitted keeps the statement's own as written, which only a statement that has one can. */
  length?: ValueExpr;
  /** The target: `keep` its text as written, a new one, or null for a flange with a length. */
  upTo: RepeatEditPlaneRef | null;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the flange statement at `edit` in place; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyFlangeEdit(
  edit: FeatureEditTarget,
  options: FlangeEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'flange',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    edges: options.edges,
    length: options.length,
    upTo: options.upTo,
    angle: options.angle,
    flip: options.flip,
    position: options.position,
    from: options.from,
    radius: options.radius,
    kFactor: options.kFactor,
    placement: options.placement,
    relief: options.relief,
    miter: options.miter,
    gap: options.gap,
    cornerRelief: options.cornerRelief,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type LoftedFlangeEditOptions = LoftedFlangeOptionValues & EditSessionFields & {
  /** Another sketch for either profile; omitted keeps the statement's own. */
  profile?: { filePath: string; line: number; column: number };
  second?: { filePath: string; line: number; column: number };
  /** The rip: a picked point, none, or `'keep'` for the statement's own `.rip(…)` as written. */
  rip: RipPoint | null | 'keep';
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the lofted flange statement at `edit` in place; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyLoftedFlangeEdit(
  edit: FeatureEditTarget,
  options: LoftedFlangeEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'lofted-flange',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    profile: options.profile,
    second: options.second,
    facets: options.facets,
    tolerance: options.tolerance,
    rolled: options.rolled,
    rip: options.rip,
    side: options.side,
    kFactor: options.kFactor,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type ContourFlangeEditOptions = ContourFlangeOptionValues & EditSessionFields & {
  /** Another profile sketch; omitted keeps the statement's own. */
  profile?: { filePath: string; line: number; column: number };
  /** The re-picked edges (needs `before`); omitted keeps the statement's own edge argument as written. */
  edges?: FlangeEdgeRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the contour flange statement at `edit` in place; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyContourFlangeEdit(
  edit: FeatureEditTarget,
  options: ContourFlangeEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'contour-flange',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    profile: options.profile,
    edges: options.edges,
    extent: options.extent,
    side: options.side,
    radius: options.radius,
    kFactor: options.kFactor,
    placement: options.placement,
    miter: options.miter,
    gap: options.gap,
    cornerRelief: options.cornerRelief,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type HemEditOptions = HemOptionValues & EditSessionFields & {
  /** The re-picked edges (needs `before`); omitted keeps the statement's own edge argument as written. */
  edges?: FlangeEdgeRef[];
  /** The new length; omitted keeps the statement's own as written. Never sent for a roll, which writes none. */
  length?: ValueExpr;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the hem statement at `edit` in place; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyHemEdit(
  edit: FeatureEditTarget,
  options: HemEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'hem',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    edges: options.edges,
    length: options.length,
    ...hemOptionFields(options),
    preview: options.preview,
  }, options.signal);
}

export type CutoutEditOptions = CutoutOptionValues & EditSessionFields & {
  /** Another profile sketch; omitted keeps the statement's own. */
  profile?: SketchSourceRef;
  /** The whole new `.scope(…)` list; omitted keeps the statement's own chain, `[]` drops it. */
  scope?: ScopeTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

export type UnbendEditOptions = EditSessionFields & {
  /** Re-picked bend faces, or `all` for `unbend()`; omitted keeps the statement's own argument. */
  bends?: FaceRef[] | 'all';
  /** A re-picked fixed face, or `{kind: 'none'}` to drop `.fixed(…)`; omitted keeps the statement's own. */
  fixed?: FaceRef | { kind: 'none' };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the unbend statement at `edit` in place; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyUnbendEdit(
  edit: FeatureEditTarget,
  options: UnbendEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'unbend',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    bends: options.bends,
    fixed: options.fixed,
    preview: options.preview,
  }, options.signal);
}

export type RebendEditOptions = EditSessionFields & {
  /** Another unbend statement; omitted keeps the statement's own. */
  unbend?: SketchSourceRef;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the rebend statement at `edit` in place; its trailing `.name(…)` stays as written. */
export async function applyRebendEdit(
  edit: FeatureEditTarget,
  options: RebendEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'rebend',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    unbend: options.unbend,
    preview: options.preview,
  }, options.signal);
}

/** Rewrite the cut-out statement at `edit` in place; its trailing `.name(…)` stays as written. */
export async function applyCutoutEdit(
  edit: FeatureEditTarget,
  options: CutoutEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'cutout',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    profile: options.profile,
    extent: options.extent,
    through: options.through,
    scope: options.scope,
    preview: options.preview,
  }, options.signal);
}

export type BendEditOptions = BendOptionValues & EditSessionFields & {
  /**
   * The whole new list of lines: the statement's own kept by their place
   * (`verbatim`) mixed with new picks; omitted keeps the statement's own
   * argument as written. An edge needs `before`.
   */
  lines?: OperandEditRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the bend statement at `edit` in place: every option restated; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyBendEdit(
  edit: FeatureEditTarget,
  options: BendEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'bend',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    lines: options.lines,
    angle: options.angle,
    flip: options.flip,
    keep: options.keep,
    align: options.align,
    radius: options.radius,
    kFactor: options.kFactor,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type JogEditOptions = JogOptionValues & EditSessionFields & {
  /**
   * The line picked anew, exactly one; omitted keeps the statement's own
   * argument as written. An edge needs `before`.
   */
  line?: OperandEditRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the jog statement at `edit` in place: the offset and every option restated; its `.rules(…)` and its trailing `.name(…)` stay as written. */
export async function applyJogEdit(
  edit: FeatureEditTarget,
  options: JogEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'jog',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    line: options.line,
    offset: options.offset,
    measure: options.measure,
    angle: options.angle,
    flip: options.flip,
    keep: options.keep,
    fixedLength: options.fixedLength,
    radius: options.radius,
    kFactor: options.kFactor,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type SweepEditOptions = SweepOptionValues & EditSessionFields & {
  /**
   * Re-sourced path; omitted keeps the statement's own. The extend amounts
   * are always sent: an edit that leaves them out drops the chains.
   */
  path?: SweepPathRef;
  /**
   * Re-sourced profile — a sketch by call site, or a surface's curves
   * (`before` carries the boundary picked edges resolve against); omitted,
   * or `keep`, keeps the statement's own argument as written.
   */
  profile?: ({ kind: 'sketch' } & SketchSourceRef) | BoundSketchProfileRef | CurvesProfileRef | KeptProfileRef;
  /**
   * Full replacement scope list; omitted keeps the statement's own chain,
   * an empty list drops it (back to whole-scene fusion).
   */
  scope?: ScopeTargetRef[];
  /**
   * Full replacement region pick list; omitted keeps the statement's own
   * chain, an empty list drops it (back to every region). New boundaries
   * are declared in `regionSketch`, the statement's profile sketch.
   */
  regions?: RegionPick[];
  /** The profile sketch the picks belong to — needed when the list changes. */
  regionSketch?: { filePath: string; line: number };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the sweep statement at `edit` in place. */
export async function applySweepEdit(
  edit: FeatureEditTarget,
  options: SweepEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'sweep',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    thin: options.thin,
    extendStart: options.extendStart,
    extendEnd: options.extendEnd,
    surface: options.surface,
    newVariables: options.newVariables,
    path: options.path,
    profile: options.profile,
    scope: options.scope,
    regions: options.regions,
    regionSketch: options.regionSketch,
    preview: options.preview,
  }, options.signal);
}

export type WrapEditOptions = WrapOptionValues & EditSessionFields & {
  /** Re-sourced sketch; omitted keeps the statement's own. */
  sketch?: { kind: 'sketch' } & SketchSourceRef;
  /**
   * Target face: `keep` re-emits the statement's own face text, `face`
   * re-picks it. Omitted also keeps the statement's own.
   */
  face?: { kind: 'keep' } | { kind: 'face'; entity: ApplyFeatureEntity };
  /**
   * Full replacement region pick list; omitted keeps the statement's own
   * chain, an empty list drops it (back to every region). New boundaries
   * are declared in `regionSketch`, the statement's profile sketch.
   */
  regions?: RegionPick[];
  /** The profile sketch the picks belong to — needed when the list changes. */
  regionSketch?: { filePath: string; line: number };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the wrap statement at `edit` in place. */
export async function applyWrapEdit(
  edit: FeatureEditTarget,
  options: WrapEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'wrap',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    thickness: options.thickness,
    newVariables: options.newVariables,
    sketch: options.sketch,
    face: options.face,
    regions: options.regions,
    regionSketch: options.regionSketch,
    preview: options.preview,
  }, options.signal);
}

export type RevolveEditOptions = RevolveOptionValues & EditSessionFields & {
  /**
   * Re-sourced profile — a sketch by call site, or a surface's curves
   * (`before` carries the boundary picked edges resolve against); omitted,
   * or `keep`, keeps the statement's own argument as written.
   */
  profile?: BoundSketchProfileRef | CurvesProfileRef | KeptProfileRef;
  /** Re-sourced axis; omitted keeps the statement's own. */
  axis?: RevolveAxisRef;
  /**
   * Full replacement scope list; omitted keeps the statement's own chain,
   * an empty list drops it (back to whole-scene fusion).
   */
  scope?: ScopeTargetRef[];
  /**
   * Full replacement region pick list; omitted keeps the statement's own
   * chain, an empty list drops it (back to every region). New boundaries
   * are declared in `regionSketch`, the statement's profile sketch.
   */
  regions?: RegionPick[];
  /** The profile sketch the picks belong to — needed when the list changes. */
  regionSketch?: { filePath: string; line: number };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the revolve statement at `edit` in place. */
export async function applyRevolveEdit(
  edit: FeatureEditTarget,
  options: RevolveEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'revolve',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    angle: options.angle,
    symmetric: options.symmetric,
    thin: options.thin,
    surface: options.surface,
    newVariables: options.newVariables,
    profile: options.profile,
    axis: options.axis,
    scope: options.scope,
    regions: options.regions,
    regionSketch: options.regionSketch,
    preview: options.preview,
  }, options.signal);
}

/** The shape of the cut at the end of a bend; `'rectangle'` is what a statement leaves out. */
export type BendRelief = 'rectangle' | 'obround' | 'tear';

/** The shape of the cut where bends meet; `'square'` is what a statement leaves out. */
export type CornerRelief = 'square' | 'round' | 'closed';

/**
 * A part's sheet metal rules as `sheetMetal(thickness)` and its chains
 * state them. A null value is left out of the statement, and the engine's
 * default applies: the radius follows the thickness, the K-factor is 0.45.
 */
export type SheetMetalRulesValues = {
  thickness: ValueExpr;
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  relief: BendRelief;
  reliefDepth: ValueExpr | null;
  reliefWidth: ValueExpr | null;
  cornerRelief: CornerRelief;
  gap: ValueExpr | null;
};

export type SheetMetalRulesApplyOptions = SheetMetalRulesValues & {
  /** Declarations the dialog's expression fields committed (`t = 2`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/** The request fields a rules statement is written from, a create's and an edit's alike. */
function sheetMetalRulesFields(options: SheetMetalRulesApplyOptions): Record<string, unknown> {
  return {
    feature: 'sheet-metal-rules',
    thickness: options.thickness,
    radius: options.radius,
    kFactor: options.kFactor,
    relief: options.relief,
    reliefDepth: options.reliefDepth,
    reliefWidth: options.reliefWidth,
    cornerRelief: options.cornerRelief,
    gap: options.gap,
    newVariables: options.newVariables,
    preview: options.preview,
  };
}

/**
 * Ask the server to write (or, with `preview`, just render) a
 * `sheetMetal(…)` statement at the top of the active part. Same endpoint
 * and response shape as {@link applyFeature}.
 */
export async function applySheetMetalRules(options: SheetMetalRulesApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature(sheetMetalRulesFields(options), options.signal);
}

/** Rewrite the rules statement at `edit` in place. */
export async function applySheetMetalRulesEdit(
  edit: FeatureEditTarget,
  options: SheetMetalRulesApplyOptions & EditSessionFields,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    ...sheetMetalRulesFields(options),
    edit,
    expectedStatement: options.expectedStatement,
  }, options.signal);
}

export type HelixEditOptions = HelixOptionValues & EditSessionFields & {
  /** Re-sourced source (axis-family or face); omitted keeps the statement's own. */
  source?: HelixSourceRef;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the helix statement at `edit` in place. */
export async function applyHelixEdit(
  edit: FeatureEditTarget,
  options: HelixEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'helix',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    source: options.source,
    radius: options.radius,
    endRadius: options.endRadius,
    pitch: options.pitch,
    turns: options.turns,
    height: options.height,
    startOffset: options.startOffset,
    endOffset: options.endOffset,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type IntersectionCurveEditOptions = EditSessionFields & {
  /** The first row's new picks; omitted keeps the statement's own argument. A face needs `before`. */
  first?: OperandEditRef[];
  /** The second row's new picks; omitted keeps the statement's own argument. */
  second?: OperandEditRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the intersection curve statement at `edit` in place. */
export async function applyIntersectionCurveEdit(
  edit: FeatureEditTarget,
  options: IntersectionCurveEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'intersection-curve',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    first: options.first,
    second: options.second,
    preview: options.preview,
  }, options.signal);
}

export type ProjectedCurveEditOptions = EditSessionFields & {
  /** The curve row's new picks; omitted keeps the statement's own argument. An edge needs `before`. */
  source?: OperandEditRef[];
  /** The surface row's new picks; omitted keeps the statement's own argument. A face needs `before`. */
  target?: OperandEditRef[];
  /** The new mode; omitted keeps the statement's. */
  mode?: ProjectionMode;
  /**
   * Omitted (or `{ kind: 'keep' }`) keeps the statement's own `.direction(…)`
   * as written; `{ kind: 'cleared' }` drops it; anything else is the new
   * direction (a picked edge or face needs `before`). With mode `'normal'` a
   * new direction is refused (400) and so is a kept one (422), both in the
   * engine's words: send `cleared` when the statement has one.
   */
  direction?: DirectionRef | { kind: 'keep' } | { kind: 'cleared' };
  /** What is kept; omitted keeps the statement's. */
  keep?: ProjectionKeep;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the projected curve statement at `edit` in place; its chains are written back in their own order. */
export async function applyProjectedCurveEdit(
  edit: FeatureEditTarget,
  options: ProjectedCurveEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'projected-curve',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    source: options.source,
    target: options.target,
    mode: options.mode,
    direction: options.direction,
    keep: options.keep,
    preview: options.preview,
  }, options.signal);
}

export type OffsetCurveEditOptions = EditSessionFields & {
  /** The new distance; omitted keeps the statement's own as written. A literal zero is refused (400) in the engine's words. */
  distance?: ValueExpr;
  /** The curve row's new picks; omitted keeps the statement's own argument. An edge needs `before`. */
  edges?: OperandEditRef[];
  /** The surface row's new picks; omitted keeps the statement's own `{ on }` value. A face needs `before`. */
  on?: OperandEditRef[];
  /** Declarations the distance's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the offset curve statement at `edit` in place; what the edit leaves out stays as written. */
export async function applyOffsetCurveEdit(
  edit: FeatureEditTarget,
  options: OffsetCurveEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'offset-curve',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    distance: options.distance,
    edges: options.edges,
    on: options.on,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type BridgeEditOptions = EditSessionFields & {
  /** The new start; omitted keeps the statement's own as written. A picked edge or vertex needs `before`. */
  from?: EndInputRef;
  /** The new end; omitted keeps the statement's own. */
  to?: EndInputRef;
  /** How it meets its start; omitted keeps the statement's own. Setting `'g0'` drops the start's magnitude from the statement. */
  startContinuity?: BridgeContinuity;
  /** How it meets its end; omitted keeps the statement's own. */
  endContinuity?: BridgeContinuity;
  /**
   * The new start magnitude; omitted keeps the statement's own text. Not
   * written at 1, nor at a start met at `'g0'`; a literal zero or negative
   * number at a start that writes one is refused in the engine's words —
   * 400 when the edit sets that end's continuity, else 422 once the
   * statement says it is not `'g0'`.
   */
  startMagnitude?: ValueExpr;
  /** The same at its end. */
  endMagnitude?: ValueExpr;
  /** Declarations the magnitudes' expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Rewrite the bridge statement at `edit` in place: the chains rewritten in
 * canonical order with their defaults left out, a kept magnitude with its
 * own text; what the edit leaves out stays as written, a trailing
 * `.name(…)` too.
 */
export async function applyBridgeEdit(
  edit: FeatureEditTarget,
  options: BridgeEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'bridge',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    from: options.from,
    to: options.to,
    startContinuity: options.startContinuity,
    endContinuity: options.endContinuity,
    startMagnitude: options.startMagnitude,
    endMagnitude: options.endMagnitude,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * One piece of an edited composite curve, in the order the statement is to
 * hold them: a piece the statement has, by its place among its arguments
 * (the index into the parsed `partsTexts`), kept as written — or a new pick.
 */
export type CompositeCurveEditPartRef = OperandEditRef;

export type CompositeCurveEditOptions = EditSessionFields & {
  /**
   * The whole new list of pieces, in its new order; omitted keeps the
   * statement's own argument list. A kept piece keeps its text, so adding,
   * removing or moving a piece rewrites only the argument list, and a list
   * sent back as the statement has it writes nothing. A piece given twice
   * is written once. An empty list is refused (400); a new edge needs
   * `before`.
   */
  parts?: CompositeCurveEditPartRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Rewrite the composite curve statement at `edit` in place: only its
 * argument list — the `const` it is bound to and a trailing `.name(…)` stay
 * as written.
 */
export async function applyCompositeCurveEdit(
  edit: FeatureEditTarget,
  options: CompositeCurveEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'curve',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    parts: options.parts,
    preview: options.preview,
  }, options.signal);
}

export type ThickenEditOptions = EditSessionFields & {
  /** The new thickness; omitted keeps the statement's own as written. A literal zero is refused (400) in the engine's words. */
  thickness?: ValueExpr;
  /** The new operation; omitted keeps the statement's own. */
  op?: FeatureOpKind;
  /** `.symmetric()` on or off; omitted keeps the statement's own. Off takes out that chain alone. */
  symmetric?: boolean;
  /**
   * The whole new list of surfaces, in its new order: the statement's own
   * operands kept by their place (`verbatim`) mixed with new picks;
   * omitted keeps the statement's own argument. A face needs `before`.
   */
  surfaces?: OperandEditRef[];
  /**
   * The `.scope(…)` chain's full replacement list: kept targets by their
   * place, re-picked solids by statement; omitted keeps the chain as
   * written, `[]` drops it — what a switch to `'new'` sends, which this
   * route does not check.
   */
  scope?: ScopeTargetRef[];
  /** Declarations the thickness's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Rewrite the thicken statement at `edit` in place: its chains in canonical
 * order, each only when set; what the edit leaves out stays as written, a
 * trailing `.name(…)` too.
 */
export async function applyThickenEdit(
  edit: FeatureEditTarget,
  options: ThickenEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'thicken',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    thickness: options.thickness,
    op: options.op,
    symmetric: options.symmetric,
    surfaces: options.surfaces,
    scope: options.scope,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type OffsetSurfaceEditOptions = EditSessionFields & {
  /** The new distance; omitted keeps the statement's own as written. Zero is taken: a copy. */
  distance?: ValueExpr;
  /**
   * The whole new list of faces, in its new order: the statement's own
   * operands kept by their place (`verbatim`) mixed with new picks;
   * omitted keeps the statement's own arguments — a statement of none
   * keeps offsetting the selection before it. A face needs `before`.
   */
  faces?: OperandEditRef[];
  /** Declarations the distance's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the offset surface statement at `edit` in place; what the edit leaves out stays as written, a trailing `.name(…)` too. */
export async function applyOffsetSurfaceEdit(
  edit: FeatureEditTarget,
  options: OffsetSurfaceEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'offset-surface',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    distance: options.distance,
    faces: options.faces,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type DeleteFaceEditOptions = EditSessionFields & {
  /**
   * The whole new list of faces, in its new order: the statement's own
   * operands kept by their place (`verbatim`) mixed with new picks — at
   * least one; omitted keeps the statement's own arguments, as written — a
   * statement of none keeps deleting the selection before it. A face needs
   * `before`.
   */
  faces?: OperandEditRef[];
  /** The new mode; omitted keeps the statement's own. Heal removes `.mode()` from the statement and leaves the faces as written. */
  mode?: DeleteFaceMode;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the delete face statement at `edit` in place; what the edit leaves out stays as written, a trailing `.name(…)` too. */
export async function applyDeleteFaceEdit(
  edit: FeatureEditTarget,
  options: DeleteFaceEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'delete-face',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    faces: options.faces,
    mode: options.mode,
    preview: options.preview,
  }, options.signal);
}

export type FillEditOptions = EditSessionFields & {
  /**
   * The whole new list of boundary pieces: the statement's own operands kept
   * by their place (`verbatim`) mixed with new picks; omitted keeps the
   * statement's own arguments. An edge needs `before`.
   */
  boundary?: OperandEditRef[];
  /**
   * The new continuity; omitted keeps the statement's own. Position removes
   * `.continuity()` and `.adjacent()` from the statement and leaves
   * `.guides()` as written.
   */
  continuity?: FillContinuity;
  /**
   * The whole new list of adjacent faces, as `boundary`; an empty list
   * removes `.adjacent()`; omitted keeps the statement's own. A face needs
   * `before`. Not written when the edit sets position continuity.
   */
  adjacent?: OperandEditRef[];
  /**
   * The whole new list of guides, in its new order, as `boundary`; an empty
   * list removes `.guides()`; omitted keeps the statement's own. An edge or
   * a vertex needs `before`.
   */
  guides?: GuideEditRef[];
  /** The new operation; omitted keeps the statement's own. `'new'` adds `.new()`, `'add'` takes it out, the rest of the statement as written. */
  op?: FillOpKind;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the fill statement at `edit` in place; what the edit leaves out stays as written, a trailing `.name(…)` too. */
export async function applyFillEdit(
  edit: FeatureEditTarget,
  options: FillEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'fill',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    boundary: options.boundary,
    continuity: options.continuity,
    adjacent: options.adjacent,
    guides: options.guides,
    op: options.op,
    preview: options.preview,
  }, options.signal);
}

/** One profile of an edited loft, in argument order: one of the statement's kept as written, or a new one. */
export type LoftEditProfileRef = { kind: 'verbatim'; sourceIndex: number } | LoftProfileRef;

/** One guide of an edited loft — like profiles, but never a face. */
export type LoftEditGuideRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'sketch' } & SketchSourceRef);

export type LoftEditOptions = EditSessionFields & SurfaceRequestFlag & {
  op: FeatureOpKind;
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  startCondition: LoftConditionRef | null;
  endCondition: LoftConditionRef | null;
  /** Full replacement profile list; omitted keeps the statement's own. */
  profiles?: LoftEditProfileRef[];
  /** Full replacement guide list; omitted keeps the statement's own. */
  guides?: LoftEditGuideRef[];
  /**
   * Full replacement scope list; omitted keeps the statement's own chain,
   * an empty list drops it (back to whole-scene fusion).
   */
  scope?: ScopeTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
  /** Omitted keeps existing connections on edits; [] removes them. */
  connections?: LoftConnectionRef[];
};

/** Rewrite the loft statement at `edit` in place. */
export async function applyLoftEdit(
  edit: FeatureEditTarget,
  options: LoftEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'loft',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    op: options.op,
    surface: options.surface,
    thin: options.thin,
    newVariables: options.newVariables,
    startCondition: options.startCondition,
    endCondition: options.endCondition,
    profiles: options.profiles,
    guides: options.guides,
    connections: options.connections,
    scope: options.scope,
    preview: options.preview,
  }, options.signal);
}

/**
 * One axis slot of an edited repeat: keep the statement's own axis text by
 * its position in the parsed `axisTexts`, or re-source it with any
 * create-mode axis shape.
 */
export type RepeatEditAxisRef = { kind: 'keep'; sourceIndex: number } | RevolveAxisRef;

/** The mirror-plane slot of an edited repeat: keep, or re-source. */
export type RepeatEditPlaneRef = { kind: 'keep' } | RepeatPlaneRef;

/**
 * One target of an edited repeat, in argument order: an untouched target by
 * its position in the statement's own argument list, or a re-picked feature
 * statement by call site.
 */
export type RepeatEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

export type RepeatEditOptions = EditSessionFields & {
  kind: 'linear' | 'circular' | 'mirror' | 'rotate';
  /** Linear directions in axis order — each its own axis, count and value. */
  directions?: { axis: RepeatEditAxisRef; count: ValueExpr; value: ValueExpr }[];
  /** Linear spacing semantics shared by every direction. */
  spacingMode?: 'offset' | 'length';
  /** Linear only: center the pattern on the original instance — the flag, or an expression written bare. */
  centered?: boolean | FeatureExprValue;
  /** The repeat axis (circular/rotate); omitted keeps the statement's own. */
  axis?: RepeatEditAxisRef;
  /** The mirror plane; omitted keeps the statement's own. */
  plane?: RepeatEditPlaneRef;
  /** Instance count, original included (circular). */
  count?: ValueExpr;
  /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  /** Rotate only: rotation angle in degrees. */
  angle?: ValueExpr;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Full replacement target list; omitted keeps the statement's own. */
  targets?: RepeatEditTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the repeat statement at `edit` in place. */
export async function applyRepeatEdit(
  edit: FeatureEditTarget,
  options: RepeatEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'repeat',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    kind: options.kind,
    directions: options.directions,
    spacingMode: options.spacingMode,
    centered: options.centered,
    axis: options.axis,
    plane: options.plane,
    count: options.count,
    sweep: options.sweep,
    angle: options.angle,
    newVariables: options.newVariables,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * One axis slot of an edited copy: keep the statement's own axis text by its
 * position in the parsed `axisTexts`, or re-source it with any create-mode
 * axis shape.
 */
export type CopyEditAxisRef = { kind: 'keep'; sourceIndex: number } | CopyAxisRef;

/**
 * One target of an edited copy, in argument order: an untouched target by
 * its position in the statement's own argument list, or a re-picked solid
 * statement or connector by call site.
 */
export type CopyEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' | 'connector' } & SketchSourceRef);

/**
 * The repeat an edited "Along a repeat" copy follows: keep the statement's
 * own, or a re-picked `repeat()` statement by call site.
 */
export type CopyEditPatternRef = { kind: 'keep' } | ({ kind: 'repeat' } & SketchSourceRef);

export type CopyEditOptions = EditSessionFields & {
  /** `pattern` follows a repeat — `copy(holes, bolt)`, connectors only. */
  kind: 'linear' | 'circular' | 'pattern';
  /** Pattern only: the repeat the copies follow; omitted keeps the statement's own. */
  pattern?: CopyEditPatternRef;
  /** Linear directions in axis order — each its own axis, count and value. */
  directions?: { axis: CopyEditAxisRef; count: ValueExpr; value: ValueExpr }[];
  /** Linear spacing semantics shared by every direction. */
  spacingMode?: 'offset' | 'length';
  /** Linear only: center the copies on the original instance — the flag, or an expression written bare. */
  centered?: boolean | FeatureExprValue;
  /** The copy axis (circular); omitted keeps the statement's own. */
  axis?: CopyEditAxisRef;
  /** Instance count, original included (circular). */
  count?: ValueExpr;
  /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  /**
   * Instances to leave out, one index per direction (circular carries a
   * single index each). Like `centered` the dialog owns the option outright:
   * omitted drops whatever skip list the statement had.
   */
  skip?: number[][];
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Full replacement target list; omitted keeps the statement's own. */
  targets?: CopyEditTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the copy statement at `edit` in place. */
export async function applyCopyEdit(
  edit: FeatureEditTarget,
  options: CopyEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'copy',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    kind: options.kind,
    pattern: options.pattern,
    directions: options.directions,
    spacingMode: options.spacingMode,
    centered: options.centered,
    axis: options.axis,
    count: options.count,
    sweep: options.sweep,
    skip: options.skip,
    newVariables: options.newVariables,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * One target of an edited mirror, in argument order: an untouched target by
 * its position in the statement's own argument list, or a re-picked solid
 * statement by call site.
 */
export type MirrorEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

export type MirrorEditOptions = EditSessionFields & {
  /** The mirror plane; `keep` re-emits the statement's own expression. */
  plane: RepeatEditPlaneRef;
  /** How the reflected bodies land: fused (the default), cut, or standalone. */
  op: 'add' | 'remove' | 'new';
  /** Full replacement target list; omitted keeps the statement's own. */
  targets?: MirrorEditTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the mirror statement at `edit` in place. */
export async function applyMirrorEdit(
  edit: FeatureEditTarget,
  options: MirrorEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'mirror',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    plane: options.plane,
    op: options.op,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * The axis slot of an edited rotate: keep the statement's own axis text
 * (there is exactly one, so no index rides along), or re-source it with any
 * create-mode axis shape.
 */
export type RotateEditAxisRef = { kind: 'keep' } | RevolveAxisRef;

/**
 * One target of an edited rotate, in argument order: an untouched target by
 * its position in the statement's own argument list, or a re-picked solid
 * statement by call site.
 */
export type RotateEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

/** The plane slot of an edited split: keep the statement's own text, or any create-mode plane or sketched edge. */
export type SplitEditPlaneRef = { kind: 'keep' } | SplitPlaneRef;

/**
 * The cut of an edited split: omitted (or `plane: {kind: 'keep'}`) keeps the
 * statement's own, whatever it is; `plane` re-sources it as a plane or a
 * sketched edge; `cut` re-picks it as a surface or a curve — faces or
 * edges need `before`. Never both.
 */
export type SplitEditCutRef =
  | { plane?: SplitEditPlaneRef; cut?: undefined }
  | { cut: OperandInputRef[]; plane?: undefined };

/** One solid target of an edited split (the Solid tab): one of the statement's own by its place, or a solid statement re-picked. */
export type SplitEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

/**
 * The full replacement target list of an edited split, read in the
 * dialog's tab (`mode`, solid when left out); omitted keeps the
 * statement's own. The Solid tab's: kept targets and re-picked solid
 * statements, empty making the split implicit. The Face tab's: kept
 * targets and surface-row picks (a surface by statement, faces by viewport
 * address — those need `before`), at least one. A re-picked statement of
 * the other tab's kind is refused (422).
 */
export type SplitEditTargets =
  | { mode?: 'solid'; targets?: SplitEditTargetRef[] }
  | { mode: 'face'; targets?: OperandEditRef[] };

export type SplitEditOptions = EditSessionFields & SplitEditCutRef & SplitEditTargets & {
  /**
   * The pieces the split keeps — a side, or an expression the statement
   * writes bare in its place; omitted keeps the statement's own. Either
   * way the side is written as the `.keep()` chain, a deprecated
   * `{ keep }` object rewritten, nothing for `both`.
   */
  keep?: SplitKeepSide | FeatureRefValue | FeatureExprValue;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the split statement at `edit` in place; what the edit leaves out stays as written. */
export async function applySplitEdit(
  edit: FeatureEditTarget,
  options: SplitEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'split',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    plane: options.plane,
    cut: options.cut,
    keep: options.keep,
    mode: options.mode,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

export type RotateEditOptions = EditSessionFields & {
  /** The rotation axis; `keep` re-emits the statement's own expression. */
  axis: RotateEditAxisRef;
  /** The rotation angle in degrees. */
  angle: ValueExpr;
  /** Keep the originals in place — writes the `true` third argument. */
  copy: boolean;
  /** Declarations the dialog's angle field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Full replacement target list; omitted keeps the statement's own. */
  targets?: RotateEditTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the rotate statement at `edit` in place. */
export async function applyRotateEdit(
  edit: FeatureEditTarget,
  options: RotateEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'rotate',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    axis: options.axis,
    angle: options.angle,
    copy: options.copy,
    newVariables: options.newVariables,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * One target of an edited translate, in argument order: an untouched target
 * by its position in the statement's own argument list, or a re-picked solid
 * statement by call site.
 */
export type TranslateEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

export type TranslateEditOptions = EditSessionFields & {
  /** The distance along X, Y and Z. */
  translation: Translation;
  /** Keep the originals in place — writes the `true` after the distances. */
  copy: boolean;
  /** Declarations the dialog's distance fields committed (`gap = 20`). */
  newVariables?: NewVariable[];
  /** Full replacement target list; omitted keeps the statement's own. */
  targets?: TranslateEditTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the translate statement at `edit` in place. */
export async function applyTranslateEdit(
  edit: FeatureEditTarget,
  options: TranslateEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'translate',
    edit,
    expectedStatement: options.expectedStatement,
    translation: options.translation,
    copy: options.copy,
    newVariables: options.newVariables,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * One target of an edited boolean, in argument order: an untouched target by
 * its position in the statement's own argument list, or a re-picked solid
 * statement by call site.
 */
export type BooleanEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

export type BooleanEditOptions = EditSessionFields & {
  /** The callee to write — an edit may rewrite a fuse into a subtract. */
  kind: BooleanKind;
  /** Full replacement target list; omitted keeps the statement's own. */
  targets?: BooleanEditTargetRef[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the boolean statement at `edit` in place. */
export async function applyBooleanEdit(
  edit: FeatureEditTarget,
  options: BooleanEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'boolean',
    edit,
    expectedStatement: options.expectedStatement,
    kind: options.kind,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * One target of an edited colour's Shape tab, in argument order: an
 * untouched target by its position in the statement's own argument list, or
 * a re-picked solid statement by call site.
 */
export type ColorEditTargetRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | ({ kind: 'feature' } & SketchSourceRef);

export type ColorEditOptions = EditSessionFields & {
  /** The CSS colour to write, or the expression computing it; the dialog owns it outright. */
  value: string | FeatureExprValue;
  /**
   * What replaces the statement's arguments, if anything: the Shape tab's
   * full target list (empty makes the paint implicit), or the Face tab's
   * re-picked faces and/or edited expression. Absent keeps the statement's
   * own arguments.
   */
  paint?:
    | { kind: 'solids'; targets: ColorEditTargetRef[] }
    | { kind: 'faces'; entities?: ApplyFeatureEntity[]; chains?: ApplyFeatureChain[]; selectorOverride?: string };
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the colour statement at `edit` in place. */
export async function applyColorEdit(
  edit: FeatureEditTarget,
  options: ColorEditOptions,
): Promise<ApplyFeatureResponse> {
  const paint = options.paint;
  return postApplyFeature({
    feature: 'color',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    value: options.value,
    ...(paint?.kind === 'solids'
      ? { targets: paint.targets }
      : paint?.kind === 'faces'
        ? { entities: paint.entities, chains: paint.chains, selectorOverride: paint.selectorOverride }
        : {}),
    preview: options.preview,
  }, options.signal);
}

/**
 * One base of an edited plane, in argument order: an untouched base by its
 * position in the statement's own argument list, or any re-sourced
 * create-mode base.
 */
export type PlaneEditBaseRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | PlaneBaseRef;

export type PlaneEditOptions = EditSessionFields & {
  /** `offset`/`edge` take one base; `mid` takes two. */
  type: 'offset' | 'mid' | 'edge';
  /** Normal offset distance; null renders none. Offset type only. */
  offset: ValueExpr | null;
  /** Rotation in degrees around the X/Y/Z axes ({@link axes}); null renders none. */
  rotateX: ValueExpr | null;
  rotateY: ValueExpr | null;
  rotateZ: ValueExpr | null;
  /** The axes the rotations turn around; `local` renders nothing; an expression writes `axes: <expr>`. */
  rotationAxes: PlaneRotationAxes | FeatureRefValue | FeatureExprValue;
  /** Normalized 0–1 position along the edge (edge type only). */
  position: ValueExpr | null;
  /** Full replacement base list; omitted keeps the statement's own. */
  bases?: PlaneEditBaseRef[];
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the plane statement at `edit` in place. */
export async function applyPlaneEdit(
  edit: FeatureEditTarget,
  options: PlaneEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'plane',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    type: options.type,
    offset: options.offset,
    rotateX: options.rotateX,
    rotateY: options.rotateY,
    rotateZ: options.rotateZ,
    rotationAxes: options.rotationAxes,
    position: options.position,
    bases: options.bases,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * The text edit dialog's path outcome: `none` drops the statement's path
 * argument (back to plain anchored text), `picked` re-sources it from a
 * picked sketch geometry. Keeping the statement's own path is expressed by
 * omitting the field.
 */
export type TextEditPath = { kind: 'none' } | { kind: 'picked'; shapeId: string };

export type TextEditOptions = TextOptionValues & EditSessionFields & {
  /** Path re-target; omitted keeps the statement's own path argument. */
  path?: TextEditPath;
  /** Declarations the number fields committed (`cap = 12`), written before the statement. */
  newVariables?: NewVariable[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the text statement at `edit` in place (no boundary). */
export async function applyTextEdit(
  edit: FeatureEditTarget,
  options: TextEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'text',
    edit,
    expectedStatement: options.expectedStatement,
    text: options.text,
    size: options.size,
    font: options.font,
    weight: options.weight,
    italic: options.italic,
    align: options.align,
    lineSpacing: options.lineSpacing,
    letterSpacing: options.letterSpacing,
    offset: options.offset,
    startAt: options.startAt,
    flip: options.flip,
    path: options.path && { kind: options.path.kind },
    sketchEntities: options.path?.kind === 'picked' ? [{ shapeId: options.path.shapeId }] : undefined,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * Synthesize (and, unless `preview` is set, insert) a `text("…", path)`
 * statement following the picked sketch geometry: the server binds the
 * picked edge's producing statement to a variable and writes the statement —
 * with the dialog's option chains — into the sketch body.
 */
export async function applyTextToPath(
  shapeId: string,
  options: TextOptionValues & { newVariables?: NewVariable[] },
  extras: { preview?: boolean; signal?: AbortSignal } = {},
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'text',
    sketchEntities: [{ shapeId }],
    text: options.text,
    size: options.size,
    font: options.font,
    weight: options.weight,
    italic: options.italic,
    align: options.align,
    lineSpacing: options.lineSpacing,
    letterSpacing: options.letterSpacing,
    offset: options.offset,
    startAt: options.startAt,
    flip: options.flip,
    newVariables: options.newVariables,
    preview: extras.preview,
  }, extras.signal);
}

export type ValueFeatureEditOptions = EditSessionFields & {
  value: ValueExpr;
  /** Edited selector argument list; omitted keeps the statement's verbatim. */
  selectorOverride?: string;
  /** Shell only: rewrites the `.join('<type>')` chain; 'arc' writes none; an expression writes `.join(<expr>)`. */
  joinType?: ShellJoinType | FeatureRefValue | FeatureExprValue;
  /** Chamfer only: second value slot; null returns to the equal-distance form. */
  distance2?: ValueExpr | null;
  /** Chamfer only: `distance2` is an angle in degrees. */
  isAngle?: boolean;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Re-picked selection; omitted keeps the statement's own args. */
  entities?: ApplyFeatureEntity[];
  chains?: ApplyFeatureChain[];
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the shell/fillet/chamfer statement at `edit` in place. */
export async function applyValueFeatureEdit(
  feature: 'shell' | 'fillet' | 'chamfer',
  edit: FeatureEditTarget,
  options: ValueFeatureEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature,
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    value: options.value,
    selectorOverride: options.selectorOverride,
    joinType: options.joinType,
    distance2: options.distance2,
    isAngle: options.isAngle,
    newVariables: options.newVariables,
    entities: options.entities,
    chains: options.chains,
    preview: options.preview,
  }, options.signal);
}

/**
 * The callees the name lookup finds a statement by — the `/sketch-names`
 * endpoint's vocabulary. `'any'` takes the statement at the line whatever
 * its callee.
 */
const NAME_LOOKUP_CALLEES = ['sketch', 'plane', 'axis', 'helix', 'offset', 'repeat', 'any'] as const;

export type NameLookupCallee = typeof NAME_LOOKUP_CALLEES[number];

/** Whether the name lookup can find a statement of this callee. */
export function isNameLookupCallee(callee: string | undefined): callee is NameLookupCallee {
  return (NAME_LOOKUP_CALLEES as readonly string[]).includes(callee ?? '');
}

/**
 * Variable names of the sketch (or plane) statements at the given source
 * lines (dialog labels). Unbound or unresolvable lines come back null;
 * failures degrade to all-null — the labels are cosmetic.
 */
export async function fetchSketchNames(
  lines: number[],
  callee: NameLookupCallee = 'sketch',
): Promise<(string | null)[]> {
  try {
    const res = await engineFetch('api/sketch-names', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ lines, callee }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(body?.names)) {
      return lines.map(() => null);
    }
    return body.names;
  } catch {
    return lines.map(() => null);
  }
}

/**
 * `sibling` = the producing feature's other classified buckets ("Select
 * other"); `loop` = a rim loop, a face's loop an edge lies on, or a face's
 * connected faces of its kind — kept as a chain like `tangent`.
 */
export type SelectionGroupKind = 'tangent' | 'classified' | 'same-type' | 'equal' | 'sibling' | 'loop';

/** One right-click multi-select option: what it's called and what it selects. */
export type SelectionGroup = {
  kind: SelectionGroupKind;
  label: string;
  members: ApplyFeatureEntity[];
};

/** Expand a picked edge/face to its tangent chain on the owning solid. */
export async function expandTangents(
  entity: ApplyFeatureEntity,
  before?: SelectionBoundaryRef,
): Promise<{ members: ApplyFeatureEntity[] } | { error: string }> {
  return selectionQuery('api/selection/expand-tangents', entity, before);
}

/** Expand a picked edge/face to its whole classified bucket. */
export async function expandBucket(
  entity: ApplyFeatureEntity,
  before?: SelectionBoundaryRef,
): Promise<{ members: ApplyFeatureEntity[] } | { error: string }> {
  return selectionQuery('api/selection/expand-bucket', entity, before);
}

/**
 * Whether a picked edge is on a surface's open rim, and the rim loop that
 * holds it when it is (seed included); `members` is empty when `rim` is
 * false — a solid's edge, a surface's interior edge, a face.
 */
export async function expandLoop(
  entity: ApplyFeatureEntity,
  before?: SelectionBoundaryRef,
): Promise<{ rim: boolean; members: ApplyFeatureEntity[] } | { error: string }> {
  return selectionQuery('api/selection/expand-loop', entity, before);
}

/** Every multi-select group a pick can expand to (the right-click menu). */
export async function fetchSelectionGroups(
  entity: ApplyFeatureEntity,
  before?: SelectionBoundaryRef,
): Promise<{ groups: SelectionGroup[] } | { error: string }> {
  return selectionQuery('api/selection/groups', entity, before);
}

async function selectionQuery<T>(
  endpoint: string,
  entity: ApplyFeatureEntity,
  before?: SelectionBoundaryRef,
): Promise<T | { error: string }> {
  try {
    const res = await engineFetch(endpoint, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ entity, before }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { error: body?.error ?? `Request failed (${res.status})` };
    }
    return (body as T) ?? { error: 'Empty server response' };
  } catch {
    return { error: 'Could not reach the FluidCAD server' };
  }
}

/** UI mirror of the server's PickExplanation — only the fields the UI reads. */
export type ExplainedPick = {
  attributed: boolean;
  error?: string;
  expression?: string;
  /**
   * SceneObjectRender.id of the feature that CREATED the picked sub-entity
   * when no bucket attributes it (fillet/chamfer/draft surfaces, faces those
   * ops reshaped). Unset when `producer` is present.
   */
  creatorId?: string;
  /** SceneObjectRender.id of the statement owning the picked solid. */
  solidOwnerId?: string;
  producer?: {
    featureType: string;
    featureName: string;
    /** SceneObjectRender.id of the feature whose bucket claimed the pick. */
    featureId: string;
  };
};

export function explainSelection(
  entities: ApplyFeatureEntity[],
  signal?: AbortSignal,
  before?: SelectionBoundaryRef,
): Promise<{ picks: ExplainedPick[] } | null> {
  return postJson('api/selection/explain', { entities, before }, signal);
}

export function getMaterials(): Promise<Material[] | null> {
  return getJson('api/materials');
}
