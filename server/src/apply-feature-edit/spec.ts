// The apply-feature-edit request and result contracts shared by every host and route.

import type { SketchImageEdit } from '../code-editor/index.ts';
import type { SketchConstraintEditSpec } from '../sketch-constraint-edit.ts';
import type { SketchSplitSpec } from '../sketch-split.ts';
import type { SketchTrimSpec } from '../sketch-trim.ts';
import type { SketchFilletSpec } from '../sketch-fillet.ts';
import type { SketchDeleteSpec } from '../sketch-entity-delete.ts';
import type { DimensionLabelSpec, DistanceTangencySpec, SolvedEmissionSpec } from '../sketch-solved-edit/index.ts';
import type { ParamEditSpec } from '../param-edit.ts';
import type { PropertyEditSpec } from '../property-edit.ts';
import type { UsageEditSpec } from '../declaration-usages.ts';
import type { MoveToPartSpec } from '../move-to-part.ts';
import type { TimelineBreakpointSpec } from '../timeline-breakpoint.ts';
import type { PauseAfterSpec } from '../pause-after.ts';
import type { RemoveFeatureSpec } from '../remove-feature.ts';
import type { InsertPartEditSpec } from '../part-catalog/insert-edit.ts';
import type { InstancePoseEditSpec, InstanceTransparencySpec } from '../insert-chain-edit.ts';
import type { InstanceRenameSpec } from '../instance-rename.ts';
import type { PartRenameSpec } from '../part-rename.ts';
import type { FeatureRenameSpec } from '../feature-rename.ts';
import type { DrawingEditSpec } from '../drawing-edit/index.ts';
import type { AssemblyConnectorEditSpec } from '../assembly-connector-edit.ts';
import type { AssemblyConnectorCopyEditSpec } from '../assembly-connector-copy-edit.ts';
import type { InsertParamsEditSpec } from '../insert-params-edit.ts';
import type { ConfigurationEditSpec } from '../configuration-edit.ts';
import type {
  AssemblyExportEditSpec,
  AssemblyMateEditSpec,
  ConnectorPropsEditSpec,
} from '../assembly-mate-edit.ts';
import type { AssemblyReplicateEditSpec } from '../assembly-replicate-edit.ts';
import type { AssemblyRelationEditSpec } from '../assembly-relation-edit.ts';
import type { DeclaredConnectorEditSpec } from './apply/declared-connector.ts';
import type { BooleanEditOptions, BooleanKind } from './features/boolean.ts';
import type { ColorEditOptions } from './features/color.ts';
import type { ChamferEditOptions } from './features/chamfer.ts';
import type { ConnectorAnchorSpec, ConnectorEditOptions, ConnectorOffsetSpec, ConnectorRotateSpec } from './features/connector.ts';
import type { CopyEditAxis, CopyEditOptions, CopyEditPattern } from './features/copy.ts';
import type { ExposeEditOptions, ForeignExposureRef } from './features/expose.ts';
import type { ExtrudeEditOptions, ExtrudeTargetKind } from './features/extrude.ts';
import type { HelixEditOptions, HelixSourceSpec } from './features/helix.ts';
import type { IntersectionCurveEdit, IntersectionCurveEditOptions } from './features/intersection-curve.ts';
import type { ProjectedCurveEdit, ProjectedCurveEditOptions } from './features/projected-curve.ts';
import type { OffsetCurveEdit, OffsetCurveEditOptions } from './features/offset-curve.ts';
import type { OffsetSurfaceEdit, OffsetSurfaceEditOptions } from './features/offset-surface.ts';
import type { BridgeEdit, BridgeEditOptions } from './features/bridge.ts';
import type { SheetMetalRulesOptions } from './features/sheet-metal-rules.ts';
import type { StatementPosition } from './insertion.ts';
import type { FillEdit, FillEditOptions } from './features/fill.ts';
import type { DeleteFaceEdit, DeleteFaceEditOptions } from './features/delete-face.ts';
import type { CompositeCurveEdit, CompositeCurveEditOptions } from './features/composite-curve.ts';
import type { ProfileEditPick } from './features/surface-profile.ts';
import type {
  EditLoftGuide,
  EditLoftProfile,
  LoftConditionSpec,
  LoftConnectionSpec,
  LoftEditOptions,
} from './features/loft.ts';
import type { MirrorAxisSpec, MirrorEditOptions } from './features/mirror.ts';
import type { SectionEditOptions } from './features/section.ts';
import type { SplitEditOptions, SplitEditPlane, SplitEditTarget } from './features/split.ts';
import type { OffsetEditOptions } from './features/offset.ts';
import type { PlaneEditBase, PlaneEditOptions, PlaneValueOptions } from './features/plane.ts';
import type { ProjectEditOptions } from './features/projection.ts';
import type {
  RepeatEditAxis,
  RepeatEditOptions,
  RepeatEditPlane,
  RepeatEditTargetSource,
} from './features/repeat.ts';
import type { RevolveAxisSpec, RevolveEditOptions } from './features/revolve.ts';
import type { RibEditOptions } from './features/rib.ts';
import type { RotateEditAxis, RotateEditOptions } from './features/rotate.ts';
import type { TranslateEditOptions, TranslationSpec } from './features/translate.ts';
import type { ShellEditOptions, ShellJoinSlot } from './features/shell.ts';
import type { SweepEditOptions } from './features/sweep.ts';
import type { TextStatementOptions } from './features/text.ts';
import type { ThickenEdit, ThickenEditOptions } from './features/thicken.ts';
import type { TabEdit, TabEditOptions } from './features/tab.ts';
import type { FlangeEdit, FlangeEditOptions } from './features/flange.ts';
import type { ContourFlangeEdit, ContourFlangeEditOptions } from './features/contour-flange.ts';
import type { LoftedFlangeEdit, LoftedFlangeEditOptions } from './features/lofted-flange.ts';
import type { BendEdit, BendEditOptions } from './features/bend.ts';
import type { JogEdit, JogEditOptions } from './features/jog.ts';
import type { HemEdit, HemEditOptions } from './features/hem.ts';
import type { CutoutEdit, CutoutEditOptions } from './features/cutout.ts';
import type { RebendEdit, RebendEditOptions, UnbendEdit, UnbendEditOptions } from './features/unbend.ts';
import type { WrapEditOptions } from './features/wrap.ts';
import type { HoleFastenSpec, HolePlacementSpec, HoleValueOptions } from './features/hole.ts';
import type { HoleEditOptions } from './features/hole.ts';
import type { CustomFeatureOptions } from './features/custom.ts';
import type { RegionName, RegionPickSpec, ValueExpr } from './value-expr.ts';
import type { BooleanSlot, TextSlot } from './value-slots.ts';

/**
 * Mirror of `lib/selection/types.ts` `ApplyFeatureEditSpec` — the wire
 * contract between the synthesis layer and this transform. Kept structural
 * here so the transform stays a dependency-free string function.
 */
export type ApplyFeatureEditSpec = {
  feature: 'fillet' | 'chamfer' | 'shell' | 'sketch' | 'extrude' | 'sweep' | 'loft' | 'plane' | 'revolve' | 'text' | 'wrap' | 'repeat' | 'copy' | 'mirror' | 'rotate' | 'translate' | 'boolean' | 'helix' | 'project' | 'offset' | 'rib' | 'connector' | 'expose' | 'part' | 'section' | 'hole' | 'split' | 'color' | 'custom' | 'intersection-curve' | 'projected-curve' | 'offset-curve' | 'bridge' | 'curve' | 'thicken' | 'offset-surface' | 'fill' | 'delete-face' | 'sheet-metal-rules' | 'tab' | 'flange' | 'contour-flange' | 'lofted-flange' | 'bend' | 'jog' | 'hem' | 'cutout' | 'unbend' | 'rebend';
  /** Numeric parameter (radius/distance/thickness); absent for sketch. */
  value?: ValueExpr;
  /**
   * Pick-less sketch (empty `producers`/`parts`): the origin plane the
   * statement targets; absent renders the bare default-plane form.
   */
  sketchPlane?: 'xy' | 'xz' | 'yz';
  /**
   * Sketch on an existing `plane(…)` feature (empty `parts`): producers[0]
   * is the plane statement, bound to a variable that becomes the sketch's
   * first argument — `sketch(p, () => {})`.
   */
  sketchOnPlane?: boolean;
  /** Extrude-only payload; the profile is a sketch, not a pick selection. */
  extrude?: ExtrudeEditOptions;
  /** Rib-only payload; the spine is a sketch, the scope bound solid statements. */
  rib?: RibEditOptions;
  /** Hole-only payload: the placements (connector producers, staged sketch exports, anchored selector parts) and the scope. */
  hole?: HoleEditOptions;
  /** Sweep-only payload; `parts` (if any) render the path selector. */
  sweep?: SweepEditOptions;
  /** Wrap-only payload; the single `parts` entry renders the target face. */
  wrap?: WrapEditOptions;
  /** Project-only payload; names the sketch body the statement lands in. */
  project?: ProjectEditOptions;
  /** Shell-only payload; the join type chains after the selector args. */
  shell?: ShellEditOptions;
  /** Chamfer-only payload; the second value rides after the distance. */
  chamfer?: ChamferEditOptions;
  /** Offset-only payload; the boolean argument and the `.close()` chain. */
  offset?: OffsetEditOptions;
  /**
   * Connector-only payload: the name the statement registers, plus the call
   * site of the `part(...)` block whose callback body receives the statement
   * (end of body, before a trailing `return` or active `breakpoint();`).
   */
  connector?: ConnectorEditOptions;
  /**
   * Expose-only payload: the name the statement registers, plus the call
   * site of the `part(...)` block whose callback body receives the statement
   * — the connector insertion mechanism minus the frame adjustments.
   */
  expose?: ExposeEditOptions;
  /** Cross-part sketch payload: `sketch(<ident>.features.<name>, …)` into the active part, or at the top level without one. */
  sketchForeign?: ForeignExposureRef;
  /**
   * Text-on-path create payload: the dialog's option values, rendered around
   * the single `parts` entry (the path's bare variable). In-place edits ride
   * `edit.text` instead.
   */
  text?: TextStatementOptions;
  /** Loft-only payload; each `parts` entry renders one profile's selector. */
  loft?: LoftEditOptions;
  /** Plane-only payload; each `parts` entry renders one base's selector. */
  plane?: PlaneEditOptions;
  /** Revolve-only payload; `parts` (if any) render the axis-edge selector. */
  revolve?: RevolveEditOptions;
  /** Sheet metal rules payload: the thickness and the chained rules. The statement references no existing code. */
  sheetMetalRules?: SheetMetalRulesOptions;
  /** Tab-only payload; the profile is a sketch (producers[0]), the scope bound solid statements. */
  tab?: TabEditOptions;
  /** Flange-only payload: the edges one or more selector parts, the target an origin plane, a bound plane statement or a selector part. */
  flange?: FlangeEditOptions;
  /** Contour-flange-only payload: the profile a bound sketch (producers[0]), the edges selector parts — none for one that starts a part. */
  contourFlange?: ContourFlangeEditOptions;
  /** Lofted-flange-only payload: the two profiles bound sketches (producers[0] and producers[1]); it has no selector parts. */
  loftedFlange?: LoftedFlangeEditOptions;
  /** Bend-only payload: the lines row's picks (sketch lines staged into their exports first) and every option. */
  bend?: BendEditOptions;
  /** Jog-only payload: the line row's one pick (a sketch line staged into its export first), the offset and every option. */
  jog?: JogEditOptions;
  /** Hem-only payload: the edges one or more selector parts, as a flange's; the length null for a roll. */
  hem?: HemEditOptions;
  /** Cut-out-only payload: the profile a bound sketch (producers[0]), the scope bound solid statements after it. */
  cutout?: CutoutEditOptions;
  /** Unbend-only payload: the bends' faces selector parts — none for every bend — and the fixed face one more, or none. */
  unbend?: UnbendEditOptions;
  /** Rebend-only payload: the unbend it folds back, a bound producer. */
  rebend?: RebendEditOptions;
  /**
   * Where a create that references no existing code lands in its scope —
   * the active part's body, or the file's top level without one: at the
   * end when absent, as every feature does.
   */
  position?: StatementPosition;
  /** Helix-only payload; `parts` (if any) render the source (axis-edge or face) selector. */
  helix?: HelixEditOptions;
  /**
   * Intersection-curve-only payload: the picks of its two arguments, each a
   * bound surface producer or a face selector rendered from `parts`.
   */
  intersectionCurve?: IntersectionCurveEditOptions;
  /**
   * Projected-curve-only payload: the picks of its source (bound curve
   * producers or edge selector parts) and its target (bound surface
   * producers or face selector parts), its mode, its direction (a picked
   * edge or face renders its own selector part) and what it keeps.
   */
  projectedCurve?: ProjectedCurveEditOptions;
  /**
   * Offset-curve-only payload: its distance and the picks of its edges
   * (bound curve producers or edge selector parts) and of its `{ on }`
   * (bound surface producers or face selector parts).
   */
  offsetCurve?: OffsetCurveEditOptions;
  /**
   * Offset-surface-only payload: its distance and the picks of its faces
   * (bound surface producers or face selector parts), each written as an
   * argument of its own.
   */
  offsetSurface?: OffsetSurfaceEditOptions;
  /**
   * Bridge-only payload: its two ends (an edge end renders its own selector
   * part, a curve end binds its statement, a sketch point is staged into its
   * export first), the continuity at each end and the two magnitudes.
   */
  bridge?: BridgeEditOptions;
  /**
   * Fill-only payload: the picks of its boundary (bound curve producers or
   * edge selector parts), of its adjacent faces (bound surface producers or
   * face selector parts) and of its guides (curve picks, and points — a
   * sketch point is staged into its export first), its continuity and its
   * operation (`'new'` writes `.new()`).
   */
  fill?: FillEditOptions;
  /**
   * Delete-face-only payload: the picks of its faces (face selector parts,
   * or bound statements naming faces), each written as an argument of its
   * own, and its mode — `.mode('cap' | 'open')`, nothing at heal.
   */
  deleteFace?: DeleteFaceEditOptions;
  /**
   * Composite-curve-only payload (the feature `'curve'`): the picks of its
   * pieces, in the order the curve is walked — bound curve producers or
   * edge selector parts, each written as an argument of its own.
   */
  compositeCurve?: CompositeCurveEditOptions;
  /**
   * Thicken-only payload: its thickness, the picks of its surfaces (bound
   * surface producers or face selector parts), `.symmetric()`, the
   * operation and the `.scope(…)` targets (bound solid producers).
   */
  thicken?: ThickenEditOptions;
  /** Repeat-only payload; `parts` (if any) render the axis/plane selector. */
  repeat?: RepeatEditOptions;
  /** Copy-only payload; `parts` (if any) render the axis selector. */
  copy?: CopyEditOptions;
  /** Mirror-only payload; `parts` (if any) render the plane selector. */
  mirror?: MirrorEditOptions;
  /** Section-only payload; `parts` (if any) render the plane selector. */
  section?: SectionEditOptions;
  /** Split-only payload; `parts` (if any) render the plane's or the cut's selector, a seed line is staged into an expression first. */
  split?: SplitEditOptions;
  /** Rotate-only payload; `parts` (if any) render the axis-edge selector. */
  rotate?: RotateEditOptions;
  /** Translate-only payload; no selector parts. */
  translate?: TranslateEditOptions;
  /** Boolean-only payload (fuse/subtract/common); no selector parts. */
  boolean?: BooleanEditOptions;
  /** Colour-only payload: the value, plus the objects painted whole — or, with none, `parts` render the painted faces. */
  color?: ColorEditOptions;
  /**
   * A custom feature's create payload: its id, where its builder is
   * imported from, the catalog's shape of its statements, and every value
   * the dialog writes — picked ones as elements rendered from `producers`
   * and `parts`. An edit rides `edit.custom`.
   */
  custom?: CustomFeatureOptions;
  filePath: string;
  producers: {
    line: number;
    column: number;
    featureType: string;
    nameHint: string;
    /**
     * True when the call must be bound to a variable. False marks an
     * anchor-only entry whose statement just locates the insertion scope
     * (used when every part is a global `select()` expression).
     */
    bind: boolean;
  }[];
  parts: {
    /** Index into `producers`, or null for a global `select()` part. */
    producer: number | null;
    accessor: string;
    indices: number[] | null;
    /** Rendered filter-builder arguments, e.g. `edge().circle(5)`. */
    filterArgs: string | null;
    /**
     * Producers (indices into `producers`) that `filterArgs` references
     * through `{{r<n>}}` tokens — plane-reference selectors like
     * `face().onPlane({{r0}}.endFaces())`. Rendering substitutes each token
     * with the bound variable's name.
     */
    refs?: number[] | null;
  }[];
  /** Extra symbols the statement references (`select`, `edge`, `face`). */
  imports: string[];
  /**
   * User-edited replacement for the whole selector argument list. Emitted
   * verbatim instead of rendering `parts`; extra imports are derived from
   * its text.
   */
  rawArgs?: string;
  /**
   * In-place statement edit (timeline double-click → edit dialog): rewrite
   * the existing feature statement at this location instead of inserting a
   * new one. `producers`/`parts` participate only when the edit re-sources
   * an argument slot (a re-picked profile/path/selection): referenced
   * producers bind exactly like create mode — their statements must precede
   * the edited one in the same scope — and `parts` render the re-picked
   * selector expressions. Slots without a source field keep their statement
   * text verbatim.
   */
  edit?: FeatureStatementEditTarget;
  /**
   * Solved-sketch constraint emission (sketch-rewrite P4): hoist unbound
   * entity statements and append a constraint statement at the sketch body's
   * end, in one edit. Rides the generic apply-feature-edit round trip; every
   * other spec field is ignored.
   */
  sketchConstraint?: SketchConstraintEditSpec;
  /**
   * Solved-sketch drawing-tool emission (sketch-rewrite P5): insert geometry
   * statements (before the body's first constraint statement) and constraint
   * statements (appended at the body end) in one edit, hoisting/binding as
   * needed. Rides the same round trip as `sketchConstraint`; every other
   * spec field is ignored.
   */
  sketchEmission?: SolvedEmissionSpec;
  /**
   * Distance-dimension tangency rewrite (timeline "Use min/max tangent"):
   * strip any chained `.max()`/`.min()` on the statement and append `.max()`
   * when the far side is requested. Rides the same round trip as
   * `sketchConstraint`; every other spec field is ignored.
   */
  distanceTangency?: DistanceTangencySpec;
  /**
   * Dimension label placement (dragging a dimension in the sketcher, or the
   * timeline's "Reset label position"): write, move or strip the statement's
   * chained `.labelAt(u, v)`. Rides the same round trip as
   * `sketchConstraint`; every other spec field is ignored.
   */
  dimensionLabel?: DimensionLabelSpec;
  /**
   * Sketch Split tool (2D): rewrite an entity statement as the first piece
   * the kernel cut, bind the second piece right after it, re-home the
   * constraints that referenced the entity and append the junction
   * coincident(s). Rides the same round trip as `sketchEmission`; every
   * other spec field is ignored.
   */
  sketchSplit?: SketchSplitSpec;
  /**
   * Sketch Trim tool (2D): delete one piece of an entity statement the
   * kernel cut at its nearest intersections — rewrite the statement as what
   * survives, re-home or drop the references to what went. Rides the same
   * round trip as `sketchSplit`; every other spec field is ignored.
   */
  sketchTrim?: SketchTrimSpec;
  /**
   * Sketch Fillet tool (2D, constraint-native): round the planned corners —
   * move each edge's corner end to its tangent point, swap the corner
   * coincident for the arc recipe, and keep every other constraint on the
   * corner through a virtual sharp. Rides the same round trip as
   * `sketchTrim`; every other spec field is ignored.
   */
  sketchFillet?: SketchFilletSpec;
  /**
   * Sketcher Delete key (2D): remove the picked entity statements from the
   * sketch body in one edit, with the constraints naming them and the
   * statements that consumed them; geometry that borrowed one of their
   * points keeps its place. Rides the same round trip as `sketchTrim`;
   * every other spec field is ignored.
   */
  sketchDelete?: SketchDeleteSpec;
  /**
   * Parameters-panel declaration edit: add, retype/rename, or delete a
   * `param()` call. Rides the same round trip for the same reason a segment
   * swap does — the transform is pure and the host stays generic; every other
   * spec field is ignored.
   */
  paramEdit?: ParamEditSpec;
  /**
   * Configurations-band edit: add, rewrite the cells of, rename or remove a
   * row of the body's `configurations({…})` table — creating the statement
   * and its import on the first row, removing them with the last. Rides the
   * same round trip as `paramEdit`; every other spec field is ignored.
   */
  configurationEdit?: ConfigurationEditSpec;
  /**
   * Parameters-panel property edit: add, rewrite or delete a `property()`
   * call. Rides the same round trip as `paramEdit`; every other spec field
   * is ignored.
   */
  propertyEdit?: PropertyEditSpec;
  /**
   * The other files' half of a parameters-panel rename or delete: follow a
   * declaration's new key and variable through this file's reads of it, or
   * stand its value in for them. Rides the same round trip as `paramEdit`;
   * every other spec field is ignored.
   */
  usageEdit?: UsageEditSpec;
  /**
   * Insert-dialog instance insertion: import a catalog part's export and
   * append `const <name> = insert(...)` at the end of the assembly file.
   * Rides the same round trip as `paramEdit`; every other spec field is
   * ignored.
   */
  insertPart?: InsertPartEditSpec;
  /**
   * Assembly-gizmo pose commit: rewrite an `insert()` chain's
   * `.translate()`/`.rotate()` calls to reproduce the instance's final world
   * pose. Rides the same round trip as `insertPart`; every other spec field
   * is ignored.
   */
  instancePose?: InstancePoseEditSpec;
  /**
   * The parts panel's Rename: set the `.name('…')` chain of the `insert()`
   * statement at `sourceLine` and rename the variable it binds after it.
   * Rides the same round trip as `instancePose`; every other spec field is
   * ignored.
   */
  instanceRename?: InstanceRenameSpec;
  /**
   * The parts panel's Transparency…: set or drop the `.transparent(v)` call
   * of the `insert()` statement at `sourceLine`. Rides the same round trip
   * as `instancePose`; every other spec field is ignored.
   */
  instanceTransparency?: InstanceTransparencySpec;
  /**
   * The part row's Rename: rewrite the name of the `part()` statement at
   * `sourceLine` and rename the variable it binds after it. Rides the same
   * round trip as `instanceRename`; every other spec field is ignored.
   */
  partRename?: PartRenameSpec;
  /**
   * A feature row's Rename, when other files follow it: set the
   * `.name('…')` chain of the statement at `sourceLine`. Rides the same
   * round trip as `partRename`; every other spec field is ignored.
   */
  featureRename?: FeatureRenameSpec;
  /**
   * An edit of a `*.drawing.js` file — a view moved, freed or changed, a
   * view or a sheet inserted or deleted (`DrawingEdit`). Like `paramEdit`,
   * the side-channel supersedes every other field; it is the only
   * statement edit a drawing file takes.
   */
  drawingEdit?: DrawingEditSpec;
  /**
   * The section arrow's commit: rewrite the `offset` (and `flip`) of the
   * `section()` statement at `sourceLine` in place, adding or dropping its
   * options object as the values need. Rides the same round trip as
   * `instancePose`; every other spec field is ignored.
   */
  sectionOptions?: SectionOptionsEditSpec;
  /**
   * Edit-parameters commit: merge changed parameter values into an
   * `insert()` statement's second argument (untouched entries survive
   * verbatim, expressions included). Rides the same round trip as
   * `instancePose`; every other spec field is ignored.
   */
  insertParams?: InsertParamsEditSpec;
  /**
   * Mate-dialog statement write: append or re-render a
   * `mate(type, a.connectors.x, b.connectors.y)<chain>` statement in the
   * assembly file. Rides the same round trip as `instancePose`; every other
   * spec field is ignored.
   */
  assemblyMate?: AssemblyMateEditSpec;
  /**
   * Mate-dialog prerequisite for a picked face or edge of a part whose file
   * is not the project's to edit: declare the connector in the assembly
   * file, on the definition (`connector(def, 'name', () => …).implicit()`).
   * Folded into the mate's own transform (`assemblyMate.connectorCreates`);
   * every other spec field is ignored.
   */
  declaredConnector?: DeclaredConnectorEditSpec;
  /**
   * Assembly-connector dialog write: append a `const <name> = connector('<name>',
   * [x, y, z])<rotates>` statement at the assembly's top level, or rewrite
   * the one at its source line. Rides the same round trip as
   * `instancePose` (expression extras land through `newVariables`); every
   * other spec field is ignored.
   */
  assemblyConnector?: AssemblyConnectorEditSpec;
  /**
   * Assembly Copy-dialog write: append a `copy('linear' | 'circular', …)` of
   * the assembly's own connectors in their scope, re-render the one at its
   * source line, or remove it with the delete sweep. Rides the same round
   * trip as `assemblyConnector` (expression extras land through
   * `newVariables`); every other spec field is ignored.
   */
  assemblyConnectorCopy?: AssemblyConnectorCopyEditSpec;
  /**
   * Mate-dialog pen-button edit: rewrite a `connector()` statement's name
   * and adjustment chain in its part file (the spec's `filePath` addresses
   * that file, so the current-file preflight self-skips). Rides the same
   * round trip as `assemblyMate`; every other spec field is ignored.
   */
  connectorProps?: ConnectorPropsEditSpec;
  /**
   * Occurrence-aware mate prerequisite: ensure the handle inserted on
   * `insertLine` is exported from its `assembly()` body's return object, so
   * the inserting file can reference it as `<occBinding>.parts.<key>`. The
   * spec's `filePath` addresses the SUB-ASSEMBLY file (current-file
   * preflight self-skips, like `connectorProps`). Rides the same round trip
   * as `assemblyMate`; every other spec field is ignored.
   */
  assemblyExport?: AssemblyExportEditSpec;
  /**
   * Replicate-dialog statement write: append a `replicate(seed, [targets],
   * [rows])` statement after the seed's last mate, re-render the one at its
   * source line, or drop one of its rows. Rides the same round trip as
   * `assemblyMate`; every other spec field is ignored.
   */
  assemblyReplicate?: AssemblyReplicateEditSpec;
  /**
   * Relation-dialog statement write: append a `relation(type, mateA,
   * mateB, ratio)` statement in the mates' scope, or re-render the one at
   * its source line. Rides the same round trip as `assemblyMate`; every
   * other spec field is ignored.
   */
  assemblyRelation?: AssemblyRelationEditSpec;
  /**
   * Part-tool statement write: append `part('<name>', () => {})` at top
   * level, the name auto-allocated past every part name already in the file
   * when absent. Rides the same round trip as `insertPart`; every other
   * spec field is ignored.
   */
  newPart?: { name?: string };
  /**
   * Timeline drag-drop: move the selected top-level feature statements into
   * a `part(...)` callback body, dependency-checked against the whole file.
   * Rides the same round trip as `newPart`; every other spec field is
   * ignored.
   */
  moveToPart?: MoveToPartSpec;
  /**
   * Timeline "Remove" with cascade: delete the feature statement and every
   * statement that references what it bound, recursively. Rides the same
   * round trip as `moveToPart`; every other spec field is ignored.
   */
  removeFeature?: RemoveFeatureSpec;
  /**
   * Add or remove the `.close()` chain on the sketch statement at
   * `sourceLine` — the Finish Sketch button and the reopen-for-edit gesture.
   * Rides the acked round trip so the caller can sequence its breakpoint
   * edit after it; every other spec field is ignored.
   */
  sketchClosed?: SketchClosedEditSpec;
  /**
   * The sketch Image tool's commit — write a new `image(…)` statement into
   * a sketch body, or rewrite an existing one — alone on its round
   * trip like `sketchClosed`; every other spec field is ignored.
   */
  sketchImage?: SketchImageEditSpec;
  /**
   * The part row menu's "Set material…" chain edit, alone on its round
   * trip like `sketchClosed`; every other spec field is ignored.
   */
  partMaterial?: PartMaterialEditSpec;
  /**
   * The part row menu's "Set appearance…" chain edit, alone on its round
   * trip like `partMaterial`; every other spec field is ignored.
   */
  partAppearance?: PartAppearanceEditSpec;
  /** Move or clear the document's breakpoint in one acknowledged source edit. */
  timelineBreakpoint?: TimelineBreakpointSpec;
  /**
   * Pause the build right after the statement at `referenceRow` (0-based),
   * keeping every other stop the document holds — the edit-feature gesture's
   * breakpoint, on the acknowledged round trip so the dialog can sequence
   * its rollback after the render this edit triggers. A stop already there
   * leaves the code unchanged (the ack then reports `changed: false`, and no
   * render follows). `lift` names the open dialog's stop to take out in the
   * same edit (see `PauseAfter`). Every other spec field is ignored.
   */
  pauseAfter?: PauseAfterSpec;
  /**
   * The `part(...)` call site whose callback body receives the created
   * statement — the timeline's active part — whenever no input pins it
   * elsewhere: the producer-less appends (pick-less sketch, standard-only
   * plane, standard-axis helix) and any create built from top-level
   * sketches, planes, axes and wires alone (an extrude of a sketch drawn
   * before the part). An input the kernel resolves in its own scope — a
   * picked face or edge, a solid the feature works on, an implicitly
   * consumed sketch — pins the statement to that scope regardless (see
   * `ProducerBinding.pinsScope`).
   */
  activePart?: { line: number; column: number };
  /**
   * Take out the breakpoint the build is paused on, in the same rewrite.
   * Set when an edit dialog applies: the double-click that opened it placed
   * a breakpoint, and applying lifts it so the model runs on — to the next
   * pending `breakpoint();` the file holds, or to its tip. The site names
   * the paused statement; `true` stands for the first one in the file.
   * Done inside this one transform so the rewrite and the removal never
   * race on the buffer.
   */
  clearBreakpoints?: boolean | { line: number; column: number };
  /**
   * `const <name> = <initializer>;` declarations to write directly before
   * the statement — a dialog expression field's `myVar = 50` (or a fresh
   * name typed over a numeric seed). Names already declared in the file are
   * skipped, keeping a re-apply idempotent.
   */
  newVariables?: { name: string; initializer: string }[];
  /**
   * The assembly-view row a row edit comes from (an instance's, an
   * occurrence's, a mate's or a relation's id, `asm-0/inst-2`), when the
   * page says: the server refuses the edit when that row is engine-owned
   * (`GeneratedRows`, G8) — a layout's records share their occurrence's
   * `insert()` line, so the statement alone can't tell them from it. The
   * transforms ignore it.
   */
  row?: string;
};

/**
 * A re-sourced sketch slot of an edited statement: keep the statement's own
 * argument text, or reference a `producers` entry to bind. Absent fields
 * read as `keep`, so value-only edits stay byte-identical on those slots.
 */
export type EditSketchSource = { kind: 'keep' } | { kind: 'sketch'; producer: number };

/** A re-sourced sweep path: keep, a bound sketch, or the selector from `parts`. */
export type EditPathSource = EditSketchSource | { kind: 'selector' };

/**
 * Dialog edits to apply over the feature statement at `line`. Only the
 * options the dialogs expose ride here — argument expressions they don't
 * edit (profiles, paths, selector args) are re-read from the statement at
 * apply time and preserved verbatim. Fillet/chamfer/shell reuse the spec's
 * top-level `value` (and `rawArgs` when the selector text was edited, or
 * `parts` when the selection was re-picked).
 */
export type FeatureStatementEditTarget = {
  line: number;
  column: number;
  /**
   * Staleness guard: the exact chain text `/api/feature/parse` returned when
   * the dialog opened. The rewrite refuses when the statement no longer
   * reads identically — the file changed under the session, and positional
   * slots (loft `verbatim` indices, the value being replaced) could land on
   * the wrong expressions.
   */
  expectedStatement?: string;
  extrude?: {
    op: 'add' | 'remove' | 'new';
    /**
     * `.surface()`: the statement is rewritten as a surface's — `.surface()`
     * last, the callee `extrude`, and none of the chains a surface cannot
     * carry, whatever the statement had (`.thin()`, `.draft()`, `.drill()`,
     * `.region()`, `.new()`, `.scope()`). Absent or false writes a solid's
     * statement, without `.surface()`. It excludes `toFace` and a face
     * profile.
     */
    surface?: boolean;
    distance: ValueExpr | null;
    distance2: ValueExpr | null;
    symmetric: boolean;
    draft: ValueExpr | null;
    /** `.endOffset(value)` pull-back, or null for no chain. */
    endOffset: ValueExpr | null;
    /** The drill flag, or an expression computing it (`drill(flag)`). */
    drill: BooleanSlot;
    thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
    /**
     * Re-sourced profile: a bound sketch, or — `selector` — a re-picked face
     * rendered from `parts[part]` and swept as it stands, or — `curves`, a
     * surface's alone — a curve operand's picks, one argument each: a bound
     * sketch or curve, a selector part of re-picked edges, or an argument of
     * the statement kept as written. Absent keeps the statement's profile
     * text.
     */
    profile?: EditSketchSource | { kind: 'selector'; part: number } | { kind: 'curves'; picks: ProfileEditPick[] };
    /**
     * Up-to-face target: `keep` re-emits the statement's own target text,
     * `selector` renders the re-picked face from `parts[part]` (the first
     * when absent), `first-face` / `last-face` render that literal. Absent
     * writes the distance form (dropping any target the statement had).
     */
    toFace?: { kind: 'keep' | ExtrudeTargetKind; part?: number };
    /**
     * Full replacement `.scope(…)` list — `verbatim` keeps by position in the
     * statement's own argument texts, re-picked solid statements by bound
     * producer. Absent keeps the statement's scope chain; an empty list drops
     * it (back to whole-scene fusion).
     */
    scope?: RepeatEditTargetSource[];
    /** Full replacement `.region(…)` list; absent keeps, `[]` drops the chain. */
    regions?: RegionName[];
    /**
     * The dialog's region picks, replacing the chain outright: the transform
     * declares new boundaries in the profile sketch, reuses the declarations
     * that already list a pick, drops the declarations the statement alone
     * referenced, and writes the names into `regions`. Absent keeps the
     * chain; `[]` drops it.
     */
    regionPicks?: RegionPickSpec[];
    /**
     * The profile sketch the picks belong to when the statement keeps its
     * profile (`profile` absent) — the dialog knows it from the scene. With a
     * re-sourced profile the producer is the sketch.
     */
    regionSketch?: { line: number; column: number };
  };
  rib?: {
    op: 'add' | 'remove' | 'new';
    thickness: ValueExpr;
    parallel: boolean;
    extend: boolean;
    draft: ValueExpr | null;
    /** Re-sourced spine; absent keeps the statement's spine text. */
    spine?: EditSketchSource;
    /**
     * Full replacement `.scope(…)` list — `verbatim` keeps by position in the
     * statement's own argument texts, re-picked solid statements by bound
     * producer. Absent keeps the statement's scope chain; an empty list drops
     * it (back to whole-scene fusion).
     */
    scope?: RepeatEditTargetSource[];
  };
  /**
   * The hole's dialog values plus, when the dialog re-sourced them, the full
   * replacement placement list — `verbatim` keeps by position in the
   * statement's own arguments, the create kinds add — and the `.scope(…)`
   * list under the shared rule (absent keeps, empty drops).
   */
  hole?: HoleValueOptions & {
    placements?: HolePlacementSpec[];
    scope?: RepeatEditTargetSource[];
    /** The `.fasten(…)` chain: absent keeps the statement's own, null drops it. */
    fasten?: HoleFastenSpec | null;
  };
  sweep?: {
    op: 'add' | 'remove' | 'new';
    /**
     * `.surface()`: the statement is rewritten as a surface's — `.surface()`
     * last, after the `.extend(…)` chains, and none of the chains a surface
     * cannot carry, whatever the statement had (`.thin()`, `.region()`,
     * `.remove()`, `.new()`, `.scope()`). Absent or false writes a solid's
     * statement, without `.surface()`.
     */
    surface?: boolean;
    thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
    /** `.extend('start', …)` lead-in before the path; null or absent writes none. */
    extendStart?: ValueExpr | null;
    /** `.extend('end', …)` run-out past the path; null or absent writes none. */
    extendEnd?: ValueExpr | null;
    /** Re-sourced path; absent keeps the statement's path text. A selector path is always the first part. */
    path?: EditPathSource;
    /**
     * Re-sourced profile: a bound sketch, or — `curves`, a surface's alone —
     * a curve operand's picks, one argument each: a bound sketch or curve, a
     * selector part of re-picked edges (a part after a re-picked path's,
     * which is always the first), or an argument of the statement kept as
     * written. Absent keeps the statement's profile text.
     */
    profile?: EditSketchSource | { kind: 'curves'; picks: ProfileEditPick[] };
    /** Full replacement `.scope(…)` list; absent keeps, `[]` drops the chain. */
    scope?: RepeatEditTargetSource[];
    /** Full replacement `.region(…)` list; absent keeps, `[]` drops the chain. */
    regions?: RegionName[];
    /**
     * The dialog's region picks, replacing the chain outright: the transform
     * declares new boundaries in the profile sketch, reuses the declarations
     * that already list a pick, drops the declarations the statement alone
     * referenced, and writes the names into `regions`. Absent keeps the
     * chain; `[]` drops it.
     */
    regionPicks?: RegionPickSpec[];
    /**
     * The profile sketch the picks belong to when the statement keeps its
     * profile (`profile` absent) — the dialog knows it from the scene. With a
     * re-sourced profile the producer is the sketch.
     */
    regionSketch?: { line: number; column: number };
  };
  wrap?: {
    op: 'add' | 'remove' | 'new';
    thickness: ValueExpr;
    /** Re-sourced sketch; absent keeps the statement's sketch text. */
    sketch?: EditSketchSource;
    /**
     * Re-picked target face rendered from the single `parts` entry; absent
     * keeps the statement's own face text.
     */
    face?: { kind: 'selector' };
    /** Full replacement `.region(…)` list; absent keeps, `[]` drops the chain. */
    regions?: RegionName[];
    /**
     * The dialog's region picks, replacing the chain outright: the transform
     * declares new boundaries in the profile sketch, reuses the declarations
     * that already list a pick, drops the declarations the statement alone
     * referenced, and writes the names into `regions`. Absent keeps the
     * chain; `[]` drops it.
     */
    regionPicks?: RegionPickSpec[];
    /**
     * The profile sketch the picks belong to when the statement keeps its
     * profile (`profile` absent) — the dialog knows it from the scene. With a
     * re-sourced profile the producer is the sketch.
     */
    regionSketch?: { line: number; column: number };
  };
  shell?: {
    /** The join kind, or an expression computing it (`.join(join)`). */
    joinType: ShellJoinSlot;
  };
  /**
   * Chamfer second-value slot; absent keeps the statement's own second
   * value, `distance2: null` returns it to the equal-distance form.
   */
  chamfer?: ChamferEditOptions;
  /**
   * Connector options — always explicit on an edit: a cleared rotation or
   * offset field writes `null` and drops that chain rather than keeping the
   * statement's own. The source expression is NOT here: it follows the
   * selector-args contract (the edited expression row, a re-picked selection,
   * else the statement's own text), anchor suffix included.
   */
  connector?: {
    name: string;
    /** The rotation: its axis a name or an expression, its angle a number or an expression; null drops the chain. */
    rotate: ConnectorRotateSpec | null;
    /** The offset, each component a number or an expression; null drops the chain. */
    offset: ConnectorOffsetSpec | null;
    /**
     * The anchor a RE-PICKED source narrows to, rendered as the suffix on the
     * selector parts (the create path's contract — the parts carry the plain
     * accessor). Ignored when the args come from the edited expression row or
     * the statement's own text: both already spell the anchor out.
     */
    anchor?: ConnectorAnchorSpec;
  };
  loft?: {
    op: 'add' | 'remove' | 'new';
    /**
     * `.surface()`: the statement is rewritten as a surface's — `.surface()`
     * last, after the guides, the connections and the conditions, and none
     * of the chains a surface cannot carry, whatever the statement had
     * (`.thin()`, `.remove()`, `.new()`, `.scope()`). Absent or false writes
     * a solid's statement, without `.surface()`.
     */
    surface?: boolean;
    thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
    startCondition?: LoftConditionSpec;
    endCondition?: LoftConditionSpec;
    /**
     * Full replacement profile list, one argument each: a profile of the
     * statement kept as written, a bound sketch, a selector part — a
     * solid's face, a surface's edges — or, a surface's alone, a bound
     * curve or one entity of a sketch. Absent keeps all statement profiles.
     */
    profiles?: EditLoftProfile[];
    /**
     * Full replacement guide list; absent keeps the statement's guides,
     * `[]` removes them all.
     */
    guides?: EditLoftGuide[];
    /** Full replacement connections; omitted keeps, [] removes all. */
    connections?: LoftConnectionSpec[];
    /** Full replacement `.scope(…)` list; absent keeps, `[]` drops the chain. */
    scope?: RepeatEditTargetSource[];
  };
  revolve?: {
    op: 'add' | 'remove' | 'new';
    /**
     * `.surface()`: the statement is rewritten as a surface's — `.surface()`
     * last, and none of the chains a surface cannot carry, whatever the
     * statement had (`.thin()`, `.region()`, `.remove()`, `.new()`,
     * `.scope()`). Absent or false writes a solid's statement, without
     * `.surface()`.
     */
    surface?: boolean;
    /** Sweep angle in degrees; 360 renders no angle argument. */
    angle: ValueExpr;
    /** `.symmetric()` — the sweep splits equally across the sketch plane. */
    symmetric: boolean;
    thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
    /**
     * Re-sourced profile: a bound sketch, or — `curves`, a surface's alone —
     * a curve operand's picks, one argument each: a bound sketch or curve, a
     * selector part of re-picked edges (a part after a re-picked axis's,
     * which is always the first), or an argument of the statement kept as
     * written. Absent keeps the statement's profile text.
     */
    profile?: EditSketchSource | { kind: 'curves'; picks: ProfileEditPick[] };
    /** Re-sourced axis; absent keeps the statement's axis text. */
    axis?: RevolveAxisSpec;
    /** Full replacement `.scope(…)` list; absent keeps, `[]` drops the chain. */
    scope?: RepeatEditTargetSource[];
    /** Full replacement `.region(…)` list; absent keeps, `[]` drops the chain. */
    regions?: RegionName[];
    /**
     * The dialog's region picks, replacing the chain outright: the transform
     * declares new boundaries in the profile sketch, reuses the declarations
     * that already list a pick, drops the declarations the statement alone
     * referenced, and writes the names into `regions`. Absent keeps the
     * chain; `[]` drops it.
     */
    regionPicks?: RegionPickSpec[];
    /**
     * The profile sketch the picks belong to when the statement keeps its
     * profile (`profile` absent) — the dialog knows it from the scene. With a
     * re-sourced profile the producer is the sketch.
     */
    regionSketch?: { line: number; column: number };
  };
  /**
   * Helix options. The chained geometry configurators edit in place; the
   * source re-sources when set, else the statement's own source text is kept
   * verbatim (an axis literal/statement or a face selector).
   */
  helix?: {
    radius: ValueExpr | null;
    endRadius: ValueExpr | null;
    pitch: ValueExpr | null;
    turns: ValueExpr | null;
    height: ValueExpr | null;
    startOffset: ValueExpr | null;
    endOffset: ValueExpr | null;
    /** Re-sourced source; absent keeps the statement's own source text. */
    source?: HelixSourceSpec;
  };
  /** Sheet metal rules: the thickness and every chained rule as the dialog holds them; the chains are rewritten from it. */
  sheetMetalRules?: SheetMetalRulesOptions;
  /** Tab: the operation and the side replaced; the profile, the regions and the scope under the extrude's rules (absent keeps). */
  tab?: TabEdit;
  /** Flange: every option restated; the edge argument and a kept target the statement's own (absent `edges` keeps the argument verbatim). */
  flange?: FlangeEdit;
  /** Contour flange: every option restated; the profile and the edge argument the statement's own while absent. */
  contourFlange?: ContourFlangeEdit;
  /** Lofted flange: every option restated; each profile the statement's own while absent, the rip kept as written on `'keep'`. */
  loftedFlange?: LoftedFlangeEdit;
  /** Bend: every option restated; the lines row the statement's own while absent or kept, else its whole new list. */
  bend?: BendEdit;
  /** Jog: every option and the offset restated; the line row the statement's own while absent or kept, else its new pick. */
  jog?: JogEdit;
  /** Hem: every option restated; the edge argument the statement's own while absent; the length the edit's, else the statement's own — none for a roll. */
  hem?: HemEdit;
  /** Cut-out: every option restated; the profile and the scope under the tab's rules (absent keeps). */
  cutout?: CutoutEdit;
  /** Unbend: the bends and the fixed face the statement's own while absent, else re-picked — no bends for every bend, a null face for none. */
  unbend?: UnbendEdit;
  /** Rebend: the unbend the statement's own while absent, else another bound by its call site. */
  rebend?: RebendEdit;
  /**
   * Intersection curve slots: each `keep` (or absent) re-emits the
   * statement's own argument verbatim; `picks` writes the re-picked surfaces
   * and faces from `producers`/`parts`.
   */
  intersectionCurve?: IntersectionCurveEdit;
  /**
   * Projected curve: each argument `keep` (or absent) re-emits the
   * statement's own text verbatim, `picks` writes the re-picked curves or
   * faces; the mode and what is kept replace the statement's when given; the
   * direction is kept as written (absent or `keep`), dropped (`cleared`) or
   * a new direction.
   */
  projectedCurve?: ProjectedCurveEdit;
  /**
   * Offset curve: each row `keep` (or absent) re-emits the statement's own
   * text verbatim, `picks` writes the re-picked curves or faces; the
   * distance replaces the statement's when given, else stays as written.
   */
  offsetCurve?: OffsetCurveEdit;
  /**
   * Offset surface: the faces `keep` (or absent) re-emit the statement's
   * own arguments verbatim — none stay none — `picks` writes the new list,
   * kept operands by their place among the re-picked surfaces and faces;
   * the distance replaces the statement's when given, else stays as
   * written.
   */
  offsetSurface?: OffsetSurfaceEdit;
  /**
   * Bridge: each end `keep` (or absent) re-emits the statement's own text
   * verbatim, a new end writes its expression; the continuity at each end
   * and each magnitude replace the statement's when given, else stay as
   * written.
   */
  bridge?: BridgeEdit;
  /**
   * Fill: each row `keep` (or absent) re-emits the statement's own
   * arguments verbatim, `picks` writes the new list, kept operands by their
   * place — an empty one removes a chained row; the continuity and the
   * operation replace the statement's when given, else stay as written.
   */
  fill?: FillEdit;
  /**
   * Delete face: the faces `keep` (or absent) re-emit the statement's own
   * arguments verbatim — none stay none, the selection before the call —
   * `picks` writes the new list, kept operands by their place among the
   * re-picked faces; the mode replaces the statement's when given, else
   * stays as written, and heal writes no `.mode()` chain.
   */
  deleteFace?: DeleteFaceEdit;
  /**
   * Composite curve: the pieces `keep` (or absent) re-emit the statement's
   * own argument list verbatim; else the whole new list in its new order,
   * each entry one of the statement's own pieces by its place or a new
   * pick.
   */
  compositeCurve?: CompositeCurveEdit;
  /**
   * Thicken: the surfaces `keep` (or absent) re-emit the statement's own
   * argument verbatim, `picks` writes the re-picked surfaces and faces; the
   * thickness, the operation and `.symmetric()` replace the statement's when
   * given, else stay as written; the scope is the shared full-replacement
   * list (absent keeps, `[]` drops the chain).
   */
  thicken?: ThickenEdit;
  /**
   * Sketch retarget (the sketch dialog's re-pick): rewrite the statement's
   * target argument — an origin-plane literal, a bound `plane(…)` producer,
   * or the face selector rendered from the single `parts` entry — while the
   * body callback is re-read at apply time and preserved verbatim.
   */
  sketch?: {
    target:
      | { kind: 'standard'; plane: 'xy' | 'xz' | 'yz' }
      | { kind: 'plane'; producer: number }
      | { kind: 'selector' };
  };
  /**
   * Repeat options. Axis/plane slots and the target list carry keep
   * (`keep`/`verbatim`) entries that re-read the statement's own argument
   * texts at apply time; re-sourced entries render from producers/parts like
   * create mode. An absent target list keeps every statement target (an
   * implicit last-feature repeat stays implicit).
   */
  repeat?: {
    kind: 'linear' | 'circular' | 'mirror' | 'rotate';
    /** Linear directions in axis order — each its own axis, count and value. */
    directions?: { axis: RepeatEditAxis; count: ValueExpr; value: ValueExpr }[];
    /** Linear spacing semantics shared by every direction. */
    spacingMode?: 'offset' | 'length';
    /** Linear only: center the pattern on the original instance — the flag, or an expression computing it. */
    centered?: BooleanSlot;
    /** The repeat axis (circular/rotate); linear carries axes per direction. */
    axis?: RepeatEditAxis;
    /** The mirror plane (mirror only). */
    plane?: RepeatEditPlane;
    /** Instance count, original included (circular). */
    count?: ValueExpr;
    /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
    sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
    /** Rotate only: rotation angle in degrees; 90 renders no argument. */
    angle?: ValueExpr;
    /** Full replacement target list; absent keeps the statement's targets. */
    targets?: RepeatEditTargetSource[];
  };
  /**
   * Copy options. Axis slots and the target list carry keep
   * (`keep`/`verbatim`) entries that re-read the statement's own argument
   * texts at apply time; re-sourced entries render from producers/parts like
   * create mode. An absent target list keeps every statement target. The
   * follow form (`pattern`) carries its repeat instead of axes and options.
   */
  copy?: {
    kind: 'linear' | 'circular' | 'pattern';
    /**
     * Pattern only: the repeat the copies follow — `keep` re-emits the
     * statement's own; absent keeps it too.
     */
    pattern?: CopyEditPattern;
    /** Linear directions in axis order — each its own axis, count and value. */
    directions?: { axis: CopyEditAxis; count: ValueExpr; value: ValueExpr }[];
    /** Linear spacing semantics shared by every direction. */
    spacingMode?: 'offset' | 'length';
    /** Linear only: center the pattern on the original instance — the flag, or an expression computing it. */
    centered?: BooleanSlot;
    /** The copy axis (circular); linear carries axes per direction. */
    axis?: CopyEditAxis;
    /**
     * The 2D circular form's center point (inside a sketch) — replaces the
     * axis argument outright; the dialog always sends its field values.
     */
    center?: [ValueExpr, ValueExpr];
    /** Instance count, original included (circular). */
    count?: ValueExpr;
    /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
    sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
    /**
     * Instances to leave out, one index per direction. The dialog owns the
     * option outright — an absent list drops the statement's own, exactly as
     * an unticked `centered` does.
     */
    skip?: number[][];
    /** Full replacement target list; absent keeps the statement's targets. */
    targets?: RepeatEditTargetSource[];
  };
  /**
   * Mirror options. The plane slot carries a keep entry that re-reads the
   * statement's own plane text at apply time; a re-sourced plane renders
   * from producers/parts like create mode. The target list mixes `verbatim`
   * keeps with re-picked feature statements; an absent list keeps every
   * statement target. The op rewrites the trailing chain wholesale. The 2D
   * in-sketch form carries an `axis` slot where the plane was (mutually
   * exclusive): its keep entry re-reads the statement's first argument —
   * the axis text — and its op is always `add`.
   */
  mirror?: {
    /** The mirror plane; `keep` re-emits the statement's own expression. */
    plane?: RepeatEditPlane;
    /** The 2D mirror line; `keep` re-emits the statement's own expression. */
    axis?: { kind: 'keep' } | MirrorAxisSpec;
    /** How the reflected bodies land: fused (the default), cut, or standalone. */
    op: 'add' | 'remove' | 'new';
    /** Full replacement target list; absent keeps the statement's targets. */
    targets?: RepeatEditTargetSource[];
  };
  /**
   * Split options. The cut slot carries a keep entry that re-reads the
   * statement's own cut text at apply time; a re-sourced cut renders from
   * producers/parts like create mode, a seed line staged into its sketch
   * export first, a surface or a curve re-picked in `cut`. The target list
   * mixes `verbatim` keeps with re-picked targets of one mode — solid
   * statements, or surfaces and faces; an absent list keeps every statement
   * target, an empty one makes the split implicit. `keep` writes the
   * `.keep()` chain — the statement's own side when absent, whichever form
   * wrote it.
   */
  split?: {
    /** The cut as a plane or a sketched edge; `keep` (or absent) re-emits the statement's own expression. */
    plane?: SplitEditPlane;
    /** The cut re-picked as a surface or a curve, in place of the statement's own; never beside a re-sourced `plane`. */
    cut?: SplitEditOptions['cut'];
    /** The pieces kept — a side, or an expression computing it (`.keep(side)`); absent keeps the statement's own. */
    keep?: SplitEditOptions['keep'];
    /** Full replacement target list; absent keeps the statement's targets. */
    targets?: SplitEditTarget[];
  };
  /**
   * Rotate options. The axis slot carries a keep entry that re-reads the
   * statement's own axis text at apply time; a re-sourced axis renders from
   * producers/parts like create mode. The angle and the copy flag rewrite
   * wholesale (the dialog owns them); the target list mixes `verbatim` keeps
   * with re-picked feature statements; an absent list keeps every statement
   * target.
   */
  rotate?: {
    /** The rotation axis; `keep` re-emits the statement's own expression. */
    axis: RotateEditAxis;
    /** The rotation angle in degrees. */
    angle: ValueExpr;
    /** Keep the originals in place — the `true` third argument. */
    copy: boolean;
    /** Full replacement target list; absent keeps the statement's targets. */
    targets?: RepeatEditTargetSource[];
  };
  /**
   * Translate options. The distances and the copy flag rewrite wholesale
   * (the dialog owns them); the target list mixes `verbatim` keeps with
   * re-picked feature statements; an absent list keeps every statement
   * target.
   */
  translate?: {
    /** The distance along X, Y and Z. */
    translation: TranslationSpec;
    /** Keep the originals in place — the `true` after the distances. */
    copy: boolean;
    /** Full replacement target list; absent keeps the statement's targets. */
    targets?: RepeatEditTargetSource[];
  };
  /**
   * Boolean options (fuse/subtract/common). The kind picks the callee — an
   * edit may rewrite a fuse into a subtract. The target list mixes
   * `verbatim` keeps (re-read from the statement's own argument texts) with
   * re-picked feature statements; an absent list keeps every statement
   * target.
   */
  boolean?: {
    kind: BooleanKind;
    /** Full replacement target list; absent keeps the statement's targets. */
    targets?: RepeatEditTargetSource[];
  };
  /**
   * Colour options. The value rewrites wholesale. The target list — the
   * Solid tab's — mixes `verbatim` keeps (re-read from the statement's own
   * argument texts) with re-picked feature statements, and an empty list
   * makes the paint implicit; absent, the Face tab's re-picked selectors
   * (`parts`) or expression text (`rawArgs`) replace the arguments, and with
   * neither the statement's own arguments stand.
   */
  color?: {
    /** The CSS colour, or the expression computing it (`color(tint, e)`). */
    value: TextSlot;
    targets?: RepeatEditTargetSource[];
  };
  /**
   * A custom feature's values over the statement at `line`: each value the
   * dialog writes, `keep` for one it leaves as written, picked elements kept
   * by position (`verbatim`) or re-picked from `producers`/`parts`. The
   * call shape is the statement's own feature's; the operation and scope
   * absent keep the statement's chains.
   */
  custom?: CustomFeatureOptions;
  /**
   * Plane options. The type and the numeric options rewrite wholesale (the
   * dialog owns every one of them); the base list mixes `verbatim` keeps
   * (re-read from the statement's own argument texts) with re-picked bases,
   * and an absent list keeps every base the statement has.
   */
  plane?: PlaneValueOptions & {
    /** Full replacement base list; absent keeps the statement's bases. */
    bases?: PlaneEditBase[];
  };
  /**
   * Text options. Without `path`, the statement's path argument (when
   * present) is re-read at apply time and preserved verbatim; defaults
   * render no chain (size 10, weight 400, upright, left, spacing 1/0).
   */
  text?: TextStatementOptions & {
    /**
     * The path argument: absent keeps the statement's own path text
     * verbatim, `none` drops it (back to plain anchored text), `selector`
     * renders the re-picked path geometry from the single `parts` entry (a
     * bare variable, bound like create mode).
     */
    path?: { kind: 'none' } | { kind: 'selector' };
  };
};

/** The Finish Sketch chain edit: see {@link setSketchClosed}. */
export type SketchClosedEditSpec = {
  /** The sketch statement's 1-based source line. */
  sourceLine: number;
  closed: boolean;
};

/**
 * The sketch Image tool's commit: a new picture in the sketch at
 * `sketchLine` (see {@link insertSketchImage}), or the `image()` statement
 * at `imageLine` rewritten (see {@link setSketchImage}).
 */
export type SketchImageEditSpec =
  | {
    /** The sketch statement's 1-based source line. */
    sketchLine: number;
    image: SketchImageEdit;
  }
  | {
    /** The `image()` statement's 1-based source line. */
    imageLine: number;
    image: SketchImageEdit;
  };

/** The section arrow's offset commit: see {@link setSectionOptions}. */
export type SectionOptionsEditSpec = {
  /** 1-based line of the `section(...)` statement. */
  sourceLine: number;
  offset: number;
  flip: boolean;
};

/** The Set material… chain edit: see {@link setPartMaterial}. */
export type PartMaterialEditSpec = {
  /** The `part(...)` statement's 1-based source line. */
  sourceLine: number;
  /** A material id to set or replace, or null to remove the `.material()` chain. */
  material: string | null;
};

/** The Set appearance… chain edit: see {@link setPartAppearance}. */
export type PartAppearanceEditSpec = {
  /** The `part(...)` statement's 1-based source line. */
  sourceLine: number;
  /** An appearance id to set or replace, or null to remove the `.appearance()` chain. */
  appearance: string | null;
};

export type ApplyFeatureEditResult = {
  newCode: string;
  error?: string;
};

export function validEditOp(op: unknown): op is 'add' | 'remove' | 'new' {
  return op === 'add' || op === 'remove' || op === 'new';
}

/** The spec fields `renderEditedStatement` reads. */
export type EditRenderSpec = Pick<ApplyFeatureEditSpec, 'feature' | 'value' | 'offset' | 'rawArgs' | 'edit' | 'producers' | 'parts'>;

/**
 * The top-level transform, handed to the paths that apply nested `expose`
 * creates (cross-part references, tangent mates) so they recurse through
 * the same dispatch without importing it.
 */
export type FeatureEditApply = (code: string, spec: ApplyFeatureEditSpec) => Promise<ApplyFeatureEditResult>;
