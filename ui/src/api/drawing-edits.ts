// What the mouse does to a drawing: each call is one edit of the
// `*.drawing.js` file, written by the server through the editor's buffer
// (`server/src/routes/drawing-edits.ts`), and one step of its undo history.
// A statement is addressed by the `sourceLocation` of its row in the last
// render.

import { engineFetch } from '../engine-transport/engine-transport';
import { JSON_HEADERS } from './internal/http';

/** A row of the drawing, as an edit addresses it: its statement's file and line in the last render. */
export type DrawingRowLocation = { filePath: string; line: number };

/** `[paper, model]`: `[1, 2]` is 1:2. */
export type DrawingScale = [number, number];

export type DrawingViewSide = 'above' | 'below' | 'left' | 'right';
export type DrawingTangentEdges = 'solid' | 'phantom' | 'hidden';
export type DrawingSheetSize = 'A0' | 'A1' | 'A2' | 'A3' | 'A4' | 'A' | 'B' | 'C' | 'D' | 'E';
export type DrawingSheetStandard = 'iso' | 'asme';
export type DrawingSheetOrientation = 'landscape' | 'portrait';
export type NewDrawingViews = 'none' | 'front' | 'three-view' | 'three-view+iso';

/**
 * An edit's answer. `line` is the statement's line once the edit is
 * applied — its row's `sourceLocation.line` in the render that follows
 * (row ids are minted anew by each render) — absent for a drawing that is
 * not the one on screen. A refusal says why in `reason`.
 */
export type DrawingEditResult = { success: boolean; filePath?: string; line?: number; reason?: string; code?: string };

/** What a view's properties panel changes: each key one chained call, null taking the call off. */
export type DrawingViewPropertyChanges = {
  scale?: DrawingScale | null;
  hiddenLines?: boolean | null;
  tangentEdges?: DrawingTangentEdges | null;
  /** Whether the view draws the centerlines and center marks of its model's cylinders by itself. */
  centerlines?: boolean | null;
  rotate?: number | null;
  configuration?: string | null;
  orientation?: string;
  side?: DrawingViewSide;
  /** A section view: looks the other way. */
  flip?: boolean | null;
  /** The letter of a section or a detail view; null hands it back to the drawing. */
  label?: string | null;
  /** A section through one point: which way its line runs. */
  direction?: DrawingSectionDirection | null;
  /** A section's hatch: `false` none, an object its angle and spacing, null the sheet's own. */
  hatch?: boolean | { angle?: number; spacing?: number } | null;
  /** A section's cutting line, point by point; null leaves a point as written. */
  through?: (DrawingViewPoint | null)[];
  /** A detail's circle: its centre, and its radius as a model length. */
  center?: DrawingViewPoint;
  radius?: number;
  /** A section's kind; `'offset'` is a line stepped through its points. */
  kind?: DrawingSectionKind;
  /** A half section: the half of its line that cuts. */
  half?: 'end' | 'start';
  /** A section cut where the part's `section(name)` cuts; null gives it a line of its own again, where that one is drawn. */
  section?: string | null;
  /** One more point of a section's cutting line, at `index` among them (the end when left out). */
  addThrough?: { index?: number; point: DrawingViewPoint };
  /** The point of a section's cutting line at this place goes. */
  removeThrough?: number;
  /** A detail's rectangle: its two opposite corners; null leaves one as written. */
  rectangle?: [DrawingViewPoint | null, DrawingViewPoint | null];
  /** What the view is cropped to, in its own plane; null takes the crop off. */
  crop?: (DrawingCropShape & { boundary?: boolean }) | null;
  /** Whether a cropped view's boundary is drawn. */
  cropBoundary?: boolean;
  /** One more break of the view. */
  addBreak?: DrawingViewBreak;
  /** The break at `index`, in the order written: the values given change, the others stay. `gap: null` is the sheet's own. */
  setBreak?: { index: number; from?: number; to?: number; direction?: 'horizontal' | 'vertical'; gap?: number | null };
  /** The break at this place goes. */
  removeBreak?: number;
};

export type DrawingSectionKind = 'full' | 'half' | 'offset' | 'unfolded';
/** A crop's shape in the view's own plane (model lengths): a circle, or a rectangle by two opposite corners. */
export type DrawingCropShape = { center: [number, number]; radius: number } | { from: [number, number]; to: [number, number] };
/** One break of a view: the strip left out, along `direction` (across the sheet when left out), and the blank it leaves in paper millimetres. */
export type DrawingViewBreak = { from: number; to: number; direction?: 'horizontal' | 'vertical'; gap?: number };

export type DrawingSectionDirection = 'vertical' | 'horizontal';

/**
 * A point of a view, as a section's cutting line and a detail's centre are
 * given: two numbers in the parent view's plane (model lengths from where
 * the model's origin is seen), or a pick of the parent view — written as
 * the reference that names it, or as `at` when no reference does.
 */
export type DrawingViewPoint = [number, number] | { pick: DrawingPick; at?: [number, number] };

export type InsertSectionViewRequest = {
  parent: DrawingRowLocation;
  /** One point (with `direction`), two for the line itself, or with `stepped` the places an offset section passes through. */
  through: DrawingViewPoint[];
  direction?: DrawingSectionDirection;
  stepped?: boolean;
  flip?: boolean;
  at?: [number, number];
  aligned?: boolean;
  label?: string;
  name?: string;
};

export type InsertDetailViewRequest = {
  parent: DrawingRowLocation;
  scale?: DrawingScale;
  /** Where the middle of the circle or of the rectangle lands on the sheet. */
  at?: [number, number];
  label?: string;
  name?: string;
} & ({ center: DrawingViewPoint; radius: number } | { rectangle: [DrawingViewPoint, DrawingViewPoint] });

export type InsertAuxiliaryViewRequest = {
  parent: DrawingRowLocation;
  /** The edge to fold about: one pick of something straight in the parent, or two points. */
  edge: DrawingViewPoint[];
  flip?: boolean;
  at?: [number, number];
  aligned?: boolean;
  name?: string;
};

/**
 * The answer of an edit that wrote points: an annotation edit's, with the
 * letter a new view was given and the picks written as numbers after all.
 */
export type DrawingViewPointsResult = DrawingAnnotationResult & {
  label?: string;
  literal?: { index: number; reason: string }[];
};

export type InsertDrawingViewRequest = {
  sheet: DrawingRowLocation;
  after?: DrawingRowLocation;
  /** The part to draw: its module, absolute, and the export that is the part. */
  model: { file: string; exportName: string; kind?: 'value' | 'factory' };
  orientation?: string;
  at?: [number, number];
  scale?: DrawingScale;
  configuration?: string;
  name?: string;
};

export type InsertProjectedViewRequest = {
  parent: DrawingRowLocation;
  side: DrawingViewSide;
  at?: [number, number];
  aligned?: boolean;
  name?: string;
};

export type DrawingDependent = { name: string; line: number; kind: string };

/** What deleting a row would take along; nothing is edited. */
export type DrawingDeletePreview = { success: boolean; kind?: string; dependents: DrawingDependent[]; reason?: string };

export type AddDrawingSheetRequest = {
  /** The drawing's file; the one on screen when left out. */
  filePath?: string;
  size: DrawingSheetSize;
  standard?: DrawingSheetStandard;
  orientation?: DrawingSheetOrientation;
  name?: string;
};

export type SetDrawingSheetRequest = {
  sourceLocation: DrawingRowLocation;
  size?: DrawingSheetSize;
  standard?: DrawingSheetStandard;
  orientation?: DrawingSheetOrientation;
};

export type CreateDrawingRequest = {
  /** The part's file, absolute or relative to the project. */
  part: string;
  exportName?: string;
  size?: DrawingSheetSize;
  standard?: DrawingSheetStandard;
  orientation?: DrawingSheetOrientation;
  views?: NewDrawingViews;
  scale?: 'auto' | DrawingScale;
};

/** A drawing file written: nothing is opened, the page opens `absPath`. */
export type CreateDrawingResult = {
  success: boolean;
  path?: string;
  absPath?: string;
  scale?: DrawingScale;
  fits?: boolean;
  placed?: boolean;
  reason?: string;
};

/** POST to a drawing route; any answer that is not a success is a refusal with the reason the server gave. */
async function post<T extends { success: boolean; reason?: string }>(route: string, body: unknown): Promise<T> {
  try {
    const res = await engineFetch(`api/drawing/${route}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
    const answer = await res.json().catch(() => null);
    if (!res.ok || answer?.success !== true) {
      return {
        success: false,
        reason: answer?.reason ?? answer?.error ?? `HTTP ${res.status}`,
        ...(typeof answer?.code === 'string' ? { code: answer.code } : {}),
      } as unknown as T;
    }
    return answer as T;
  } catch (err: any) {
    return { success: false, reason: err?.message || String(err) } as unknown as T;
  }
}

/** Move a view: `at` is where its model's origin lands, paper millimetres from the bottom-left corner, Y up — for a detail view, where the centre of its circle lands. */
export function moveDrawingView(sourceLocation: DrawingRowLocation, at: [number, number]): Promise<DrawingEditResult> {
  return post<DrawingEditResult>('move-view', { sourceLocation, at });
}

/** Break (`false`) or restore (`true`) a projected view's alignment with its parent. */
export function alignDrawingView(sourceLocation: DrawingRowLocation, aligned: boolean, at?: [number, number]): Promise<DrawingEditResult> {
  return post<DrawingEditResult>('align-view', { sourceLocation, aligned, ...(at ? { at } : {}) });
}

export function setDrawingViewProperties(sourceLocation: DrawingRowLocation, set: DrawingViewPropertyChanges): Promise<DrawingViewPointsResult> {
  return post<DrawingViewPointsResult>('view-properties', { sourceLocation, set });
}

/** A section of a view, cut along a line drawn on it. */
export function insertDrawingSectionView(request: InsertSectionViewRequest): Promise<DrawingViewPointsResult> {
  return post<DrawingViewPointsResult>('insert-section-view', request);
}

/** A detail of a view: what it draws inside a circle, larger. */
export function insertDrawingDetailView(request: InsertDetailViewRequest): Promise<DrawingViewPointsResult> {
  return post<DrawingViewPointsResult>('insert-detail-view', request);
}

/** An auxiliary view of a view: seen square to a straight edge of it. */
export function insertDrawingAuxiliaryView(request: InsertAuxiliaryViewRequest): Promise<DrawingViewPointsResult> {
  return post<DrawingViewPointsResult>('insert-auxiliary-view', request);
}

export function insertDrawingView(request: InsertDrawingViewRequest): Promise<DrawingEditResult> {
  return post<DrawingEditResult>('insert-view', request);
}

export function insertProjectedDrawingView(request: InsertProjectedViewRequest): Promise<DrawingEditResult> {
  return post<DrawingEditResult>('insert-projected-view', request);
}

/** What deleting the row at `sourceLocation` (a view or a sheet) would take along. */
export async function previewDrawingDelete(sourceLocation: DrawingRowLocation): Promise<DrawingDeletePreview> {
  const answer = await post<DrawingDeletePreview>('delete', { sourceLocation, dryRun: true });
  if (!answer.success) {
    return { success: false, dependents: [], reason: answer.reason };
  }
  return { success: true, kind: answer.kind ?? 'view', dependents: Array.isArray(answer.dependents) ? answer.dependents : [] };
}

/** Delete the row at `sourceLocation` with everything that hangs off it, as one edit. */
export function deleteDrawingRow(sourceLocation: DrawingRowLocation): Promise<DrawingEditResult> {
  return post<DrawingEditResult>('delete', { sourceLocation });
}

export function addDrawingSheet(request: AddDrawingSheetRequest): Promise<DrawingEditResult> {
  return post<DrawingEditResult>('add-sheet', request);
}

export function setDrawingSheet(request: SetDrawingSheetRequest): Promise<DrawingEditResult> {
  return post<DrawingEditResult>('set-sheet', request);
}

/** "Create drawing of…": write a new drawing file of a part beside it. */
export function createDrawing(request: CreateDrawingRequest): Promise<CreateDrawingResult> {
  return post<CreateDrawingResult>('create', request);
}

// --- annotations (`server/src/routes/drawing-annotations.ts`) ----------------

/** What is under the cursor in a view, as the server reads it: the sources of one curve, its place, and a point of it. */
export type DrawingPick = {
  sources: { body: number; sub: { type: 'edge' | 'face'; index: number } }[];
  entity?: number;
  snap?: 'start' | 'end' | 'center';
  point?: [number, number];
};

export type DrawingDimensionKind = 'linear' | 'diameter' | 'radius' | 'angle';
export type DrawingDimensionOrientation = 'horizontal' | 'vertical' | 'aligned';

/** A pick as the reference it would be written as, and what it is in its view (`InferenceAnchor`, the view's own coordinates). */
export type DrawingPickedReference = {
  text: string;
  tier: string;
  snap: 'start' | 'end' | 'center' | null;
  feature: { name: string; named: boolean } | null;
  anchor: DrawingPickAnchor;
};

type Point = { x: number; y: number };
export type DrawingPickAnchor =
  | { kind: 'point'; at: Point }
  | { kind: 'line'; a: Point; b: Point; trueLength?: number }
  | { kind: 'circle'; center: Point; radius: number; sweep?: number }
  | { kind: 'silhouettes'; lines: [[Point, Point], [Point, Point]]; diameter: number };

export type ResolveDrawingPicksRequest = {
  view: DrawingRowLocation;
  picks: DrawingPick[];
  kind?: 'auto' | DrawingDimensionKind | 'centerline' | 'center-mark' | 'leader';
  cursor?: [number, number];
  orientation?: DrawingDimensionOrientation;
  supplement?: boolean;
};

/** What the picks would be written as; nothing is written. */
export type ResolveDrawingPicksResult = {
  success: boolean;
  reason?: string;
  references?: DrawingPickedReference[];
  dimension?: { kind: DrawingDimensionKind; orientation: DrawingDimensionOrientation | null; value: number; unit: string; supplement?: boolean } | null;
};

/**
 * An annotation edit's answer: an edit's, with the features a pick named in
 * their part's file on the way (`named`) and those that kept a numbered
 * label, with why (`unnamed`).
 */
export type DrawingAnnotationResult = DrawingEditResult & {
  named?: { filePath: string; line: number; name: string }[];
  unnamed?: { name: string; reason: string }[];
};

export type InsertDrawingDimensionRequest = {
  view: DrawingRowLocation;
  picks: DrawingPick[];
  kind?: 'auto' | DrawingDimensionKind;
  cursor?: [number, number];
  orientation?: DrawingDimensionOrientation;
  /** An angle of the sector beside the one that holds both lines. */
  supplement?: boolean;
  labelAt?: [number, number];
};

export type InsertDrawingCenterlineRequest = {
  view: DrawingRowLocation;
  picks: DrawingPick[];
  kind?: 'centerline' | 'center-mark';
};

/** A note on a sheet, or with a leader to a pick in a view; `at` is where its first line starts, paper millimetres. */
export type InsertDrawingNoteRequest = { text: string; at?: [number, number] }
  & ({ sheet: DrawingRowLocation } | { view: DrawingRowLocation; pick: DrawingPick });

/** What an annotation's panel and a drag change: each key one chained call, null taking the call off. */
export type DrawingAnnotationPropertyChanges = {
  labelAt?: [number, number] | null;
  orientation?: DrawingDimensionOrientation | null;
  supplement?: boolean | null;
  precision?: number | null;
  prefix?: string | null;
  suffix?: string | null;
  text?: string;
};

export type ReattachDrawingAnnotationRequest = {
  sourceLocation: DrawingRowLocation;
  /** Which of its references: 0 when left out. */
  index?: 0 | 1;
  /** The view picked in. */
  view: DrawingRowLocation;
  pick: DrawingPick;
};

export function resolveDrawingPicks(request: ResolveDrawingPicksRequest): Promise<ResolveDrawingPicksResult> {
  return post<ResolveDrawingPicksResult>('resolve-picks', request);
}

export function insertDrawingDimension(request: InsertDrawingDimensionRequest): Promise<DrawingAnnotationResult> {
  return post<DrawingAnnotationResult>('insert-dimension', request);
}

/** A center mark of one circle, a centerline of a cylinder seen from the side or between two picks. */
export function insertDrawingCenterline(request: InsertDrawingCenterlineRequest): Promise<DrawingAnnotationResult> {
  return post<DrawingAnnotationResult>('insert-centerline', request);
}

export function insertDrawingNote(request: InsertDrawingNoteRequest): Promise<DrawingAnnotationResult> {
  return post<DrawingAnnotationResult>('insert-note', request);
}

export function setDrawingAnnotationProperties(sourceLocation: DrawingRowLocation, set: DrawingAnnotationPropertyChanges): Promise<DrawingAnnotationResult> {
  return post<DrawingAnnotationResult>('annotation-properties', { sourceLocation, set });
}

/** Write one reference of an annotation again from a pick: how a dangling one is put right. */
export function reattachDrawingAnnotation(request: ReattachDrawingAnnotationRequest): Promise<DrawingAnnotationResult> {
  return post<DrawingAnnotationResult>('reattach', request);
}

/** A part file's box, in its own unit: what a view to be is sized by before it is drawn. */
export type PartFileBox = { min: [number, number, number]; max: [number, number, number]; unit: string; parts: number };

/**
 * How large the model of a part file is: its box about the model's origin,
 * the unit it is in and how many parts the file exports (the box is of them
 * all). From a scratch build (`POST /api/scratch-build`, a kept one when
 * the file did not change), which touches neither the file nor the scene.
 * Null for a file that does not build or builds nothing.
 */
export async function measurePartFile(file: string): Promise<PartFileBox | null> {
  try {
    const res = await engineFetch('api/scratch-build', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ file, reuse: true }) });
    const answer = await res.json().catch(() => null);
    const bounds = answer?.bounds;
    if (!res.ok || answer?.state !== 'rendered' || !Array.isArray(bounds?.min) || !Array.isArray(bounds?.max)) {
      return null;
    }
    const parts = Array.isArray(answer.exports) ? answer.exports.filter((entry: { kind?: string }) => entry?.kind === 'part').length : 1;
    return { min: bounds.min, max: bounds.max, unit: typeof answer.unit === 'string' ? answer.unit : 'mm', parts };
  } catch {
    return null;
  }
}
