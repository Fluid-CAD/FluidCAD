// fluidcad/drawing — technical drawings: sheets, views of parts placed on
// them (with sections, details and auxiliary views of those views), and what is written
// about those views: dimensions (linear,
// diameter, radius, angle), centerlines and center marks, notes. A
// `*.drawing.js` file imports these and the parts it draws. The names
// (`sheet`, `view`, `note`) are common words and belong to drawing files
// only, so they are kept out of fluidcad/core; `diameter`, `radius` and
// `angle` are also the names of a sketch's dimensions in
// fluidcad/constraints, which a drawing file has no use for.

export { default as drawing } from './drawing.js';
export { default as sheet } from './sheet.js';
export { view, projectedView, sectionView, detailView, auxiliaryView } from './view.js';
export { default as dimension } from './dimension.js';
export { diameter, radius } from './radial.js';
export { default as angle } from './angle.js';
export { centerline, centerMark } from './centerline.js';
export { default as note } from './note.js';
export type { Drawing } from '../../features/drawing/drawing-definition.js';
export type { SheetObject, SheetOptions, SheetOrientation, SheetPaper, SheetProjection, SheetStandard } from '../../features/drawing/sheet.js';
export type { DrawingViewObject, ViewBreakProperties, ViewCropProperties, ViewProperties, ViewTangentEdges } from '../../features/drawing/view.js';
export type { ViewOrientation, ViewSide } from '../../features/drawing/view-frames.js';
export type { SectionViewObject, SectionViewProperties } from '../../features/drawing/section-view.js';
export type { DetailViewObject, DetailViewProperties } from '../../features/drawing/detail-view.js';
export type { AuxiliaryViewObject, AuxiliaryViewProperties } from '../../features/drawing/auxiliary-view.js';
export type { DimensionObject, DimensionKind, DimensionOrientation, DimensionProperties } from '../../features/drawing/dimension.js';
export type { RadialDimensionObject } from '../../features/drawing/radial-dimension.js';
export type { AngularDimensionObject } from '../../features/drawing/angular-dimension.js';
export type { CenterlineObject, CenterlineProperties } from '../../features/drawing/centerline.js';
export type { NoteObject, NoteProperties } from '../../features/drawing/note.js';
export type { ReferenceSnap, ViewFeature, ViewReference } from '../../features/drawing/view-reference.js';
