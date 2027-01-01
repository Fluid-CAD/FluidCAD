// fluidcad/drawing — technical drawings: sheets, views of parts placed on
// them, and the dimensions of those views. A `*.drawing.js` file imports these and the parts it draws. The
// names (`sheet`, `view`) are common words and belong to drawing files only,
// so they are kept out of fluidcad/core.

export { default as drawing } from './drawing.js';
export { default as sheet } from './sheet.js';
export { view, projectedView } from './view.js';
export { default as dimension } from './dimension.js';
export type { Drawing } from '../../features/drawing/drawing-definition.js';
export type { SheetObject, SheetOptions, SheetOrientation, SheetPaper, SheetProjection, SheetStandard } from '../../features/drawing/sheet.js';
export type { DrawingViewObject, ViewProperties, ViewTangentEdges } from '../../features/drawing/view.js';
export type { ViewOrientation, ViewSide } from '../../features/drawing/view-frames.js';
export type { DimensionObject, DimensionOrientation, DimensionProperties } from '../../features/drawing/dimension.js';
export type { ReferenceSnap, ViewFeature, ViewReference } from '../../features/drawing/view-reference.js';
