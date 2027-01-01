import type { DrawingPick, DrawingPickPurpose, DrawingPicksResult, PickedReference } from '../../../lib/dist/index.js';
import type { DrawingRow } from '../../../lib/dist/index.js';
import type { Router, RouteResponse } from '../http/router.ts';
import type { FluidCadServer } from '../fluidcad-server/index.ts';
import type { FeatureEditDispatcher } from '../edit-dispatch.ts';
import type { ApplyFeatureEditSpec } from '../apply-feature-edit/index.ts';
import { normalizePath } from '../normalize-path.ts';
import {
  AnnotationEdit,
  DrawingEdit,
  type AnnotationCallee,
  type AnnotationPropertyChanges,
  type DrawingEditSpec,
} from '../drawing-edit/index.ts';

/** A statement as a row of the render names it. */
type RowLocation = { filePath: string; line: number };

/** What the drawing routes share with the annotation routes. */
export type AnnotationRoutesContext = {
  fluidCadServer: FluidCadServer;
  dispatcher: FeatureEditDispatcher;
  /** A body's `{ filePath, line }`, or null for one that is none. */
  location(value: unknown): RowLocation | null;
  /** Answer for a file no drawing route may edit; true when it did. */
  refused(res: RouteResponse, filePath: string): boolean;
  /** Dry-run the edit against the drawing on screen: the line its statement ends up on, or null once its refusal is answered. */
  dryRun(res: RouteResponse, filePath: string, edit: DrawingEditSpec): Promise<{ line?: number } | null>;
  /** Dispatch an edit already dry-run, answering `{ success, filePath, ...answer }`. */
  dispatch(res: RouteResponse, filePath: string, edit: DrawingEditSpec, answer: Record<string, unknown>): Promise<void>;
};

/** What the annotation routes made to resolve a pick and write what names it, for the routes of section and detail views. */
export type AnnotationRouteHelpers = {
  /** The rows of the drawing on screen when `filePath` is it. */
  rowsOf(filePath: string): DrawingRow[] | null;
  /** The view's row at `view`, or the reason a pick cannot be resolved in it — answered, and null. */
  viewRow(res: RouteResponse, view: RowLocation): DrawingRow | null;
  /** Dry-run an edit, name the features its references name by a numbered label, then dispatch it. */
  write(res: RouteResponse, filePath: string, edit: DrawingEditSpec, references: PickedReference[], extra?: Record<string, unknown>): Promise<void>;
  /** A reference as an answer states it. */
  stated(reference: PickedReference): Record<string, unknown>;
};

/** A feature a pick named by its numbered label, given a name of its own in its part's file. */
type Named = { filePath: string; line: number; name: string };
/** One that kept its numbered label, and why. */
type Unnamed = { name: string; reason: string };

/** What a dimension's pick may ask for. */
const DIMENSION_KINDS: readonly string[] = ['auto', 'linear', 'diameter', 'radius', 'angle'];
const PICK_PURPOSES: readonly string[] = [...DIMENSION_KINDS, 'centerline', 'center-mark', 'leader'];
const SNAPS: readonly string[] = ['start', 'end', 'center'];

/** What re-attaching a reference of each statement picks for. */
const PURPOSE_OF: Record<AnnotationCallee, DrawingPickPurpose> = {
  dimension: 'linear', diameter: 'diameter', radius: 'radius', angle: 'angle', centerline: 'centerline', centerMark: 'center-mark', note: 'leader',
};

export const PICK_SHAPE = "{ sources: [{ body, sub: { type: 'edge' | 'face', index } }], entity?, snap?: 'start' | 'end' | 'center', point?: [x, y] }";

/** Whether `value` is a pick as the page sends it: see {@link PICK_SHAPE}. */
export function isPick(value: unknown): value is DrawingPick {
  const pick = value as DrawingPick | null;
  if (!pick || typeof pick !== 'object' || !Array.isArray(pick.sources) || pick.sources.length === 0) {
    return false;
  }
  const sources = pick.sources.every((source) => source && Number.isInteger(source.body) && source.body >= 0
    && source.sub && (source.sub.type === 'edge' || source.sub.type === 'face') && Number.isInteger(source.sub.index) && source.sub.index >= 0);
  return sources
    && (pick.entity === undefined || (Number.isInteger(pick.entity) && pick.entity >= 0))
    && (pick.snap === undefined || SNAPS.includes(pick.snap))
    && (pick.point === undefined || DrawingEdit.isPoint(pick.point));
}

/** A pick with nothing but what the engine reads. */
export function pickOf(pick: DrawingPick): DrawingPick {
  return {
    sources: pick.sources.map((source) => ({ body: source.body, sub: { type: source.sub.type, index: source.sub.index } })),
    ...(pick.entity !== undefined ? { entity: pick.entity } : {}),
    ...(pick.snap !== undefined ? { snap: pick.snap } : {}),
    ...(pick.point !== undefined ? { point: pick.point } : {}),
  };
}

/**
 * What the mouse writes about a view (docs/tech-drawings-plan.md, Phase 3):
 * picks turned into references, dimensions, centerlines, center marks and
 * notes inserted, their values set, a reference written again.
 *
 * A pick is what the page has under the cursor: the sources of one curve
 * of a view (`DrawingEntity.sources`, `data-sources`), all of them, with
 * the curve's place (`data-entity`) and an optional snap. The engine turns
 * it into the most durable reference that names it
 * (`FluidCadServer.resolveDrawingPicks`), reading only.
 *
 * `POST /drawing/resolve-picks` answers that and writes nothing: what a
 * tool shows before a click commits. The insert routes take the picks
 * themselves and resolve them again against the same render, so one
 * request is one edit of the drawing — one undo step — and what is written
 * is what was shown.
 *
 * An angle is of the sector that holds both its lines, or with
 * `supplement: true` of the one beside it (`.supplement()`), which is how
 * the sector under the cursor is the one written.
 *
 * A pick that lands on a feature with no `.name()` names it first: its
 * statement in the part's file takes `.name('<its numbered label>')`, an
 * edit of that file and an undo step of its own, reported as `named`. A
 * part of an installed package and a generated part keep the numbered
 * label (`unnamed` says why), and the annotation is written all the same.
 */
export function addAnnotationRoutes(router: Router, context: AnnotationRoutesContext): AnnotationRouteHelpers {
  const { fluidCadServer, dispatcher, location, refused, dryRun, dispatch } = context;

  const isCurrent = (filePath: string): boolean =>
    normalizePath(filePath) === normalizePath(fluidCadServer.getCurrentFileName());

  /** The rows of the drawing on screen when `filePath` is it. */
  const rowsOf = (filePath: string): DrawingRow[] | null =>
    (isCurrent(filePath) ? fluidCadServer.getCurrentDrawing()?.rows ?? null : null);

  /** The view's row at `view`, or the reason a pick cannot be resolved in it — answered, and null. */
  const viewRow = (res: RouteResponse, view: RowLocation): DrawingRow | null => {
    const rows = rowsOf(view.filePath);
    if (!rows) {
      res.status(422).json({ success: false, reason: 'a pick is resolved in the drawing on screen — open the drawing and wait for its render' });
      return null;
    }
    // A view of any kind — a section and a detail among them — is a row with a view's properties.
    const row = rows.find((candidate) => candidate.kind !== 'sheet' && candidate.properties !== undefined && candidate.sourceLocation?.line === view.line);
    if (!row) {
      res.status(422).json({ success: false, reason: `line ${view.line} is not a view of the drawing as it was last rendered — wait for the render and try again` });
      return null;
    }
    return row;
  };

  /** The picks as references, or the refusal — answered, and null. */
  const resolve = (res: RouteResponse, request: Parameters<FluidCadServer['resolveDrawingPicks']>[0]): Extract<DrawingPicksResult, { ok: true }> | null => {
    const result = fluidCadServer.resolveDrawingPicks(request);
    if (result.ok === false) {
      res.status(422).json({ success: false, reason: result.reason, ...(result.pick !== undefined ? { pick: result.pick } : {}) });
      return null;
    }
    return result;
  };

  /** Why a feature's statement takes no name from a drawing, or null when it does. */
  const keepsLabel = (reference: PickedReference): string | null => {
    const feature = reference.feature!;
    const at = feature.sourceLocation;
    if (!at) {
      return 'its statement is not known';
    }
    if (feature.generated || fluidCadServer.getGeneratedRows().refusal({ location: at }) !== null) {
      return 'its part is made by a generated definition, which has no statement to name';
    }
    if (dispatcher.isReadOnly(at.filePath)) {
      return 'its part belongs to an installed package, which is read-only';
    }
    return null;
  };

  /** The features the references name by a numbered label, each once. */
  const labelled = (references: PickedReference[]): PickedReference[] =>
    references.filter((reference, index) => reference.feature && !reference.feature.named
      && references.findIndex((other) => other.feature?.name === reference.feature!.name) === index);

  /** What naming would do, without doing it: for an answer that writes nothing. */
  const wouldName = (references: PickedReference[]): Named[] =>
    labelled(references).filter((reference) => keepsLabel(reference) === null).map((reference) => ({
      filePath: normalizePath(reference.feature!.sourceLocation!.filePath),
      line: reference.feature!.sourceLocation!.line,
      name: reference.feature!.name,
    }));

  /**
   * Write `.name('<label>')` on the statement of each feature the
   * references name by its numbered label: one edit of the part's file
   * each. The reference is written with that name either way, so a refusal
   * here costs the annotation nothing but durability.
   */
  const nameFeatures = async (references: PickedReference[]): Promise<{ named: Named[]; unnamed: Unnamed[] }> => {
    const named: Named[] = [];
    const unnamed: Unnamed[] = [];
    for (const reference of labelled(references)) {
      const feature = reference.feature!;
      const kept = keepsLabel(reference);
      if (kept !== null) {
        unnamed.push({ name: feature.name, reason: kept });
        continue;
      }
      const at = feature.sourceLocation!;
      const filePath = normalizePath(at.filePath);
      const spec: ApplyFeatureEditSpec = {
        feature: 'sketch', filePath, producers: [], parts: [], imports: [],
        featureRename: { sourceLine: at.line, name: feature.name },
      };
      const sent = await dispatcher.send(spec);
      if (sent.error) {
        unnamed.push({ name: feature.name, reason: sent.error });
      } else {
        named.push({ filePath, line: at.line, name: feature.name });
      }
    }
    return { named, unnamed };
  };

  const reported = (naming: { named: Named[]; unnamed: Unnamed[] }): Record<string, unknown> => ({
    ...(naming.named.length > 0 ? { named: naming.named } : {}),
    ...(naming.unnamed.length > 0 ? { unnamed: naming.unnamed } : {}),
  });

  /**
   * Write an annotation's edit: dry-run against the drawing as it is
   * rendered, so an edit the code does not take is refused before any
   * feature is named and the answer has the statement's line whatever the
   * part file's edit makes the editor render in between; then the naming
   * (`references`), then the edit itself.
   */
  const write = async (res: RouteResponse, filePath: string, edit: DrawingEditSpec, references: PickedReference[], extra: Record<string, unknown> = {}): Promise<void> => {
    const dry = await dryRun(res, filePath, edit);
    if (!dry) {
      return;
    }
    const naming = await nameFeatures(references);
    await dispatch(res, filePath, edit, { ...dry, ...extra, ...(references.length > 0 ? { references: references.map(stated) } : {}), ...reported(naming) });
  };

  /** A reference as an answer states it. */
  const stated = (reference: PickedReference) => ({
    text: reference.text,
    tier: reference.tier,
    source: reference.source,
    snap: reference.snap,
    feature: reference.feature ? { name: reference.feature.name, named: reference.feature.named } : null,
    anchor: reference.anchor,
  });

  // What the picks would be written as, and the dimension they make: nothing is written.
  router.post('/drawing/resolve-picks', async (req, res) => {
    const view = location(req.body?.view);
    const { picks, kind, cursor, orientation, supplement } = req.body ?? {};
    if (!view || !Array.isArray(picks) || picks.length < 1 || picks.length > 2 || !picks.every(isPick)
      || (kind !== undefined && !PICK_PURPOSES.includes(kind))
      || (cursor !== undefined && !DrawingEdit.isPoint(cursor))
      || (orientation !== undefined && !AnnotationEdit.isOrientation(orientation))
      || (supplement !== undefined && typeof supplement !== 'boolean')) {
      res.status(400).json({ error: `Invalid request body: { view: { filePath, line }, picks: [${PICK_SHAPE}] (one or two), kind?: 'auto' | 'linear' | 'diameter' | 'radius' | 'angle' | 'centerline' | 'center-mark' | 'leader', cursor?: [x, y], orientation?: 'horizontal' | 'vertical' | 'aligned', supplement?: boolean }` });
      return;
    }
    const row = viewRow(res, view);
    if (!row) {
      return;
    }
    const result = resolve(res, {
      view: row.id, picks: picks.map(pickOf), purpose: kind ?? 'auto',
      ...(cursor !== undefined ? { cursor } : {}), ...(orientation !== undefined ? { orientation } : {}),
      ...(supplement === true ? { supplement } : {}),
    });
    if (!result) {
      return;
    }
    res.json({
      success: true,
      references: result.references.map(stated),
      dimension: result.dimension
        ? { ...result.dimension, unit: result.dimension.kind === 'angle' ? 'deg' : result.unit, ...(result.dimension.kind === 'angle' ? { supplement: supplement === true } : {}) }
        : null,
      wouldName: wouldName(result.references),
    });
  });

  // A dimension of one or two picks: the kind asked for, else the one the picks make (`DimensionInference`).
  router.post('/drawing/insert-dimension', async (req, res) => {
    const view = location(req.body?.view);
    const { picks, kind, cursor, orientation, supplement, labelAt, precision, prefix, suffix, name } = req.body ?? {};
    if (!view || !Array.isArray(picks) || picks.length < 1 || picks.length > 2 || !picks.every(isPick)
      || (kind !== undefined && !DIMENSION_KINDS.includes(kind))
      || (cursor !== undefined && !DrawingEdit.isPoint(cursor))
      || (orientation !== undefined && !AnnotationEdit.isOrientation(orientation))
      || (supplement !== undefined && typeof supplement !== 'boolean')
      || (labelAt !== undefined && !DrawingEdit.isPoint(labelAt))
      || (precision !== undefined && !AnnotationEdit.isPrecision(precision))
      || (prefix !== undefined && !AnnotationEdit.isAffix(prefix))
      || (suffix !== undefined && !AnnotationEdit.isAffix(suffix))
      || (name !== undefined && typeof name !== 'string')) {
      res.status(400).json({ error: `Invalid request body: { view: { filePath, line }, picks: [${PICK_SHAPE}] (one or two), kind?: 'auto' | 'linear' | 'diameter' | 'radius' | 'angle', cursor?: [x, y], orientation?: 'horizontal' | 'vertical' | 'aligned', supplement?: boolean, labelAt?: [u, v], precision?: 0–8, prefix?, suffix?, name? }` });
      return;
    }
    if (refused(res, view.filePath)) {
      return;
    }
    const row = viewRow(res, view);
    if (!row) {
      return;
    }
    const result = resolve(res, {
      view: row.id, picks: picks.map(pickOf), purpose: kind ?? 'auto',
      ...(cursor !== undefined ? { cursor } : {}), ...(orientation !== undefined ? { orientation } : {}),
      ...(supplement === true ? { supplement } : {}),
    });
    if (!result) {
      return;
    }
    const dimension = result.dimension;
    if (!dimension) {
      res.status(422).json({ success: false, reason: 'One point measures nothing: pick a second point or an edge.' });
      return;
    }
    const callee: AnnotationCallee = dimension.kind === 'linear' ? 'dimension' : dimension.kind;
    await write(res, view.filePath, {
      op: 'insert-annotation',
      callee,
      viewLine: view.line,
      references: result.references.map((reference) => reference.text),
      ...(dimension.kind === 'linear' && dimension.orientation !== 'aligned' ? { orientation: dimension.orientation } : {}),
      ...(dimension.kind === 'angle' && supplement === true ? { supplement: true } : {}),
      ...(labelAt !== undefined ? { labelAt } : {}),
      ...(precision !== undefined ? { precision } : {}),
      ...(prefix !== undefined ? { prefix } : {}),
      ...(suffix !== undefined ? { suffix } : {}),
      ...(name !== undefined ? { name } : {}),
    }, result.references, {
      kind: dimension.kind,
      orientation: dimension.orientation,
      value: dimension.value,
      unit: dimension.kind === 'angle' ? 'deg' : result.unit,
      ...(dimension.kind === 'angle' ? { supplement: supplement === true } : {}),
    });
  });

  // A centerline of one pick (a cylinder seen from the side) or two, or a
  // center mark of one (a circle or an arc). Left to the pick, one circle
  // is marked and anything else is given a centerline.
  router.post('/drawing/insert-centerline', async (req, res) => {
    const view = location(req.body?.view);
    const { picks, kind, name } = req.body ?? {};
    if (!view || !Array.isArray(picks) || picks.length < 1 || picks.length > 2 || !picks.every(isPick)
      || (kind !== undefined && kind !== 'centerline' && kind !== 'center-mark')
      || (kind === 'center-mark' && picks.length !== 1)
      || (name !== undefined && typeof name !== 'string')) {
      res.status(400).json({ error: `Invalid request body: { view: { filePath, line }, picks: [${PICK_SHAPE}] (one or two; one for a center mark), kind?: 'centerline' | 'center-mark', name? }` });
      return;
    }
    if (refused(res, view.filePath)) {
      return;
    }
    const row = viewRow(res, view);
    if (!row) {
      return;
    }
    const given = picks.map(pickOf);
    let purpose: 'centerline' | 'center-mark' = kind ?? 'centerline';
    let result: Extract<DrawingPicksResult, { ok: true }> | null = null;
    if (kind === undefined && given.length === 1 && given[0].snap === undefined) {
      const mark = fluidCadServer.resolveDrawingPicks({ view: row.id, picks: given, purpose: 'center-mark' });
      if (mark.ok) {
        purpose = 'center-mark';
        result = mark;
      }
    }
    result ??= resolve(res, { view: row.id, picks: given, purpose });
    if (!result) {
      return;
    }
    await write(res, view.filePath, {
      op: 'insert-annotation',
      callee: purpose === 'center-mark' ? 'centerMark' : 'centerline',
      viewLine: view.line,
      references: result.references.map((reference) => reference.text),
      ...(name !== undefined ? { name } : {}),
    }, result.references, { kind: purpose });
  });

  // A note: on a sheet, or with a leader to a pick in a view.
  router.post('/drawing/insert-note', async (req, res) => {
    const sheet = req.body?.sheet === undefined ? undefined : location(req.body.sheet);
    const view = req.body?.view === undefined ? undefined : location(req.body.view);
    const { text, at, pick, name } = req.body ?? {};
    if (sheet === null || view === null || (pick === undefined ? !sheet : !view || !isPick(pick))
      || typeof text !== 'string' || text.trim() === ''
      || (at !== undefined && !DrawingEdit.isPoint(at))
      || (name !== undefined && typeof name !== 'string')) {
      res.status(400).json({ error: `Invalid request body: { text, at?: [x, y], name? } with { sheet: { filePath, line } } for a note on its own, or { view: { filePath, line }, pick: ${PICK_SHAPE} } for one with a leader` });
      return;
    }
    const filePath = (pick === undefined ? sheet! : view!).filePath;
    if (refused(res, filePath)) {
      return;
    }
    if (pick === undefined) {
      await write(res, filePath, {
        op: 'insert-annotation', callee: 'note', sheetLine: sheet!.line, references: [], text,
        ...(at !== undefined ? { labelAt: at } : {}), ...(name !== undefined ? { name } : {}),
      }, []);
      return;
    }
    const row = viewRow(res, view!);
    if (!row) {
      return;
    }
    const result = resolve(res, { view: row.id, picks: [pickOf(pick)], purpose: 'leader' });
    if (!result) {
      return;
    }
    await write(res, filePath, {
      op: 'insert-annotation', callee: 'note', viewLine: view!.line, references: [result.references[0].text], text,
      ...(at !== undefined ? { labelAt: at } : {}), ...(name !== undefined ? { name } : {}),
    }, result.references);
  });

  // The palette and the label drag: `set` names what changes (`AnnotationPropertyChanges`); null takes a call off.
  router.post('/drawing/annotation-properties', async (req, res) => {
    const at = location(req.body?.sourceLocation);
    const set = req.body?.set;
    if (!at || !set || typeof set !== 'object' || Array.isArray(set)) {
      res.status(400).json({ error: "Invalid request body: { sourceLocation: { filePath, line }, set: { labelAt?: [u, v] | null, orientation?: 'horizontal' | 'vertical' | 'aligned' | null, supplement?: boolean | null, precision?: 0–8 | null, prefix?: text | null, suffix?: text | null, text? } }" });
      return;
    }
    if (refused(res, at.filePath)) {
      return;
    }
    const known: (keyof AnnotationPropertyChanges)[] = ['labelAt', 'orientation', 'supplement', 'precision', 'prefix', 'suffix', 'text'];
    const changes: Record<string, unknown> = {};
    for (const key of known) {
      if (set[key] !== undefined) {
        changes[key] = set[key];
      }
    }
    // A note's place is its `at`: the drag of a note says so, or says `labelAt` as every other drag does.
    if (set.at !== undefined && changes.labelAt === undefined) {
      changes.labelAt = set.at;
    }
    if (Object.keys(changes).length === 0) {
      res.status(400).json({ error: 'Invalid request body: set names no property' });
      return;
    }
    await write(res, at.filePath, { op: 'annotation-properties', line: at.line, set: changes as AnnotationPropertyChanges }, []);
  });

  // One reference of an annotation written again from a pick: how a
  // dangling one is fixed. `index` is which (0 when left out; a note's
  // leader is 0); `view` the view picked in, the annotation's own when left out.
  router.post('/drawing/reattach', async (req, res) => {
    const at = location(req.body?.sourceLocation);
    const view = req.body?.view === undefined ? undefined : location(req.body.view);
    const { pick, index } = req.body ?? {};
    if (!at || view === null || !isPick(pick) || (index !== undefined && index !== 0 && index !== 1)) {
      res.status(400).json({ error: `Invalid request body: { sourceLocation: { filePath, line }, index?: 0 | 1, view?: { filePath, line }, pick: ${PICK_SHAPE} }` });
      return;
    }
    if (refused(res, at.filePath)) {
      return;
    }
    if (view && normalizePath(view.filePath) !== normalizePath(at.filePath)) {
      res.status(422).json({ success: false, reason: "the view picked in is not in the annotation's file" });
      return;
    }
    const rows = rowsOf(at.filePath);
    const code = isCurrent(at.filePath) ? fluidCadServer.getCurrentCode() : null;
    const row = rows?.find((candidate) => candidate.sourceLocation?.line === at.line && (candidate.dimension || candidate.centerline || candidate.note)) ?? null;
    const info = code === null ? null : await AnnotationEdit.at(code, at.line);
    if (!rows || !row || !info) {
      res.status(422).json({ success: false, reason: `line ${at.line} is not a dimension, a centerline, a center mark or a note of the drawing on screen — wait for the render and try again` });
      return;
    }
    const own = (row.dimension ?? row.centerline ?? row.note)!.view;
    const picked = view
      ? viewRow(res, view)
      : rows.find((candidate) => candidate.id === own) ?? null;
    if (!picked) {
      if (!view) {
        res.status(422).json({ success: false, reason: 'the annotation names no view to pick in — say which view the pick is in' });
      }
      return;
    }
    const ends = Math.max(info.references, 1);
    const which = index ?? 0;
    if (which >= ends) {
      res.status(422).json({ success: false, reason: `the annotation has ${ends === 1 ? 'one reference' : `${ends} references`}: there is no reference ${which + 1} to attach` });
      return;
    }
    if (ends > 1 && own !== null && picked.id !== own) {
      res.status(422).json({ success: false, reason: 'both references of an annotation are of one view — pick in the view its other reference is in' });
      return;
    }
    const result = resolve(res, { view: picked.id, picks: [pickOf(pick)], purpose: PURPOSE_OF[info.callee], ends });
    if (!result) {
      return;
    }
    await write(res, at.filePath, {
      op: 'reattach-annotation', line: at.line, index: which, viewLine: picked.sourceLocation!.line, reference: result.references[0].text,
    }, result.references);
  });

  return { rowsOf, viewRow, write, stated };
}
