// The parsed shape of an editable feature statement and the callees/chain members that make one.

import type { TSNode } from '../../code-editor/index.ts';
import { decomposeChain, type ChainSegment } from '../ast/chain.ts';
import { insideSketchCallback } from '../ast/nodes.ts';
import type { BooleanKind } from '../features/boolean.ts';
import type { BridgeContinuity } from '../features/bridge.ts';
import type { BendRelief, CornerRelief } from '../features/sheet-metal-rules.ts';
import type { FillContinuity, FillOp } from '../features/fill.ts';
import type { DeleteFaceMode } from '../features/delete-face.ts';
import type { ConnectorOffsetSpec, ConnectorRotateSpec } from '../features/connector.ts';
import type { ExtrudeTargetKind } from '../features/extrude.ts';
import type { LoftConditionSpec } from '../features/loft.ts';
import type { ParsedPlaneBase, PlaneRotationAxes } from '../features/plane.ts';
import type { ProjectionKeep, ProjectionMode } from '../features/projected-curve.ts';
import type { ProjectionOp } from '../features/projection.ts';
import type { ShellJoinSlot } from '../features/shell.ts';
import type { ParsedHole } from '../features/hole.ts';
import type { ParsedCustomFeature } from '../features/custom.ts';
import type { SplitKeepSlot } from '../features/split.ts';
import type { FlangeMeasure, FlangePosition } from '../../../../lib/dist/features/sheet-metal/flange-geometry.js';
import type { FlangeOperation, ParsedFlangePlacement } from '../features/flange.ts';
import type { ContourFlangeOperation, ContourFlangeSide, ParsedContourFlangeExtent } from '../features/contour-flange.ts';
import type { LoftedFlangeOperation, LoftedFlangeSide, RipPoint } from '../features/lofted-flange.ts';
import type { BendAlign, BendKeep } from '../features/bend.ts';
import type { JogKeep, JogMeasureWord } from '../features/jog.ts';
import type { HemPosition, HemType } from '../../../../lib/dist/oc/sheet-metal/hem-section.js';
import type { TabOperation, TabSide } from '../features/tab.ts';
import type { CutoutExtent, CutoutThrough } from '../features/cutout.ts';
import type { TextAlignment } from '../features/text.ts';
import type { RegionName, ValueExpr } from '../value-expr.ts';
import type { BooleanSlot, ChoiceSlot, TextSlot } from '../value-slots.ts';

/** Feature kinds whose statements the edit dialogs can rewrite in place. */
export type EditableFeatureKind = 'extrude' | 'sweep' | 'loft' | 'shell' | 'fillet' | 'chamfer' | 'revolve' | 'text' | 'wrap' | 'sketch' | 'repeat' | 'copy' | 'mirror' | 'rotate' | 'translate' | 'boolean' | 'helix' | 'plane' | 'offset' | 'project' | 'rib' | 'connector' | 'hole' | 'split' | 'color' | 'intersection-curve' | 'projected-curve' | 'offset-curve' | 'bridge' | 'curve' | 'thicken' | 'offset-surface' | 'fill' | 'delete-face' | 'sheet-metal-rules' | 'tab' | 'flange' | 'contour-flange' | 'lofted-flange' | 'bend' | 'jog' | 'hem' | 'cutout' | 'unbend' | 'rebend';

/**
 * A statement's parsed `.scope(…)` chain, shared by every feature that
 * writes one (rib, extrude, sweep, loft, revolve, thicken). `scopeTexts`
 * carries the argument expressions verbatim; `scopeRefs` (same length)
 * carries the source location of the feature statement each argument
 * references — a plain identifier's bound call — or null when it names
 * none; it lets the edit dialog seed scope chips as their solid rows.
 */
export type ParsedScopeChain = {
  /** `.scope(…)` argument texts, verbatim; empty when the chain is absent. */
  scopeTexts: string[];
  /** Statement location per argument, or null (same length as `scopeTexts`). */
  scopeRefs: ({ line: number; column: number } | null)[];
};

export type ParsedRegionChain = {
  /** `.region(…)` arguments — declared region names; empty when the chain is absent or bare. */
  regions: RegionName[];
};

/**
 * A statement's parsed `.surface()` chain, for every profile feature that
 * has one. `surface` is true on a statement that chains it and absent on
 * every other — as the engine's timeline payload carries it — so a solid's
 * reading is what it was before the chain existed.
 */
export type ParsedSurfaceChain = {
  surface?: true;
};

/**
 * An existing statement's dialog-editable reading. Argument expressions the
 * dialogs don't edit (profiles, paths, selector args) are carried as
 * verbatim source text and re-emitted unchanged; numeric options must be
 * plain literals — a variable distance is edited through the params panel,
 * not this dialog.
 */
export type ParsedFeatureStatement =
  | (ParsedScopeChain & ParsedRegionChain & ParsedSurfaceChain & {
    feature: 'extrude';
    /** The operation; `new` for a surface, which is always a body of its own. */
    op: 'add' | 'remove' | 'new';
    /** null = through-all remove (`cut()` with no distance). */
    distance: ValueExpr | null;
    /** Second distance of a two-distance `extrude(d1, d2)`, or null. */
    distance2: ValueExpr | null;
    symmetric: boolean;
    /** `.draft(angle)` taper in degrees, or null when the chain is absent. */
    draft: ValueExpr | null;
    /** `.endOffset(value)` pull-back, or null when the chain is absent. */
    endOffset: ValueExpr | null;
    /** `.drill(flag)`: the flag, or the expression computing it; true when the chain is absent or bare. */
    drill: BooleanSlot;
    thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
    /**
     * Trailing profile argument text, or null for implicit consumption: a
     * sketch's variable (`s`), a face's selector, or — of a surface — a
     * curve's variable or the selector of its edges (`c`, `e.endEdges()`).
     */
    profileText: string | null;
    /**
     * Of a surface given several profiles, the arguments one by one, in the
     * order written (`profileText` holds them joined, as the statement
     * writes them). Absent for a statement with one profile or none, whose
     * reading is as it was: see {@link profileArguments}.
     */
    profileTexts?: string[];
    /** Up-to-face target argument text, or null for a distance extrude. */
    toFaceText: string | null;
    /**
     * The target's kind — a picked face's selector, or the first/last-face
     * literal; null for a distance extrude.
     */
    toFaceKind: ExtrudeTargetKind | null;
  })
  | (ParsedScopeChain & {
    feature: 'rib';
    op: 'add' | 'remove' | 'new';
    /** Wall thickness; the sign picks the side of the sketch plane. */
    thickness: ValueExpr;
    parallel: boolean;
    extend: boolean;
    /** `.draft(angle)` taper in degrees, or null when the chain is absent. */
    draft: ValueExpr | null;
    /** Trailing spine argument text (`s`), or null for implicit consumption. */
    spineText: string | null;
  })
  | ParsedHole
  /** A custom feature's statement, read by the call shape its catalog entry declares. */
  | ParsedCustomFeature
  | (ParsedScopeChain & ParsedRegionChain & ParsedSurfaceChain & {
    feature: 'sweep';
    /** The operation; `new` for a surface, which is always a body of its own. */
    op: 'add' | 'remove' | 'new';
    thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
    /** `.extend('start', …)` lead-in, or null when the chain is absent. */
    extendStart: ValueExpr | null;
    /** `.extend('end', …)` run-out, or null when the chain is absent. */
    extendEnd: ValueExpr | null;
    /** Path argument text, verbatim (`p`, `e.sideEdges(1)`). */
    pathText: string;
    /**
     * Profile argument text after the path, or null for implicit
     * consumption: a sketch's variable (`s`), or — of a surface — a curve's
     * variable, the selector of its edges or an entity of a sketch (`c`,
     * `e.endEdges()`, `s.geometries.l1`).
     */
    profileText: string | null;
    /**
     * Of a surface given several profiles, the arguments one by one, in the
     * order written (`profileText` holds them joined, as the statement
     * writes them). Absent for a statement with one profile or none, whose
     * reading is as it was: see {@link profileArguments}.
     */
    profileTexts?: string[];
  })
  | (ParsedRegionChain & {
    feature: 'wrap';
    op: 'add' | 'remove' | 'new';
    /** Pad thickness along the surface normal (always positive). */
    thickness: ValueExpr;
    /** Sketch argument text, verbatim (`s`). */
    sketchText: string;
    /** Target face argument text, verbatim (`e.sideFaces(0)`). */
    faceText: string;
  })
  | (ParsedScopeChain & ParsedRegionChain & ParsedSurfaceChain & {
    feature: 'revolve';
    /** The operation; `new` for a surface, which is always a body of its own. */
    op: 'add' | 'remove' | 'new';
    /** Sweep angle in degrees; null = omitted (the 360° API default). */
    angle: ValueExpr | null;
    /** `.symmetric()` chained on the statement. */
    symmetric: boolean;
    thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
    /** Axis argument text, verbatim (`'z'`, `a`, `axis(e.edges(3))`). */
    axisText: string;
    /**
     * Trailing profile argument text, or null for implicit consumption: a
     * sketch's variable (`s`), or — of a surface — a curve's variable or the
     * selector of its edges (`c`, `e.endEdges()`).
     */
    profileText: string | null;
    /**
     * Of a surface given several profiles, the arguments one by one, in the
     * order written (`profileText` holds them joined, as the statement
     * writes them). Absent for a statement with one profile or none, whose
     * reading is as it was: see {@link profileArguments}.
     */
    profileTexts?: string[];
  })
  | {
    feature: 'helix';
    /** Source argument text, verbatim (`'z'`, `a`, `axis(e.edges(3))`, `e.sideFaces(0)`). */
    sourceText: string;
    /** The tab the dialog opens on — a face selector reads as 'face', all else 'axis'. */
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
    /** The statement each first operand names, by call site, or null (same length as `firstTexts`). */
    firstRefs: ({ line: number; column: number } | null)[];
    /** The second argument's operands, verbatim. */
    secondTexts: string[];
    /** The statement each second operand names, or null (same length as `secondTexts`). */
    secondRefs: ({ line: number; column: number } | null)[];
    /** The first argument as written — what a kept slot writes back. */
    firstArg: string;
    /** The second argument as written. */
    secondArg: string;
  }
  | {
    feature: 'projected-curve';
    /** The source argument's operands, verbatim: a list's elements, or the bare expression. */
    sourceTexts: string[];
    /** The statement each source operand names, by call site, or null (same length as `sourceTexts`). */
    sourceRefs: ({ line: number; column: number } | null)[];
    /** The target argument's operands, verbatim. */
    targetTexts: string[];
    /** The statement each target operand names, or null (same length as `targetTexts`). */
    targetRefs: ({ line: number; column: number } | null)[];
    /** The source argument as written — what a kept slot writes back. */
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
    /** The distance — a number, or the expression computing it; its sign picks the side (positive to the left of the edges). */
    distance: ValueExpr;
    /** The distance argument as written — what an edit that leaves the distance writes back. */
    distanceArg: string;
    /** The edges argument's operands, verbatim: a list's elements, or the bare expression. */
    edgesTexts: string[];
    /** The statement each edges operand names, by call site, or null (same length as `edgesTexts`). */
    edgesRefs: ({ line: number; column: number } | null)[];
    /** The `on` option's operands, verbatim; a shorthand `{ on }` reads as its variable. */
    onTexts: string[];
    /** The statement each `on` operand names, or null (same length as `onTexts`). */
    onRefs: ({ line: number; column: number } | null)[];
    /** The edges argument as written — what a kept row writes back. */
    edgesArg: string;
    /** The `on` option's value as written (`on` for the shorthand). */
    onArg: string;
  }
  | {
    feature: 'offset-surface';
    /** The distance — a number, or the expression computing it; its sign picks the side (positive along the faces' normals), zero a copy. */
    distance: ValueExpr;
    /** The distance argument as written — what an edit that leaves the distance writes back. */
    distanceArg: string;
    /**
     * The faces, verbatim: each argument after the distance, a list's
     * elements; none for a statement that offsets the `select(…)` written
     * before it.
     */
    facesTexts: string[];
    /** The statement each face operand names, by call site, or null (same length as `facesTexts`). */
    facesRefs: ({ line: number; column: number } | null)[];
    /** The arguments after the distance as written, from the first to the last, empty for none — what a kept row writes back. */
    facesArg: string;
  }
  | (ParsedScopeChain & {
    feature: 'thicken';
    /** The operation its chains name; an add when neither `.remove()` nor `.new()` (`.add()` reads as it). */
    op: 'add' | 'remove' | 'new';
    /** The thickness — a number, or the expression computing it; its sign picks the side (positive along the faces' normals). */
    thickness: ValueExpr;
    /** The thickness argument as written — what an edit that leaves the thickness writes back. */
    thicknessArg: string;
    /** `.symmetric()` chained on the statement: half the thickness to each side. */
    symmetric: boolean;
    /** The surfaces argument's operands, verbatim: a list's elements, or the bare expression. */
    surfacesTexts: string[];
    /** The statement each surfaces operand names, by call site, or null (same length as `surfacesTexts`). */
    surfacesRefs: ({ line: number; column: number } | null)[];
    /** The surfaces argument as written — what a kept row writes back. */
    surfacesArg: string;
  })
  | {
    feature: 'fill';
    /** How the fill meets the faces beside its boundary: 'g0' when `.continuity()` is absent. */
    continuity: FillContinuity;
    /** 'new' when it chains `.new()` (a surface of its own), else 'add' (joined to the surfaces whose rim it runs along). */
    op: FillOp;
    /** The boundary's pieces, verbatim: each argument, a list's elements. */
    boundaryTexts: string[];
    /** The statement each boundary piece names, by call site, or null (same length as `boundaryTexts`). */
    boundaryRefs: ({ line: number; column: number } | null)[];
    /** The arguments as written, from the first piece to the last — what a kept row writes back. */
    boundaryArg: string;
    /** The `.adjacent(…)` faces, verbatim: each argument, a list's elements; none when the chain is absent. */
    adjacentTexts: string[];
    /** The statement each adjacent operand names, or null (same length as `adjacentTexts`). */
    adjacentRefs: ({ line: number; column: number } | null)[];
    /** The `.adjacent(…)` arguments as written, empty when the chain is absent. */
    adjacentArg: string;
    /** The `.guides(…)` points and curves, verbatim, in the order written; none when the chain is absent. */
    guidesTexts: string[];
    /** The statement each guide names, or null (same length as `guidesTexts`). */
    guidesRefs: ({ line: number; column: number } | null)[];
    /** The `.guides(…)` arguments as written, empty when the chain is absent. */
    guidesArg: string;
  }
  | {
    feature: 'delete-face';
    /** What happens to the gap the faces leave: 'heal' when `.mode()` is absent. */
    mode: DeleteFaceMode;
    /**
     * The faces, verbatim: each argument, a list's elements; none for a
     * statement that deletes the `select(…)` written before it.
     */
    facesTexts: string[];
    /** The statement each face operand names, by call site, or null (same length as `facesTexts`). */
    facesRefs: ({ line: number; column: number } | null)[];
    /** The arguments as written, from the first to the last, empty for none — what a kept row writes back. */
    facesArg: string;
  }
  | {
    /** The composite curve, `curve(...parts)` — not an operand row's kind. */
    feature: 'curve';
    /** The pieces, verbatim, one per argument, in the order written: the order the curve is walked in. */
    partsTexts: string[];
    /** The statement each piece names, by call site, or null (same length as `partsTexts`). */
    partsRefs: ({ line: number; column: number } | null)[];
    /** The argument list as written, from the first piece to the last — what an edit that keeps the pieces writes back. */
    partsArg: string;
  }
  | (ParsedScopeChain & ParsedRegionChain & {
    feature: 'tab';
    op: TabOperation;
    /** `.flip()` / `.symmetric()` as the one choice they make; both read as `symmetric`. */
    side: TabSide;
    /** The profile argument text (`s`), or null for implicit consumption. */
    profileText: string | null;
    /** The argument of `.rules(…)`, kept as written by an edit; null when the chain is absent. */
    rulesText: string | null;
  })
  | {
    feature: 'flange';
    op: FlangeOperation;
    /** The edge argument as written — one selector (`tb.endEdges(1)`, `tb.endEdges()`) or a list (`[a, b]`): what an edit that keeps the edges writes back. */
    edgeText: string;
    /** The length argument as written; null for a wall that ends on `.upTo(…)`. */
    lengthText: string | null;
    /** The argument of `.upTo(…)` as written; null for a wall with a length. */
    upToText: string | null;
    /** The argument of `.angle(…)` as written; null when the chain is absent (90). */
    angleText: string | null;
    flip: boolean;
    /** 'material-inside' when `.position()` is absent. */
    position: FlangePosition;
    /** 'outer' when `.from()` is absent. */
    from: FlangeMeasure;
    /** The arguments of `.radius(…)` and `.kFactor(…)` as written; null when the rules give them. */
    radiusText: string | null;
    kFactorText: string | null;
    /** `.width()`, `.offset()` and `.inset()` as the one placement they make, each value as written. */
    placement: ParsedFlangePlacement;
    /** `.relief(type, { depth, width })`: the type and each size as written; null when the rules give the relief. */
    relief: { type: BendRelief; depthText: string | null; widthText: string | null } | null;
    /** False for `.miter(false)`: walls meeting at a corner end square; true when the chain is absent. */
    miter: boolean;
    /** The argument of `.gap(…)` as written; null when the rules give the gap. */
    gapText: string | null;
    /** `.cornerRelief(type)`; null when the rules give the corner relief. */
    cornerRelief: CornerRelief | null;
    /** The argument of `.rules(…)`, kept as written by an edit; null when the chain is absent. */
    rulesText: string | null;
  }
  | {
    feature: 'contour-flange';
    op: ContourFlangeOperation;
    /** The profile argument as written (`s`). */
    profileText: string;
    /** The edge argument as written — one selector or a list —; null for one that starts a part. */
    edgeText: string | null;
    /** `.distance(…)` and `.symmetric()` as the one extent they make, each value as written; null without `.distance()`. */
    extent: ParsedContourFlangeExtent | null;
    /** 'left' when `.side()` is absent. */
    side: ContourFlangeSide;
    /** The arguments of `.radius(…)` and `.kFactor(…)` as written; null when the rules give them. */
    radiusText: string | null;
    kFactorText: string | null;
    /** `.width()`, `.offset()` and `.inset()` as the one placement they make, each value as written. */
    placement: ParsedFlangePlacement;
    /** False for `.miter(false)`; true when the chain is absent. */
    miter: boolean;
    /** The argument of `.gap(…)` as written; null when the rules give the gap. */
    gapText: string | null;
    /** `.cornerRelief(type)`; null when the rules give the corner relief. */
    cornerRelief: CornerRelief | null;
    /** The argument of `.rules(…)`, kept as written by an edit; null when the chain is absent. */
    rulesText: string | null;
  }
  | {
    feature: 'lofted-flange';
    op: LoftedFlangeOperation;
    /** The two profile arguments as written (`a`, `b`). */
    profileText: string;
    secondText: string;
    /** The arguments of `.facets(…)` and `.tolerance(…)` as written; null when the chain is absent. Never both. */
    facetsText: string | null;
    toleranceText: string | null;
    /** True for `.rolled()`. */
    rolled: boolean;
    /** The argument of `.rip(…)` as written; null when the chain is absent. */
    ripText: string | null;
    /** The rip as the point it names when written as three plain numbers; null otherwise. */
    rip: RipPoint | null;
    /** 'outside' when `.side()` is absent. */
    side: LoftedFlangeSide;
    /** The argument of `.kFactor(…)` as written; null when the rules give it. */
    kFactorText: string | null;
    /** The argument of `.rules(…)`, kept as written by an edit; null when the chain is absent. */
    rulesText: string | null;
  }
  | {
    feature: 'hem';
    /** The edge argument as written — one selector (`tb.endEdges(1)`, `tb.endEdges()`) or a list (`[a, b]`): what an edit that keeps the edges writes back. */
    edgeText: string;
    /** The length argument as written; null for the edges alone, a roll's form. */
    lengthText: string | null;
    /** 'closed' when `.type()` is absent. */
    type: HemType;
    /** The arguments of `.gap(…)`, `.radius(…)` and `.angle(…)` as written; null when the chain is absent (the type's default). */
    gapText: string | null;
    radiusText: string | null;
    angleText: string | null;
    flip: boolean;
    /** 'inside' when `.position()` is absent. */
    position: HemPosition;
    /** The argument of `.kFactor(…)` as written; null when the rules give it. */
    kFactorText: string | null;
    /** `.width()`, `.offset()` and `.inset()` as the one placement they make, each value as written. */
    placement: ParsedFlangePlacement;
    /** `.relief(type, { depth, width })`: the type and each size as written; null when the rules give the relief. */
    relief: { type: BendRelief; depthText: string | null; widthText: string | null } | null;
    /** False for `.miter(false)`: hems meeting at a corner end square; true when the chain is absent. */
    miter: boolean;
    /** The argument of `.rules(…)`, kept as written by an edit; null when the chain is absent. */
    rulesText: string | null;
  }
  | (ParsedScopeChain & {
    feature: 'cutout';
    /** The sketch argument as written; null for `cutout()`, which takes the last sketch. */
    profileText: string | null;
    /** 'union' when `.extent()` is absent. */
    extent: CutoutExtent;
    /** 'all' when `.through()` is absent. */
    through: CutoutThrough;
  })
  | {
    feature: 'unbend';
    /** The bends argument as written; null for `unbend()`, every bend of the part. */
    bendsText: string | null;
    /** The argument of `.fixed(…)` as written; null when the statement leaves the part's first wall in place. */
    fixedText: string | null;
    /** The argument of `.rules(…)`, kept as written by an edit; null when the chain is absent. */
    rulesText: string | null;
  }
  | {
    feature: 'rebend';
    /** The unbend argument as written; null for `rebend()`, the nearest open unbend before it. */
    unbendText: string | null;
  }
  | {
    feature: 'bend';
    /** The lines, verbatim: the one argument, or a list's elements. */
    linesTexts: string[];
    /** The statement each line names, by call site, or null (same length as `linesTexts`). */
    linesRefs: ({ line: number; column: number } | null)[];
    /** The argument as written — what a kept row writes back. */
    linesArg: string;
    /** The argument of `.angle(…)` as written; null when the chain is absent (90). */
    angleText: string | null;
    flip: boolean;
    /** 'larger' when `.keep()` is absent. */
    keep: BendKeep;
    /** 'center' when `.align()` is absent. */
    align: BendAlign;
    /** The arguments of `.radius(…)` and `.kFactor(…)` as written; null when the rules give them. */
    radiusText: string | null;
    kFactorText: string | null;
    /** The argument of `.rules(…)`, kept as written by an edit; null when the chain is absent. */
    rulesText: string | null;
  }
  | {
    feature: 'jog';
    /** The line, verbatim: the first argument, one operand. */
    lineTexts: string[];
    /** The statement the line names, by call site, or null (same length as `lineTexts`). */
    lineRefs: ({ line: number; column: number } | null)[];
    /** The argument as written — what a kept row writes back. */
    lineArg: string;
    /** The offset — a number, or the expression computing it — and as written. */
    offset: ValueExpr;
    offsetArg: string;
    /** 'inside' when `.measure()` is absent. */
    measure: JogMeasureWord;
    /** The argument of `.angle(…)` as written; null when the chain is absent (90). */
    angleText: string | null;
    flip: boolean;
    /** 'larger' when `.keep()` is absent. */
    keep: JogKeep;
    /** `.fixedLength()`; false preserves material. */
    fixedLength: boolean;
    /** The arguments of `.radius(…)` and `.kFactor(…)` as written; null when the rules give them. */
    radiusText: string | null;
    kFactorText: string | null;
    /** The argument of `.rules(…)`, kept as written by an edit; null when the chain is absent. */
    rulesText: string | null;
  }
  | {
    feature: 'sheet-metal-rules';
    /** The thickness — a number, or the expression computing it. */
    thickness: ValueExpr;
    /** `.radius(…)`; null when the chain is absent and the radius follows the thickness. */
    radius: ValueExpr | null;
    /** `.kFactor(…)`; null when absent. */
    kFactor: ValueExpr | null;
    /** `.relief(…)`; `'rectangle'` when absent. */
    relief: BendRelief;
    /** The `depth` of `.reliefSize({ … })`; null when absent. */
    reliefDepth: ValueExpr | null;
    /** The `width` of `.reliefSize({ … })`; null when absent. */
    reliefWidth: ValueExpr | null;
    /** `.cornerRelief(…)`; `'square'` when absent. */
    cornerRelief: CornerRelief;
    /** `.gap(…)`; null when absent. */
    gap: ValueExpr | null;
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
    /** The `.startMagnitude(…)` argument as written — what an edit that leaves it writes back — or null when absent. */
    startMagnitudeArg: string | null;
    /** The `.endMagnitude(…)` argument as written, or null when absent. */
    endMagnitudeArg: string | null;
  }
  | (ParsedScopeChain & ParsedSurfaceChain & {
    feature: 'loft';
    /** The operation; `new` for a surface, which is always a body of its own. */
    op: 'add' | 'remove' | 'new';
    thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
    profileTexts: string[];
    guideTexts: string[];
    connectionTexts: string[][];
    /** Kept argument lists, including comments and whitespace. */
    connectionArgs: string[];
    startCondition: LoftConditionSpec | null;
    endCondition: LoftConditionSpec | null;
  })
  | {
    feature: 'shell';
    value: ValueExpr;
    /** Selector argument list after the value, verbatim (`''` when absent). */
    argsText: string;
    /** `.join()` type — a kind, or the expression computing it; 'arc' (the kernel default) when the chain is absent. */
    joinType: ShellJoinSlot;
  }
  | {
    feature: 'fillet';
    value: ValueExpr;
    /** Selector argument list after the value, verbatim (`''` when absent). */
    argsText: string;
  }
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
     * The source argument, verbatim — the anchor suffix included, since
     * `.center()` / `.offset('relative', 0.3)` is part of the expression the
     * dialog's source row shows and edits (`e.endFaces(0).center()`).
     */
    argsText: string;
    /** `.rotate('<axis>', deg)` — the axis a name or the expression computing it, the angle a number or an expression; null when the chain is absent. */
    rotate: ConnectorRotateSpec | null;
    /** `.offset(x[, y, z])` with the omitted components read as 0, each a number or an expression; null when absent. */
    offset: ConnectorOffsetSpec | null;
  }
  | {
    feature: 'chamfer';
    value: ValueExpr;
    /** Selector argument list after the value slots, verbatim (`''` when absent). */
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
    /** The trailing solved-mode flag (`true`/`false`), verbatim; null when
     * absent. A retarget must re-render it — dropping it would silently
     * flip a solved sketch back to legacy. */
    solvedText: string | null;
  }
  | {
    feature: 'text';
    /** The string, or the expression computing it (`` text(`rib-${n}`) ``). */
    text: TextSlot;
    /** `.size()` — a literal or bare expression text; 10 when the chain is absent. */
    size: ValueExpr;
    /** `.font()` family/file, or the expression naming it; null when the chain is absent. */
    font: TextSlot | null;
    /**
     * `.font()`'s second argument (its options, `{ from: 'project' }`),
     * verbatim — never dialog-edited, kept while the statement keeps a font;
     * null when absent.
     */
    fontOptionsText: string | null;
    /** `.weight()` in hundreds (700 for `.bold()`), or the expression computing it; 400 when absent. */
    weight: ChoiceSlot<number>;
    /** `.italic()` — true when bare, the flag or the expression given; false when absent. */
    italic: BooleanSlot;
    /** `.align()` — the alignment (start/end normalized), or the expression computing it; `left` when absent. */
    align: ChoiceSlot<TextAlignment>;
    /** `.lineSpacing()` / `.letterSpacing()` — literals or bare expression text; 1 / 0 when absent. */
    lineSpacing: ValueExpr;
    letterSpacing: ValueExpr;
    /** The path-only chains; defaults when absent (0 / 0 / false), expressions as the statement has them. */
    offset: ValueExpr;
    startAt: ValueExpr;
    flip: BooleanSlot;
    /** Second argument (a path expression), verbatim; null for plain text. */
    pathText: string | null;
  }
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
    centered: BooleanSlot;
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
     * target references (the bound call's own position — what its timeline
     * row reports), or null when the expression doesn't resolve to one. Same
     * length as `targetTexts`; lets the edit dialog seed targets as their
     * timeline rows.
     */
    targetRefs: ({ line: number; column: number } | null)[];
  }
  | {
    feature: 'copy';
    /**
     * `pattern` is the follow form, `copy(holes, bolt)`: no axis and no
     * options, just the repeat it follows and the connectors.
     */
    kind: 'linear' | 'circular' | 'pattern';
    /**
     * Axis argument texts, verbatim — one per linear direction, a single
     * entry for circular, none for the follow form.
     */
    axisTexts: string[];
    /**
     * Per-axis source location of the statement an axis argument names — a
     * bound `axis()` or `connector()`, plus `slot` for one of a connector's
     * copies (`bay.instance(2)`) — or null for a world axis or any other
     * expression. Same length as `axisTexts`; empty for the 2D center form.
     */
    axisRefs: ({ line: number; column: number; slot?: number } | null)[];
    /** Linear per-direction count and value, in axis order. */
    directions: { count: ValueExpr; value: ValueExpr }[] | null;
    /** Linear spacing semantics shared by every direction. */
    spacingMode: 'offset' | 'length' | null;
    /** Linear only: the pattern is centered on the original instance — the flag, or the expression computing it. */
    centered: BooleanSlot;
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
     * The instances the statement leaves out, one index per direction — a
     * circular copy's flat indices come back as single-index tuples. Null when
     * the statement names none.
     */
    skip: number[][] | null;
    /** The follow form's repeat argument, verbatim (`holes`); null for the other forms. */
    patternText: string | null;
    /**
     * The statement the follow form's repeat argument names — the bound
     * `repeat()` call's own position, what its timeline row reports — or
     * null when it names none (or the form follows nothing).
     */
    patternRef: { line: number; column: number } | null;
    /** Trailing target texts, verbatim; empty replays the previous feature. */
    targetTexts: string[];
    /**
     * Per-target source location of the feature statement a plain-identifier
     * target references, or null when the expression doesn't resolve to one.
     * Same length as `targetTexts`; lets the edit dialog seed targets as
     * their timeline rows.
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
     * Per-target source location of the feature statement a plain-identifier
     * target references, or null when the expression doesn't resolve to one.
     * Same length as `targetTexts`; lets the edit dialog seed targets as
     * their timeline rows.
     */
    targetRefs: ({ line: number; column: number } | null)[];
  }
  | {
    feature: 'split';
    /** The cut argument text — a plane, a seed edge, a surface or a curve — verbatim. */
    planeText: string;
    /**
     * The pieces the statement keeps — a side, or the expression computing
     * it — from its `.keep()` chain or the deprecated `{ keep }` object;
     * `both` when it names none.
     */
    keep: SplitKeepSlot;
    /** Trailing target texts, verbatim — solids, or faces and surfaces; empty splits every solid in scope. */
    targetTexts: string[];
    /**
     * Per-target source location of the feature statement a plain-identifier
     * target references, or null when the expression doesn't resolve to one.
     * Same length as `targetTexts`; lets the edit dialog seed targets as
     * their timeline rows.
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
     * Per-target source location of the feature statement a plain-identifier
     * target references, or null when the expression doesn't resolve to one.
     * Same length as `targetTexts`; lets the edit dialog seed targets as
     * their timeline rows.
     */
    targetRefs: ({ line: number; column: number } | null)[];
  }
  | {
    feature: 'translate';
    /**
     * The distance along X, Y and Z — every form (`translate(x)`,
     * `translate(x, y, z)`, `translate([x, y, z])`) read as three values,
     * the missing ones zero.
     */
    translation: [ValueExpr, ValueExpr, ValueExpr];
    /** The `true` after the distances — copy instead of move. */
    copy: boolean;
    /** Trailing target texts, verbatim; empty moves every active object. */
    targetTexts: string[];
    /**
     * Per-target source location of the feature statement a plain-identifier
     * target references, or null when the expression doesn't resolve to one.
     * Same length as `targetTexts`; lets the edit dialog seed targets as
     * their timeline rows.
     */
    targetRefs: ({ line: number; column: number } | null)[];
  }
  | {
    feature: 'plane';
    /**
     * The form the dialog opens on: two bases read as a mid plane, a lone
     * edge base carrying a position as the edge form, everything else as an
     * offset plane.
     */
    type: 'offset' | 'mid' | 'edge';
    /** The base arguments, in argument order: one, or two for a mid plane. */
    bases: ParsedPlaneBase[];
    /** Offset along the base normal; null when the statement writes none. */
    offset: ValueExpr | null;
    rotateX: ValueExpr | null;
    rotateY: ValueExpr | null;
    rotateZ: ValueExpr | null;
    /** The axes the rotations turn around; `local` when the statement writes none. */
    rotationAxes: ChoiceSlot<PlaneRotationAxes>;
    /** Normalized 0–1 position along the edge; null for the other forms. */
    position: ValueExpr | null;
  }
  | {
    feature: 'color';
    /** The CSS colour the statement writes, as the string literal spells it — or the expression computing it. */
    value: TextSlot;
    /** Target argument list after the colour, verbatim (`''` when absent). */
    argsText: string;
    /**
     * Target texts, verbatim, in argument order; empty paints the last
     * selection, or every face in scope.
     */
    targetTexts: string[];
    /**
     * Per-target source location of the feature statement a plain-identifier
     * target references, or null when the expression doesn't resolve to one.
     * Same length as `targetTexts`; lets the Solid tab seed targets as
     * their timeline rows.
     */
    targetRefs: ({ line: number; column: number } | null)[];
  }
  | {
    feature: 'boolean';
    /** The statement's own callee — fuse, subtract or common. */
    kind: BooleanKind;
    /**
     * Target texts, verbatim, in argument order (a single-array form is
     * unpacked to its elements); empty operates on every active shape.
     */
    targetTexts: string[];
    /**
     * Per-target source location of the feature statement a plain-identifier
     * target references, or null when the expression doesn't resolve to one.
     * Same length as `targetTexts`; lets the edit dialog seed targets as
     * their timeline rows.
     */
    targetRefs: ({ line: number; column: number } | null)[];
  };

/**
 * The dialog kind a callee names. Read through {@link editableKindOf}, which
 * also knows the callees whose kind depends on where the call sits.
 */
const EDITABLE_CALLEES: Record<string, EditableFeatureKind> = {
  extrude: 'extrude',
  cut: 'extrude',
  rib: 'rib',
  hole: 'hole',
  sweep: 'sweep',
  loft: 'loft',
  shell: 'shell',
  fillet: 'fillet',
  chamfer: 'chamfer',
  revolve: 'revolve',
  text: 'text',
  wrap: 'wrap',
  sketch: 'sketch',
  repeat: 'repeat',
  copy: 'copy',
  // The 3D `mirror(plane, …)` only — the 2D in-sketch form shares the callee,
  // and the client routes its rows away by uniqueType before asking.
  mirror: 'mirror',
  // The 3D `rotate(axis, angle, …)` only — the 2D in-sketch form shares the
  // callee the same way, and the client gates its rows by uniqueType too.
  rotate: 'rotate',
  translate: 'translate',
  split: 'split',
  color: 'color',
  fuse: 'boolean',
  subtract: 'boolean',
  common: 'boolean',
  helix: 'helix',
  plane: 'plane',
  offset: 'offset',
  // Both sketch-reference callees open the projection dialog; the parse
  // reports which one under `op` so the rewrite keeps the callee.
  project: 'project',
  intersect: 'project',
  connector: 'connector',
  bridge: 'bridge',
  curve: 'curve',
  thicken: 'thicken',
  fill: 'fill',
  deleteFace: 'delete-face',
  sheetMetal: 'sheet-metal-rules',
  tab: 'tab',
  flange: 'flange',
  contourFlange: 'contour-flange',
  loftedFlange: 'lofted-flange',
  bend: 'bend',
  jog: 'jog',
  hem: 'hem',
  cutout: 'cutout',
  unbend: 'unbend',
  rebend: 'rebend',
};

/** A call chain as {@link editableKindOf} reads it: the root call and its chained members. */
type KindChain = { root: ChainSegment; members: ChainSegment[] };

/** A form of a placed callee outside a sketch that a part-scope tool's dialog edits. */
export type PartForm = {
  /** The tool's kind, the `getType()` of what it builds. */
  kind: EditableFeatureKind;
  /** The lib's `getDisplayType()` of what it builds: the first half of the name the create path writes (see {@link DISPLAY_TYPE_BY_CALLEE}). */
  displayType: string;
  /**
   * Whether a call outside a sketch is the tool, read off its chain; every
   * such call is when absent.
   */
  reads?: (chain: KindChain) => boolean;
};

/** A callee that means one thing in the body callback of a `sketch(…)` and another outside it. */
export type PlacedCallee = {
  /** The kind of the form inside a sketch. */
  sketch: EditableFeatureKind;
  /**
   * The part-scope tools outside one, the first whose form a call reads as
   * taken; a call none reads keeps the kind its callee names.
   */
  part: readonly PartForm[];
};

/**
 * The callees that mean one thing in the body callback of a `sketch(…)` and
 * another outside it: for `offset` outside a sketch, the offset curve is a
 * call whose last argument is an object literal (`{ on: faces }`, or any
 * other: the dialog then says why it cannot edit it), and every other call
 * the offset surface, the way the engine tells them apart.
 */
export const PLACED_CALLEES: Readonly<Record<string, PlacedCallee>> = {
  offset: {
    sketch: 'offset',
    part: [
      { kind: 'offset-curve', displayType: 'Offset Curve', reads: chain => chain.root.args.at(-1)?.type === 'object' },
      { kind: 'offset-surface', displayType: 'Offset Surface' },
    ],
  },
  project: { sketch: 'project', part: [{ kind: 'projected-curve', displayType: 'Projected Curve' }] },
  intersect: { sketch: 'project', part: [{ kind: 'intersection-curve', displayType: 'Intersection Curve' }] },
};

/** The placed callee `callee` names, or undefined. A table row is an own property: `constructor(…)` names no callee. */
function placedCallee(callee: string): PlacedCallee | undefined {
  return Object.hasOwn(PLACED_CALLEES, callee) ? PLACED_CALLEES[callee] : undefined;
}

/** The part-scope tool's kind a call outside a sketch is, or null when it is none of its callee's forms. */
function partKindOf(placed: PlacedCallee, chain: KindChain): EditableFeatureKind | null {
  return placed.part.find(form => form.reads?.(chain) ?? true)?.kind ?? null;
}

/** The form `kind` names among the part-scope tools of `callee`, or undefined. */
function partForm(callee: string, kind: string | undefined): PartForm | undefined {
  return placedCallee(callee)?.part.find(form => form.kind === kind);
}

/**
 * The callee a part-scope tool's statement calls, by the tool's kind —
 * `intersect` for an intersection curve, `offset` for an offset curve or
 * surface — or undefined for every other kind, whose callee is not its
 * tool's.
 */
export function partToolCallee(kind: string): string | undefined {
  return Object.keys(PLACED_CALLEES).find(callee => partForm(callee, kind) !== undefined);
}

/**
 * Where a call sits among the forms of a callee shared by a sketch tool and
 * part-scope tools (see {@link PLACED_CALLEES}): `sketch` inside a
 * `sketch(…)` callback, `part` outside one in a form a part-scope tool
 * reads — {@link editableKindOf} says which. Null for every other call: one
 * callee, one meaning. A producer binds by it: the forms build different
 * objects, with different accessors.
 */
export function placementOf(chain: KindChain, call: TSNode): 'sketch' | 'part' | null {
  const placed = placedCallee(chain.root.name);
  if (!placed) {
    return null;
  }
  if (insideSketchCallback(call)) {
    return 'sketch';
  }
  return partKindOf(placed, chain) !== null ? 'part' : null;
}

/**
 * The dialog kind of a call: by its callee, by whether it sits inside a
 * `sketch(…)` callback, and for `offset` outside one by a trailing object
 * literal — the offset curve — or none — the offset surface.
 * Null for a call no dialog edits. Every reader that needs a statement's
 * kind asks here, so a callee shared by a sketch tool and a part-scope tool
 * is told apart in one place.
 */
export function editableKindOf(chain: KindChain, call: TSNode): EditableFeatureKind | null {
  const callee = chain.root.name;
  const placed = placedCallee(callee);
  if (placed) {
    const kind = insideSketchCallback(call) ? placed.sketch : partKindOf(placed, chain);
    if (kind !== null) {
      return kind;
    }
  }
  return Object.hasOwn(EDITABLE_CALLEES, callee) ? EDITABLE_CALLEES[callee] : null;
}

/**
 * The dialog kinds whose statement leaves a curve of its own whatever else
 * the model holds: what a wire slot may name by the reading of the call
 * alone. Everything else that leaves a curve — an imported one, a repeat of
 * one, a custom feature's — is the scene's to answer (`FeatureCallees`).
 */
const CURVE_KINDS: ReadonlySet<EditableFeatureKind> = new Set<EditableFeatureKind>(['sketch', 'helix', 'intersection-curve', 'projected-curve', 'offset-curve', 'bridge', 'curve']);

/**
 * The curve kinds a refusal names the callees of: those that draw a curve
 * of their own. The tools that make one out of other geometry — the
 * intersection, projected and offset curves, the bridge, the composite
 * curve — read as curves too ({@link readsAsCurve}), but a refusal does not
 * offer them.
 */
const DRAWN_CURVE_KINDS: ReadonlySet<EditableFeatureKind> = new Set<EditableFeatureKind>(['sketch', 'helix']);

/** Whether the statement `call` is read, with no scene to ask, as leaving a curve of its own. */
export function readsAsCurve(call: TSNode): boolean {
  const chain = decomposeChain(call);
  const kind = chain ? editableKindOf(chain, call) : null;
  return kind !== null && CURVE_KINDS.has(kind);
}

/**
 * The callees a statement is read as leaving a curve by, as a refusal names
 * them: those whose callee alone says so and that draw a curve of their own
 * ({@link DRAWN_CURVE_KINDS}). `intersect` and `project` leave one only
 * outside a sketch, and `offset` only there with `{ on }`; they, `bridge`
 * and `curve` derive a curve from other geometry, so a refusal does not
 * offer them.
 */
export function curveCallees(): string[] {
  return Object.keys(EDITABLE_CALLEES).filter(callee => DRAWN_CURVE_KINDS.has(EDITABLE_CALLEES[callee]));
}

/**
 * The lib's `getDisplayType()` per callee the create path writes — the
 * first half of every default row label ("Extrude 3") and of every name the
 * UI writes into a new statement (`.name('Extrude 3')`, see FeatureNames).
 * The capitalised callee, except where the lib's type is not the callee:
 * every `repeat(…)` form is a `RepeatBase` ("Repeat", lib/features/
 * repeat-base.ts) and every `copy(…)` form a `CopyBase` ("Copy",
 * copy-base.ts, copy-linear2d.ts, copy-circular2d.ts). `cut` IS its own type
 * ("Cut"), and the booleans keep theirs ("Fuse", "Subtract", "Common").
 * `server/tests/feature-names.test.ts` holds this to the lib.
 *
 * Callees missing here are never auto-named: a part, a connector, an
 * exposure and a section name themselves by their first argument; a
 * `select()`, a region, a constraint and a sketch entity keep their bare
 * type in the timeline. A callee whose form outside a sketch is a
 * part-scope tool is not listed: each tool's form carries its type
 * ({@link PLACED_CALLEES}), and only a statement of the tool's kind is
 * named by it ({@link displayTypeOf}) — `intersect`, `project` and `offset`
 * with `{ on }` draw an intersection curve, a projected curve and an
 * offset curve, `offset` without it an offset surface; inside a sketch
 * they are the sketch tools, and nothing in a sketch body is named
 * (`FeatureNames.chainFor`).
 */
export const DISPLAY_TYPE_BY_CALLEE: Record<string, string> = {
  extrude: 'Extrude',
  cut: 'Cut',
  rib: 'Rib',
  hole: 'Hole',
  sweep: 'Sweep',
  loft: 'Loft',
  shell: 'Shell',
  fillet: 'Fillet',
  chamfer: 'Chamfer',
  revolve: 'Revolve',
  text: 'Text',
  wrap: 'Wrap',
  sketch: 'Sketch',
  repeat: 'Repeat',
  copy: 'Copy',
  mirror: 'Mirror',
  rotate: 'Rotate',
  translate: 'Translate',
  split: 'Split',
  color: 'Color',
  fuse: 'Fuse',
  subtract: 'Subtract',
  common: 'Common',
  helix: 'Helix',
  bridge: 'Bridge',
  curve: 'Composite Curve',
  thicken: 'Thicken',
  tab: 'Tab',
  flange: 'Flange',
  contourFlange: 'Contour Flange',
  loftedFlange: 'Lofted Flange',
  bend: 'Bend',
  jog: 'Jog',
  hem: 'Hem',
  cutout: 'Cut-out',
  unbend: 'Unbend',
  rebend: 'Rebend',
  flatPattern: 'Flat Pattern',
  fill: 'Fill',
  deleteFace: 'Delete Face',
  plane: 'Plane',
  axis: 'Axis',
};

/**
 * The display type a statement the create path writes is named by (see
 * {@link DISPLAY_TYPE_BY_CALLEE}), from its callee and its kind — the
 * spec's feature: for a callee with part-scope tools, the type of the tool
 * of that kind. Undefined for a callee the table has no type for, and for
 * a callee with part-scope tools when the statement is none of their kinds
 * (the sketch tool) or names no kind at all.
 */
export function displayTypeOf(callee: string, kind?: string): string | undefined {
  if (placedCallee(callee)) {
    return partForm(callee, kind)?.displayType;
  }
  return Object.hasOwn(DISPLAY_TYPE_BY_CALLEE, callee) ? DISPLAY_TYPE_BY_CALLEE[callee] : undefined;
}

/**
 * Chain members the dialogs edit, per feature. They must form a prefix of
 * the member chain: anything after the first unrecognized member (a chained
 * `.fillet()`, `.color()` …) is preserved verbatim, but a recognized member
 * hiding *behind* an unrecognized one would leave the dialog lying about the
 * statement, so that shape refuses to parse.
 */
export const OPTION_MEMBERS: Record<EditableFeatureKind, Set<string>> = {
  // `.surface()` is written last, in place of the chains a surface cannot
  // carry; read beside any of them, the statement is left to the source.
  extrude: new Set(['region', 'symmetric', 'draft', 'endOffset', 'drill', 'thin', 'remove', 'new', 'scope', 'surface']),
  rib: new Set(['parallel', 'extend', 'draft', 'remove', 'new', 'scope']),
  // A hole is always a removal; its chains refine the cut and end with the scope.
  hole: new Set(['clearance', 'tapped', 'counterbore', 'countersink', 'depth', 'fasten', 'scope']),
  // `.extend()` may chain twice — once per end — so the parse collects it
  // like loft's `.connect()` instead of refusing the repeat.
  // `.surface()` as on extrude: last, in place of the chains a surface cannot carry.
  sweep: new Set(['region', 'extend', 'thin', 'remove', 'new', 'scope', 'surface']),
  // `.surface()` as on extrude: last, in place of the chains a surface cannot carry.
  loft: new Set(['connect', 'guides', 'startCondition', 'endCondition', 'thin', 'remove', 'new', 'scope', 'surface']),
  shell: new Set(['join']),
  fillet: new Set(),
  chamfer: new Set(),
  // `.surface()` as on extrude: last, in place of the chains a surface cannot carry.
  revolve: new Set(['region', 'symmetric', 'thin', 'remove', 'new', 'scope', 'surface']),
  text: new Set(['font', 'size', 'weight', 'bold', 'italic', 'align', 'lineSpacing', 'letterSpacing', 'offset', 'startAt', 'flip']),
  // Wrap has no thin mode — the region picks and the boolean-operation chains.
  wrap: new Set(['region', 'remove', 'new']),
  // The dialog edits only the target argument; `.name()` and friends are
  // unrecognized members and survive verbatim after the root call.
  sketch: new Set(),
  // Everything the dialog edits lives in the root call's arguments; `.name()`
  // and friends are unrecognized members and survive verbatim.
  repeat: new Set(),
  // Like repeat: everything lives in the root call's arguments.
  copy: new Set(),
  // The plane and targets are root-call arguments; the operation chains are
  // the one thing the dialog edits. `.scope()`/`.exclude()`/`.name()` are
  // unrecognized members and survive verbatim.
  mirror: new Set(['add', 'remove', 'new']),
  // The axis, angle, copy flag and targets are all root-call arguments;
  // `.exclude()`/`.name()` are unrecognized members and survive verbatim.
  rotate: new Set(),
  // The distances, copy flag and targets are all root-call arguments;
  // `.exclude()`/`.name()` are unrecognized members and survive verbatim.
  translate: new Set(),
  // The cut and the targets are root-call arguments, and so is the
  // deprecated `{ keep }` object; `.keep()` is the one chain the dialog
  // edits. `.name()` and friends are unrecognized members and survive
  // verbatim.
  split: new Set(['keep']),
  // The targets are the root call's arguments; `.name()` and friends are
  // unrecognized members and survive verbatim.
  boolean: new Set(),
  // The colour and its targets are the root call's arguments; `.name()` and
  // friends are unrecognized members and survive verbatim.
  color: new Set(),
  // The single source is the root argument; every geometry option is a chained
  // configurator. A helix is a wire, so there is no boolean-operation chain.
  helix: new Set(['radius', 'endRadius', 'pitch', 'turns', 'height', 'startOffset', 'endOffset']),
  // Both sets of faces are the root call's arguments and the tool has no
  // options; `.name()` and friends are unrecognized members and survive
  // verbatim.
  'intersection-curve': new Set(),
  // The source and the target are the root call's arguments; how each point
  // travels, its direction and what is kept are chained options, read in any
  // order and written in this one. `.name()` and friends are unrecognized
  // members and survive verbatim.
  'projected-curve': new Set(['mode', 'direction', 'keep']),
  // The distance, the edges and the `{ on }` options object are the root
  // call's arguments and the tool has no chained options; `.name()` and
  // friends are unrecognized members and survive verbatim.
  'offset-curve': new Set(),
  // The distance and the faces are the root call's arguments and the tool
  // has no chained options; `.name()` and friends are unrecognized members
  // and survive verbatim.
  'offset-surface': new Set(),
  // The two ends are the root call's arguments; the continuity and the two
  // magnitudes are chained options, read in any order and written in this
  // one. `.name()` and friends are unrecognized members and survive
  // verbatim.
  bridge: new Set(['continuity', 'startMagnitude', 'endMagnitude']),
  // The composite curve: its pieces are the root call's arguments and the
  // tool has no chained options; `.name()` and friends are unrecognized
  // members and survive verbatim.
  curve: new Set(),
  // The thickness and the surfaces are the root call's arguments; half to
  // each side, the operation and the scope are the chains, read in any
  // order and written in this one. `.add()` is the default operation, read
  // as written and never written. `.name()` and friends are unrecognized
  // members and survive verbatim.
  thicken: new Set(['symmetric', 'add', 'remove', 'new', 'scope']),
  // The boundary is the root call's arguments; the continuity, the faces
  // to be continuous with, the guides and `.new()` — the one operation a
  // fill chains, the join being the default — are chained options, read in
  // any order and written in this one. `.name()` and friends are
  // unrecognized members and survive verbatim.
  fill: new Set(['continuity', 'adjacent', 'guides', 'new']),
  // The thickness is the root call's argument and every other rule a
  // chained option, read in any order and written in this one. `.name()`
  // and friends are unrecognized members and survive verbatim.
  'sheet-metal-rules': new Set(['radius', 'kFactor', 'relief', 'reliefSize', 'cornerRelief', 'gap']),
  // The profile is the root call's one argument; the side, the regions,
  // the rules, the operation and the scope are the chains, read in any
  // order and written in this one. `.rules()` is read to be kept: no
  // dialog writes it. `.add()` is the default operation, read as written
  // and never written. `.name()` and friends are unrecognized members and
  // survive verbatim.
  tab: new Set(['flip', 'symmetric', 'region', 'rules', 'add', 'new', 'scope']),
  // The length and the edge are the root call's arguments; every other
  // option is a chain, read in any order and written in this one.
  // `.rules()` is read to be kept: no dialog writes it. `.add()` is the
  // default operation, read as written and never written. `.remove()` and
  // `.scope()` are read to be refused: a flange takes neither. `.name()`
  // and friends are unrecognized members and survive verbatim.
  flange: new Set([
    'angle', 'flip', 'position', 'from', 'upTo', 'radius', 'kFactor', 'width', 'offset', 'inset', 'miter', 'gap',
    'relief', 'cornerRelief', 'rules', 'add', 'new', 'remove', 'scope',
  ]),
  // The profile and the edges are the root call's arguments; every other
  // option is a chain, read in any order and written in this one.
  // `.rules()` is read to be kept: no dialog writes it. `.add()` is the
  // default operation, read as written and never written. `.remove()`,
  // `.scope()` and `.region()` are read to be refused: a contour flange
  // takes none. `.name()` and friends are unrecognized members and survive
  // verbatim.
  'contour-flange': new Set([
    'distance', 'symmetric', 'side', 'radius', 'kFactor', 'width', 'offset', 'inset', 'miter', 'gap',
    'cornerRelief', 'rules', 'add', 'new', 'remove', 'scope', 'region',
  ]),
  // The two profiles are the root call's arguments; every option is a
  // chain, read in any order and written in this one. `.rules()` is read to
  // be kept: no dialog writes it. `.add()` is the default operation, read
  // as written and never written. `.remove()`, `.scope()`, `.region()`,
  // `.symmetric()` and `.radius()` are read to be refused: a lofted flange
  // takes none. `.name()` and friends are unrecognized members and survive
  // verbatim.
  'lofted-flange': new Set([
    'facets', 'tolerance', 'rolled', 'rip', 'side', 'kFactor', 'rules', 'add', 'new',
    'remove', 'scope', 'region', 'symmetric', 'radius',
  ]),
  // The lines are the root call's one argument; every other option is a
  // chain, read in any order and written in this one. `.rules()` is read to
  // be kept: no dialog writes it. `.name()` and friends are unrecognized
  // members and survive verbatim.
  bend: new Set(['angle', 'flip', 'keep', 'align', 'radius', 'kFactor', 'rules']),
  // The line and the offset are the root call's arguments; every other
  // option is a chain, read in any order and written in this one.
  // `.rules()` is read to be kept: no dialog writes it. `.name()` and
  // friends are unrecognized members and survive verbatim.
  jog: new Set(['measure', 'angle', 'flip', 'keep', 'fixedLength', 'radius', 'kFactor', 'rules']),
  // The length and the edges are the root call's arguments; every other
  // option is a chain, read in any order and written in this one.
  // `.rules()` is read to be kept: no dialog writes it. `.from()`,
  // `.upTo()`, `.cornerRelief()` and the operation and scope chains are
  // read to be refused: a hem takes none. `.name()` and friends are
  // unrecognized members and survive verbatim.
  hem: new Set([
    'type', 'gap', 'radius', 'angle', 'flip', 'position', 'kFactor', 'width', 'offset', 'inset', 'miter', 'relief', 'rules',
    'from', 'upTo', 'cornerRelief', 'add', 'new', 'remove', 'scope',
  ]),
  // The profile is the root call's one argument; the extent, the walls and
  // the scope are chains, read in any order and written in this one. The
  // chains of an extrude a cut-out has no use for are read to be refused,
  // left to the source where the build says why. `.name()` and friends are
  // unrecognized members and survive verbatim.
  cutout: new Set([
    'extent', 'through', 'scope',
    'thin', 'draft', 'endOffset', 'drill', 'region', 'add', 'remove', 'new', 'symmetric', 'surface',
  ]),
  // The bends are the root call's one argument (none for every bend); the
  // face kept in place is a chain. `.rules()` is read to be kept: no dialog
  // writes it. `.name()` and friends are unrecognized members and survive
  // verbatim.
  unbend: new Set(['fixed', 'rules']),
  // The unbend is the root call's one argument (none for the nearest open
  // one); a rebend has no chain of its own.
  rebend: new Set([]),
  // The faces are the root call's arguments; what happens to the gap is the
  // one chained option. `.name()` and friends are unrecognized members and
  // survive verbatim, and a `.mode()` after them is refused.
  'delete-face': new Set(['mode']),
  // The bases and the transform options are all root-call arguments; `.name()`
  // and friends are unrecognized members and survive verbatim.
  plane: new Set(),
  // The distance, the removeOriginal flag and the targets are root-call
  // arguments; `.close()` is the one chained option the dialog edits.
  offset: new Set(['close']),
  // The sources are the root call's arguments; `.name()` and friends are
  // unrecognized members and survive verbatim.
  project: new Set(),
  // The name and the source (anchor suffix included) are root-call arguments;
  // the frame adjustments are the chained options the dialog edits. They are
  // order-sensitive — an offset walks the ROTATED axes — so the parse also
  // requires the writer's own order (rotate, then offset).
  connector: new Set(['rotate', 'offset']),
};

export type ChainParse =
  | { parsed: ParsedFeatureStatement; start: number; end: number }
  | { error: string };

/**
 * The profile arguments of an extrude, a revolve or a sweep one by one, in
 * the order written: none for implicit consumption, the one, or a surface's
 * several.
 */
export function profileArguments(parsed: { profileText: string | null; profileTexts?: string[] }): string[] {
  return parsed.profileTexts ?? (parsed.profileText === null ? [] : [parsed.profileText]);
}
