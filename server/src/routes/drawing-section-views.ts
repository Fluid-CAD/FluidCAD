import type { DrawingPick, DrawingRow, PickedReference } from '../../../lib/dist/index.js';
import { SectionLines, type LinePoint } from '../../../lib/dist/drafting/section-line.js';
import type { Router, RouteResponse } from '../http/router.ts';
import type { FluidCadServer } from '../fluidcad-server/index.ts';
import { DrawingEdit, type DrawingEditSpec, type ViewPointValue } from '../drawing-edit/index.ts';
import { PICK_SHAPE, isPick, pickOf, type AnnotationRouteHelpers } from './drawing-annotations.ts';

/** A statement as a row of the render names it. */
type RowLocation = { filePath: string; line: number };

/**
 * A point of a view as a request gives it: two numbers in the parent's
 * plane, or a pick of the parent view — what the page has under the cursor —
 * with, optionally, the numbers to write when no reference names the pick.
 */
export type ViewPointInput = [number, number] | { pick: DrawingPick; at?: [number, number] };

/** A point a pick was not written as a reference for, by its place among the request's, and why. */
export type LiteralPoint = { index: number; reason: string };

/** The request's points as an edit writes them, and what resolving them found. */
export type ResolvedViewPoints = {
  /** As the edit takes them; null for a point to leave as written. */
  points: (ViewPointValue | null)[];
  /** The references the picks were written as, in turn: the features they name are named in the part's file. */
  references: PickedReference[];
  /** Where each point is in the parent's plane; null for one left as written. */
  at: (LinePoint | null)[];
  /** The picks written as numbers after all. */
  literal: LiteralPoint[];
};

export const VIEW_POINT_SHAPE = `[x, y] | { pick: ${PICK_SHAPE}, at?: [x, y] }`;

export type SectionViewRoutesContext = AnnotationRouteHelpers & {
  fluidCadServer: FluidCadServer;
  /** A body's `{ filePath, line }`, or null for one that is none. */
  location(value: unknown): RowLocation | null;
  /** Answer for a file no drawing route may edit; true when it did. */
  refused(res: RouteResponse, filePath: string): boolean;
};

/** The points of section and detail views, between a request and an edit. */
export class ViewPointInputs {
  static is(value: unknown): value is ViewPointInput {
    if (DrawingEdit.isPoint(value)) {
      return true;
    }
    const given = value as { pick?: unknown; at?: unknown } | null;
    return !!given && typeof given === 'object' && !Array.isArray(given) && isPick(given.pick)
      && (given.at === undefined || DrawingEdit.isPoint(given.at));
  }

  /**
   * The points as an edit writes them. A pick is resolved in `parent` —
   * the view the cutting line or the circle is drawn on — into the most
   * durable reference that names it, as an annotation's is; one no
   * reference names is written as its `at` when it has one (and told as
   * `literal`), else the request is refused: answered, and null.
   */
  static resolve(
    res: RouteResponse,
    fluidCadServer: FluidCadServer,
    parent: DrawingRow,
    inputs: readonly (ViewPointInput | null)[],
  ): ResolvedViewPoints | null {
    const resolved: ResolvedViewPoints = { points: [], references: [], at: [], literal: [] };
    for (const [index, input] of inputs.entries()) {
      if (input === null) {
        resolved.points.push(null);
        resolved.at.push(null);
        continue;
      }
      if (Array.isArray(input)) {
        resolved.points.push({ at: input });
        resolved.at.push({ x: input[0], y: input[1] });
        continue;
      }
      // Anything the view shows stands for one point of itself: a circle for its centre, an edge for its middle.
      const result = fluidCadServer.resolveDrawingPicks({ view: parent.id, picks: [pickOf(input.pick)], purpose: 'leader' });
      if (result.ok === false) {
        if (input.at === undefined) {
          res.status(422).json({ success: false, reason: result.reason, pick: index });
          return null;
        }
        resolved.points.push({ at: input.at });
        resolved.at.push({ x: input.at[0], y: input.at[1] });
        resolved.literal.push({ index, reason: result.reason });
        continue;
      }
      const [reference] = result.references;
      resolved.points.push({ reference: reference.text });
      resolved.references.push(reference);
      resolved.at.push(SectionLines.pointOf(reference.anchor));
    }
    return resolved;
  }

  /** What an answer says of the points beside the edit's own: the references written, and the picks written as numbers. */
  static answered(resolved: ResolvedViewPoints, stated: AnnotationRouteHelpers['stated']): Record<string, unknown> {
    return {
      ...(resolved.references.length > 0 ? { references: resolved.references.map(stated) } : {}),
      ...(resolved.literal.length > 0 ? { literal: resolved.literal } : {}),
    };
  }
}

/**
 * Section and detail views made with the mouse (docs/tech-drawings-plan.md,
 * Phase 4). Each is one statement bound to a variable, written after what
 * hangs off its parent, and one edit of the drawing — one undo step. Once
 * made they are views: moved, renamed, deleted and set as any other by the
 * routes of `drawing-edits.ts`, whose `view-properties` also moves a
 * cutting line and a detail's circle. Each is written with its letter
 * (`label`, else the next one free, answered as `label`).
 *
 * A point — of a cutting line, a detail's centre — is two numbers in the
 * parent's plane (model lengths from where the model's origin is seen), or
 * a pick of the parent view, written as the reference that names it so the
 * cut follows the model ({@link ViewPointInputs.resolve}). A feature a pick
 * names by its numbered label is named in its part's file first, as an
 * annotation's pick does (`named`, `unnamed` of the answer).
 */
export function addSectionViewRoutes(router: Router, context: SectionViewRoutesContext): void {
  const { fluidCadServer, location, refused, viewRow, write, stated, rowsOf } = context;

  /**
   * The letter a new section or detail is written with when the request
   * states none: the next one no view of the drawing has. Written, and not
   * left to the order of the statements, so that a view made between two
   * others — a detail of the first section, after a second was cut — takes
   * no letter a view on the paper already has.
   */
  const letter = (filePath: string): string => SectionLines.nextLetter(
    (rowsOf(filePath) ?? []).flatMap((row) => [row.section?.label, row.detail?.label]).filter((label): label is string => typeof label === 'string'),
  );

  // A section of a view: through one point (upright unless `direction`
  // says level) or along the line two points give. `at` is where the
  // model's origin lands; lined up with its parent the view moves along the
  // line of sight only, and what is written is where it ends up.
  router.post('/drawing/insert-section-view', async (req, res) => {
    const parent = location(req.body?.parent);
    const { through, direction, flip, at, aligned, label, name } = req.body ?? {};
    if (!parent || !Array.isArray(through) || through.length < 1 || !through.every((point) => ViewPointInputs.is(point))
      || (direction !== undefined && direction !== 'vertical' && direction !== 'horizontal')
      || (direction !== undefined && through.length > 1)
      || (flip !== undefined && typeof flip !== 'boolean')
      || (at !== undefined && !DrawingEdit.isPoint(at))
      || (aligned !== undefined && typeof aligned !== 'boolean')
      || (label !== undefined && (typeof label !== 'string' || label.trim() === ''))
      || (name !== undefined && typeof name !== 'string')) {
      res.status(400).json({ error: `Invalid request body: { parent: { filePath, line }, through: [point] (one, or two for the line itself; point: ${VIEW_POINT_SHAPE}), direction?: 'vertical' | 'horizontal' (one point only), flip?: boolean, at?: [x, y], aligned?: boolean, label?, name? }` });
      return;
    }
    if (refused(res, parent.filePath)) {
      return;
    }
    const row = viewRow(res, parent);
    if (!row) {
      return;
    }
    const points = ViewPointInputs.resolve(res, fluidCadServer, row, through);
    if (!points) {
      return;
    }
    let written: [number, number] | undefined = at;
    const sight = SectionLines.sight(points.at as LinePoint[], direction ?? null, flip === true);
    if (at !== undefined && aligned !== false && sight && row.properties?.at) {
      written = SectionLines.aligned(at, row.properties.at, sight);
    }
    const edit: DrawingEditSpec = {
      op: 'insert-section-view',
      parentLine: parent.line,
      through: points.points as ViewPointValue[],
      ...(direction !== undefined ? { direction } : {}),
      ...(flip === true ? { flip: true } : {}),
      ...(written !== undefined ? { at: written } : {}),
      ...(aligned === false ? { aligned: false } : {}),
      label: label ?? letter(parent.filePath),
      ...(name !== undefined ? { name } : {}),
    };
    await write(res, parent.filePath, edit, points.references, { label: edit.label, ...ViewPointInputs.answered(points, stated) });
  });

  // A detail of a view: what the parent draws inside a circle. `radius` is
  // a model length; `at` is where the circle's centre lands on the sheet.
  router.post('/drawing/insert-detail-view', async (req, res) => {
    const parent = location(req.body?.parent);
    const { center, radius, scale, at, label, name } = req.body ?? {};
    if (!parent || !ViewPointInputs.is(center)
      || typeof radius !== 'number' || !Number.isFinite(radius) || radius <= 0
      || (scale !== undefined && !DrawingEdit.isScale(scale))
      || (at !== undefined && !DrawingEdit.isPoint(at))
      || (label !== undefined && (typeof label !== 'string' || label.trim() === ''))
      || (name !== undefined && typeof name !== 'string')) {
      res.status(400).json({ error: `Invalid request body: { parent: { filePath, line }, center: ${VIEW_POINT_SHAPE}, radius: model length, scale?: [paper, model], at?: [x, y], label?, name? }` });
      return;
    }
    if (refused(res, parent.filePath)) {
      return;
    }
    const row = viewRow(res, parent);
    if (!row) {
      return;
    }
    const points = ViewPointInputs.resolve(res, fluidCadServer, row, [center]);
    if (!points) {
      return;
    }
    const edit: DrawingEditSpec = {
      op: 'insert-detail-view',
      parentLine: parent.line,
      center: points.points[0]!,
      radius,
      ...(scale !== undefined ? { scale } : {}),
      ...(at !== undefined ? { at } : {}),
      label: label ?? letter(parent.filePath),
      ...(name !== undefined ? { name } : {}),
    };
    await write(res, parent.filePath, edit, points.references, { label: edit.label, ...ViewPointInputs.answered(points, stated) });
  });
}
