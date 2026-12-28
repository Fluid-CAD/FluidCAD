// Sheet metal creates: tab, contour flange, lofted flange, flange, hem, cutout,
// unbend, rebend, bend, jog.

import type { NewVariable, ValueExpr } from './wire';
import { hemOptionFields } from './internal/hem-fields';
import { postApplyFeature } from './internal/apply-feature-request';
import type { CutoutExtent, CutoutThrough, FaceRef, RegionPick } from './ghost';
import type { ApplyFeatureResponse, ExtrudeSketchProfileRef, SketchSourceRef } from './apply-feature';
import type { OperandInputRef, RepeatPlaneRef } from './feature-create';
import type { BendRelief, CornerRelief } from './feature-edit';

// ---------------------------------------------------------------------------
// Tab (sheet metal)
// ---------------------------------------------------------------------------

/** The side of the sketch plane a tab's thickness goes to: the sketch normal's, the other (`.flip()`), or half each (`.symmetric()`). */
export type TabSide = 'one' | 'flip' | 'symmetric';

/** The tab options the dialog edits, shared by create and edit applies. A tab removes nothing. */
export type TabOptionValues = {
  op: 'add' | 'new';
  side: TabSide;
};

export type TabApplyOptions = TabOptionValues & {
  profile: ExtrudeSketchProfileRef;
  /** The picked profile regions, as an extrude's; empty writes no chain. */
  regions?: RegionPick[];
  /** The solid statements the `.scope(…)` chain names; empty writes no chain. */
  scope?: SketchSourceRef[];
  /**
   * The sheet's thickness, as an expression: sent only when the part the
   * statement lands in states no rules. The server then writes
   * `sheetMetal(<thickness>)` first and the tab after it, in one edit.
   */
  thickness?: string;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a `tab(…)`
 * statement consuming a sketch profile. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyTab(options: TabApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'tab',
    op: options.op,
    side: options.side,
    profile: options.profile,
    regions: options.regions,
    scope: options.scope,
    thickness: options.thickness,
    preview: options.preview,
  }, options.signal);
}

// ---------------------------------------------------------------------------
// Contour flange (sheet metal)
// ---------------------------------------------------------------------------

/** Which side of its profile a contour flange's sheet goes to, looking along it from its start. */
export type ContourSide = 'left' | 'right' | 'center';

/** How far a contour flange that starts a part is swept: one distance, two (along the normal, then against it), or one split in two. */
export type ContourFlangeExtent =
  | { kind: 'one'; distance: ValueExpr }
  | { kind: 'two'; distance: ValueExpr; distance2: ValueExpr }
  | { kind: 'symmetric'; distance: ValueExpr };

/**
 * The contour flange options the dialog edits, restated whole by a create
 * and by an edit: starting a part an extent and a side; along edges a
 * placement and the corners' options. A contour flange removes nothing.
 */
export type ContourFlangeOptionValues = {
  op: 'add' | 'new';
  /** Starting a part: how far it is swept; null along edges. */
  extent: ContourFlangeExtent | null;
  /** Starting a part: the side of the profile; `left` (never written) along edges. */
  side: ContourSide;
  /** The radius of the sharp corners' bends, and the K-factor of every bend; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  /** Along edges: how much of each edge it takes; `full` starting a part. */
  placement: FlangePlacement;
  miter: boolean;
  gap: ValueExpr | null;
  cornerRelief: CornerRelief | null;
  /** Declarations the dialog's expression fields committed (`d = 120`). */
  newVariables?: NewVariable[];
};

export type ContourFlangeApplyOptions = ContourFlangeOptionValues & {
  /** The profile sketch; it is always bound to a variable. */
  profile: { filePath: string; line: number; column: number };
  /** The picked edges, in the order picked; empty for one that starts a part. */
  edges: FlangeEdgeRef[];
  /**
   * Starting a part that states no rules: the sheet's thickness, as an
   * expression. The server then writes `sheetMetal(<thickness>)` first.
   */
  thickness?: string;
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a contour
 * flange: `contourFlange(s)` or `contourFlange(s, edges)`, then its chains.
 * Same endpoint and response shape as {@link applyFeature}.
 */
export async function applyContourFlange(options: ContourFlangeApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'contour-flange',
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
    thickness: options.thickness,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

// ---------------------------------------------------------------------------
// Lofted flange (sheet metal)
// ---------------------------------------------------------------------------

/** Which side of its profiles a lofted flange's thickness goes to. */
export type LoftSide = 'outside' | 'inside' | 'center';

/** A point of the model, as `.rip([x, y, z])` writes it. */
export type RipPoint = [number, number, number];

/**
 * The lofted flange options the dialog edits, restated whole by a create
 * and by an edit. A lofted flange removes nothing.
 */
export type LoftedFlangeOptionValues = {
  op: 'add' | 'new';
  /** The bends per curved region — `.facets(n)`; null takes them from the tolerance. Never beside a tolerance. */
  facets: ValueExpr | null;
  /** How far a facet may stand off its curve — `.tolerance(t)`; null is the engine's default. */
  tolerance: ValueExpr | null;
  /** Curved regions kept smooth where they are a cone or a cylinder — `.rolled()`. */
  rolled: boolean;
  side: LoftSide;
  /** The K-factor of every bend; null follows the rules. */
  kFactor: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`n = 12`). */
  newVariables?: NewVariable[];
};

export type LoftedFlangeApplyOptions = LoftedFlangeOptionValues & {
  /** The two profile sketches, in the statement's order; each is always bound to a variable. */
  profile: { filePath: string; line: number; column: number };
  second: { filePath: string; line: number; column: number };
  /** Where closed profiles are split — `.rip([x, y, z])`; null is the engine's default place. */
  rip: RipPoint | null;
  /**
   * In a part that states no rules: the sheet's thickness, as an
   * expression. The server then writes `sheetMetal(<thickness>)` first.
   */
  thickness?: string;
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a lofted
 * flange: `loftedFlange(a, b)`, then its chains. Same endpoint and response
 * shape as {@link applyFeature}.
 */
export async function applyLoftedFlange(options: LoftedFlangeApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'lofted-flange',
    op: options.op,
    profile: options.profile,
    second: options.second,
    facets: options.facets,
    tolerance: options.tolerance,
    rolled: options.rolled,
    rip: options.rip,
    side: options.side,
    kFactor: options.kFactor,
    thickness: options.thickness,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

// ---------------------------------------------------------------------------
// Flange (sheet metal)
// ---------------------------------------------------------------------------

/** Where a flange sits relative to the plane of its edge: its outer face in it, its inner face in it, or the bend starting at it. */
export type FlangePosition = 'material-inside' | 'material-outside' | 'bend-outside';

/** What a flange's length is measured from: the outer virtual corner, the inner one, or the end of the bend. */
export type FlangeMeasure = 'outer' | 'inner' | 'bend';

/** An edge a flange grows from, or the narrow face picked for it: one viewport pick. */
export type FlangeEdgeRef = { kind: 'edge' | 'face'; shapeId: string; index: number };

/**
 * How much of its edge a flange takes: all of it, a width centred on it
 * (`.width(w)`), a width at a distance from the edge's start or end
 * (`.width(w).offset(o)` / `.offset(o, "end")`), or what two distances from
 * the ends leave (`.inset(a, b)`).
 */
export type FlangePlacement =
  | { kind: 'full' }
  | { kind: 'centred'; width: ValueExpr }
  | { kind: 'start' | 'end'; width: ValueExpr; offset: ValueExpr }
  | { kind: 'both'; start: ValueExpr; end: ValueExpr };

/** A flange's own bend relief, overriding the rules': its type, and the sizes given — a tear takes none. */
export type FlangeRelief = { type: BendRelief; depth?: ValueExpr | null; width?: ValueExpr | null };

/** The flange options the dialog edits, restated whole by a create and by an edit. A flange removes nothing. */
export type FlangeOptionValues = {
  op: 'add' | 'new';
  /** Null writes no `.angle()`, as a literal 90 does. */
  angle: ValueExpr | null;
  flip: boolean;
  position: FlangePosition;
  /** Never anything but `'outer'` beside an up-to target (refused, 400). */
  from: FlangeMeasure;
  /** This bend's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  placement: FlangePlacement;
  /** Null follows the rules. */
  relief: FlangeRelief | null;
  /** Whether walls meeting at an outside corner are mitred; false writes `.miter(false)`. */
  miter: boolean;
  /** The gap between walls that meet at a corner; null follows the rules. */
  gap: ValueExpr | null;
  /** The corner relief; null follows the rules. */
  cornerRelief: CornerRelief | null;
  /** Declarations the dialog's expression fields committed (`w = 50`). */
  newVariables?: NewVariable[];
};

export type FlangeApplyOptions = FlangeOptionValues & {
  /** The picked edges, in the order picked: one or more. */
  edges: FlangeEdgeRef[];
  /** The length; null exactly when `upTo` is given. */
  length: ValueExpr | null;
  /** The target the wall ends on — the mirror's plane shapes; a face is written as its selector, an origin plane as its name. */
  upTo: RepeatPlaneRef | null;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a flange:
 * `flange(length, edges)`, or `flange(edges).upTo(target)`, then its chains
 * in canonical order, each only when set. The edges are written as
 * accessors of the statements that made them (one, or a list), which gain
 * a `const` when unnamed. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyFlange(options: FlangeApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'flange',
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

// ---------------------------------------------------------------------------
// Hem (sheet metal)
// ---------------------------------------------------------------------------

/** The shape of a hem's fold: flat over the wall, a gap apart, curled with its flat back down, or curled alone. */
export type HemType = 'closed' | 'open' | 'teardrop' | 'rolled';

/** Where a hem sits against the plane of its edge: the fold's outside in it (the part keeps its size), or the fold starting at it. */
export type HemPosition = 'inside' | 'outside';

/** The hem options the dialog edits, restated whole by a create and by an edit. A hem takes no operation. */
export type HemOptionValues = {
  type: HemType;
  /** The distance between the wall and the returning flat; null for the type's default. Never sent for a roll. */
  gap: ValueExpr | null;
  /** A teardrop's or a roll's inside radius; null takes the rules' (a roll needs one). Never sent for a closed or open hem. */
  radius: ValueExpr | null;
  /** How far a roll turns; null writes no `.angle()` (270). Only for a roll. */
  angle: ValueExpr | null;
  flip: boolean;
  position: HemPosition;
  /** This hem's own K-factor; null follows the rules. */
  kFactor: ValueExpr | null;
  placement: FlangePlacement;
  /** Null follows the rules. */
  relief: FlangeRelief | null;
  /** Whether hems meeting at an outside corner are mitred; false writes `.miter(false)`. */
  miter: boolean;
  /** Declarations the dialog's expression fields committed (`w = 50`). */
  newVariables?: NewVariable[];
};

export type HemApplyOptions = HemOptionValues & {
  /** The picked edges, in the order picked: one or more. */
  edges: FlangeEdgeRef[];
  /** The length; null exactly for a roll. */
  length: ValueExpr | null;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a hem:
 * `hem(length, edges)`, or `hem(edges)` for a roll, then its chains in
 * canonical order, each only when set. The edges are written as a
 * flange's. Same endpoint and response shape as {@link applyFeature}.
 */
export async function applyHem(options: HemApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'hem',
    edges: options.edges,
    length: options.length,
    ...hemOptionFields(options),
    preview: options.preview,
  }, options.signal);
}

/**
 * The cut-out options the dialog edits, shared by create and edit applies:
 * each one of the statement's words, sent only when it is not the default
 * — the server reads one left out as the default, and writes no chain for it.
 */
export type CutoutOptionValues = {
  /** Omitted for 'union'. */
  extent?: CutoutExtent;
  /** Omitted for 'all'. */
  through?: CutoutThrough;
};

export type CutoutApplyOptions = CutoutOptionValues & {
  /** The profile sketch; it is always bound to a variable. */
  profile: SketchSourceRef;
  /** Solid statements the removal is scoped to; empty or omitted cuts every part it meets. */
  scope?: SketchSourceRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a cut-out:
 * `cutout(s)`, then `.extent(…)` and `.through(…)` when not the default,
 * and `.scope(…)`. Same endpoint and response shape as {@link applyFeature}.
 */
export async function applyCutout(options: CutoutApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'cutout',
    profile: options.profile,
    extent: options.extent,
    through: options.through,
    scope: options.scope,
    preview: options.preview,
  }, options.signal);
}

export type UnbendApplyOptions = {
  /** The curved faces of the bends to lay flat, or `all` for every bend of the part (`unbend()`). */
  bends: FaceRef[] | 'all';
  /** The face of the wall that stays in place (`.fixed(…)`); omitted or null keeps the part's first wall there. */
  fixed?: FaceRef | null;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) an unbend:
 * `unbend()` for every bend of the part, else `unbend(<bends>)` with the
 * picked faces synthesized into selectors, then `.fixed(<face>)`. Same
 * endpoint and response shape as {@link applyFeature}.
 */
export async function applyUnbend(options: UnbendApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'unbend',
    bends: options.bends,
    fixed: options.fixed ?? null,
    preview: options.preview,
  }, options.signal);
}

export type RebendApplyOptions = {
  /** The unbend statement to fold back; it is always bound to a variable. */
  unbend: SketchSourceRef;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a rebend:
 * `rebend(ub)`, the unbend bound to its variable. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyRebend(options: RebendApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'rebend',
    unbend: options.unbend,
    preview: options.preview,
  }, options.signal);
}

// ---------------------------------------------------------------------------
// Bend (sheet metal)
// ---------------------------------------------------------------------------

/** Which side of a bend's line stays where it is: the one with more material, or the other. */
export type BendKeep = 'larger' | 'other';

/** Where a bend sits on its line: centred on it, starting at it (the strip on the side that moves), or ending at it. */
export type BendAlign = 'center' | 'start' | 'end';

/** The sides a bend keeps, the default first. */
export const BEND_KEEPS: readonly BendKeep[] = ['larger', 'other'];

/** The alignments of a bend on its line, the default first. */
export const BEND_ALIGNS: readonly BendAlign[] = ['center', 'start', 'end'];

/** The bend options the dialog edits, restated whole by a create and by an edit: each left at its default writes no chain. */
export type BendOptionValues = {
  /** Null writes no `.angle()`, as a literal 90 does. */
  angle: ValueExpr | null;
  flip: boolean;
  keep: BendKeep;
  align: BendAlign;
  /** This bend's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`a = 45`). */
  newVariables?: NewVariable[];
};

export type BendApplyOptions = BendOptionValues & {
  /**
   * The lines row's picks, in pick order: a line of a sketch on its own (its
   * sketch and its own statement), a curve or a sketch whole by statement, a
   * straight edge by viewport address. At least one.
   */
  lines: OperandInputRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a bend —
 * `bend(line)`, or `bend([l1, l2])` for several, named `Bend n`, then
 * `.angle()`, `.flip()`, `.keep('other')`, `.align()`, `.radius()` and
 * `.kFactor()`, each only when set. A line of a sketch is exported from its
 * sketch first and written through it (`s.geometries.l1`); edges are written
 * as a selector of the statement that made them. Same endpoint and response
 * shape as {@link applyFeature}; a face among the lines is refused (400).
 */
export async function applyBend(options: BendApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'bend',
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

// ---------------------------------------------------------------------------
// Jog (sheet metal)
// ---------------------------------------------------------------------------

/** Which side of a jog's line stays where it is: the one with more material, or the other. */
export type JogKeep = 'larger' | 'other';

/**
 * What a jog's offset is measured between: the two skins that face each
 * other across the step (inside), the skins on the same side of the sheet —
 * how far the sheet moves — (outside), or the two outermost skins (overall).
 */
export type JogMeasure = 'inside' | 'outside' | 'overall';

/** The sides a jog keeps, the default first. */
export const JOG_KEEPS: readonly JogKeep[] = ['larger', 'other'];

/** What a jog's offset may be measured between, the default first. */
export const JOG_MEASURES: readonly JogMeasure[] = ['inside', 'outside', 'overall'];

/** The jog options the dialog edits, restated whole by a create and by an edit: each left at its default writes no chain. */
export type JogOptionValues = {
  /** How far the far side steps — the call's second argument, always written. */
  offset: ValueExpr;
  measure: JogMeasure;
  /** Null writes no `.angle()`, as a literal 90 does. */
  angle: ValueExpr | null;
  flip: boolean;
  keep: JogKeep;
  /** The far side keeps its place and the flat grows (`.fixedLength()`); false preserves material. */
  fixedLength: boolean;
  /** This jog's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`o = 5`). */
  newVariables?: NewVariable[];
};

export type JogApplyOptions = JogOptionValues & {
  /**
   * The line row's one pick: a line of a sketch on its own (its sketch and
   * its own statement), a curve whole by statement, a straight edge by
   * viewport address. Exactly one: the server refuses two (400).
   */
  line: OperandInputRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a jog —
 * `jog(line, offset)`, named `Jog n`, then `.measure()`, `.angle()`,
 * `.flip()`, `.keep('other')`, `.fixedLength()`, `.radius()` and
 * `.kFactor()`, each only when set. A line of a sketch is exported from its
 * sketch first and written through it (`s.geometries.l1`); an edge is
 * written as a selector of the statement that made it. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyJog(options: JogApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'jog',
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
