// Public surface of the apply-feature-edit service. Routes, hosts and
// tests import from here; the modules behind it are grouped by concern.

export { isExpressionText } from '../code-editor/index.ts';
export {
  exprShaped,
  refShaped,
  SignedValue,
  validCountValue,
  validExpr,
  validRef,
  validValueExpr,
  type ExprValue,
  type RefValue,
  type RegionItemRefSpec,
  type RegionEdgeRefSpec,
  type RegionCrossingRefSpec,
  type RegionName,
  type RegionPickSpec,
  type ValueExpr,
} from './value-expr.ts';
export { refArgValue } from './ast/args.ts';
export { ValueSlots, type BooleanSlot, type ChoiceSlot, type TextSlot } from './value-slots.ts';
export type {
  ApplyFeatureEditResult,
  ApplyFeatureEditSpec,
  EditPathSource,
  EditSketchSource,
  FeatureEditApply,
  FeatureStatementEditTarget,
  SketchClosedEditSpec,
} from './spec.ts';
export { validEditOp } from './spec.ts';
export {
  renderConnectorAnchorSuffix,
  renderConnectorChain,
  shapedConnectorRotate,
  validConnectorAnchor,
  validConnectorOffset,
  validConnectorRotate,
  type ConnectorAnchorSpec,
  type ConnectorEditOptions,
  type ConnectorOffsetSpec,
  type ConnectorRotateAxis,
  type ConnectorRotateSpec,
} from './features/connector.ts';
export type { ExposeEditOptions, ForeignExposureRef } from './features/expose.ts';
export {
  extrudeCallee,
  faceProfileRefusal,
  renderCreatedExtrude,
  renderExtrudeStatement,
  renderFaceTargetExpr,
  type ExtrudeEditOptions,
  type ExtrudeFaceTarget,
  type ExtrudeTargetKind,
} from './features/extrude.ts';
export { renderRibStatement, type RibEditOptions } from './features/rib.ts';
export {
  renderCreatedTab,
  TAB_CALLEE,
  validTabOperation,
  validTabSide,
  type TabEdit,
  type TabEditOptions,
  type TabOperation,
  type TabSide,
} from './features/tab.ts';
export {
  FLANGE_DEFAULT_ANGLE,
  FLANGE_CORNER_RELIEF,
  FLANGE_FROM,
  FLANGE_MITER,
  FLANGE_OFFSET_ENDS,
  FLANGE_OPERATION,
  FLANGE_POSITION,
  flangeExtentError,
  flangeOptionsError,
  renderCreatedFlange,
  type FlangeEdit,
  type FlangeEditOptions,
  type FlangeOptions,
  type FlangePlacement,
  type FlangeRelief,
} from './features/flange.ts';
export {
  CONTOUR_FLANGE_OPERATION,
  CONTOUR_FLANGE_SIDE,
  contourFlangeOptionsError,
  renderCreatedContourFlange,
  type ContourFlangeEdit,
  type ContourFlangeEditOptions,
  type ContourFlangeExtent,
  type ContourFlangeOptions,
  type ContourFlangeSide,
} from './features/contour-flange.ts';
export {
  LOFTED_FLANGE_OPERATION,
  LOFTED_FLANGE_ROLLED,
  LOFTED_FLANGE_SIDE,
  SAME_PROFILE,
  loftedFlangeOptionsError,
  renderCreatedLoftedFlange,
  validRipPoint,
  type LoftedFlangeEdit,
  type LoftedFlangeEditOptions,
  type LoftedFlangeOptions,
  type LoftedFlangeSide,
  type RipPoint,
} from './features/lofted-flange.ts';
export {
  BEND_ALIGN,
  BEND_ALIGNS,
  BEND_CALLEE,
  BEND_DEFAULT_ANGLE,
  BEND_EXPORTS,
  BEND_KEEP,
  BEND_KEEPS,
  BEND_ROWS,
  bendOptionsError,
  renderBendStatement,
  type BendAlign,
  type BendEdit,
  type BendEditOptions,
  type BendKeep,
  type BendOptions,
  type BendRow,
} from './features/bend.ts';
export {
  FIXED_LENGTH,
  JOG_CALLEE,
  JOG_DEFAULT_ANGLE,
  JOG_EXPORTS,
  JOG_KEEP,
  JOG_KEEPS,
  JOG_MEASURE,
  JOG_MEASURES,
  JOG_ROWS,
  jogOptionsError,
  renderJogStatement,
  type JogEdit,
  type JogEditOptions,
  type JogKeep,
  type JogMeasureWord,
  type JogOptions,
  type JogRow,
} from './features/jog.ts';
export {
  HEM_CALLEE,
  HEM_POSITION,
  HEM_POSITIONS,
  HEM_TYPE,
  HEM_TYPES,
  hemLengthError,
  hemOptionsError,
  renderCreatedHem,
  renderHemStatement,
  type HemEdit,
  type HemEditOptions,
  type HemOptions,
} from './features/hem.ts';
export {
  CUTOUT_CALLEE,
  CUTOUT_EXTENT,
  CUTOUT_EXTENTS,
  CUTOUT_THROUGH,
  CUTOUT_THROUGHS,
  cutoutOptionsError,
  renderCreatedCutout,
  renderCutoutStatement,
  type CutoutEdit,
  type CutoutEditOptions,
  type CutoutExtent,
  type CutoutOptions,
  type CutoutThrough,
} from './features/cutout.ts';
export {
  REBEND_CALLEE,
  UNBEND_CALLEE,
  renderCreatedRebend,
  renderCreatedUnbend,
  renderRebendStatement,
  renderUnbendStatement,
  type RebendEdit,
  type RebendEditOptions,
  type UnbendEdit,
  type UnbendEditOptions,
} from './features/unbend.ts';
export {
  FLAT_PATTERN_CALLEE,
  renderFlatPatternStatement,
  validFlatPatternOptions,
  type FlatPatternEditOptions,
} from './features/flat-pattern.ts';
export {
  HOLE_FITS,
  HoleRefSlots,
  renderHolePlacementExprs,
  renderHoleStatement,
  validHoleFasten,
  validHoleOptions,
  validHolePlacementSlot,
  type HoleEditOptions,
  type HoleFastenSpec,
  type HoleFastenerSpec,
  type HoleFit,
  type HolePlacementSpec,
  type HoleSizeSpec,
  type HoleSlotCheck,
  type HoleStyleSpec,
  type HoleValueOptions,
  type ParsedHole,
} from './features/hole.ts';
export { HolePlacements } from './hole-placements.ts';
export { CustomFeaturePoints } from './custom-feature-points.ts';
export { SplitSeeds } from './split-seeds.ts';
export {
  renderSplitCutExpr,
  renderSplitKeepChain,
  renderSplitStatement,
  renderSplitTargetExprs,
  validSplitCut,
  validSplitKeep,
  validSplitOptions,
  SPLIT_KEEPS,
  type SplitEditOptions,
  type SplitEditPlane,
  type SplitEditTarget,
  type SplitKeep,
  type SplitKeepSlot,
  type SplitPlaneSpec,
  type SplitTarget,
} from './features/split.ts';
export { renderCreatedSweep, renderSweepStatement, type SweepEditOptions } from './features/sweep.ts';
export { renderWrapStatement, type WrapEditOptions } from './features/wrap.ts';
export { PROJECTION_OPS, type ProjectEditOptions, type ProjectionOp } from './features/projection.ts';
export { ConnectorAxisSpecs, type ConnectorAxisSpec } from './features/connector-axis.ts';
export {
  renderCreatedRevolve,
  renderRevolveAxisExpr,
  renderRevolveStatement,
  type RevolveAxisSpec,
  type RevolveEditOptions,
} from './features/revolve.ts';
export {
  renderHelixSourceExpr,
  renderHelixStatement,
  type HelixEditOptions,
  type HelixSourceSpec,
} from './features/helix.ts';
export {
  INTERSECTION_CURVE_CALLEE,
  INTERSECTION_CURVE_ROWS,
  renderIntersectionCurveStatement,
  type IntersectionCurveEdit,
  type IntersectionCurveEditOptions,
  type IntersectionCurveRow,
} from './features/intersection-curve.ts';
export {
  DIRECTION_WITH_NORMAL,
  PROJECTED_CURVE_CALLEE,
  PROJECTED_CURVE_ROWS,
  PROJECTION_KEEP,
  PROJECTION_KEEPS,
  PROJECTION_MODE,
  PROJECTION_MODES,
  renderProjectedCurveStatement,
  type ProjectedCurveDirectionEdit,
  type ProjectedCurveEdit,
  type ProjectedCurveEditOptions,
  type ProjectedCurveRow,
  type ProjectionKeep,
  type ProjectionMode,
} from './features/projected-curve.ts';
export {
  OFFSET_CURVE_CALLEE,
  OFFSET_CURVE_DISTANCE,
  OFFSET_CURVE_ROWS,
  renderOffsetCurveStatement,
  ZERO_OFFSET_DISTANCE,
  type OffsetCurveEdit,
  type OffsetCurveEditOptions,
  type OffsetCurveRow,
} from './features/offset-curve.ts';
export {
  OFFSET_SURFACE_CALLEE,
  OFFSET_SURFACE_DISTANCE,
  OFFSET_SURFACE_ROWS,
  renderOffsetSurfaceStatement,
  type OffsetSurfaceEdit,
  type OffsetSurfaceEditOptions,
  type OffsetSurfaceRow,
} from './features/offset-surface.ts';
export {
  BRIDGE_CALLEE,
  BRIDGE_CONTINUITIES,
  BRIDGE_CONTINUITY,
  BRIDGE_MAGNITUDE_NOT_POSITIVE,
  BRIDGE_SAME_POINT,
  BridgeEnds,
  bridgeMagnitudeError,
  renderBridgeStatement,
  type BridgeContinuity,
  type BridgeEdit,
  type BridgeEditOptions,
} from './features/bridge.ts';
export { EndSpecs, type EndEdit, type EndRole, type EndSpec } from './features/end.ts';
export {
  FILL_CALLEE,
  FILL_CONTINUITIES,
  FILL_CONTINUITY,
  FILL_OPERATION,
  FILL_ROWS,
  FILL_EXPORTS,
  renderFillStatement,
  type FillContinuity,
  type FillEdit,
  type FillEditOptions,
  type FillGuideRow,
  type FillOp,
  type FillRow,
} from './features/fill.ts';
export {
  DELETE_FACE_CALLEE,
  DELETE_FACE_MODE,
  DELETE_FACE_MODES,
  DELETE_FACE_ROWS,
  renderDeleteFaceStatement,
  type DeleteFaceEdit,
  type DeleteFaceEditOptions,
  type DeleteFaceMode,
  type DeleteFaceRow,
} from './features/delete-face.ts';
export {
  COMPOSITE_CURVE_CALLEE,
  COMPOSITE_CURVE_FEATURE,
  COMPOSITE_CURVE_ROWS,
  renderCompositeCurveStatement,
  type CompositeCurveEdit,
  type CompositeCurveEditOptions,
  type CompositeCurveRow,
} from './features/composite-curve.ts';
export {
  renderThickenStatement,
  THICKEN_CALLEE,
  THICKEN_ROWS,
  THICKEN_THICKNESS,
  type ThickenEdit,
  type ThickenEditOptions,
  type ThickenRow,
} from './features/thicken.ts';
export {
  renderRepeatAxisExpr,
  renderRepeatPlaneExpr,
  renderRepeatStatement,
  type RepeatAxisSpec,
  type RepeatEditAxis,
  type RepeatEditOptions,
  type RepeatEditPlane,
  type RepeatEditTargetSource,
  type RepeatPlaneSpec,
} from './features/repeat.ts';
export {
  isFollowCopyForm,
  renderCopyAxisExpr,
  renderCopyCenterExpr,
  renderCopyStatement,
  type CopyAxisSpec,
  type CopyEditAxis,
  type CopyEditOptions,
  type CopyEditPattern,
} from './features/copy.ts';
export {
  renderMirrorAxisExpr,
  renderMirrorStatement,
  type MirrorAxisSpec,
  type MirrorEditOptions,
} from './features/mirror.ts';
export { renderRotateStatement, type RotateEditAxis, type RotateEditOptions } from './features/rotate.ts';
export {
  renderTranslateStatement,
  validTranslation,
  type TranslateEditOptions,
  type TranslationSpec,
} from './features/translate.ts';
export {
  renderSectionOptionsArg,
  renderSectionPlaneExpr,
  renderSectionStatement,
  validSectionOptions,
  type SectionEditOptions,
} from './features/section.ts';
export { renderBooleanStatement, type BooleanEditOptions, type BooleanKind } from './features/boolean.ts';
export { ColorValues, renderColorStatement, type ColorEditOptions } from './features/color.ts';
export { renderShellJoinChain, validShellJoin, SHELL_JOIN_KINDS, type ShellEditOptions, type ShellJoinKind, type ShellJoinSlot } from './features/shell.ts';
export { renderChamferValueArgs, type ChamferEditOptions } from './features/chamfer.ts';
export {
  parseOffsetTargetDescriptors,
  renderOffsetStatement,
  type OffsetEditOptions,
  type SketchTargetDescriptor,
} from './features/offset.ts';
export {
  LoftProfiles,
  renderCreatedLoft,
  renderLoftConnections,
  renderLoftStatement,
  type EditLoftGuide,
  type EditLoftProfile,
  type LoftConditionSpec,
  type LoftConditionType,
  type LoftConnectionSpec,
  type LoftEditOptions,
  type LoftPointSpec,
  type LoftProfileSpec,
} from './features/loft.ts';
export {
  renderPlaneBaseExpr,
  renderPlaneBaseExprs,
  renderPlaneStatement,
  isLocalAxes,
  validPlaneRotationAxes,
  type ParsedPlaneBase,
  type PlaneBaseSpec,
  type PlaneEditBase,
  type PlaneEditOptions,
  type PlaneRotationAxes,
  type PlaneValueOptions,
} from './features/plane.ts';
export {
  renderTextStatement,
  TEXT_ALIGNMENTS,
  TEXT_FONT_LIMIT,
  TEXT_LITERAL_LIMIT,
  TEXT_WEIGHTS,
  type TextAlignment,
  type TextStatementOptions,
} from './features/text.ts';
export {
  CustomFeatureImport,
  CustomFeatureStatement,
  type CustomFeatureOptions,
  type CustomFeatureShape,
  type CustomParamKind,
  type CustomPickSource,
  type CustomPickText,
  type CustomValueSource,
  type ParsedCustomFeature,
} from './features/custom.ts';
export {
  OperandPicks, type CurvePick, type KeptOperand, type OperandEdit, type OperandEditPick, type OperandPick, type SketchEntityPick, type StagedPick,
} from './features/operand-picks.ts';
export { OperandRowExports, type RowsHost } from './features/operand-row-exports.ts';
export { SurfaceProfiles, type ProfileEditPick, type ProfilePick } from './features/surface-profile.ts';
export {
  OperandRows,
  type OperandRow,
  type OperandRowKind,
  type OperandRowStatement,
  type ParsedOperandRows,
  type PointPick,
  type RestRow,
  type RowEdit,
  type RowEdits,
  type RowPick,
  type RowPicks,
} from './features/operand-rows.ts';
export { WordOption } from './features/word-option.ts';
export { FlagOption, FLIP, SYMMETRIC } from './features/flag-option.ts';
export { Directions, type DirectionEdit, type DirectionSpec } from './features/direction.ts';
export { TypedInKinds, type TypedInExpr, type TypedInKind, type TypedInRef, type TypedInSource, type TypedInSpec, type TypedInValue } from './features/typed-in-kinds.ts';
export {
  makeProducerBindable,
  makeProducerBoundProbe,
  makeProducerNamer,
  resolveSketchNames,
} from './producers/naming.ts';
export { enclosingSketchLine } from './ast/nodes.ts';
export {
  extractNumericParams,
  ParamSites,
  resolveParamValues,
  type ExtractedParam,
  type ParamSiteDefinition,
} from './params.ts';
export { resolvePartBindingIdent } from './part-binding.ts';
export { renderRegionChain } from './render/chains.ts';
export { renderSelectorPartExpr } from './render/selectors.ts';
export { renderEditedStatement } from './render/edited-statement.ts';
export type {
  EditableFeatureKind,
  ParsedFeatureStatement,
  ParsedRegionChain,
  ParsedScopeChain,
} from './parse/parsed-statement.ts';
export { editableKindOf, placementOf } from './parse/parsed-statement.ts';
export { parseFeatureStatement, resolveEditedStatementLine } from './parse/feature-statement.ts';
export { resolvePartBodyInsertion, type Insertion } from './insertion.ts';
export { applyFeatureEdit, type ApplyFeatureEditOptions } from './apply/feature-edit.ts';
export { applyImportedLoad } from './apply/imported-load.ts';
export {
  FeatureCallees,
  type CustomFeatureCallee,
  type FeatureCalleeSource,
  type StatementProduct,
  type StatementProducts,
} from './producers/callees.ts';
export { GlobalImports } from './global-imports.ts';
export { SketchExports } from './sketch-exports.ts';
export { LoftConnections } from './loft-connections.ts';
export {
  BEND_RELIEF,
  BEND_RELIEFS,
  CORNER_RELIEF,
  CORNER_RELIEFS,
  SHEET_METAL_RULES_CALLEE,
  renderSheetMetalRulesStatement,
  sheetMetalRulesError,
  sheetMetalRulesFromRequest,
  StatedRules,
  type BendRelief,
  type CornerRelief,
  type SheetMetalRulesOptions,
} from './features/sheet-metal-rules.ts';
