export type FeatureCategory = '2d' | '3d' | 'transforms' | 'utilities' | 'assembly' | 'sheet-metal' | 'drawing';

export interface FeatureEntry {
  name: string;
  displayName: string;
  category: FeatureCategory | FeatureCategory[];
  sourceFile: string;
  interfaceName: string | null;
  /** For commands exported as a documented `const` (the sketch datums):
   * extract the JSDoc from this exported variable instead of a call-signature
   * interface. */
  constName?: string;
  /** For commands exported as a plain function (with or without overloads):
   * extract the JSDoc and parameters from this function declaration. */
  functionName?: string;
  returnType: string;
  relatedGuide?: string;
  /** Override relatedGuide per category (for multi-category features whose forms have guides of their own) */
  relatedGuides?: Partial<Record<FeatureCategory, string>>;
  sidebarPosition: number;
  /** Override sidebarPosition per category (for multi-category features) */
  sidebarPositions?: Partial<Record<FeatureCategory, number>>;
}

export interface TypeEntry {
  name: string;
  displayName: string;
  sourceFile: string;
  extendsType?: string;
  sidebarPosition: number;
}

export interface FilterEntry {
  name: string;
  displayName: string;
  sourceFile: string;
  className: string;
  factoryName: string;
  factoryDescription: string;
  sidebarPosition: number;
}

export type ConstraintGroup = 'geometric' | 'dimension';

export interface ConstraintEntry {
  name: string;
  /** Source file (relative to lib/) holding the command's `build` function. */
  sourceFile: string;
  group: ConstraintGroup;
  /**
   * Doc fallback for the kinds produced by the shared `twoTargetCommand`
   * factory in `core/constraints/common.ts` — their source files are bare
   * re-exports with no JSDoc of their own.
   */
  fallback?: {
    description: string;
    params: OptionsProperty[];
    returnType: string;
  };
}

export const categoryLabels: Record<FeatureCategory, string> = {
  '2d': '2D Sketching',
  '3d': '3D Operations',
  'transforms': 'Transforms',
  'utilities': 'Utilities',
  'assembly': 'Parts & Assemblies',
  'sheet-metal': 'Sheet Metal',
  'drawing': 'Drawings',
};

export const categoryPositions: Record<FeatureCategory, number> = {
  '2d': 1,
  '3d': 2,
  'transforms': 3,
  'utilities': 4,
  'assembly': 5,
  'sheet-metal': 6,
  'drawing': 7,
};

export const features: FeatureEntry[] = [
  // Sheet metal (fluidcad/sheet-metal)
  { name: 'sheetMetal', displayName: 'sheetMetal', category: 'sheet-metal', sourceFile: 'core/sheet-metal/sheet-metal.ts', interfaceName: 'SheetMetalFunction', returnType: 'ISheetMetalRules', relatedGuide: '/docs/sheet-metal/introduction', sidebarPosition: 1 },
  { name: 'tab', displayName: 'tab', category: 'sheet-metal', sourceFile: 'core/sheet-metal/tab.ts', interfaceName: 'TabFunction', returnType: 'ITab', relatedGuide: '/docs/sheet-metal/tab', sidebarPosition: 2 },
  { name: 'flange', displayName: 'flange', category: 'sheet-metal', sourceFile: 'core/sheet-metal/flange.ts', interfaceName: 'FlangeFunction', returnType: 'IFlange', relatedGuide: '/docs/sheet-metal/flange', sidebarPosition: 3 },
  { name: 'contourFlange', displayName: 'contourFlange', category: 'sheet-metal', sourceFile: 'core/sheet-metal/contour-flange.ts', interfaceName: 'ContourFlangeFunction', returnType: 'IContourFlange', relatedGuide: '/docs/sheet-metal/contour-flange', sidebarPosition: 4 },
  { name: 'bend', displayName: 'bend', category: 'sheet-metal', sourceFile: 'core/sheet-metal/bend.ts', interfaceName: 'BendFunction', returnType: 'IBend', relatedGuide: '/docs/sheet-metal/bend', sidebarPosition: 5 },
  { name: 'hem', displayName: 'hem', category: 'sheet-metal', sourceFile: 'core/sheet-metal/hem.ts', interfaceName: 'HemFunction', returnType: 'IHem', relatedGuide: '/docs/sheet-metal/hem', sidebarPosition: 6 },
  { name: 'cutout', displayName: 'cutout', category: 'sheet-metal', sourceFile: 'core/sheet-metal/cutout.ts', interfaceName: 'CutoutFunction', returnType: 'ICutout', relatedGuide: '/docs/sheet-metal/cutout', sidebarPosition: 7 },
  { name: 'unbend', displayName: 'unbend', category: 'sheet-metal', sourceFile: 'core/sheet-metal/unbend.ts', interfaceName: 'UnbendFunction', returnType: 'IUnbend', relatedGuide: '/docs/sheet-metal/unbend-rebend', sidebarPosition: 8 },
  { name: 'rebend', displayName: 'rebend', category: 'sheet-metal', sourceFile: 'core/sheet-metal/rebend.ts', interfaceName: 'RebendFunction', returnType: 'IRebend', relatedGuide: '/docs/sheet-metal/unbend-rebend', sidebarPosition: 9 },
  { name: 'jog', displayName: 'jog', category: 'sheet-metal', sourceFile: 'core/sheet-metal/jog.ts', interfaceName: 'JogFunction', returnType: 'IJog', relatedGuide: '/docs/sheet-metal/jog', sidebarPosition: 10 },
  { name: 'loftedFlange', displayName: 'loftedFlange', category: 'sheet-metal', sourceFile: 'core/sheet-metal/lofted-flange.ts', interfaceName: 'LoftedFlangeFunction', returnType: 'ILoftedFlange', relatedGuide: '/docs/sheet-metal/lofted-flange', sidebarPosition: 11 },

  // Drawings (fluidcad/drawing) — the statements of a *.drawing.js file
  { name: 'drawing', displayName: 'drawing', category: 'drawing', sourceFile: 'core/drawing/drawing.ts', interfaceName: null, functionName: 'drawing', returnType: 'Drawing', relatedGuide: '/docs/drawings/introduction', sidebarPosition: 1 },
  { name: 'sheet', displayName: 'sheet', category: 'drawing', sourceFile: 'core/drawing/sheet.ts', interfaceName: null, functionName: 'sheet', returnType: 'SheetObject', relatedGuide: '/docs/drawings/sheets', sidebarPosition: 2 },
  { name: 'view', displayName: 'view', category: 'drawing', sourceFile: 'core/drawing/view.ts', interfaceName: null, functionName: 'view', returnType: 'DrawingViewObject', relatedGuide: '/docs/drawings/views', sidebarPosition: 3 },
  { name: 'projectedView', displayName: 'projectedView', category: 'drawing', sourceFile: 'core/drawing/view.ts', interfaceName: null, functionName: 'projectedView', returnType: 'DrawingViewObject', relatedGuide: '/docs/drawings/views#projected-views', sidebarPosition: 4 },
  { name: 'sectionView', displayName: 'sectionView', category: 'drawing', sourceFile: 'core/drawing/view.ts', interfaceName: null, functionName: 'sectionView', returnType: 'SectionViewObject', relatedGuide: '/docs/drawings/section-views', sidebarPosition: 4.1 },
  { name: 'detailView', displayName: 'detailView', category: 'drawing', sourceFile: 'core/drawing/view.ts', interfaceName: null, functionName: 'detailView', returnType: 'DetailViewObject', relatedGuide: '/docs/drawings/detail-views', sidebarPosition: 4.2 },
  { name: 'auxiliaryView', displayName: 'auxiliaryView', category: 'drawing', sourceFile: 'core/drawing/view.ts', interfaceName: null, functionName: 'auxiliaryView', returnType: 'AuxiliaryViewObject', relatedGuide: '/docs/drawings/auxiliary-crop-break#auxiliary-views', sidebarPosition: 4.3 },
  { name: 'dimension', displayName: 'dimension', category: 'drawing', sourceFile: 'core/drawing/dimension.ts', interfaceName: null, functionName: 'dimension', returnType: 'DimensionObject', relatedGuide: '/docs/drawings/dimensions', sidebarPosition: 5 },
  { name: 'diameter', displayName: 'diameter', category: 'drawing', sourceFile: 'core/drawing/radial.ts', interfaceName: null, functionName: 'diameter', returnType: 'RadialDimensionObject', relatedGuide: '/docs/drawings/dimensions', sidebarPosition: 6 },
  { name: 'radius', displayName: 'radius', category: 'drawing', sourceFile: 'core/drawing/radial.ts', interfaceName: null, functionName: 'radius', returnType: 'RadialDimensionObject', relatedGuide: '/docs/drawings/dimensions', sidebarPosition: 7 },
  { name: 'angle', displayName: 'angle', category: 'drawing', sourceFile: 'core/drawing/angle.ts', interfaceName: null, functionName: 'angle', returnType: 'AngularDimensionObject', relatedGuide: '/docs/drawings/dimensions', sidebarPosition: 8 },
  { name: 'centerline', displayName: 'centerline', category: 'drawing', sourceFile: 'core/drawing/centerline.ts', interfaceName: null, functionName: 'centerline', returnType: 'CenterlineObject', relatedGuide: '/docs/drawings/centerlines', sidebarPosition: 9 },
  { name: 'centerMark', displayName: 'centerMark', category: 'drawing', sourceFile: 'core/drawing/centerline.ts', interfaceName: null, functionName: 'centerMark', returnType: 'CenterlineObject', relatedGuide: '/docs/drawings/centerlines', sidebarPosition: 10 },
  { name: 'note', displayName: 'note', category: 'drawing', sourceFile: 'core/drawing/note.ts', interfaceName: null, functionName: 'note', returnType: 'NoteObject', relatedGuide: '/docs/drawings/notes', sidebarPosition: 11 },

  // 2D Sketching — Basic Geometry
  { name: 'line', displayName: 'line', category: '2d', sourceFile: 'core/2d/line.ts', interfaceName: 'LineFunction', returnType: 'ISolvedLine', relatedGuide: '/docs/sketching/introduction', sidebarPosition: 1 },
  { name: 'arc', displayName: 'arc', category: '2d', sourceFile: 'core/2d/arc.ts', interfaceName: 'ArcFunction', returnType: 'ISolvedArc', sidebarPosition: 2 },
  { name: 'circle', displayName: 'circle', category: '2d', sourceFile: 'core/2d/circle.ts', interfaceName: 'CircleFunction', returnType: 'ISolvedCircle', relatedGuide: '/docs/sketching/primitives/line', sidebarPosition: 3 },
  { name: 'ellipse', displayName: 'ellipse', category: '2d', sourceFile: 'core/2d/ellipse.ts', interfaceName: 'EllipseFunction', returnType: 'IEllipse', relatedGuide: '/docs/sketching/primitives/line', sidebarPosition: 4 },
  { name: 'eArc', displayName: 'eArc', category: '2d', sourceFile: 'core/2d/earc.ts', interfaceName: 'EArcFunction', returnType: 'IEllipticalArc', relatedGuide: '/docs/sketching/primitives/elliptical-arc', sidebarPosition: 4.5 },
  { name: 'point', displayName: 'point', category: '2d', sourceFile: 'core/2d/point.ts', interfaceName: 'PointFunction', returnType: 'IGeometry', sidebarPosition: 5 },
  { name: 'bezier', displayName: 'bezier', category: '2d', sourceFile: 'core/2d/bezier.ts', interfaceName: 'BezierFunction', returnType: 'IBezier', relatedGuide: '/docs/sketching/primitives/bezier', sidebarPosition: 8 },
  { name: 'spline', displayName: 'spline', category: '2d', sourceFile: 'core/2d/spline.ts', interfaceName: 'SplineFunction', returnType: 'ISpline', relatedGuide: '/docs/sketching/primitives/spline', sidebarPosition: 8.5 },
  { name: 'text', displayName: 'text', category: '2d', sourceFile: 'core/2d/text.ts', interfaceName: 'TextFunction', returnType: 'IText', relatedGuide: '/docs/sketching/compound/text', sidebarPosition: 9 },
  // 2D Sketching — Datums (fixed constraint targets)
  { name: 'origin', displayName: 'origin', category: '2d', sourceFile: 'core/2d/datum.ts', interfaceName: null, constName: 'origin', returnType: 'SketchDatum', sidebarPosition: 10 },
  { name: 'xAxis', displayName: 'xAxis', category: '2d', sourceFile: 'core/2d/datum.ts', interfaceName: null, constName: 'xAxis', returnType: 'SketchDatum', sidebarPosition: 11 },
  { name: 'yAxis', displayName: 'yAxis', category: '2d', sourceFile: 'core/2d/datum.ts', interfaceName: null, constName: 'yAxis', returnType: 'SketchDatum', sidebarPosition: 12 },
  // 2D Sketching — Region declarations (what a 3D operation's .region() names)
  { name: 'region', displayName: 'region', category: '2d', sourceFile: 'core/2d/region.ts', interfaceName: 'RegionFunction', returnType: 'ISceneObject', relatedGuide: '/docs/3d-operations/extrude#region-picking', sidebarPosition: 13 },
  { name: 'far', displayName: 'far', category: '2d', sourceFile: 'core/2d/region.ts', interfaceName: null, functionName: 'far', returnType: 'IRegionSide', relatedGuide: '/docs/3d-operations/extrude#region-picking', sidebarPosition: 14 },
  { name: 'crossing', displayName: 'crossing', category: '2d', sourceFile: 'core/2d/region.ts', interfaceName: null, functionName: 'crossing', returnType: 'IRegionCrossing', relatedGuide: '/docs/3d-operations/extrude#region-picking', sidebarPosition: 14.5 },
  // 2D Sketching — Reference pictures (editor-only, no geometry)
  { name: 'image', displayName: 'image', category: '2d', sourceFile: 'core/2d/image.ts', interfaceName: 'ImageFunction', returnType: 'ISceneObject', relatedGuide: '/docs/sketching/tools/reference-image', sidebarPosition: 15 },
  // 2D Sketching — Advanced Operations
  { name: 'offset', displayName: 'offset', category: ['2d', '3d'], sourceFile: 'core/2d/offset.ts', interfaceName: 'OffsetFunction', returnType: 'IOffsetCurve | IOffset | IOffsetSurface', relatedGuide: '/docs/sketching/tools/offset', relatedGuides: { '3d': '/docs/surfaces/offset' }, sidebarPosition: 18.7, sidebarPositions: { '2d': 23 } },

  // 3D Operations
  { name: 'sketch', displayName: 'sketch', category: '3d', sourceFile: 'core/sketch.ts', interfaceName: 'SketchFunction', returnType: 'ISketch', relatedGuide: '/docs/sketching/introduction', sidebarPosition: 1 },
  { name: 'extrude', displayName: 'extrude', category: '3d', sourceFile: 'core/extrude.ts', interfaceName: 'ExtrudeFunction', returnType: 'IExtrude', relatedGuide: '/docs/3d-operations/extrude', sidebarPosition: 2 },
  { name: 'cut', displayName: 'cut', category: '3d', sourceFile: 'core/cut.ts', interfaceName: 'CutFunction', returnType: 'ICut', relatedGuide: '/docs/3d-operations/extrude#add-new-and-remove', sidebarPosition: 3 },
  { name: 'revolve', displayName: 'revolve', category: '3d', sourceFile: 'core/revolve.ts', interfaceName: 'RevolveFunction', returnType: 'IRevolve', relatedGuide: '/docs/3d-operations/revolve', sidebarPosition: 4 },
  { name: 'loft', displayName: 'loft', category: '3d', sourceFile: 'core/loft.ts', interfaceName: 'LoftFunction', returnType: 'ILoft', relatedGuide: '/docs/3d-operations/loft', sidebarPosition: 5 },
  { name: 'sweep', displayName: 'sweep', category: '3d', sourceFile: 'core/sweep.ts', interfaceName: 'SweepFunction', returnType: 'ISweep', relatedGuide: '/docs/3d-operations/sweep', sidebarPosition: 6 },
  { name: 'sphere', displayName: 'sphere', category: '3d', sourceFile: 'core/sphere.ts', interfaceName: 'SphereFunction', returnType: 'ITransformable', sidebarPosition: 7 },
  { name: 'cylinder', displayName: 'cylinder', category: '3d', sourceFile: 'core/cylinder.ts', interfaceName: 'CylinderFunction', returnType: 'ITransformable', sidebarPosition: 8 },
  { name: 'fuse', displayName: 'fuse', category: ['2d', '3d'], sourceFile: 'core/fuse.ts', interfaceName: 'FuseFunction', returnType: 'ISceneObject', relatedGuide: '/docs/booleans/introduction', sidebarPosition: 9, sidebarPositions: { '2d': 30 } },
  { name: 'subtract', displayName: 'subtract', category: ['2d', '3d'], sourceFile: 'core/subtract.ts', interfaceName: 'SubtractFunction', returnType: 'ISceneObject', relatedGuide: '/docs/booleans/introduction', sidebarPosition: 10, sidebarPositions: { '2d': 31 } },
  { name: 'common', displayName: 'common', category: ['2d', '3d'], sourceFile: 'core/common.ts', interfaceName: 'CommonFunction', returnType: 'ICommon', relatedGuide: '/docs/booleans/introduction', sidebarPosition: 11, sidebarPositions: { '2d': 32 } },
  { name: 'shell', displayName: 'shell', category: '3d', sourceFile: 'core/shell.ts', interfaceName: 'ShellFunction', returnType: 'IShell', relatedGuide: '/docs/3d-operations/shell', sidebarPosition: 12 },
  { name: 'fillet', displayName: 'fillet', category: '3d', sourceFile: 'core/fillet.ts', interfaceName: 'FilletFunction', returnType: 'ISceneObject', relatedGuide: '/docs/3d-operations/fillet', sidebarPosition: 13 },
  { name: 'chamfer', displayName: 'chamfer', category: '3d', sourceFile: 'core/chamfer.ts', interfaceName: 'ChamferFunction', returnType: 'ISceneObject', relatedGuide: '/docs/3d-operations/chamfer', sidebarPosition: 14 },
  { name: 'draft', displayName: 'draft', category: '3d', sourceFile: 'core/draft.ts', interfaceName: 'DraftFunction', returnType: 'IDraft', sidebarPosition: 15 },
  { name: 'rib', displayName: 'rib', category: '3d', sourceFile: 'core/rib.ts', interfaceName: 'RibFunction', returnType: 'IRib', relatedGuide: '/docs/3d-operations/rib', sidebarPosition: 16 },
  { name: 'wrap', displayName: 'wrap', category: '3d', sourceFile: 'core/wrap.ts', interfaceName: 'WrapFunction', returnType: 'IWrap', relatedGuide: '/docs/3d-operations/wrap', sidebarPosition: 17 },
  { name: 'helix', displayName: 'helix', category: '3d', sourceFile: 'core/helix.ts', interfaceName: 'HelixFunction', returnType: 'IHelix', relatedGuide: '/docs/3d-operations/helix', sidebarPosition: 18 },
  { name: 'bridge', displayName: 'bridge', category: '3d', sourceFile: 'core/bridge.ts', interfaceName: 'BridgeFunction', returnType: 'IBridge', relatedGuide: '/docs/curves/bridge', sidebarPosition: 18.8 },
  { name: 'curve', displayName: 'curve', category: '3d', sourceFile: 'core/curve.ts', interfaceName: 'CurveFunction', returnType: 'ICompositeCurve', relatedGuide: '/docs/curves/composite', sidebarPosition: 18.9 },
  { name: 'thicken', displayName: 'thicken', category: '3d', sourceFile: 'core/thicken.ts', interfaceName: 'ThickenFunction', returnType: 'IThicken', relatedGuide: '/docs/surfaces/thicken', sidebarPosition: 18.95 },
  { name: 'fill', displayName: 'fill', category: '3d', sourceFile: 'core/fill.ts', interfaceName: 'FillFunction', returnType: 'IFill', relatedGuide: '/docs/surfaces/fill', sidebarPosition: 18.97 },
  { name: 'deleteFace', displayName: 'deleteFace', category: '3d', sourceFile: 'core/delete-face.ts', interfaceName: 'DeleteFaceFunction', returnType: 'IDeleteFace', sidebarPosition: 18.98 },
  { name: 'hole', displayName: 'hole', category: '3d', sourceFile: 'core/hole.ts', interfaceName: 'HoleFunction', returnType: 'IHole', relatedGuide: '/docs/3d-operations/hole', sidebarPosition: 19 },
  { name: 'split', displayName: 'split', category: '3d', sourceFile: 'core/split.ts', interfaceName: 'SplitFunction', returnType: 'ISplit', relatedGuide: '/docs/3d-operations/split', sidebarPosition: 20 },

  // Transforms
  { name: 'translate', displayName: 'translate', category: 'transforms', sourceFile: 'core/translate.ts', interfaceName: 'TranslateFunction', returnType: 'ISceneObject', relatedGuide: '/docs/transforms/introduction', sidebarPosition: 1 },
  { name: 'rotate', displayName: 'rotate', category: ['transforms'], sourceFile: 'core/rotate.ts', interfaceName: 'RotateFunction', returnType: 'ISceneObject', relatedGuide: '/docs/transforms/introduction', sidebarPosition: 2 },
  { name: 'mirror', displayName: 'mirror', category: ['2d', 'transforms'], sourceFile: 'core/mirror.ts', interfaceName: 'MirrorFunction', returnType: 'IMirror', relatedGuide: '/docs/transforms/introduction', sidebarPosition: 3, sidebarPositions: { '2d': 28 } },
  { name: 'copy', displayName: 'copy', category: ['2d', 'transforms'], sourceFile: 'core/copy.ts', interfaceName: 'CopyFunction', returnType: 'ICopy', relatedGuide: '/docs/patterns/copy', sidebarPosition: 4, sidebarPositions: { '2d': 29 } },
  { name: 'repeat', displayName: 'repeat', category: 'transforms', sourceFile: 'core/repeat.ts', interfaceName: 'RepeatFunction', returnType: 'IRepeat', relatedGuide: '/docs/patterns/repeat', sidebarPosition: 5 },

  // Utilities
  { name: 'select', displayName: 'select', category: 'utilities', sourceFile: 'core/select.ts', interfaceName: 'SelectFunction', returnType: 'ISelect', relatedGuide: '/docs/3d-operations/selection-and-filters', sidebarPosition: 1 },
  { name: 'color', displayName: 'color', category: 'utilities', sourceFile: 'core/color.ts', interfaceName: 'ColorFunction', returnType: 'ISceneObject', relatedGuide: '/docs/appearance/color', sidebarPosition: 2 },
  { name: 'remove', displayName: 'remove', category: 'utilities', sourceFile: 'core/remove.ts', interfaceName: 'RemoveFunction', returnType: 'ISceneObject', sidebarPosition: 3 },
  { name: 'load', displayName: 'load', category: 'utilities', sourceFile: 'core/load.ts', interfaceName: 'LoadFunction', returnType: 'ISceneObject', relatedGuide: '/docs/import-export/import', sidebarPosition: 4 },
  { name: 'axis', displayName: 'axis', category: 'utilities', sourceFile: 'core/axis.ts', interfaceName: 'AxisFunction', returnType: 'IAxis', sidebarPosition: 5 },
  { name: 'plane', displayName: 'plane', category: 'utilities', sourceFile: 'core/plane.ts', interfaceName: 'PlaneFunction', returnType: 'IPlane', sidebarPosition: 6 },
  { name: 'section', displayName: 'section', category: 'utilities', sourceFile: 'core/section.ts', interfaceName: 'SectionFunction', returnType: 'ISection', relatedGuide: '/docs/3d-operations/section-views', sidebarPosition: 7 },
  { name: 'project', displayName: 'project', category: ['2d', '3d'], sourceFile: 'core/2d/project.ts', interfaceName: 'ProjectFunction', returnType: 'IProjectedCurve | IReference', relatedGuide: '/docs/curves/project', sidebarPosition: 18.6, sidebarPositions: { '2d': 25 } },
  { name: 'intersect', displayName: 'intersect', category: ['2d', '3d'], sourceFile: 'core/2d/intersect.ts', interfaceName: 'IntersectFunction', returnType: 'IIntersectionCurve | IReference', relatedGuide: '/docs/curves/intersect', sidebarPosition: 18.5, sidebarPositions: { '2d': 26 } },

  // Parts & Assemblies
  { name: 'part', displayName: 'part', category: 'assembly', sourceFile: 'core/part.ts', interfaceName: null, functionName: 'part', returnType: 'PartDefinition', relatedGuide: '/docs/part/part-definition', sidebarPosition: 1 },
  { name: 'param', displayName: 'param', category: 'assembly', sourceFile: 'core/param.ts', interfaceName: null, functionName: 'param', returnType: 'number | string | boolean', relatedGuide: '/docs/part/param', sidebarPosition: 2 },
  { name: 'connector', displayName: 'connector', category: 'assembly', sourceFile: 'core/connector.ts', interfaceName: 'ConnectorFunction', returnType: 'IConnector', relatedGuide: '/docs/part/connector', sidebarPosition: 3 },
  { name: 'expose', displayName: 'expose', category: 'assembly', sourceFile: 'core/expose.ts', interfaceName: 'ExposeFunction', returnType: 'ISceneObject', relatedGuide: '/docs/part/expose', sidebarPosition: 4 },
  { name: 'property', displayName: 'property', category: 'assembly', sourceFile: 'core/property.ts', interfaceName: null, functionName: 'property', returnType: 'number | string | boolean | (string | number)[]', relatedGuide: '/docs/part/property', sidebarPosition: 5 },
  { name: 'assembly', displayName: 'assembly', category: 'assembly', sourceFile: 'core/assembly.ts', interfaceName: null, functionName: 'assembly', returnType: 'Assembly', relatedGuide: '/docs/assembly/introduction', sidebarPosition: 6 },
  { name: 'insert', displayName: 'insert', category: 'assembly', sourceFile: 'core/insert.ts', interfaceName: null, functionName: 'insert', returnType: 'Instance | Occurrence', relatedGuide: '/docs/assembly/introduction', sidebarPosition: 7 },
  { name: 'mate', displayName: 'mate', category: 'assembly', sourceFile: 'core/mate.ts', interfaceName: null, functionName: 'mate', returnType: 'MateBuilder', relatedGuide: '/docs/assembly/introduction', sidebarPosition: 8 },
  { name: 'replicate', displayName: 'replicate', category: 'assembly', sourceFile: 'core/replicate.ts', interfaceName: null, functionName: 'replicate', returnType: 'Instance[] | Occurrence[]', relatedGuide: '/docs/assembly/replicate', sidebarPosition: 9 },
  { name: 'relation', displayName: 'relation', category: 'assembly', sourceFile: 'core/relation.ts', interfaceName: null, functionName: 'relation', returnType: 'RelationBuilder', relatedGuide: '/docs/assembly/gear', sidebarPosition: 10 },
  { name: 'configurations', displayName: 'configurations', category: 'assembly', sourceFile: 'core/configurations.ts', interfaceName: null, functionName: 'configurations', returnType: 'string', relatedGuide: '/docs/part/configurations', sidebarPosition: 11 },
  { name: 'unit', displayName: 'unit', category: 'utilities', sourceFile: 'core/unit.ts', interfaceName: null, returnType: 'void', relatedGuide: '/docs/extra/units', sidebarPosition: 10 },
];

export const types: TypeEntry[] = [
  { name: 'ISceneObject', displayName: 'SceneObject', sourceFile: 'core/interfaces.ts', sidebarPosition: 1 },
  { name: 'ISketch', displayName: 'Sketch', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 1.5 },
  { name: 'ITransformable', displayName: 'Transformable', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 2 },
  { name: 'IBooleanOperation', displayName: 'BooleanOperation', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 3 },
  { name: 'IGeometry', displayName: 'Geometry', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 4 },
  { name: 'IExtrudableGeometry', displayName: 'ExtrudableGeometry', sourceFile: 'core/interfaces.ts', extendsType: 'IGeometry', sidebarPosition: 5 },
  { name: 'ISolvedLine', displayName: 'SolvedLine', sourceFile: 'core/interfaces.ts', extendsType: 'IGeometry', sidebarPosition: 5.1 },
  { name: 'ISolvedArc', displayName: 'SolvedArc', sourceFile: 'core/interfaces.ts', extendsType: 'IGeometry', sidebarPosition: 5.2 },
  { name: 'ISolvedCircle', displayName: 'SolvedCircle', sourceFile: 'core/interfaces.ts', extendsType: 'IExtrudableGeometry', sidebarPosition: 5.3 },
  { name: 'IEllipse', displayName: 'Ellipse', sourceFile: 'core/interfaces.ts', extendsType: 'IExtrudableGeometry', sidebarPosition: 5.35 },
  { name: 'IEllipticalArc', displayName: 'EllipticalArc', sourceFile: 'core/interfaces.ts', extendsType: 'IGeometry', sidebarPosition: 5.355 },
  { name: 'IBezier', displayName: 'Bezier', sourceFile: 'core/interfaces.ts', extendsType: 'IGeometry', sidebarPosition: 5.36 },
  { name: 'ISpline', displayName: 'Spline', sourceFile: 'core/interfaces.ts', extendsType: 'IGeometry', sidebarPosition: 5.37 },
  { name: 'IReference', displayName: 'Reference', sourceFile: 'core/interfaces.ts', extendsType: 'IExtrudableGeometry', sidebarPosition: 5.4 },
  { name: 'IReferenceEntity', displayName: 'ReferenceEntity', sourceFile: 'core/interfaces.ts', sidebarPosition: 5.5 },
  { name: 'IDimension', displayName: 'Dimension', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 5.55 },
  { name: 'IDistance', displayName: 'Distance', sourceFile: 'core/interfaces.ts', extendsType: 'IDimension', sidebarPosition: 5.6 },
  { name: 'IExtrude', displayName: 'Extrude', sourceFile: 'core/interfaces.ts', extendsType: 'IBooleanOperation', sidebarPosition: 6 },
  { name: 'ICut', displayName: 'Cut', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 7 },
  { name: 'IRevolve', displayName: 'Revolve', sourceFile: 'core/interfaces.ts', extendsType: 'IBooleanOperation', sidebarPosition: 8 },
  { name: 'ILoft', displayName: 'Loft', sourceFile: 'core/interfaces.ts', extendsType: 'IBooleanOperation', sidebarPosition: 9 },
  { name: 'ISweep', displayName: 'Sweep', sourceFile: 'core/interfaces.ts', extendsType: 'IBooleanOperation', sidebarPosition: 10 },
  { name: 'IMirror', displayName: 'Mirror', sourceFile: 'core/interfaces.ts', extendsType: 'IBooleanOperation', sidebarPosition: 10.5 },
  { name: 'ICopy', displayName: 'Copy', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 10.6 },
  { name: 'IRepeat', displayName: 'Repeat', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 10.7 },
  { name: 'IRepeatInstance', displayName: 'RepeatInstance', sourceFile: 'core/interfaces.ts', extendsType: 'ISelect', sidebarPosition: 10.8 },
  { name: 'ICommon', displayName: 'Common', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 11 },
  { name: 'IShell', displayName: 'Shell', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12 },
  { name: 'IDraft', displayName: 'Draft', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 29 },
  { name: 'IRib', displayName: 'Rib', sourceFile: 'core/interfaces.ts', extendsType: 'IBooleanOperation', sidebarPosition: 12.5 },
  { name: 'IWrap', displayName: 'Wrap', sourceFile: 'core/interfaces.ts', extendsType: 'IBooleanOperation', sidebarPosition: 12.6 },
  { name: 'ICurveResult', displayName: 'CurveResult', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.65 },
  { name: 'ISurfaceResult', displayName: 'SurfaceResult', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.66 },
  { name: 'ISweptSurface', displayName: 'SweptSurface', sourceFile: 'core/interfaces.ts', extendsType: 'ISurfaceResult', sidebarPosition: 12.67 },
  { name: 'IHelix', displayName: 'Helix', sourceFile: 'core/interfaces.ts', extendsType: 'ICurveResult', sidebarPosition: 12.7 },
  { name: 'IIntersectionCurve', displayName: 'IntersectionCurve', sourceFile: 'core/interfaces.ts', extendsType: 'ICurveResult', sidebarPosition: 12.75 },
  { name: 'IProjectedCurve', displayName: 'ProjectedCurve', sourceFile: 'core/interfaces.ts', extendsType: 'ICurveResult', sidebarPosition: 12.76 },
  { name: 'IOffsetCurve', displayName: 'OffsetCurve', sourceFile: 'core/interfaces.ts', extendsType: 'ICurveResult', sidebarPosition: 12.77 },
  { name: 'IBridge', displayName: 'Bridge', sourceFile: 'core/interfaces.ts', extendsType: 'ICurveResult', sidebarPosition: 12.78 },
  { name: 'ICompositeCurve', displayName: 'CompositeCurve', sourceFile: 'core/interfaces.ts', extendsType: 'ICurveResult', sidebarPosition: 12.79 },
  { name: 'IThicken', displayName: 'Thicken', sourceFile: 'core/interfaces.ts', extendsType: 'IBooleanOperation', sidebarPosition: 12.795 },
  { name: 'IOffsetSurface', displayName: 'OffsetSurface', sourceFile: 'core/interfaces.ts', extendsType: 'ISurfaceResult', sidebarPosition: 12.797 },
  { name: 'IFill', displayName: 'Fill', sourceFile: 'core/interfaces.ts', extendsType: 'ISurfaceResult', sidebarPosition: 12.798 },
  { name: 'IDeleteFace', displayName: 'DeleteFace', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.799 },
  { name: 'ISheetMetalRules', displayName: 'SheetMetalRules', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.7995 },
  { name: 'ITab', displayName: 'Tab', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.7996 },
  { name: 'IFlange', displayName: 'Flange', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.7997 },
  { name: 'IContourFlange', displayName: 'ContourFlange', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.79965 },
  { name: 'IBend', displayName: 'Bend', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.79967 },
  { name: 'IHem', displayName: 'Hem', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.799675 },
  { name: 'ICutout', displayName: 'Cutout', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.799677 },
  { name: 'IUnbend', displayName: 'Unbend', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.799678 },
  { name: 'IRebend', displayName: 'Rebend', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.799679 },
  { name: 'IJog', displayName: 'Jog', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.7996795 },
  { name: 'ILoftedFlange', displayName: 'LoftedFlange', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.7996797 },
  // Drawings: classes, written as custom pages (api-doc-templates.ts)
  { name: 'SheetObject', displayName: 'Sheet', sourceFile: 'features/drawing/sheet.ts', sidebarPosition: 12.7997 },
  { name: 'DrawingViewObject', displayName: 'DrawingView', sourceFile: 'features/drawing/view.ts', sidebarPosition: 12.7998 },
  { name: 'SectionViewObject', displayName: 'SectionView', sourceFile: 'features/drawing/section-view.ts', sidebarPosition: 12.799801 },
  { name: 'DetailViewObject', displayName: 'DetailView', sourceFile: 'features/drawing/detail-view.ts', sidebarPosition: 12.799802 },
  { name: 'AuxiliaryViewObject', displayName: 'AuxiliaryView', sourceFile: 'features/drawing/auxiliary-view.ts', sidebarPosition: 12.799803 },
  { name: 'ViewReference', displayName: 'ViewReference', sourceFile: 'features/drawing/view-reference.ts', sidebarPosition: 12.79981 },
  { name: 'ViewFeature', displayName: 'ViewFeature', sourceFile: 'features/drawing/view-reference.ts', sidebarPosition: 12.79982 },
  { name: 'DimensionObject', displayName: 'DrawingDimension', sourceFile: 'features/drawing/dimension.ts', sidebarPosition: 12.79983 },
  { name: 'RadialDimensionObject', displayName: 'RadialDimension', sourceFile: 'features/drawing/radial-dimension.ts', sidebarPosition: 12.79984 },
  { name: 'AngularDimensionObject', displayName: 'AngularDimension', sourceFile: 'features/drawing/angular-dimension.ts', sidebarPosition: 12.79985 },
  { name: 'CenterlineObject', displayName: 'Centerline', sourceFile: 'features/drawing/centerline.ts', sidebarPosition: 12.79986 },
  { name: 'NoteObject', displayName: 'Note', sourceFile: 'features/drawing/note.ts', sidebarPosition: 12.79987 },
  { name: 'IHole', displayName: 'Hole', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.8 },
  { name: 'IText', displayName: 'Text', sourceFile: 'core/interfaces.ts', extendsType: 'IExtrudableGeometry', sidebarPosition: 17.5 },
  { name: 'IOffset', displayName: 'Offset', sourceFile: 'core/interfaces.ts', extendsType: 'IExtrudableGeometry', sidebarPosition: 32 },
  { name: 'IOffsetEdge', displayName: 'OffsetEdge', sourceFile: 'core/interfaces.ts', extendsType: 'ISelect', sidebarPosition: 32.1 },
  { name: 'IPlane', displayName: 'Plane', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 18 },
  { name: 'ISection', displayName: 'Section', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 18.5 },
  { name: 'ISplit', displayName: 'Split', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 12.9 },
  { name: 'IAxis', displayName: 'Axis', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 19 },
  { name: 'ISelect', displayName: 'Select', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 20 },
  { name: 'IConnector', displayName: 'Connector', sourceFile: 'core/interfaces.ts', extendsType: 'ISceneObject', sidebarPosition: 21 },
  { name: 'Point2DLike', displayName: 'Point2DLike', sourceFile: 'math/point.ts', sidebarPosition: 23 },
  { name: 'PointLike', displayName: 'PointLike', sourceFile: 'math/point.ts', sidebarPosition: 24 },
  { name: 'PlaneLike', displayName: 'PlaneLike', sourceFile: 'math/plane.ts', sidebarPosition: 25 },
  { name: 'AxisLike', displayName: 'AxisLike', sourceFile: 'math/axis.ts', sidebarPosition: 26 },
  { name: 'DirectionInputLike', displayName: 'DirectionInputLike', sourceFile: 'math/plane.ts', sidebarPosition: 26.5 },
  { name: 'LazyVertex', displayName: 'Vertex', sourceFile: 'features/lazy-vertex.ts', sidebarPosition: 27 },
  { name: 'LinearRepeatOptions', displayName: 'LinearRepeatOptions', sourceFile: 'features/repeat-linear.ts', sidebarPosition: 28 },
  { name: 'CircularRepeatOptions', displayName: 'CircularRepeatOptions', sourceFile: 'features/repeat-circular.ts', sidebarPosition: 29 },
  { name: 'PlaneTransformOptions', displayName: 'PlaneTransformOptions', sourceFile: 'math/plane.ts', sidebarPosition: 30 },
];

export const filters: FilterEntry[] = [
  {
    name: 'face',
    displayName: 'FaceFilter',
    sourceFile: 'filters/face/face-filter.ts',
    className: 'FaceFilterBuilder',
    factoryName: 'face',
    factoryDescription: 'Creates a new face filter builder for selecting faces by geometric properties.',
    sidebarPosition: 1,
  },
  {
    name: 'edge',
    displayName: 'EdgeFilter',
    sourceFile: 'filters/edge/edge-filter.ts',
    className: 'EdgeFilterBuilder',
    factoryName: 'edge',
    factoryDescription: 'Creates a new edge filter builder for selecting edges by geometric properties.',
    sidebarPosition: 2,
  },
];

const constraintTargetPair: OptionsProperty[] = [
  { name: 'a', type: 'ConstraintTarget', description: 'The first entity', optional: false },
  { name: 'b', type: 'ConstraintTarget', description: 'The second entity', optional: false },
];

/**
 * The solver constraint statements (`fluidcad/constraints`,
 * `lib/core/constraints/`). Signatures and descriptions are extracted from
 * each command's `build` function JSDoc; the `twoTargetCommand` kinds carry
 * a `fallback` here instead (their files are bare factory re-exports).
 */
export const constraints: ConstraintEntry[] = [
  // Geometric constraints
  { name: 'coincident', sourceFile: 'core/constraints/coincident.ts', group: 'geometric' },
  { name: 'horizontal', sourceFile: 'core/constraints/horizontal.ts', group: 'geometric' },
  { name: 'vertical', sourceFile: 'core/constraints/vertical.ts', group: 'geometric' },
  {
    name: 'parallel', sourceFile: 'core/constraints/parallel.ts', group: 'geometric',
    fallback: {
      description: 'Constrains two or more lines to be parallel (1 dim per pair). '
        + 'Every line after the first is paralleled to the first.',
      params: constraintTargetPair,
      returnType: 'ISceneObject',
    },
  },
  {
    name: 'perpendicular', sourceFile: 'core/constraints/perpendicular.ts', group: 'geometric',
    fallback: {
      description: 'Constrains two lines to be perpendicular (1 dim).',
      params: constraintTargetPair,
      returnType: 'ISceneObject',
    },
  },
  {
    name: 'tangent', sourceFile: 'core/constraints/tangent.ts', group: 'geometric',
    fallback: {
      description: 'Constrains two curves to be tangent (1 dim): a line and a circle/arc/ellipse/elliptical arc, '
        + 'or any two of circle/arc/ellipse/elliptical arc. The tangency side (internal vs external) is locked '
        + 'from the guess positions. Also accepts a fixed reference: `tangent(bore, l)` with a '
        + 'single-edge `project()` result.',
      params: constraintTargetPair,
      returnType: 'ISceneObject',
    },
  },
  {
    name: 'equal', sourceFile: 'core/constraints/equal.ts', group: 'geometric',
    fallback: {
      description: 'Constrains two or more entities to be equal (1 dim per pair): equal line lengths '
        + 'or equal circle/arc radii. Every entity after the first is equated to the first.',
      params: constraintTargetPair,
      returnType: 'ISceneObject',
    },
  },
  {
    name: 'concentric', sourceFile: 'core/constraints/concentric.ts', group: 'geometric',
    fallback: {
      description: 'Constrains two circles/arcs/ellipses/elliptical arcs to share a center (2 dims).',
      params: constraintTargetPair,
      returnType: 'ISceneObject',
    },
  },
  {
    name: 'collinear', sourceFile: 'core/constraints/collinear.ts', group: 'geometric',
    fallback: {
      description: 'Constrains line b to lie on the infinite line of a (2 dims). '
        + 'The first slot also takes an axis datum: `collinear(xAxis(), l)`.',
      params: constraintTargetPair,
      returnType: 'ISceneObject',
    },
  },
  { name: 'midpoint', sourceFile: 'core/constraints/midpoint.ts', group: 'geometric' },
  { name: 'symmetric', sourceFile: 'core/constraints/symmetric.ts', group: 'geometric' },
  { name: 'fix', sourceFile: 'core/constraints/fix.ts', group: 'geometric' },
  // Dimensions
  { name: 'distance', sourceFile: 'core/constraints/distance.ts', group: 'dimension' },
  { name: 'angle', sourceFile: 'core/constraints/angle.ts', group: 'dimension' },
  { name: 'radius', sourceFile: 'core/constraints/radius.ts', group: 'dimension' },
  { name: 'diameter', sourceFile: 'core/constraints/diameter.ts', group: 'dimension' },
  { name: 'offsetFrom', sourceFile: 'core/constraints/offset-from.ts', group: 'dimension' },
];

// ── Expandable options types ──
// These appear as param types in signatures and get expanded into property tables

export interface OptionsProperty {
  name: string;
  type: string;
  description: string;
  optional: boolean;
}

export const optionsTypeProperties: Record<string, OptionsProperty[]> = {
  SheetOptions: [
    { name: 'standard', type: "'iso' | 'asme'", description: "The conventions the sheet follows, which fix its projection: `'iso'` is first angle, `'asme'` third angle; `'ansi'` is read as `'asme'`. Left out: `'asme'` for the sizes `'A'` to `'E'`, `'iso'` for every other.", optional: true },
    { name: 'orientation', type: "'landscape' | 'portrait'", description: "The paper lying (`'landscape'`, the default) or standing. Not for a size given as `{ width, height }`.", optional: true },
    { name: 'style', type: '{ widths?, text?, dimension?, section? }', description: "Values of the sheet's style stated over its standard's, lengths in millimetres of paper: `widths` (`wide`, `narrow`), `text` (`font`, `height`), `dimension` (`textHeight`, `arrowLength`, `arrowWidth`, `extensionGap`, `extensionOvershoot`, `textGap`, `offset`, `spacing`, `text`: `'aligned'` or `'horizontal'`, `decimalSeparator`: `'.'` or `','`, `centerlineOvershoot`, `centerMarkSize`, `leaderLanding`) and `section` (`cuttingLine`: `'chain'`, `'phantom'`, `'dashed'` or `'continuous'`, `cuttingWidth`: `'wide'` or `'narrow'`, `endLength`, `overshoot`, `arrows`: `'toward'` or `'away'`, `arrowShaft`, `arrowLength`, `arrowWidth`, `letterHeight`, `labelGap`, `hatchAngle` in degrees, `hatchSpacing`, `breakGap`, `breakLine`: `'straight'` or `'zigzag'`). What is left out stays the standard's.", optional: true },
  ],
  LinearRepeatOptions: [
    { name: 'count', type: 'number | number[]', description: 'Number of instances per axis (including the original)', optional: false },
    { name: 'offset', type: 'number | number[]', description: 'Spacing between each instance. Cannot be used with `length`.', optional: true },
    { name: 'length', type: 'number | number[]', description: 'Total span to distribute instances across (evenly spaced). Cannot be used with `offset`.', optional: true },
    { name: 'centered', type: 'boolean', description: 'When `true`, centers the pattern around the original object\'s position', optional: true },
    { name: 'skip', type: 'number[][]', description: 'Index tuples to skip (e.g. `[[1], [3]]` for single axis, `[[1, 2]]` for multi-axis)', optional: true },
  ],
  CircularRepeatOptions: [
    { name: 'count', type: 'number', description: 'Number of instances (including the original)', optional: false },
    { name: 'angle', type: 'number', description: 'Total angle to spread across. Cannot be used with `offset`.', optional: true },
    { name: 'offset', type: 'number', description: 'Angle between each instance. Cannot be used with `angle`.', optional: true },
    { name: 'centered', type: 'boolean', description: 'When `true`, centers the pattern around the original object\'s position', optional: true },
    { name: 'skip', type: 'number[]', description: 'Indices to skip (e.g. `[2, 4]` to skip the 3rd and 5th instances)', optional: true },
  ],
  PlaneTransformOptions: [
    { name: 'offset', type: 'number', description: 'Distance to translate the plane along its normal', optional: true },
    { name: 'rotateX', type: 'number', description: 'Rotation around the plane\'s X axis (in degrees)', optional: true },
    { name: 'rotateY', type: 'number', description: 'Rotation around the plane\'s Y axis (in degrees)', optional: true },
    { name: 'rotateZ', type: 'number', description: 'Rotation around the plane\'s Z axis / normal (in degrees)', optional: true },
    { name: 'rotationAxes', type: "'local' | 'world'", description: 'The axes the rotations turn around: the plane\'s own through its origin (`local`, the default — tilts in place) or the world axes through the world origin (`world` — an offset plane orbits)', optional: true },
  ],
};

/** Maps internal type names to display names for the docs */
export const typeDisplayNameMap: Record<string, string> = {
  'ISceneObject': 'SceneObject',
  'ITransformable': 'Transformable',
  'IBooleanOperation': 'BooleanOperation',
  'IGeometry': 'Geometry',
  'IExtrudableGeometry': 'ExtrudableGeometry',
  'IExtrude': 'Extrude',
  'ICut': 'Cut',
  'IRevolve': 'Revolve',
  'ILoft': 'Loft',
  'ISweep': 'Sweep',
  'ICommon': 'Common',
  'IShell': 'Shell',
  'IDraft': 'Draft',
  'IRib': 'Rib',
  'IWrap': 'Wrap',
  'ICurveResult': 'CurveResult',
  'ISurfaceResult': 'SurfaceResult',
  'ISweptSurface': 'SweptSurface',
  'IHelix': 'Helix',
  'IIntersectionCurve': 'IntersectionCurve',
  'IProjectedCurve': 'ProjectedCurve',
  'IOffsetCurve': 'OffsetCurve',
  'IBridge': 'Bridge',
  'ICompositeCurve': 'CompositeCurve',
  'IThicken': 'Thicken',
  'IOffsetSurface': 'OffsetSurface',
  'IFill': 'Fill',
  'IDeleteFace': 'DeleteFace',
  'ISheetMetalRules': 'SheetMetalRules',
  'ITab': 'Tab',
  'IFlange': 'Flange',
  'IContourFlange': 'ContourFlange',
  'IBend': 'Bend',
  'IHem': 'Hem',
  'ICutout': 'Cutout',
  'IUnbend': 'Unbend',
  'IRebend': 'Rebend',
  'IJog': 'Jog',
  'ILoftedFlange': 'LoftedFlange',
  'SheetObject': 'Sheet',
  'DrawingViewObject': 'DrawingView',
  'SectionViewObject': 'SectionView',
  'DetailViewObject': 'DetailView',
  'AuxiliaryViewObject': 'AuxiliaryView',
  'DimensionObject': 'DrawingDimension',
  'RadialDimensionObject': 'RadialDimension',
  'AngularDimensionObject': 'AngularDimension',
  'CenterlineObject': 'Centerline',
  'NoteObject': 'Note',
  'IHole': 'Hole',
  'IText': 'Text',
  'IOffset': 'Offset',
  'IOffsetEdge': 'OffsetEdge',
  'IPlane': 'Plane',
  'ISection': 'Section',
  'ISplit': 'Split',
  'IMirror': 'Mirror',
  'ISketch': 'Sketch',
  'IAxis': 'Axis',
  'ISelect': 'Select',
  'ICopy': 'Copy',
  'IRepeat': 'Repeat',
  'IRepeatInstance': 'RepeatInstance',
  'IConnector': 'Connector',
  'FaceFilterBuilder': 'FaceFilter',
  'EdgeFilterBuilder': 'EdgeFilter',
  'Point2DLike': 'Point2DLike',
  'PointLike': 'PointLike',
  'PlaneLike': 'PlaneLike',
  'PlaneObjectBase': 'PlaneLike',
  'AxisLike': 'AxisLike',
  'AxisObjectBase': 'AxisLike',
  'DirectionInputLike': 'DirectionInputLike',
  'LazyVertex': 'Vertex',
  'ISolvedLine': 'SolvedLine',
  'ISolvedArc': 'SolvedArc',
  'ISolvedCircle': 'SolvedCircle',
  'IEllipse': 'Ellipse',
  'IEllipticalArc': 'EllipticalArc',
  'IBezier': 'Bezier',
  'ISpline': 'Spline',
  'IReference': 'Reference',
  'IReferenceEntity': 'ReferenceEntity',
  'IDimension': 'Dimension',
  'IDistance': 'Distance',
  'SketchDatum': 'SketchDatum',
  'ConstraintTarget': 'ConstraintTarget',
  'LinearRepeatOptions': 'LinearRepeatOptions',
  'CircularRepeatOptions': 'CircularRepeatOptions',
  'PlaneTransformOptions': 'PlaneTransformOptions',
  'PlaneRenderableOptions': 'PlaneTransformOptions',
};

/** Maps type display names to their docs URL slug */
export function typeSlug(displayName: string): string {
  // Convert PascalCase/camelCase to kebab-case
  return displayName
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .toLowerCase();
}

/** Resolves a raw type string to its display name */
export function resolveTypeName(raw: string): string {
  // Handle parenthesized array wrapper: (Foo | Bar)[] — before the union
  // split, which would cut it at its inner bar
  const parenArrayMatch = raw.match(/^\((.+)\)\[\]$/);
  if (parenArrayMatch) {
    return `(${resolveTypeName(parenArrayMatch[1])})[]`;
  }
  // Handle union types: resolve each part individually
  if (raw.includes(' | ')) {
    return raw.split(' | ').map(part => resolveTypeName(part.trim())).join(' | ');
  }
  // Handle simple array type: Foo[]
  const simpleArrayMatch = raw.match(/^(.+)\[\]$/);
  if (simpleArrayMatch) {
    return `${resolveTypeName(simpleArrayMatch[1])}[]`;
  }
  // Strip generic parameters for lookup
  const base = raw.replace(/<.*>$/, '').trim();
  return typeDisplayNameMap[base] || typeDisplayNameMap[raw] || raw;
}

/** Checks if a type has a dedicated docs page */
export function hasTypePage(typeName: string): boolean {
  const displayName = resolveTypeName(typeName);
  return types.some(t => t.displayName === displayName);
}

/** Returns the full inheritance chain for a type (parent, grandparent, etc.) */
export function getInheritanceChain(typeName: string): TypeEntry[] {
  const chain: TypeEntry[] = [];
  let current = types.find(t => t.name === typeName);
  while (current?.extendsType) {
    const parent = types.find(t => t.name === current!.extendsType);
    if (parent) {
      chain.push(parent);
      current = parent;
    } else {
      break;
    }
  }
  return chain;
}
