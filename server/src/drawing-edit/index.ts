// Public surface of the drawing edits: what the mouse writes into a `*.drawing.js` file.

export { ChainEdits, type ChainLink } from './chain.ts';
export {
  DRAWING_MODULE,
  DrawingEdit,
  type DrawingDeleteAnalysis,
  type DrawingDeleteDependent,
  type DrawingEditResult,
  type DrawingEditSpec,
  type DrawingModelRef,
  type SheetOrientationValue,
  type SheetSizeValue,
  type SheetStandardValue,
  type ViewOrientationValue,
  type ViewPropertyChanges,
  type HatchValue,
  type SectionDirectionValue,
  type ViewPointValue,
  type ViewSideValue,
  type ViewTangentEdgesValue,
} from './drawing-edit.ts';
export {
  AnnotationEdit,
  type AnnotationCallee,
  type AnnotationEditSpec,
  type AnnotationInfo,
  type AnnotationPropertyChanges,
  type DimensionOrientationValue,
} from './annotation-edit.ts';
export { NewDrawing, type NewDrawingRequest, type NewDrawingViews } from './new-drawing.ts';
