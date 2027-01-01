import path from 'path';
import { platform } from '../../../lib/dist/platform/index.js';
import { SheetLayout, type LayoutBox } from '../../../lib/dist/features/drawing/sheet-layout.js';
import { Router, type RouteResponse } from '../http/router.ts';
import type { FluidCadServer } from '../fluidcad-server/index.ts';
import { FeatureEditDispatcher } from '../edit-dispatch.ts';
import type { ApplyFeatureEditSpec } from '../apply-feature-edit/index.ts';
import { getJavaScriptParser, chainRootCallee, chainBaseCall, getArgumentsNode, stringLiteralValue } from '../code-editor/index.ts';
import { detectKind } from '../file-kind.ts';
import { normalizePath } from '../normalize-path.ts';
import { ModuleSpecifiers } from '../files/module-specifiers.ts';
import { resolveProjectFile, ProjectPathError } from '../files/project-paths.ts';
import { PackageRoots } from '../packages/package-roots.ts';
import { PackageAdoption } from '../packages/package-adoption.ts';
import { LENGTH_UNITS, type LengthUnit } from '../project-config.ts';
import {
  DrawingEdit,
  NewDrawing,
  type DrawingEditSpec,
  type NewDrawingViews,
  type SheetSizeValue,
  type ViewPointValue,
  type ViewPropertyChanges,
} from '../drawing-edit/index.ts';
import { SectionLines } from '../../../lib/dist/drafting/section-line.js';
import { addAnnotationRoutes } from './drawing-annotations.ts';
import { ViewPointInputs, VIEW_POINT_SHAPE, addSectionViewRoutes, type ViewPointInput } from './drawing-section-views.ts';

export interface DrawingEditsRouterDeps {
  fluidCadServer: FluidCadServer;
  dispatcher: FeatureEditDispatcher;
  projectPath: string;
  /** The server just put `content` on disk at `absPath` (a created drawing), for the page-write ledger. */
  onWrite?(absPath: string, content: string): void;
}

/** A statement as a row of the render names it. */
type RowLocation = { filePath: string; line: number };

/** A part a file exports from its top level, as its text declares it. */
export type DeclaredPart = { exportName: string; name: string | null };

/** How many numbered names `drawing/create` tries before it gives up: `name-2` to `name-1000`. */
const MAX_NUMBERED_NAMES = 1000;

/** The parts a part file's text exports: `export const bracket = part('Bracket', …)`, in source order. */
export class DeclaredParts {
  static async of(code: string): Promise<DeclaredPart[]> {
    const parser = await getJavaScriptParser();
    const tree = parser.parse(code);
    const parts: DeclaredPart[] = [];
    for (const statement of tree.rootNode.namedChildren) {
      if (statement.type !== 'export_statement') {
        continue;
      }
      const declaration = statement.childForFieldName('declaration');
      for (const declarator of declaration?.namedChildren ?? []) {
        const name = declarator.type === 'variable_declarator' ? declarator.childForFieldName('name') : null;
        const value = declarator.type === 'variable_declarator' ? declarator.childForFieldName('value') : null;
        if (!name || name.type !== 'identifier' || !value || value.type !== 'call_expression' || chainRootCallee(value) !== 'part') {
          continue;
        }
        const first = getArgumentsNode(chainBaseCall(value))?.namedChildren.find((arg) => arg.type !== 'comment');
        parts.push({ exportName: name.text, name: first ? stringLiteralValue(first) : null });
      }
    }
    return parts;
  }

  /**
   * Whether a file's text can export `name`: a top-level `export` that
   * declares it, lists it (`export { a as name }`) or passes on everything
   * of another module (`export * from`), which the text does not settle.
   */
  static async exports(code: string, name: string): Promise<boolean> {
    const parser = await getJavaScriptParser();
    const tree = parser.parse(code);
    for (const statement of tree.rootNode.namedChildren) {
      if (statement.type !== 'export_statement') {
        continue;
      }
      if (/^export\s*\*/.test(statement.text)) {
        return true;
      }
      const declaration = statement.childForFieldName('declaration');
      if (declaration?.childForFieldName('name')?.text === name) {
        return true;
      }
      for (const node of declaration?.namedChildren ?? []) {
        if (node.type === 'variable_declarator' && node.childForFieldName('name')?.text === name) {
          return true;
        }
      }
      for (const clause of statement.namedChildren) {
        if (clause.type !== 'export_clause') {
          continue;
        }
        for (const specifier of clause.namedChildren) {
          if ((specifier.childForFieldName('alias') ?? specifier.childForFieldName('name'))?.text === name) {
            return true;
          }
        }
      }
    }
    return false;
  }
}

/**
 * The timeline's Remove on a row of a drawing: a view goes with the views
 * projected from it, a sheet with its views, and every statement that
 * names one of them. `dryRun` answers what would go (`dependents`), as the
 * feature removal's does; otherwise the whole closure is deleted in one
 * edit. Shared by `POST /drawing/delete` and, for a drawing file,
 * `POST /remove-feature`.
 */
export class DrawingRemoval {
  static async handle(
    res: RouteResponse,
    fluidCadServer: FluidCadServer,
    dispatcher: FeatureEditDispatcher | undefined,
    location: RowLocation,
    dryRun: boolean,
  ): Promise<void> {
    if (normalizePath(location.filePath) !== normalizePath(fluidCadServer.getCurrentFileName())) {
      res.status(422).json({ success: false, reason: 'a row can only be deleted from the drawing on screen' });
      return;
    }
    const code = fluidCadServer.getCurrentCode();
    if (code === null) {
      res.status(422).json({ success: false, reason: 'no rendered code to analyze — is the file in sync with the last render?' });
      return;
    }
    const analysis = await DrawingEdit.analyze(code, location.line);
    if (analysis.ok === false) {
      res.status(422).json({ success: false, reason: analysis.reason });
      return;
    }
    if (dryRun) {
      res.json({ success: true, kind: analysis.kind, dependents: analysis.dependents, connectors: [] });
      return;
    }
    if (!dispatcher) {
      res.status(503).json({ success: false, reason: 'this server has no edit dispatcher to apply the removal' });
      return;
    }
    await dispatcher.dispatch(res, DrawingEdits.spec(location.filePath, {
      op: 'delete', line: location.line, expectedText: analysis.expectedText,
    }), { success: true, filePath: location.filePath, removed: 1 + analysis.dependents.length });
  }
}

/** Helpers the drawing routes share. */
export class DrawingEdits {
  /** The edit as the dispatcher carries it: the placeholder feature of every side-channel edit, and `drawingEdit`. */
  static spec(filePath: string, drawingEdit: DrawingEditSpec): ApplyFeatureEditSpec {
    return { feature: 'sketch', filePath, producers: [], parts: [], imports: [], drawingEdit };
  }

  /** A body's `{ filePath, line }`, or null for one that is none. */
  static location(value: unknown): RowLocation | null {
    const { filePath, line } = (value ?? {}) as { filePath?: unknown; line?: unknown };
    return typeof filePath === 'string' && filePath !== '' && Number.isInteger(line) && (line as number) >= 1
      ? { filePath, line: line as number }
      : null;
  }
}

/**
 * What the mouse does to a drawing (docs/tech-drawings-plan.md, Phase 2):
 * each route turns a gesture on the sheet into one edit of the
 * `*.drawing.js` file (`DrawingEdit`), sent through the shared edit
 * dispatcher — the editor's buffer, its undo history and the render that
 * follows are the dispatcher's, as for every other edit.
 *
 * A statement is addressed by the `sourceLocation` of its row in the last
 * render (`DrawingRow.sourceLocation`). Every route answers
 * `{ success: true, filePath, line? }` — `line` the statement's line once
 * the edit is applied, which is the `sourceLocation.line` of its row in the
 * render that follows (row ids are minted anew by each render) — or
 * `{ success: false, reason, code? }`: 400 for a malformed body, 403 for an
 * installed package's file (`package-read-only`), 422 for a file that is no
 * drawing (`not-a-drawing`) and for an edit the code does not take.
 *
 * `POST /drawing/create` is the one route that edits nothing: it writes a
 * new drawing file of a part and answers its path.
 */
export function createDrawingEditsRouter(deps: DrawingEditsRouterDeps): Router {
  const { fluidCadServer, dispatcher, projectPath } = deps;
  const router = new Router();

  /** Answer for a file no drawing route may edit; true when it did. */
  const refused = (res: RouteResponse, filePath: string): boolean => {
    if (dispatcher.refuseReadOnly(res, filePath)) {
      return true;
    }
    const wrongKind = FeatureEditDispatcher.kindRefusal(DrawingEdits.spec(filePath, { op: 'delete', line: 1 }));
    if (wrongKind) {
      res.status(wrongKind.status).json({ success: false, reason: wrongKind.reason, code: wrongKind.code });
      return true;
    }
    return false;
  };

  const isCurrent = (filePath: string): boolean =>
    normalizePath(filePath) === normalizePath(fluidCadServer.getCurrentFileName());

  /** The view's row at `location` in the last render, when the drawing is the one on screen. */
  const viewRowAt = (location: RowLocation) => {
    if (!isCurrent(location.filePath)) {
      return null;
    }
    const rows = fluidCadServer.getCurrentDrawing()?.rows ?? [];
    const row = rows.find((candidate) => candidate.kind !== 'sheet' && candidate.sourceLocation?.line === location.line) ?? null;
    return row ? { row, rows } : null;
  };

  /**
   * `at` with the coordinate a view lined up with its parent does not own
   * replaced by the parent's: what is written is where the view is.
   */
  const alongParent = (at: [number, number], side: string | null | undefined, parentAt: [number, number] | null | undefined): [number, number] => {
    if (!parentAt || !side) {
      return at;
    }
    return side === 'left' || side === 'right' ? [at[0], parentAt[1]] : [parentAt[0], at[1]];
  };

  /**
   * Dry-run `edit` against the server's copy of the file: the line the
   * statement ends up on (absent when the file is not the one on screen),
   * or null once the edit's refusal is answered.
   */
  const dryRun = async (res: RouteResponse, filePath: string, edit: DrawingEditSpec): Promise<{ line?: number } | null> => {
    const code = isCurrent(filePath) ? fluidCadServer.getCurrentCode() : null;
    if (code === null) {
      return {};
    }
    const dry = await DrawingEdit.apply(code, edit);
    if (dry.error) {
      res.status(422).json({ success: false, reason: dry.error });
      return null;
    }
    return dry.line !== undefined ? { line: dry.line } : {};
  };

  /** Dry-run `edit` for the line its statement ends up on (and an early refusal), then dispatch it. */
  const send = async (
    res: RouteResponse,
    filePath: string,
    edit: DrawingEditSpec,
    options: Parameters<FeatureEditDispatcher['dispatch']>[3] = {},
  ): Promise<void> => {
    const dry = await dryRun(res, filePath, edit);
    if (dry) {
      await dispatcher.dispatch(res, DrawingEdits.spec(filePath, edit), { success: true, filePath, ...dry }, options);
    }
  };

  const annotations = addAnnotationRoutes(router, {
    fluidCadServer,
    dispatcher,
    location: DrawingEdits.location,
    refused,
    dryRun,
    dispatch: (res, filePath, edit, answer) => dispatcher.dispatch(res, DrawingEdits.spec(filePath, edit), { success: true, filePath, ...answer }),
  });
  addSectionViewRoutes(router, { ...annotations, fluidCadServer, location: DrawingEdits.location, refused });

  /**
   * `at` as a view lined up with its parent takes it: a projected view's
   * with the coordinate it does not own replaced by the parent's, a section
   * view's brought onto the line of sight through its parent's origin.
   */
  const lined = (at: [number, number], found: NonNullable<ReturnType<typeof viewRowAt>>): [number, number] => {
    const properties = found.row.properties;
    if (!properties?.aligned) {
      return at;
    }
    const parentAt = found.rows.find((row) => row.id === properties.parent)?.properties?.at;
    // A section and an auxiliary view slide along the way they are seen.
    const sight = found.row.section?.sight ?? found.row.auxiliary?.sight;
    if (sight && parentAt) {
      return SectionLines.aligned(at, parentAt, { x: sight[0], y: sight[1] });
    }
    return alongParent(at, properties.side, parentAt ?? properties.at);
  };

  // Drag a view: `.at(x, y)`, tenths of a millimetre. A projected view lined
  // up with its parent moves along the line between the two only; the other
  // coordinate is written as the parent's, so the statement says where the
  // view is. So a section view, along its line of sight. A detail view's
  // `at` is where the centre of its circle lands, not its model's origin.
  router.post('/drawing/move-view', async (req, res) => {
    const location = DrawingEdits.location(req.body?.sourceLocation);
    const at = req.body?.at;
    if (!location || !DrawingEdit.isPoint(at)) {
      res.status(400).json({ error: 'Invalid request body: { sourceLocation: { filePath, line }, at: [x, y] }' });
      return;
    }
    if (refused(res, location.filePath)) {
      return;
    }
    const found = viewRowAt(location);
    await send(res, location.filePath, { op: 'move-view', line: location.line, at: found ? lined(at, found) : at });
  });

  // Break or restore the alignment of a projected view or a section view. Breaking writes
  // `.aligned(false)` and the `.at()` that keeps the view where it is (`at`
  // of the body, else where the last render placed it); restoring takes the
  // call off, and rewrites the view's `.at()` to where it lands.
  router.post('/drawing/align-view', async (req, res) => {
    const location = DrawingEdits.location(req.body?.sourceLocation);
    const { aligned, at } = req.body ?? {};
    if (!location || typeof aligned !== 'boolean' || (at !== undefined && !DrawingEdit.isPoint(at))) {
      res.status(400).json({ error: 'Invalid request body: { sourceLocation: { filePath, line }, aligned: boolean, at?: [x, y] }' });
      return;
    }
    if (refused(res, location.filePath)) {
      return;
    }
    const found = viewRowAt(location);
    const properties = found?.row.properties;
    let written: [number, number] | undefined = at ?? properties?.at ?? undefined;
    if (aligned && written && properties) {
      const parentAt = found!.rows.find((row) => row.id === properties.parent)?.properties?.at;
      const sight = found!.row.section?.sight ?? found!.row.auxiliary?.sight;
      written = sight && parentAt
        ? SectionLines.aligned(written, parentAt, { x: sight[0], y: sight[1] })
        : alongParent(written, properties.side, parentAt);
    }
    await send(res, location.filePath, {
      op: 'align-view', line: location.line, aligned, ...(written ? { at: written } : {}),
    });
  });

  // The properties panel, and what is dragged on the sheet — a cutting line,
  // a detail's circle or rectangle, a crop, a break line: `set` names what
  // changes (`ViewPropertyChanges`). A point — of a section's `through` or
  // `addThrough`, a detail's `center` or `rectangle` — is two numbers in the
  // parent's plane or a pick of the parent view, as the insert routes take
  // it (`ViewPointInputs`); null in `through` and `rectangle` leaves a point
  // as written. `setBreak` names a break by its place and the values of it
  // that change; the others are the row's. `section: null` takes a section
  // off the part's `section()`: its line is then written where it is drawn.
  router.post('/drawing/view-properties', async (req, res) => {
    const location = DrawingEdits.location(req.body?.sourceLocation);
    const set = req.body?.set;
    const point = (value: unknown) => ViewPointInputs.is(value);
    const points = (value: unknown, least: number) => Array.isArray(value) && value.length >= least && value.every((one: unknown) => one === null || point(one));
    if (!location || !set || typeof set !== 'object' || Array.isArray(set)
      || (set.through !== undefined && !points(set.through, 1))
      || (set.center !== undefined && !point(set.center))
      || (set.rectangle !== undefined && !(points(set.rectangle, 2) && set.rectangle.length === 2))
      || (set.addThrough !== undefined && !(set.addThrough && typeof set.addThrough === 'object' && point(set.addThrough.point)))
      || (set.setBreak !== undefined && !(set.setBreak && typeof set.setBreak === 'object' && Number.isInteger(set.setBreak.index) && set.setBreak.index >= 0))) {
      res.status(400).json({ error: `Invalid request body: { sourceLocation: { filePath, line }, set: { scale?, hiddenLines?, tangentEdges?, centerlines?, rotate?, configuration?, orientation?, side?, label?, flip?, direction?: 'vertical' | 'horizontal' | null, hatch?: false | true | null | { angle?, spacing? }, through?: [point | null], addThrough?: { index?, point }, removeThrough?: index, kind?: 'full' | 'half' | 'offset' | 'unfolded', half?: 'end' | 'start', section?: name | null, center?: point, radius?, rectangle?: [point | null, point | null], crop?: { center: [x, y], radius, boundary? } | { from: [x, y], to: [x, y], boundary? } | null, cropBoundary?: boolean, addBreak?: { from, to, direction?, gap? }, setBreak?: { index, from?, to?, direction?, gap?: number | null }, removeBreak?: index } } — point: ${VIEW_POINT_SHAPE}` });
      return;
    }
    if (refused(res, location.filePath)) {
      return;
    }
    const known: (keyof ViewPropertyChanges)[] = [
      'scale', 'hiddenLines', 'tangentEdges', 'centerlines', 'rotate', 'configuration', 'orientation', 'side', 'flip', 'label', 'direction', 'hatch', 'radius',
      'kind', 'half', 'section', 'removeThrough', 'crop', 'cropBoundary', 'addBreak', 'removeBreak',
    ];
    const changes: Record<string, unknown> = {};
    for (const key of known) {
      if (set[key] !== undefined) {
        changes[key] = set[key];
      }
    }
    if ([set.through, set.center, set.rectangle].filter((given) => given !== undefined).length > 1) {
      res.status(400).json({ error: 'Invalid request body: a view has a cutting line, a circle or a rectangle — one of them' });
      return;
    }
    const found = viewRowAt(location);
    if (set.setBreak !== undefined) {
      // The values left out are the break's own, as the render has them: the statement is written whole.
      const { index, ...given } = set.setBreak as { index: number; from?: number; to?: number; direction?: 'horizontal' | 'vertical'; gap?: number | null };
      const was = found?.row.breaks?.[index];
      if (!was && (given.from === undefined || given.to === undefined)) {
        res.status(422).json({ success: false, reason: found ? `the view has no break ${index + 1} to change` : 'a break is changed in the drawing on screen — wait for the render and try again' });
        return;
      }
      const gap = given.gap === null ? undefined : given.gap ?? (was?.ownGap ? was.gap : undefined);
      changes.setBreak = {
        index,
        value: { from: given.from ?? was!.from, to: given.to ?? was!.to, direction: given.direction ?? was?.direction ?? 'horizontal', ...(gap !== undefined ? { gap } : {}) },
      };
    }
    if (set.kind === 'offset' && set.direction === undefined && found?.row.section && !found.row.section.stepped && found.row.section.direction === null) {
      // A line that was the line between its points says nothing of the way a stepped one runs: the way its points
      // follow one another, across the paper when they lie more across it than up it.
      const at = found.row.section.points?.model.map(([x, y]) => ({ x, y })) ?? [];
      if (at.length >= 2) {
        const [first, last] = [at[0], at[at.length - 1]];
        const ways: ('horizontal' | 'vertical')[] = Math.abs(last.x - first.x) >= Math.abs(last.y - first.y) ? ['horizontal', 'vertical'] : ['vertical', 'horizontal'];
        changes.direction = ways.find((way) => SectionLines.stepped(at, way) !== null) ?? ways[0];
      }
    }
    let through: (ViewPointInput | null)[] | undefined = set.through;
    if (set.section === null && through === undefined) {
      // The line the part's section() gave, as it is drawn: its two ends, in the order that keeps the section seen the way it is.
      const section = found?.row.section;
      if (!section?.line || !section.sight || section.line.model.length < 2) {
        res.status(422).json({ success: false, reason: "a section is taken off the part's section() where its line is drawn, in the drawing on screen — wait for the render and try again" });
        return;
      }
      const sight = section.flip ? [-section.sight[0], -section.sight[1]] : section.sight;
      const [a, b] = [section.line.model[0], section.line.model[section.line.model.length - 1]];
      const runs = (b[0] - a[0]) * sight[1] + (b[1] - a[1]) * -sight[0] >= 0;
      const round = (value: number) => Math.round(value * 1e4) / 1e4 + 0;
      through = (runs ? [a, b] : [b, a]).map((end): [number, number] => [round(end[0]), round(end[1])]);
    }
    const given: { input: ViewPointInput | null; put(value: ViewPointValue | null): void }[] = [];
    if (through !== undefined) {
      const written: (ViewPointValue | null)[] = [];
      changes.through = written;
      through.forEach((input, index) => given.push({ input, put: (value) => { written[index] = value; } }));
    }
    if (set.center !== undefined) {
      given.push({ input: set.center, put: (value) => { changes.center = value; } });
    }
    if (set.rectangle !== undefined) {
      const written: (ViewPointValue | null)[] = [];
      changes.rectangle = written;
      (set.rectangle as (ViewPointInput | null)[]).forEach((input, index) => given.push({ input, put: (value) => { written[index] = value; } }));
    }
    if (set.addThrough !== undefined) {
      const { index, point: input } = set.addThrough as { index?: number; point: ViewPointInput };
      given.push({ input, put: (value) => { changes.addThrough = { ...(index !== undefined ? { index } : {}), point: value }; } });
    }
    if (Object.keys(changes).length === 0 && given.length === 0) {
      res.status(400).json({ error: 'Invalid request body: set names no property' });
      return;
    }
    // The points are of the parent view: a pick is resolved there. Only a pick needs the render.
    let extra: Record<string, unknown> = {};
    let references: Parameters<typeof annotations.write>[3] = [];
    if (given.every(({ input }) => input === null || Array.isArray(input))) {
      given.forEach(({ input, put }) => put(input === null ? null : { at: input as [number, number] }));
    } else {
      const parentId = found?.row.section?.parent ?? found?.row.detail?.parent ?? found?.row.properties?.parent;
      const parent = parentId ? found!.rows.find((row) => row.id === parentId) : undefined;
      if (!parent) {
        res.status(422).json({ success: false, reason: 'a pick is resolved in the view the section or the detail is made of, in the drawing on screen — wait for the render and try again' });
        return;
      }
      const resolved = ViewPointInputs.resolve(res, fluidCadServer, parent, given.map(({ input }) => input));
      if (!resolved) {
        return;
      }
      given.forEach(({ put }, index) => put(resolved.points[index]));
      references = resolved.references;
      extra = ViewPointInputs.answered(resolved, annotations.stated);
    }
    if (given.length === 0) {
      await send(res, location.filePath, { op: 'view-properties', line: location.line, set: changes as ViewPropertyChanges });
      return;
    }
    await annotations.write(res, location.filePath, { op: 'view-properties', line: location.line, set: changes as ViewPropertyChanges }, references, extra);
  });

  // Insert a view of a part under a sheet. `model.file` is the part's
  // module, absolute, as the part catalog lists it; the import is added when
  // the drawing does not have it, by the specifier that reaches the module
  // from the drawing file — a library package's part pins its package first.
  router.post('/drawing/insert-view', async (req, res) => {
    const sheet = DrawingEdits.location(req.body?.sheet);
    const after = req.body?.after === undefined ? undefined : DrawingEdits.location(req.body.after);
    const { model, orientation, at, scale, configuration, name } = req.body ?? {};
    if (!sheet || after === null
      || !model || typeof model.file !== 'string' || model.file === '' || typeof model.exportName !== 'string'
      || (model.kind !== undefined && typeof model.kind !== 'string')
      || (orientation !== undefined && !DrawingEdit.isOrientation(orientation))
      || (at !== undefined && !DrawingEdit.isPoint(at))
      || (scale !== undefined && !DrawingEdit.isScale(scale))
      || (configuration !== undefined && typeof configuration !== 'string')
      || (name !== undefined && typeof name !== 'string')) {
      res.status(400).json({ error: 'Invalid request body: { sheet: { filePath, line }, after?: { filePath, line }, model: { file, exportName, kind? }, orientation?, at?: [x, y], scale?: [paper, model], configuration?, name? }' });
      return;
    }
    if (refused(res, sheet.filePath)) {
      return;
    }
    if (after && normalizePath(after.filePath) !== normalizePath(sheet.filePath)) {
      res.status(422).json({ success: false, reason: 'the row to insert after is not in the sheet\'s file' });
      return;
    }
    const partFile = normalizePath(model.file);
    if (model.kind === 'assembly' || detectKind(partFile) === 'assembly') {
      res.status(422).json({ success: false, reason: 'An assembly cannot be drawn yet — a view takes a part.' });
      return;
    }
    if (detectKind(partFile) === 'drawing' && partFile !== normalizePath(sheet.filePath)) {
      res.status(422).json({ success: false, reason: 'A view takes a part — a drawing file exports none.' });
      return;
    }
    if (model.kind !== undefined && model.kind !== 'value' && model.kind !== 'factory') {
      res.status(400).json({ error: "Invalid request body: model.kind is 'value' or 'factory'" });
      return;
    }
    let importFrom: string | null = null;
    if (partFile !== normalizePath(sheet.filePath)) {
      const specifiers = projectPath ? new ModuleSpecifiers(projectPath) : ModuleSpecifiers.LOCAL;
      importFrom = specifiers.specifierFor(sheet.filePath, partFile, model.exportName);
      if (importFrom === null) {
        res.status(422).json({ success: false, reason: specifiers.unreachableReason(partFile, model.exportName) ?? `${model.exportName} can't be imported here.` });
        return;
      }
    }
    const owner = projectPath ? PackageRoots.owner(partFile, projectPath) : null;
    await send(res, sheet.filePath, {
      op: 'insert-view',
      sheetLine: sheet.line,
      ...(after ? { afterLine: after.line } : {}),
      model: { importFrom, exportName: model.exportName, ...(model.kind ? { kind: model.kind } : {}) },
      ...(orientation !== undefined ? { orientation } : {}),
      ...(at !== undefined ? { at } : {}),
      ...(scale !== undefined ? { scale } : {}),
      ...(configuration !== undefined ? { configuration } : {}),
      ...(name !== undefined ? { name } : {}),
    }, owner && projectPath
      ? { beforeSend: PackageAdoption.step(() => PackageAdoption.adoptForUse(projectPath, owner.name, owner.version)) }
      : {});
  });

  // Insert a projected view after its parent, which is bound to a variable
  // when it was a bare statement. Lined up with the parent, `at` moves it
  // along the line between the two only (see move-view); `aligned: false`
  // writes it freed.
  router.post('/drawing/insert-projected-view', async (req, res) => {
    const parent = DrawingEdits.location(req.body?.parent);
    const { side, at, aligned, name } = req.body ?? {};
    if (!parent || !DrawingEdit.isSide(side)
      || (at !== undefined && !DrawingEdit.isPoint(at))
      || (aligned !== undefined && typeof aligned !== 'boolean')
      || (name !== undefined && typeof name !== 'string')) {
      res.status(400).json({ error: "Invalid request body: { parent: { filePath, line }, side: 'above' | 'below' | 'left' | 'right', at?: [x, y], aligned?: boolean, name? }" });
      return;
    }
    if (refused(res, parent.filePath)) {
      return;
    }
    const parentAt = viewRowAt(parent)?.row.properties?.at;
    const written = at !== undefined && aligned !== false ? alongParent(at, side, parentAt) : at;
    await send(res, parent.filePath, {
      op: 'insert-projected-view',
      parentLine: parent.line,
      side,
      ...(written !== undefined ? { at: written } : {}),
      ...(aligned === false ? { aligned: false } : {}),
      ...(name !== undefined ? { name } : {}),
    });
  });

  // Delete a view or a sheet with what hangs off it; `dryRun` lists it first.
  router.post('/drawing/delete', async (req, res) => {
    const location = DrawingEdits.location(req.body?.sourceLocation);
    if (!location || (req.body?.dryRun !== undefined && typeof req.body.dryRun !== 'boolean')) {
      res.status(400).json({ error: 'Invalid request body: { sourceLocation: { filePath, line }, dryRun?: boolean }' });
      return;
    }
    if (refused(res, location.filePath)) {
      return;
    }
    await DrawingRemoval.handle(res, fluidCadServer, dispatcher, location, req.body.dryRun === true);
  });

  // Add a sheet at the end of the drawing; the file on screen when `filePath` is left out.
  router.post('/drawing/add-sheet', async (req, res) => {
    const { filePath, size, standard, orientation, name } = req.body ?? {};
    if ((filePath !== undefined && typeof filePath !== 'string')
      || !DrawingEdit.isSheetSize(size)
      || (standard !== undefined && standard !== 'iso' && standard !== 'asme')
      || (orientation !== undefined && orientation !== 'landscape' && orientation !== 'portrait')
      || (name !== undefined && typeof name !== 'string')) {
      res.status(400).json({ error: "Invalid request body: { filePath?, size: 'A0'…'A4' | 'A'…'E' | { width, height }, standard?: 'iso' | 'asme', orientation?: 'landscape' | 'portrait', name? }" });
      return;
    }
    const target = filePath ?? fluidCadServer.getCurrentFileName();
    if (!target) {
      res.status(422).json({ success: false, reason: 'No rendered scene' });
      return;
    }
    if (refused(res, target)) {
      return;
    }
    await send(res, target, {
      op: 'add-sheet',
      size,
      ...(standard !== undefined ? { standard } : {}),
      ...(orientation !== undefined ? { orientation } : {}),
      ...(name !== undefined ? { name } : {}),
    });
  });

  // Resize a sheet, change its standard or turn it: the statement's arguments rewritten.
  router.post('/drawing/set-sheet', async (req, res) => {
    const location = DrawingEdits.location(req.body?.sourceLocation);
    const { size, standard, orientation } = req.body ?? {};
    if (!location
      || (size === undefined && standard === undefined && orientation === undefined)
      || (size !== undefined && !DrawingEdit.isSheetSize(size))
      || (standard !== undefined && standard !== 'iso' && standard !== 'asme')
      || (orientation !== undefined && orientation !== 'landscape' && orientation !== 'portrait')) {
      res.status(400).json({ error: "Invalid request body: { sourceLocation: { filePath, line }, size?, standard?: 'iso' | 'asme', orientation?: 'landscape' | 'portrait' } with one of them at least" });
      return;
    }
    if (refused(res, location.filePath)) {
      return;
    }
    await send(res, location.filePath, {
      op: 'set-sheet',
      line: location.line,
      ...(size !== undefined ? { size } : {}),
      ...(standard !== undefined ? { standard } : {}),
      ...(orientation !== undefined ? { orientation } : {}),
    });
  });

  // "Create drawing of…": a new `<part>.drawing.js` beside the part's file
  // (numbered when the name is taken), importing the part, with one sheet and
  // the views asked for, laid out by `SheetLayout`. Answers the file as
  // `files/create` does, with the scale the views were written at.
  router.post('/drawing/create', async (req, res) => {
    const { part, exportName, size, standard, orientation, views, scale, bounds, unit } = req.body ?? {};
    const sheetSize: SheetSizeValue = size ?? 'A3';
    const viewSet: NewDrawingViews = views ?? 'three-view';
    const wantedScale: [number, number] | 'auto' = scale ?? 'auto';
    if (typeof part !== 'string' || part === ''
      || (exportName !== undefined && (typeof exportName !== 'string' || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(exportName)))
      || !DrawingEdit.isSheetSize(sheetSize)
      || (standard !== undefined && standard !== 'iso' && standard !== 'asme')
      || (orientation !== undefined && orientation !== 'landscape' && orientation !== 'portrait')
      || !NewDrawing.VIEWS.includes(viewSet)
      || (wantedScale !== 'auto' && !DrawingEdit.isScale(wantedScale))
      || (bounds !== undefined && !isBox(bounds))
      || (unit !== undefined && !LENGTH_UNITS.includes(unit))) {
      res.status(400).json({ error: "Invalid request body: { part: file, exportName?, size?: 'A3', standard?: 'iso' | 'asme', orientation?: 'landscape' | 'portrait', views?: 'none' | 'front' | 'three-view' | 'three-view+iso', scale?: 'auto' | [paper, model], bounds?: { min: [x, y, z], max: [x, y, z] }, unit? }" });
      return;
    }
    if (typeof sheetSize !== 'string' && orientation !== undefined) {
      res.status(400).json({ error: 'Invalid request body: a size given as { width, height } is already lying or standing — leave orientation out.' });
      return;
    }
    try {
      const partFile = resolveProjectFile(projectPath, part);
      const kind = detectKind(partFile.absPath);
      if (kind !== 'part') {
        res.status(422).json({
          success: false,
          reason: kind === 'assembly' ? 'An assembly cannot be drawn yet — a drawing is made of a part.' : `${partFile.relPath} is not a part file.`,
        });
        return;
      }
      const code = fluidCadServer.getLiveBuffer(partFile.absPath)
        ?? await platform.files.readTextLater(partFile.absPath).catch((): null => null);
      if (code === null) {
        res.status(404).json({ success: false, reason: `${partFile.relPath} could not be read.` });
        return;
      }
      const declared = await DeclaredParts.of(code);
      const chosen = exportName !== undefined
        ? declared.find((candidate) => candidate.exportName === exportName) ?? { exportName, name: null as string | null }
        : declared[0];
      if (!chosen) {
        res.status(422).json({ success: false, reason: `${partFile.relPath} exports no part — a drawing draws an exported part('Name', …).` });
        return;
      }
      if (exportName !== undefined && !(await DeclaredParts.exports(code, exportName))) {
        const names = declared.map((candidate) => candidate.exportName);
        res.status(422).json({
          success: false,
          reason: `${partFile.relPath} exports no ${exportName}${names.length > 0 ? ` — its parts are ${names.join(', ')}` : ''}.`,
        });
        return;
      }

      // The part's box: the one given, the scene's when the part is on
      // screen and is all its file builds, else an off-screen build of the
      // export — the scene of a file with several parts is the box of them all.
      const sheetStandard = standard ?? DrawingEdit.defaultStandard(sheetSize);
      let box: LayoutBox | null = bounds ?? null;
      let boxUnit: LengthUnit = unit ?? 'mm';
      if (box === null && viewSet !== 'none') {
        if (declared.length <= 1 && normalizePath(fluidCadServer.getCurrentFileName()) === partFile.absPath) {
          box = fluidCadServer.getRenderedBounds();
          boxUnit = fluidCadServer.getSceneUnit();
        }
        if (box === null) {
          const built = await fluidCadServer.scratchBuild({ file: partFile.absPath, exportName: chosen.exportName, reuse: true }).catch((): null => null);
          if (built && built.state !== 'compile-error' && built.bounds) {
            box = built.bounds;
            boxUnit = built.unit;
          }
        }
      }
      const layout = SheetLayout.of({
        box,
        unit: boxUnit,
        size: SheetLayout.paper(sheetSize, orientation ?? 'landscape'),
        standard: sheetStandard,
        views: viewSet,
        scale: wantedScale === 'auto' ? 'auto' : { paper: wantedScale[0], model: wantedScale[1] },
      });
      const placed = (role: string): [number, number] | undefined => {
        const view = layout.views.find((candidate) => candidate.role === role);
        return view ? [view.at.x, view.at.y] : undefined;
      };

      // Beside the part; in the project's root for a part of an installed package, whose folder is not the project's to write.
      const owner = PackageRoots.owner(partFile.absPath, projectPath);
      const folder = owner ? projectPath : path.dirname(partFile.absPath);
      const base = path.basename(partFile.absPath).replace(/\.(part|fluid)\.js$/, '');
      platform.files.makeDirectory(folder);
      for (let n = 1; n <= MAX_NUMBERED_NAMES; n++) {
        const file = resolveProjectFile(projectPath, path.join(folder, `${base}${n === 1 ? '' : `-${n}`}.drawing.js`));
        const specifiers = new ModuleSpecifiers(projectPath);
        const importFrom = specifiers.specifierFor(file.absPath, partFile.absPath, chosen.exportName);
        if (importFrom === null) {
          res.status(422).json({ success: false, reason: specifiers.unreachableReason(partFile.absPath, chosen.exportName) ?? `${chosen.exportName} can't be imported here.` });
          return;
        }
        const content = await NewDrawing.render({
          filePath: file.absPath,
          part: { importFrom, exportName: chosen.exportName, name: chosen.name },
          size: sheetSize,
          standard: sheetStandard,
          ...(orientation !== undefined ? { orientation } : {}),
          views: viewSet,
          scale: [layout.scale.paper, layout.scale.model],
          at: { front: placed('front'), iso: placed('iso') },
          topSide: SheetLayout.topSide(sheetStandard),
        });
        try {
          // Made only if nothing is there: no file is ever replaced, even one made meanwhile.
          platform.files.write(file.absPath, content, { exclusive: true });
        } catch (err) {
          if ((err as { code?: string }).code !== 'EEXIST') {
            throw err;
          }
          continue;
        }
        deps.onWrite?.(file.absPath, content);
        res.json({
          success: true,
          path: file.relPath,
          absPath: file.absPath,
          kind: 'drawing',
          part: { file: partFile.absPath, exportName: chosen.exportName },
          scale: [layout.scale.paper, layout.scale.model],
          fits: layout.fits,
          placed: layout.views.length > 0,
        });
        return;
      }
      res.status(409).json({ success: false, reason: `${base}.drawing.js and its numbered names up to ${MAX_NUMBERED_NAMES} already exist.` });
    } catch (err) {
      if (err instanceof ProjectPathError) {
        res.status(403).json({ success: false, reason: err.message });
        return;
      }
      res.status(500).json({ success: false, reason: (err as Error)?.message ?? String(err) });
    }
  });

  return router;
}

function isBox(value: unknown): value is LayoutBox {
  const vector = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
  const { min, max } = (value ?? {}) as { min?: unknown; max?: unknown };
  return vector(min) && vector(max);
}
