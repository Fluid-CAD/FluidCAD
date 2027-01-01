// UI-side client of the sketch constraint solver (sketch-rewrite P3+).
// P3: the read model — payload join, glyph layout, DOF pill state.
// P4: the live drag system on lib/sketch-solver — snapshot rebuild,
// pure hit testing, and drag-preview tessellation.

export {
  buildSolvedSketchModel,
  curveControlPoints,
  curveKindOf,
  curveViewForShape,
  entityPickAddress,
  isArcLike,
  isEllipseLike,
  isSolvedSketch,
  pickForEntity,
  specEntityIds,
} from './model';
export type {
  AnchorOwner,
  ConstraintStatus,
  CurveControlSource,
  CurveKind,
  SolvedCurveView,
  SolvedConstraintView,
  SolvedEntityView,
  SolvedEntityKind,
  SolvedSketchModel,
} from './model';
export {
  layoutConstraintGlyphs, distanceLeaderLayout, distanceSpecEndpoints, distanceSpecExtensions,
  dimensionFrame, dimensionLabelText, formatDim, BADGE_LABELS,
} from './glyphs';
export {
  labelAttach, labelCenter, labelCoordsForCenter, labelCoordsOf, labelLiesAlong, placedDimension,
  readingSide,
} from '../../../lib/drafting/dimension-label.js';
export type {
  AngularFrame, ArcStretch, DimensionFrame, LabelCoords, LabelDragOptions, PlacedDimension,
  RadialFrame, SpanFrame,
} from '../../../lib/drafting/dimension-label.js';
export type { ArrowEnds, ConstraintGlyph, DistanceLeaderLayout, GlyphColorRole } from './glyphs';
export { diameterChord } from './diameter-chord';
export { angleLabelPlacement } from './angle-label';
export type { AngleLabelPlacement } from './angle-label';
export { computeSketchDofState } from './dof-state';
export type { SketchDofState, FailedConstraint } from './dof-state';
export { LiveSolvedSystem } from './live-system';
export type { LiveEntityGeometry } from './live-system';
export { solvedHitTest, datumHitTest, refFor } from './hit-test';
export type { SolvedHit, SolvedVertexHit, SolvedEdgeHit, SolvedDatumHit, SketchDatumName } from './hit-test';
export { tessellateSolvedEntity, tessellateBezier, tessellateSpline, tessellateCurve, arcSweep } from './tessellate';
export { buildPositionWriteBack, buildSettleWriteBack } from './write-back';
export { updateDragTargets } from './drag-targets';
export { ellipseFrameOf, ellipticalArcSpanOf } from './elliptical-arc';
export type { SolvedDragMode, SolvedDragTarget } from './drag-targets';
