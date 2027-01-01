// What the mouse writes into a `*.drawing.js` file: a view moved, freed
// from its parent or lined up again, its properties, a view, a projected
// view, a section, a detail or an auxiliary view inserted, a section's
// cutting line or a detail's circle moved, a section's kind, a view's crop
// and its breaks set, a view, a sheet or an annotation deleted with what
// hangs off it, a sheet added or changed. Each is a pure transform of the file's text, addressed
// by the 1-based source line a row of the render names, and rides the
// shared edit dispatcher as `ApplyFeatureEditSpec.drawingEdit` — one edit
// of the buffer, one undo step.

import {
  applySpliceEdits,
  enclosingStatementOf,
  ensureSymbolImport,
  findEditableCallAt,
  getArgumentsNode,
  getJavaScriptParser,
  importLocalName,
  indentOf,
  namedImportBindings,
  removeSymbolImport,
  splitLines,
  stringLiteralValue,
  walkTree,
  type SpliceEdit,
  type TSNode,
  type TSTree,
} from '../code-editor/index.ts';
import { chainBaseCall, chainRootCallee } from '../code-editor/index.ts';
import { countIdentifierUses } from '../code-editor/imports.ts';
import { isReferenceUse } from '../lint-fluid-js.ts';
import { StatementAnalysis } from '../statement-analysis.ts';
import { FeatureNames } from '../feature-names.ts';
import { collectIdentifiers } from '../sketch-names.ts';
import { resolveStatement } from '../apply-feature-edit/producers/bindings.ts';
import { literalValueOf, renderString } from '../part-catalog/insert-edit.ts';
import { ChainEdits } from './chain.ts';
import { AnnotationEdit, FILTERS_MODULE, type AnnotationEditSpec } from './annotation-edit.ts';

/** The module a drawing file's statements are imported from. */
export const DRAWING_MODULE = 'fluidcad/drawing';

export type ViewSideValue = 'above' | 'below' | 'left' | 'right';
export type ViewTangentEdgesValue = 'solid' | 'phantom' | 'hidden';
/** A view's orientation as `view()` takes it: a name (`'front'`, `'iso'`, `'xz'`) or a line of sight with its upright. */
export type ViewOrientationValue = string | { direction: [number, number, number]; up?: [number, number, number] };
/** A sheet's paper as `sheet()` takes it: a named format, or its width and height in millimetres. */
export type SheetSizeValue = string | { width: number; height: number };
export type SheetStandardValue = 'iso' | 'asme';
export type SheetOrientationValue = 'landscape' | 'portrait';
/** What a `sectionView()` says of a cutting line through one point. */
export type SectionDirectionValue = 'vertical' | 'horizontal';
/**
 * A point of a view as a section's `.through()` and a detail's `.circle()`
 * are written with: two numbers in the parent's plane (model lengths from
 * where the model's origin is seen), or a reference — the text that follows
 * the parent view's variable, `feature('Bore').internalFaces()`.
 */
export type ViewPointValue = { at: [number, number] } | { reference: string };
/** A section's hatch as `.hatch()` takes it: either key left out is the sheet's own. */
export type HatchValue = { angle?: number; spacing?: number };
/** The kinds of cut a `sectionView()` makes, as its row names them; `'offset'` is written `.stepped()`. */
export type SectionKindValue = 'full' | 'half' | 'offset' | 'unfolded';
/** What a view is cropped to, as `.crop()` takes it, in the view's plane; `boundary` its second argument. */
export type CropValue = ({ center: [number, number]; radius: number } | { from: [number, number]; to: [number, number] }) & { boundary?: boolean };
/** One break of a view as `.break()` takes it: `gap` left out is the sheet's own, `direction` left out is `'horizontal'`. */
export type BreakValue = { from: number; to: number; direction?: 'horizontal' | 'vertical'; gap?: number };

/**
 * A properties panel's changes of one view. A key left out is left as
 * written; `null` takes the call off the chain; a value is written — unless
 * it is what the view has without the call (the default of a `view()`, what
 * a `projectedView()` takes from its parent), when the call goes instead.
 */
export type ViewPropertyChanges = {
  /** `[paper, model]`. */
  scale?: [number, number] | null;
  hiddenLines?: boolean | null;
  tangentEdges?: ViewTangentEdgesValue | null;
  /** Whether the view draws the centerlines and center marks of its model's cylinders by itself. */
  centerlines?: boolean | null;
  /** Degrees counter-clockwise; a `view()` only. */
  rotate?: number | null;
  /** A row of the part's `configurations()`; `'Default'` is none. A `view()` only. */
  configuration?: string | null;
  /** The second argument of `view()`. */
  orientation?: ViewOrientationValue;
  /** The second argument of `projectedView()`. A lined up view goes to its new side: its `.at()` is taken off. */
  side?: ViewSideValue;
  /** A `sectionView()` and an `auxiliaryView()` only: `.flip()`; `false` or null takes the call off. */
  flip?: boolean | null;
  /** The letter of a `sectionView()` or a `detailView()`: `.label('A')`; null hands the letter back to the drawing. */
  label?: string | null;
  /** A `sectionView()` through one point only: `.vertical()` or `.horizontal()`; null takes both off. */
  direction?: SectionDirectionValue | null;
  /** A `sectionView()` only: `false` writes `.hatch(false)`, an object `.hatch({ angle, spacing })`, `true` or null takes the call off (the sheet's own hatch). */
  hatch?: boolean | HatchValue | null;
  /**
   * A `sectionView()` only: the points of `.through()`, in turn. `null`
   * leaves a point as it is written. Two points or more say which way the
   * line runs, so `.vertical()` and `.horizontal()` go.
   */
  through?: (ViewPointValue | null)[];
  /** A `detailView()` only: the first argument of `.circle()`. */
  center?: ViewPointValue;
  /** A `detailView()` only: the second argument of `.circle()`, a model length. */
  radius?: number;
  /**
   * A `sectionView()` only: what kind of cut it is. `'half'` writes
   * `.half()`, `'offset'` `.stepped()`, `'unfolded'` `.unfolded()`, `'full'`
   * none of them — each refused for a line with a number of points the kind
   * does not take (a full and a half section one or two, an offset one two
   * or more, an unfolded one three or more).
   */
  kind?: SectionKindValue;
  /** A half section only: the half of the line that cuts — `.half()` or `.half('start')`. */
  half?: 'end' | 'start';
  /**
   * A `sectionView()` only: cut where the part's `section(name)` cuts —
   * `.section('Name')`, with the line's own points and kind taken off; null
   * takes the call off, and needs `through` beside it for the line to be.
   */
  section?: string | null;
  /** A `sectionView()` only: one more point of `.through()`, at `index` among them (the end when left out). A third point makes a full section an offset one. */
  addThrough?: { index?: number; point: ViewPointValue };
  /** A `sectionView()` only: the point of `.through()` at this place goes. A kind the points left are too few for goes with it. */
  removeThrough?: number;
  /** Any view: `.crop(shape, { boundary })`; null takes the call off. `boundary` left out keeps what the statement says of it. */
  crop?: CropValue | null;
  /** A cropped view only: whether the boundary is drawn, the shape left as written. */
  cropBoundary?: boolean;
  /** Any view: one more `.break()`. */
  addBreak?: BreakValue;
  /** Any view: the `.break()` at `index`, in the order written, said anew. */
  setBreak?: { index: number; value: BreakValue };
  /** Any view: the `.break()` at this place, in the order written, goes. */
  removeBreak?: number;
  /** A `detailView()` only: the two corners of `.rectangle()`; null leaves one as written. A detail that had a circle has a rectangle instead. */
  rectangle?: [ViewPointValue | null, ViewPointValue | null];
};

/** The part a new view draws, as the file imports it. */
export type DrawingModelRef = {
  /** The specifier that reaches the part's module from the drawing file; null when the file binds `exportName` itself. */
  importFrom: string | null;
  exportName: string;
  /** `'factory'` writes `view(name(), …)` for an exported function that returns a part. */
  kind?: 'value' | 'factory';
};

export type DrawingEditSpec =
  /** `.at(x, y)` on a view of any kind: a `view()`, a `projectedView()`, a `sectionView()`, a `detailView()`. */
  | { op: 'move-view'; line: number; at: [number, number] }
  /**
   * `.aligned(false)` on a projected view or a section view, with the `.at()` that keeps it
   * where it is; or the alignment restored (`aligned: true`: the call goes),
   * the view's `.at()` rewritten when it has one and `at` is given.
   */
  | { op: 'align-view'; line: number; aligned: boolean; at?: [number, number] }
  | { op: 'view-properties'; line: number; set: ViewPropertyChanges }
  /** A `view()` statement under the sheet at `sheetLine`: after the statement at `afterLine`, else at the sheet's end. */
  | {
    op: 'insert-view';
    sheetLine: number;
    afterLine?: number;
    model: DrawingModelRef;
    orientation?: ViewOrientationValue;
    at?: [number, number];
    scale?: [number, number];
    configuration?: string;
    name?: string;
  }
  /** A `projectedView()` statement after its parent's and the views already projected from it, the parent bound to a variable when it was not. */
  | { op: 'insert-projected-view'; parentLine: number; side: ViewSideValue; at?: [number, number]; aligned?: boolean; name?: string }
  /**
   * A `sectionView()` statement bound to a variable, after its parent's
   * and all that is written about the parent, the parent bound to a
   * variable when it was not.
   */
  | {
    op: 'insert-section-view';
    parentLine: number;
    through: ViewPointValue[];
    direction?: SectionDirectionValue;
    /** `.stepped()`: the points are places an offset section passes through; `direction` is then the way its line runs. */
    stepped?: boolean;
    flip?: boolean;
    at?: [number, number];
    aligned?: boolean;
    label?: string;
    name?: string;
  }
  /**
   * An `auxiliaryView()` statement bound to a variable, written where a
   * section of the same parent would be: folded about `edge` — one
   * reference to something straight in the parent, or two points.
   */
  | {
    op: 'insert-auxiliary-view';
    parentLine: number;
    edge: ViewPointValue[];
    flip?: boolean;
    at?: [number, number];
    aligned?: boolean;
    name?: string;
  }
  /** A `detailView()` statement bound to a variable, written where a section of the same parent would be: of a circle (`center`, `radius`) or of a rectangle (`rectangle`, its two opposite corners). */
  | {
    op: 'insert-detail-view';
    parentLine: number;
    center?: ViewPointValue;
    radius?: number;
    rectangle?: [ViewPointValue, ViewPointValue];
    scale?: [number, number];
    at?: [number, number];
    label?: string;
    name?: string;
  }
  /**
   * A view with the views projected from it and the annotations that
   * measure it, a sheet with all it holds, or an annotation alone;
   * `expectedText` is the statement as the caller saw it.
   */
  | { op: 'delete'; line: number; expectedText?: string }
  | { op: 'add-sheet'; size: SheetSizeValue; standard?: SheetStandardValue; orientation?: SheetOrientationValue; name?: string }
  | { op: 'set-sheet'; line: number; size?: SheetSizeValue; standard?: SheetStandardValue; orientation?: SheetOrientationValue }
  /** What is written about a view: a dimension, a centerline, a center mark or a note inserted, its values set, a reference of it written again. */
  | AnnotationEditSpec;

export type DrawingEditResult = {
  newCode: string;
  error?: string;
  /**
   * The 1-based line, in `newCode`, of the statement the edit wrote or
   * changed — the `sourceLocation.line` its row has in the render that
   * follows. Absent for a delete.
   */
  line?: number;
};

/** One statement a delete takes along, for the confirm list. */
export type DrawingDeleteDependent = { name: string; line: number; kind: DrawingRowStatementKind | 'statement' };

/**
 * What a statement of a drawing is a row of. A view statement this file
 * does not know by name (`DrawingEdit.isViewCallee`) is a `'view'`.
 * `'annotation'` is any other statement `fluidcad/drawing` gives —
 * `dimension()` and the kinds that follow it — which draws on a sheet and
 * holds nothing.
 */
export type DrawingRowStatementKind = 'view' | 'projected-view' | 'section-view' | 'detail-view' | 'auxiliary-view' | 'sheet' | 'annotation';

export type DrawingDeleteAnalysis =
  | { ok: true; kind: DrawingRowStatementKind; expectedText: string; dependents: DrawingDeleteDependent[] }
  | { ok: false; reason: string };

/** A statement of a drawing file found by its line. */
export type Located = {
  /** The statement's outermost call: its whole chain. */
  call: TSNode;
  /** The call at the root of the chain: `view(…)`, `projectedView(…)`, `sectionView(…)`, `sheet(…)`. */
  root: TSNode;
  callee: string;
  /** The statement as a child of its block. */
  statement: TSNode;
};

/** A value a chain's own text does not settle: an argument that is no literal, a parent that is no variable of the file. */
const UNKNOWN = Symbol('unknown');

/**
 * The statements of a drawing file that hold others, as `fluidcad/drawing`
 * exports them. Every other statement of that module is an annotation
 * ({@link DrawingRowStatementKind}).
 */
const DRAWING_STATEMENTS: readonly string[] = ['drawing', 'sheet', 'view', 'projectedView', 'sectionView', 'detailView', 'auxiliaryView'];

/** The statements that place a view on a sheet. */
const VIEW_STATEMENTS: readonly string[] = ['view', 'projectedView', 'sectionView', 'detailView', 'auxiliaryView'];
/** The rows those statements are. */
const VIEW_ROW_KINDS: Readonly<Record<string, DrawingRowStatementKind>> = {
  view: 'view', projectedView: 'projected-view', sectionView: 'section-view', detailView: 'detail-view', auxiliaryView: 'auxiliary-view',
};
/** What a view of each kind is listed as, and the variable it is bound to, when its statement names neither. */
const VIEW_WORDS: Readonly<Record<string, { display: string; variable: string }>> = {
  view: { display: 'View', variable: 'view' },
  projectedView: { display: 'Projected view', variable: 'view' },
  sectionView: { display: 'Section view', variable: 'section' },
  detailView: { display: 'Detail view', variable: 'detail' },
  auxiliaryView: { display: 'Auxiliary view', variable: 'auxiliary' },
};
/** How many times its parent's scale a `detailView()` is drawn at without a `.scale()` of its own. */
const DETAIL_ENLARGEMENT = 2;
const DIRECTIONS: readonly string[] = ['vertical', 'horizontal'];
const SECTION_KINDS: readonly string[] = ['full', 'half', 'offset', 'unfolded'];
/** The calls that say what a section's own line is: all go when it cuts where the part's `section()` does. */
const OWN_LINE: readonly string[] = ['through', 'vertical', 'horizontal', 'stepped', 'unfolded', 'half'];

const SIDES: readonly string[] = ['above', 'below', 'left', 'right'];
const TANGENT_EDGES: readonly string[] = ['solid', 'phantom', 'hidden'];
const ISO_FORMATS: readonly string[] = ['A0', 'A1', 'A2', 'A3', 'A4'];
const AMERICAN_FORMATS: readonly string[] = ['A', 'B', 'C', 'D', 'E'];

/** What a `view()` has for each chained option it does not set. */
const VIEW_DEFAULTS = { scale: [1, 1], hiddenLines: true, tangentEdges: 'solid', centerlines: true } as const;

type Inherited = keyof typeof VIEW_DEFAULTS;

/** How many decimals a model length — a point of a cutting line, a detail's radius — is written with. */
const MODEL_DECIMALS = 4;

export class DrawingEdit extends StatementAnalysis {
  /** Whether `value` is two finite numbers: a place on the paper. */
  static isPoint(value: unknown): value is [number, number] {
    return Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === 'number' && Number.isFinite(n));
  }

  /** Whether `value` is a scale: two positive finite numbers. */
  static isScale(value: unknown): value is [number, number] {
    return DrawingEdit.isPoint(value) && value[0] > 0 && value[1] > 0;
  }

  static isSide(value: unknown): value is ViewSideValue {
    return typeof value === 'string' && SIDES.includes(value);
  }

  static isOrientation(value: unknown): value is ViewOrientationValue {
    if (typeof value === 'string') {
      return value.trim() !== '';
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }
    const { direction, up } = value as { direction?: unknown; up?: unknown };
    const vector = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
    return vector(direction) && (up === undefined || vector(up));
  }

  static isSheetSize(value: unknown): value is SheetSizeValue {
    if (typeof value === 'string') {
      return ISO_FORMATS.includes(value) || AMERICAN_FORMATS.includes(value);
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }
    const { width, height } = value as { width?: unknown; height?: unknown };
    return typeof width === 'number' && typeof height === 'number' && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
  }

  /** A paper coordinate as a source literal: tenths of a millimetre, no trailing zeros, no `-0`. */
  static coordinate(value: number): string {
    return DrawingEdit.number(value, 1);
  }

  static number(value: number, decimals: number): string {
    const scale = 10 ** decimals;
    const rounded = Math.round(value * scale) / scale;
    return String(Object.is(rounded, -0) ? 0 : rounded);
  }

  static point(at: [number, number]): string {
    return `${DrawingEdit.coordinate(at[0])}, ${DrawingEdit.coordinate(at[1])}`;
  }

  private static scaleArgs(scale: [number, number]): string {
    return `${DrawingEdit.number(scale[0], 4)}, ${DrawingEdit.number(scale[1], 4)}`;
  }

  private static orientationText(orientation: ViewOrientationValue): string {
    if (typeof orientation === 'string') {
      return renderString(orientation);
    }
    const vector = (v: number[]) => `[${v.map((n) => DrawingEdit.number(n, 6)).join(', ')}]`;
    return orientation.up
      ? `{ direction: ${vector(orientation.direction)}, up: ${vector(orientation.up)} }`
      : `{ direction: ${vector(orientation.direction)} }`;
  }

  private static sizeText(size: SheetSizeValue): string {
    return typeof size === 'string'
      ? renderString(size)
      : `{ width: ${DrawingEdit.number(size.width, 2)}, height: ${DrawingEdit.number(size.height, 2)} }`;
  }

  /** The standard a sheet of `size` has when its statement names none: the American one for `'A'` to `'E'`. */
  static defaultStandard(size: SheetSizeValue): SheetStandardValue {
    return typeof size === 'string' && AMERICAN_FORMATS.includes(size) ? 'asme' : 'iso';
  }

  static async apply(code: string, spec: DrawingEditSpec): Promise<DrawingEditResult> {
    const parser = await getJavaScriptParser();
    const tree = parser.parse(code);
    const renamed = DrawingEdit.renamedStatement(tree);
    if (renamed) {
      return { newCode: code, error: renamed };
    }
    const lines = splitLines(code);
    switch (spec.op) {
      case 'move-view':
        return DrawingEdit.moveView(code, tree, lines, spec);
      case 'align-view':
        return DrawingEdit.alignView(code, tree, lines, spec);
      case 'view-properties':
        return DrawingEdit.viewProperties(code, tree, lines, spec);
      case 'insert-view':
        return DrawingEdit.insertView(code, tree, lines, spec);
      case 'insert-projected-view':
        return DrawingEdit.insertProjectedView(code, tree, lines, spec);
      case 'insert-section-view':
      case 'insert-detail-view':
      case 'insert-auxiliary-view':
        return DrawingEdit.insertDerivedView(code, tree, lines, spec);
      case 'delete':
        return DrawingEdit.remove(code, tree, lines, spec);
      case 'add-sheet':
        return DrawingEdit.addSheet(code, tree, lines, spec);
      case 'set-sheet':
        return DrawingEdit.setSheet(code, tree, lines, spec);
      case 'insert-annotation':
      case 'annotation-properties':
      case 'reattach-annotation':
        return AnnotationEdit.apply(code, tree, lines, spec);
      default:
        return { newCode: code, error: `unknown drawing edit ${JSON.stringify((spec as { op?: unknown }).op)}` };
    }
  }

  // ---------------------------------------------------------------------------
  // Finding statements
  // ---------------------------------------------------------------------------

  /**
   * Why no edit is made of a file that imports a drawing statement under
   * another name (`import { view as v } from 'fluidcad/drawing'`): the
   * statements are found by the names `fluidcad/drawing` gives them, as
   * every other edit finds its own, so `v(…)` would be read as no view at
   * all. Null for a file that imports them as they are.
   */
  private static renamedStatement(tree: TSTree): string | null {
    for (const [local, binding] of namedImportBindings(tree)) {
      if (binding.source === DRAWING_MODULE && DRAWING_STATEMENTS.includes(binding.imported) && local !== binding.imported) {
        return `this file imports ${binding.imported} as ${local} — the sheet edits a drawing whose statements keep their own names: import ${binding.imported} without "as", or make the change in the code`;
      }
    }
    return null;
  }

  static locate(tree: TSTree, lines: string[], line: number): Located | null {
    if (!Number.isInteger(line) || line < 1) {
      return null;
    }
    const call = findEditableCallAt(tree, lines, line);
    const callee = call ? chainRootCallee(call) : null;
    const statement = call ? enclosingStatementOf(call) : null;
    if (!call || !callee || !statement) {
      return null;
    }
    return { call, root: chainBaseCall(call), callee, statement };
  }

  /**
   * Whether a statement whose first call is `callee(…)` places a view: one
   * of the statements this file knows, or any other `fluidcad/drawing`
   * gives whose name says so (`auxiliaryView`) — a kind of view added
   * after this was written is still moved, named and deleted as a view.
   */
  static isViewCallee(tree: TSTree, callee: string | null): boolean {
    if (callee === null) {
      return false;
    }
    if (VIEW_STATEMENTS.includes(callee)) {
      return true;
    }
    const binding = namedImportBindings(tree).get(callee);
    return binding?.source === DRAWING_MODULE && /View$/.test(binding.imported);
  }

  /** The view statement at `line` — a view of any kind — or the reason there is none. */
  static locateView(tree: TSTree, lines: string[], line: number): Located | { error: string } {
    const located = DrawingEdit.locate(tree, lines, line);
    if (!located || !DrawingEdit.isViewCallee(tree, located.callee)) {
      return { error: `line ${line} is not a view() or projectedView() statement, nor a section, a detail or an auxiliary view — the code changed since the drawing was rendered` };
    }
    return located;
  }

  static locateSheet(tree: TSTree, lines: string[], line: number): Located | { error: string } {
    const located = DrawingEdit.locate(tree, lines, line);
    if (!located || located.callee !== 'sheet') {
      return { error: `line ${line} is not a sheet() statement — the code changed since the drawing was rendered` };
    }
    return located;
  }

  static argsOf(call: TSNode): TSNode[] {
    return (getArgumentsNode(call)?.namedChildren ?? []).filter((arg) => arg.type !== 'comment');
  }

  /** The statements of `sheet`'s block that belong to it: those after it, up to the next `sheet()`. */
  static sheetStatements(sheet: Located): TSNode[] {
    const siblings = (sheet.statement.parent?.namedChildren ?? []).filter((node) => node.type !== 'comment');
    const from = siblings.findIndex((node) => node.startIndex === sheet.statement.startIndex);
    const own: TSNode[] = [];
    for (const sibling of siblings.slice(from + 1)) {
      if (DrawingEdit.statementCallee(sibling) === 'sheet') {
        break;
      }
      own.push(sibling);
    }
    return own;
  }

  /** The root callee of the first call a statement evaluates: `view`, `projectedView`, `sheet`, or anything else. */
  static statementCallee(statement: TSNode): string | null {
    for (const call of DrawingEdit.evaluatedCalls(statement)) {
      const callee = chainRootCallee(call);
      if (callee !== null) {
        return callee;
      }
    }
    return null;
  }

  /** The block of the file's `drawing('Name', () => { … })`, or null. */
  private static drawingBody(tree: TSTree): TSNode | null {
    for (const node of walkTree(tree.rootNode)) {
      if (node.type !== 'call_expression') {
        continue;
      }
      const fn = node.childForFieldName('function');
      if (fn?.type !== 'identifier' || fn.text !== 'drawing') {
        continue;
      }
      const callback = DrawingEdit.argsOf(node).find((arg) => arg.type === 'arrow_function' || arg.type === 'function_expression' || arg.type === 'function');
      const body = callback?.childForFieldName('body');
      if (body?.type === 'statement_block') {
        return body;
      }
    }
    return null;
  }

  /** The offset of the end of the line `node` ends on: past a comment that follows it there. */
  static lineEnd(code: string, node: TSNode): number {
    const lineBreak = code.indexOf('\n', node.endIndex);
    const end = lineBreak < 0 ? code.length : lineBreak;
    return end > 0 && code[end - 1] === '\r' ? end - 1 : end;
  }

  static lineBreakOf(code: string): string {
    return code.includes('\r\n') ? '\r\n' : '\n';
  }

  /**
   * `<displayType> <n>`, the next number free for its kind: one past the
   * highest a `.name('<displayType> n')` of the file has, and past how many
   * such statements have no name of their own — those are listed as
   * `<displayType> 1`, `2`, … in the order they are written. A statement
   * named otherwise (`'Front'`) takes no number.
   */
  private static nameFor(tree: TSTree, displayType: string, callee: string): string {
    const allocated = FeatureNames.allocate(tree, displayType);
    let unnamed = 0;
    for (const node of walkTree(tree.rootNode)) {
      if (node.type === 'call_expression') {
        const fn = node.childForFieldName('function');
        if (fn?.type === 'identifier' && fn.text === callee && !DrawingEdit.chainCalls(node, 'name')) {
          unnamed++;
        }
      }
    }
    const highest = Number(allocated.slice(displayType.length + 1)) - 1;
    return `${displayType} ${Math.max(highest, unnamed) + 1}`;
  }

  /** Whether the chain on `call` (`view(…).at(…).name(…)`) calls `method`. */
  static chainCalls(call: TSNode, method: string): boolean {
    for (let node = call; ;) {
      const member = node.parent;
      const outer = member?.parent;
      if (member?.type !== 'member_expression' || member.childForFieldName('object')?.startIndex !== node.startIndex
        || outer?.type !== 'call_expression' || outer.childForFieldName('function')?.startIndex !== member.startIndex) {
        return false;
      }
      if (member.childForFieldName('property')?.text === method) {
        return true;
      }
      node = outer;
    }
  }

  static nameChain(name: string): string {
    return `.name(${renderString(name.replace(/\s+/g, ' ').trim())})`;
  }

  // ---------------------------------------------------------------------------
  // Move, alignment, properties
  // ---------------------------------------------------------------------------

  private static moveView(code: string, tree: TSTree, lines: string[], spec: Extract<DrawingEditSpec, { op: 'move-view' }>): DrawingEditResult {
    if (!DrawingEdit.isPoint(spec.at)) {
      return { newCode: code, error: 'a view is placed by two finite numbers of millimetres' };
    }
    const view = DrawingEdit.locateView(tree, lines, spec.line);
    if ('error' in view) {
      return { newCode: code, error: view.error };
    }
    const chain = new ChainEdits(code, view.call).set('at', DrawingEdit.point(spec.at));
    return { newCode: applySpliceEdits(code, chain.collected()), line: view.call.startPosition.row + 1 };
  }

  private static alignView(code: string, tree: TSTree, lines: string[], spec: Extract<DrawingEditSpec, { op: 'align-view' }>): DrawingEditResult {
    if (typeof spec.aligned !== 'boolean' || (spec.at !== undefined && !DrawingEdit.isPoint(spec.at))) {
      return { newCode: code, error: 'aligned is true or false, and a position two finite numbers' };
    }
    const view = DrawingEdit.locateView(tree, lines, spec.line);
    if ('error' in view) {
      return { newCode: code, error: view.error };
    }
    if (view.callee !== 'projectedView' && view.callee !== 'sectionView' && view.callee !== 'auxiliaryView') {
      return { newCode: code, error: `only a projected view, a section view and an auxiliary view are lined up with a parent — a ${view.callee}() is placed freely already` };
    }
    const chain = new ChainEdits(code, view.call);
    if (spec.aligned) {
      chain.remove('aligned');
      if (spec.at && chain.has('at')) {
        chain.set('at', DrawingEdit.point(spec.at));
      }
    } else {
      if (!spec.at && !chain.has('at')) {
        return { newCode: code, error: 'freeing a projected view needs where it is now, so that it stays there' };
      }
      chain.set('aligned', 'false');
      if (spec.at) {
        chain.set('at', DrawingEdit.point(spec.at));
      }
    }
    return { newCode: applySpliceEdits(code, chain.collected()), line: view.call.startPosition.row + 1 };
  }

  private static async viewProperties(code: string, tree: TSTree, lines: string[], spec: Extract<DrawingEditSpec, { op: 'view-properties' }>): Promise<DrawingEditResult> {
    const view = DrawingEdit.locateView(tree, lines, spec.line);
    if ('error' in view) {
      return { newCode: code, error: view.error };
    }
    const set = spec.set;
    if (!set || typeof set !== 'object' || Array.isArray(set)) {
      return { newCode: code, error: 'no property to set' };
    }
    const projected = view.callee === 'projectedView';
    // A view made of another: what it draws, and how it is turned, are its parent's.
    const derived = view.callee !== 'view';
    const section = view.callee === 'sectionView';
    const detail = view.callee === 'detailView';
    const auxiliary = view.callee === 'auxiliaryView';
    const kind = `a ${VIEW_WORDS[view.callee]?.display.toLowerCase() ?? 'view made of another'}`;
    const fail = (error: string): DrawingEditResult => ({ newCode: code, error });
    const chain = new ChainEdits(code, view.call);
    /** The references the edit writes, for the filters they call. */
    const references: string[] = [];
    /** What the edit writes over, for the filters only that called. */
    let replaced = '';

    /** Write `method` with `value`, or take it off when the view has that value without it. */
    const inherit = (method: Inherited, value: unknown, text: string) => {
      const without = DrawingEdit.inheritedValue(code, tree, view.root, view.callee, method, 0);
      if (without !== UNKNOWN && JSON.stringify(without) === JSON.stringify(value)) {
        chain.remove(method);
      } else {
        chain.set(method, text);
      }
    };

    if (set.scale !== undefined) {
      if (set.scale === null) {
        chain.remove('scale');
      } else if (!DrawingEdit.isScale(set.scale)) {
        return fail('a scale is two positive numbers — [1, 2] is 1:2');
      } else {
        inherit('scale', [...set.scale], DrawingEdit.scaleArgs(set.scale));
      }
    }
    if (set.hiddenLines !== undefined) {
      if (set.hiddenLines === null) {
        chain.remove('hiddenLines');
      } else if (typeof set.hiddenLines !== 'boolean') {
        return fail('hiddenLines is true or false');
      } else {
        inherit('hiddenLines', set.hiddenLines, String(set.hiddenLines));
      }
    }
    if (set.tangentEdges !== undefined) {
      if (set.tangentEdges === null) {
        chain.remove('tangentEdges');
      } else if (typeof set.tangentEdges !== 'string' || !TANGENT_EDGES.includes(set.tangentEdges)) {
        return fail("tangentEdges is 'solid', 'phantom' or 'hidden'");
      } else {
        inherit('tangentEdges', set.tangentEdges, renderString(set.tangentEdges));
      }
    }
    if (set.centerlines !== undefined) {
      if (set.centerlines === null) {
        chain.remove('centerlines');
      } else if (typeof set.centerlines !== 'boolean') {
        return fail('centerlines is true or false');
      } else {
        inherit('centerlines', set.centerlines, String(set.centerlines));
      }
    }
    if (set.rotate !== undefined) {
      if (set.rotate !== null && (typeof set.rotate !== 'number' || !Number.isFinite(set.rotate))) {
        return fail('rotate is a number of degrees');
      }
      if (derived && set.rotate !== null) {
        return fail(`${kind} cannot be turned — turn its parent`);
      }
      if (set.rotate === null || set.rotate % 360 === 0) {
        chain.remove('rotate');
      } else {
        chain.set('rotate', DrawingEdit.number(set.rotate, 3));
      }
    }
    if (set.configuration !== undefined) {
      if (set.configuration !== null && (typeof set.configuration !== 'string' || set.configuration.trim() === '')) {
        return fail('configuration is the name of a row of the part\'s configurations()');
      }
      if (derived && set.configuration !== null) {
        return fail(`${kind} draws what its parent draws — set the configuration on the parent`);
      }
      if (set.configuration === null || set.configuration === 'Default') {
        chain.remove('configuration');
      } else {
        chain.set('configuration', renderString(set.configuration));
      }
    }
    if (set.orientation !== undefined) {
      if (projected) {
        return fail('a projected view shows the side its place names — set its side, or the orientation of its parent');
      }
      if (derived) {
        return fail(`${kind} is seen as its parent is — set the orientation of its parent`);
      }
      if (!DrawingEdit.isOrientation(set.orientation)) {
        return fail("orientation is a view's name ('front', 'iso', 'xz') or { direction, up }");
      }
      const edit = DrawingEdit.secondArgument(view.root, DrawingEdit.orientationText(set.orientation));
      if (!edit) {
        return fail('the view() statement names no model');
      }
      chain.add(edit);
    }
    if (set.side !== undefined) {
      if (!projected) {
        return fail(`only a projected view has a side — ${view.callee}() has none`);
      }
      if (!DrawingEdit.isSide(set.side)) {
        return fail("side is 'above', 'below', 'left' or 'right'");
      }
      const edit = DrawingEdit.secondArgument(view.root, renderString(set.side));
      if (!edit) {
        return fail('the projectedView() statement names no parent');
      }
      chain.add(edit);
      // A view lined up with its parent sits where its side says: the place
      // it had on the old side goes, or it would stay there — a 'left' view
      // to the right of its parent, a 'below' one on top of it. A freed view
      // keeps its place.
      const [, written] = DrawingEdit.argsOf(view.root);
      const moved = !written || stringLiteralValue(written) !== set.side;
      const [aligned] = chain.links('aligned');
      const freed = aligned !== undefined && aligned.args.length > 0 && literalValueOf(aligned.args[0]) !== true;
      if (moved && !freed) {
        chain.remove('at');
      }
    }

    // --- a section's and a detail's own ---------------------------------------
    if (set.flip !== undefined) {
      if (!section && !auxiliary) {
        return fail(`only a section view is flipped — ${view.callee}() looks one way`);
      }
      if (set.flip !== null && typeof set.flip !== 'boolean') {
        return fail('flip is true or false');
      }
      const [written] = chain.links('flip');
      const was = written !== undefined && (written.args.length === 0 || literalValueOf(written.args[0]) !== false);
      if (set.flip === true) {
        chain.set('flip', '');
      } else {
        chain.remove('flip');
      }
      // A section lined up with its parent sits on the side its arrows say:
      // turned round it goes to the other side, and the place it had on this
      // one goes, or it would stay behind its own arrows. A freed one keeps its place.
      const [aligned] = chain.links('aligned');
      const freed = aligned !== undefined && aligned.args.length > 0 && literalValueOf(aligned.args[0]) !== true;
      if ((set.flip === true) !== was && !freed) {
        chain.remove('at');
      }
    }
    if (set.label !== undefined) {
      if (!section && !detail) {
        return fail(`only a section view and a detail view have a letter — ${view.callee}() has a name`);
      }
      if (set.label === null || set.label === '') {
        chain.remove('label');
      } else if (typeof set.label !== 'string' || set.label.trim() === '' || /[\r\n]/.test(set.label)) {
        return fail("a label is the view's letter, e.g. 'A'");
      } else {
        chain.set('label', renderString(set.label.trim()));
      }
    }
    if (set.hatch !== undefined) {
      if (!section) {
        return fail(`only a section view sets its hatch — ${detail ? 'a detail of a section is hatched as the section is' : `${view.callee}() cuts nothing`}`);
      }
      if (set.hatch === null || set.hatch === true) {
        chain.remove('hatch');
      } else if (set.hatch === false) {
        chain.set('hatch', 'false');
      } else {
        const text = DrawingEdit.hatchText(set.hatch);
        if (text === null) {
          return fail('a hatch is { angle, spacing } — degrees and a positive number of millimetres — or false for none');
        }
        if (text === '') {
          chain.remove('hatch');
        } else {
          chain.set('hatch', text);
        }
      }
    }
    let points: number | null = null;
    /** Whether the line is a stepped one once the edit is made: it then keeps the direction it steps along, whatever its points. */
    const willStep = set.kind !== undefined ? set.kind === 'offset' : chain.has('stepped');
    if (set.section !== undefined) {
      if (!section) {
        return fail(`only a section view cuts where a section() of the part does — ${view.callee}() cuts nothing`);
      }
      if (set.section === null) {
        if (set.through === undefined && !chain.has('through')) {
          return fail("a section that no longer cuts where the part's section() does needs a line of its own — give its points");
        }
        chain.remove('section');
      } else {
        if (typeof set.section !== 'string' || set.section.trim() === '') {
          return fail("section is the name of one of the part's section() statements");
        }
        if (set.through !== undefined || set.addThrough !== undefined || set.kind !== undefined || set.half !== undefined || (set.direction !== undefined && set.direction !== null)) {
          return fail("a section cut where the part's section() is has no line of its own — set one or the other");
        }
        // Where the part cuts says all of it: the engine refuses a line of the statement's own beside it.
        const [written] = chain.links('through');
        replaced += written ? code.slice(written.argsStart, written.argsEnd) : '';
        for (const method of OWN_LINE) {
          chain.remove(method);
        }
        chain.set('section', renderString(set.section));
      }
      // Another line is another way of seeing: lined up with its parent the section sits elsewhere, and the place it had goes.
      const [lined] = chain.links('aligned');
      if (!(lined !== undefined && lined.args.length > 0 && literalValueOf(lined.args[0]) !== true)) {
        chain.remove('at');
      }
    } else if (chain.has('section') && (set.through !== undefined || set.addThrough !== undefined || set.removeThrough !== undefined || set.kind !== undefined || set.half !== undefined || (set.direction !== undefined && set.direction !== null))) {
      return fail("this section cuts where the part's section() is: it has no line of its own to change — take it off the part's section first");
    }
    if ((set.addThrough !== undefined || set.removeThrough !== undefined) && (set.through !== undefined || (set.addThrough !== undefined && set.removeThrough !== undefined))) {
      return fail('the points of a cutting line are set, or one is added, or one is taken off — one of the three at a time');
    }
    if (set.addThrough !== undefined || set.removeThrough !== undefined) {
      if (!section) {
        return fail(`only a section view has a cutting line — ${view.callee}() cuts nothing`);
      }
      const [written] = chain.links('through');
      const texts = (written?.args ?? []).map((arg) => arg.text);
      if (set.removeThrough !== undefined) {
        if (!Number.isInteger(set.removeThrough) || set.removeThrough < 0 || set.removeThrough >= texts.length) {
          return fail(`the cutting line has no point ${Number(set.removeThrough) + 1} to take off`);
        }
        if (texts.length === 1) {
          return fail('a cutting line goes through one point at the least — move it, or delete the section');
        }
        replaced += texts[set.removeThrough];
        texts.splice(set.removeThrough, 1);
      } else {
        const { index, point } = set.addThrough ?? ({} as { index?: number; point: ViewPointValue });
        if (!DrawingEdit.isViewPoint(point) || (index !== undefined && (!Number.isInteger(index) || index < 0 || index > texts.length))) {
          return fail("a point of a cutting line is { at: [x, y] } in the parent's plane or { reference }, at a place among the points it has");
        }
        if (texts.length === 0) {
          return fail('the section names no cutting line yet — give its points');
        }
        const text = DrawingEdit.viewPointText(view.root, point);
        if ('error' in text) {
          return fail(text.error);
        }
        if ('reference' in point) {
          references.push(point.reference);
        }
        texts.splice(index ?? texts.length, 0, text.text);
      }
      chain.set('through', texts.join(', '));
      points = texts.length;
      if (set.kind === undefined) {
        // The kind follows the points: a third makes a straight cut an offset one, and a kind the points left are too few for goes.
        const stepped = chain.has('stepped');
        const unfolded = chain.has('unfolded');
        if (points >= 3 && !stepped && !unfolded) {
          chain.remove('half');
          chain.append('stepped', '');
        } else if (points < 3 && unfolded) {
          chain.remove('unfolded');
          chain.remove('vertical').remove('horizontal');
        } else if (points < 2 && stepped) {
          chain.remove('stepped');
        } else if (points === 2 && !stepped) {
          chain.remove('vertical').remove('horizontal');
        }
      }
    }
    if (set.through !== undefined) {
      if (!section) {
        return fail(`only a section view has a cutting line — ${view.callee}() cuts nothing`);
      }
      if (!Array.isArray(set.through) || set.through.length < 1 || !set.through.every((point) => point === null || DrawingEdit.isViewPoint(point))) {
        return fail("a cutting line is one point or more, each { at: [x, y] } in the parent's plane or { reference }");
      }
      const [written] = chain.links('through');
      const texts: string[] = [];
      for (const [index, point] of set.through.entries()) {
        if (point === null) {
          const kept = written?.args[index];
          if (!kept) {
            return fail(`the section has no point ${index + 1} to keep — give every point of the line`);
          }
          texts.push(kept.text);
          continue;
        }
        const text = DrawingEdit.viewPointText(view.root, point);
        if ('error' in text) {
          return fail(text.error);
        }
        if ('reference' in point) {
          references.push(point.reference);
        }
        texts.push(text.text);
      }
      replaced += written ? code.slice(written.argsStart, written.argsEnd) : '';
      chain.set('through', texts.join(', '));
      points = texts.length;
      if (points > 1 && !willStep) {
        // Two points say which way the line runs: the engine refuses a direction beside them.
        // (A stepped line passes through its points and keeps the direction it steps along.)
        chain.remove('vertical').remove('horizontal');
      }
    }
    if (set.kind !== undefined || set.half !== undefined) {
      if (!section) {
        return fail(`only a section view is a full, a half, an offset or an unfolded one — ${view.callee}() cuts nothing`);
      }
      if (set.kind !== undefined && !SECTION_KINDS.includes(set.kind)) {
        return fail("kind is 'full', 'half', 'offset' or 'unfolded'");
      }
      if (set.half !== undefined && set.half !== 'end' && set.half !== 'start') {
        return fail("half is 'end' or 'start': the half of the line that cuts");
      }
      const count = points ?? chain.links('through')[0]?.args.length ?? 0;
      const halved = set.kind !== undefined ? set.kind === 'half' : chain.has('half');
      if (set.half !== undefined && !halved) {
        return fail('only a half section has a half to choose — make it a half section first');
      }
      if (set.kind === 'full' || set.kind === 'half') {
        if (count > 2) {
          return fail(`a ${set.kind} section is cut along one straight line — one point or two, and this line has ${count}: take points off first, or make it an offset or an unfolded one`);
        }
        chain.remove('stepped').remove('unfolded');
        if (set.kind === 'full') {
          chain.remove('half');
        }
        if (count === 2) {
          chain.remove('vertical').remove('horizontal');
        }
      } else if (set.kind === 'offset') {
        if (count < 2) {
          return fail('an offset section passes through two points or more — add a point to its line first');
        }
        chain.remove('half').remove('unfolded');
        if (!chain.has('stepped')) {
          chain.append('stepped', '');
        }
      } else if (set.kind === 'unfolded') {
        if (count < 3) {
          return fail('an unfolded section is cut along a line with a bend — three points or more: add a point to its line first');
        }
        chain.remove('half').remove('stepped').remove('vertical').remove('horizontal');
        if (!chain.has('unfolded')) {
          chain.append('unfolded', '');
        }
      }
      if (halved && (set.half !== undefined || !chain.has('half'))) {
        chain.set('half', set.half === 'start' ? renderString('start') : '');
      }
      // Points that were passed through become the line itself, or the other way round: the section is seen
      // another way, and lined up with its parent it sits elsewhere — the place it had goes, as when it is flipped.
      const [aligned] = chain.links('aligned');
      const freed = aligned !== undefined && aligned.args.length > 0 && literalValueOf(aligned.args[0]) !== true;
      if (set.kind !== undefined && count >= 2 && chain.has('stepped') !== (set.kind === 'offset') && !freed) {
        chain.remove('at');
      }
    }
    if (set.direction !== undefined) {
      if (!section) {
        return fail(`only a section view's cutting line is upright or level — ${view.callee}() has none`);
      }
      if (set.direction !== null && !DIRECTIONS.includes(set.direction)) {
        return fail("direction is 'vertical' or 'horizontal'");
      }
      const through = points ?? chain.links('through')[0]?.args.length ?? 0;
      if (set.direction !== null && through > 1 && !willStep) {
        return fail('the cutting line is given by two points, which say which way it runs — a direction is for a line through one point');
      }
      for (const method of DIRECTIONS) {
        if (method !== set.direction) {
          chain.remove(method);
        }
      }
      if (set.direction !== null) {
        chain.set(set.direction, '');
      }
    }
    if (set.center !== undefined || set.radius !== undefined) {
      if (!detail) {
        return fail(`only a detail view has a circle — ${view.callee}() shows all of its model`);
      }
      if (set.radius !== undefined && (typeof set.radius !== 'number' || !Number.isFinite(set.radius) || set.radius <= 0)) {
        return fail("a detail's radius is a positive number");
      }
      if (set.center !== undefined && !DrawingEdit.isViewPoint(set.center)) {
        return fail("a detail's centre is { at: [x, y] } in the parent's plane or { reference }");
      }
      let centre: string | null = null;
      if (set.center !== undefined) {
        const text = DrawingEdit.viewPointText(view.root, set.center);
        if ('error' in text) {
          return fail(text.error);
        }
        if ('reference' in set.center) {
          references.push(set.center.reference);
        }
        centre = text.text;
      }
      const [circle] = chain.links('circle');
      const [writtenCentre, writtenRadius] = circle?.args ?? [];
      const centreText = centre ?? writtenCentre?.text;
      const radiusText = set.radius !== undefined ? DrawingEdit.number(set.radius, MODEL_DECIMALS) : writtenRadius?.text;
      if (centreText === undefined || radiusText === undefined) {
        return fail('the detail names no circle yet — give both its centre and its radius');
      }
      replaced += centre !== null && writtenCentre ? writtenCentre.text : '';
      chain.set('circle', `${centreText}, ${radiusText}`);
      // A detail is cut to one shape: the circle takes the rectangle's place.
      const [rectangle] = chain.links('rectangle');
      replaced += rectangle ? code.slice(rectangle.argsStart, rectangle.argsEnd) : '';
      chain.remove('rectangle');
    }
    if (set.rectangle !== undefined) {
      if (!detail) {
        return fail(`only a detail view is cut to a rectangle — ${view.callee}() is cropped with crop`);
      }
      if (set.center !== undefined || set.radius !== undefined) {
        return fail('a detail is cut to a circle or to a rectangle, not both');
      }
      if (!Array.isArray(set.rectangle) || set.rectangle.length !== 2 || !set.rectangle.every((corner) => corner === null || DrawingEdit.isViewPoint(corner))) {
        return fail("a detail's rectangle is its two opposite corners, each { at: [x, y] } in the parent's plane or { reference }");
      }
      const [written] = chain.links('rectangle');
      const texts: string[] = [];
      for (const [index, corner] of set.rectangle.entries()) {
        if (corner === null) {
          const kept = written?.args[index];
          if (!kept) {
            return fail('the detail names no rectangle yet — give both its corners');
          }
          texts.push(kept.text);
          continue;
        }
        const text = DrawingEdit.viewPointText(view.root, corner);
        if ('error' in text) {
          return fail(text.error);
        }
        if ('reference' in corner) {
          references.push(corner.reference);
        }
        texts.push(text.text);
      }
      replaced += written ? code.slice(written.argsStart, written.argsEnd) : '';
      chain.set('rectangle', texts.join(', '));
      const [circle] = chain.links('circle');
      replaced += circle ? code.slice(circle.argsStart, circle.argsEnd) : '';
      chain.remove('circle');
    }

    // --- what any view is cut down to ------------------------------------------
    if (set.crop !== undefined || set.cropBoundary !== undefined) {
      const [written] = chain.links('crop');
      if (set.crop === null) {
        chain.remove('crop');
      } else if (set.crop !== undefined) {
        const shape = DrawingEdit.cropText(set.crop);
        if (shape === null || (set.cropBoundary !== undefined && typeof set.cropBoundary !== 'boolean')) {
          return fail("a crop is a circle — { center: [x, y], radius } — or a rectangle — { from: [x, y], to: [x, y] } — in the view's plane, and boundary true or false");
        }
        const boundary = set.cropBoundary ?? set.crop.boundary;
        // Said nothing of the boundary: what the statement says of it stays.
        const options = boundary === undefined ? written?.args[1]?.text : boundary ? '{ boundary: true }' : undefined;
        chain.set('crop', options ? `${shape}, ${options}` : shape);
      } else {
        if (typeof set.cropBoundary !== 'boolean') {
          return fail('cropBoundary is true or false');
        }
        if (!written?.args[0]) {
          return fail('the view is not cropped: there is no boundary to draw — crop it first');
        }
        chain.set('crop', set.cropBoundary ? `${written.args[0].text}, { boundary: true }` : written.args[0].text);
      }
    }
    if (set.addBreak !== undefined || set.setBreak !== undefined || set.removeBreak !== undefined) {
      if ([set.addBreak, set.setBreak, set.removeBreak].filter((given) => given !== undefined).length > 1) {
        return fail('a break is added, changed or taken off — one of the three at a time');
      }
      const breaks = chain.written('break');
      if (set.removeBreak !== undefined) {
        const link = Number.isInteger(set.removeBreak) ? breaks[set.removeBreak] : undefined;
        if (!link) {
          return fail(`the view has no break ${Number(set.removeBreak) + 1} to take off`);
        }
        chain.take(link);
      } else {
        const value = set.addBreak ?? set.setBreak?.value;
        const text = DrawingEdit.breakText(value);
        if (text === null) {
          return fail("a break is { from, to, direction, gap } — two different coordinates of the view's plane, 'horizontal' or 'vertical', and millimetres of paper");
        }
        if (set.setBreak !== undefined) {
          const link = Number.isInteger(set.setBreak.index) ? breaks[set.setBreak.index] : undefined;
          if (!link) {
            return fail(`the view has no break ${Number(set.setBreak.index) + 1} to change`);
          }
          chain.replace(link, text);
        } else {
          chain.append('break', text);
        }
      }
    }

    const edits = chain.collected().filter((edit) => code.slice(edit.start, edit.end) !== edit.text);
    let out = applySpliceEdits(code, edits);
    const line = view.call.startPosition.row + 1;
    if (references.length === 0 && replaced === '') {
      return { newCode: out, line };
    }
    // A reference may call a filter the file does not import yet: the import goes above, and the statement down with it.
    const before = splitLines(out).length;
    out = (await AnnotationEdit.withFilters(out, references)).code;
    // And a filter only the reference that went called is no longer imported.
    const parser = await getJavaScriptParser();
    for (const [local, binding] of namedImportBindings(tree)) {
      if (binding.source === FILTERS_MODULE && new RegExp(`\\b${local}\\(`).test(replaced) && countIdentifierUses(parser.parse(out), local) === 0) {
        out = await removeSymbolImport(out, binding.imported, binding.source);
      }
    }
    return { newCode: out, line: line + (splitLines(out).length - before) };
  }

  static isViewPoint(value: unknown): value is ViewPointValue {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }
    const { at, reference } = value as { at?: unknown; reference?: unknown };
    return at !== undefined ? DrawingEdit.isPoint(at) && reference === undefined : typeof reference === 'string' && reference.trim() !== '';
  }

  /** A point of a view as its statement writes it: `[x, y]`, or the reference off the parent view's variable. */
  private static viewPointText(root: TSNode, point: ViewPointValue, parentVariable?: string): { text: string } | { error: string } {
    if ('at' in point) {
      return { text: `[${DrawingEdit.number(point.at[0], MODEL_DECIMALS)}, ${DrawingEdit.number(point.at[1], MODEL_DECIMALS)}]` };
    }
    const [parent] = parentVariable === undefined ? DrawingEdit.argsOf(root) : [];
    const variable = parentVariable ?? (parent?.type === 'identifier' ? parent.text : null);
    if (variable === null) {
      return { error: 'a reference is written off the variable of the parent view, and this view names its parent in place — bind the parent to a variable in the code' };
    }
    return { text: `${variable}.${point.reference.trim()}` };
  }

  /** The argument of `.hatch()` for the keys given; `''` for none of them, null for a value that is no hatch. */
  private static hatchText(hatch: unknown): string | null {
    if (!hatch || typeof hatch !== 'object' || Array.isArray(hatch)) {
      return null;
    }
    const { angle, spacing } = hatch as { angle?: unknown; spacing?: unknown };
    const pairs: string[] = [];
    if (angle !== undefined) {
      if (typeof angle !== 'number' || !Number.isFinite(angle)) {
        return null;
      }
      pairs.push(`angle: ${DrawingEdit.number(angle, 3)}`);
    }
    if (spacing !== undefined) {
      if (typeof spacing !== 'number' || !Number.isFinite(spacing) || spacing <= 0) {
        return null;
      }
      pairs.push(`spacing: ${DrawingEdit.number(spacing, 3)}`);
    }
    return pairs.length > 0 ? `{ ${pairs.join(', ')} }` : '';
  }

  /** The first argument of `.crop()` for a shape; null for a value that is none. */
  private static cropText(crop: unknown): string | null {
    if (!crop || typeof crop !== 'object' || Array.isArray(crop)) {
      return null;
    }
    const { center, radius, from, to } = crop as { center?: unknown; radius?: unknown; from?: unknown; to?: unknown };
    const pair = (point: [number, number]) => `[${DrawingEdit.number(point[0], MODEL_DECIMALS)}, ${DrawingEdit.number(point[1], MODEL_DECIMALS)}]`;
    if (DrawingEdit.isPoint(center) && typeof radius === 'number' && Number.isFinite(radius) && radius > 0 && from === undefined && to === undefined) {
      return `{ center: ${pair(center)}, radius: ${DrawingEdit.number(radius, MODEL_DECIMALS)} }`;
    }
    if (DrawingEdit.isPoint(from) && DrawingEdit.isPoint(to) && from[0] !== to[0] && from[1] !== to[1] && center === undefined && radius === undefined) {
      return `{ from: ${pair(from)}, to: ${pair(to)} }`;
    }
    return null;
  }

  /** The argument of `.break()` for a value; null for a value that is no break. */
  private static breakText(value: unknown): string | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    const { from, to, direction, gap } = value as { from?: unknown; to?: unknown; direction?: unknown; gap?: unknown };
    if (typeof from !== 'number' || typeof to !== 'number' || !Number.isFinite(from) || !Number.isFinite(to) || from === to
      || (direction !== undefined && direction !== 'horizontal' && direction !== 'vertical')
      || (gap !== undefined && (typeof gap !== 'number' || !Number.isFinite(gap) || gap < 0))) {
      return null;
    }
    const [low, high] = [Math.min(from, to), Math.max(from, to)];
    return `{ from: ${DrawingEdit.number(low, MODEL_DECIMALS)}, to: ${DrawingEdit.number(high, MODEL_DECIMALS)}`
      // Across the paper is what a break is without a direction: only the other one is said.
      + (direction === 'vertical' ? ", direction: 'vertical'" : '')
      + (gap !== undefined ? `, gap: ${DrawingEdit.number(gap as number, 3)}` : '')
      + ' }';
  }

  /** The edit that makes `text` the second argument of `call`; null for a call without a first. */
  private static secondArgument(call: TSNode, text: string): SpliceEdit | null {
    const [first, second] = DrawingEdit.argsOf(call);
    if (!first) {
      return null;
    }
    return second
      ? { start: second.startIndex, end: second.endIndex, text }
      : { start: first.endIndex, end: first.endIndex, text: `, ${text}` };
  }

  /**
   * What the view whose root call is `root` has for `method` without
   * setting it: a `view()`'s default; for a view made of another its
   * parent's own value, else the parent's parent's, down to the `view()` at
   * the head — but a section draws no hidden lines whatever its parent
   * does, and a detail is drawn at twice its parent's scale.
   * {@link UNKNOWN} when the file's text does not settle it, and for a kind
   * of view this file does not know.
   */
  private static inheritedValue(code: string, tree: TSTree, root: TSNode, callee: string | null, method: Inherited, depth: number): unknown {
    if (callee === 'view') {
      return VIEW_DEFAULTS[method];
    }
    if (callee === null || !(callee in VIEW_ROW_KINDS) || depth > 32) {
      return UNKNOWN;
    }
    if (callee === 'sectionView' && method === 'hiddenLines') {
      return false;
    }
    const parent = DrawingEdit.parentCall(tree, root);
    const value = parent ? DrawingEdit.valueOf(code, tree, parent, method, depth + 1) : UNKNOWN;
    if (callee === 'detailView' && method === 'scale') {
      if (!Array.isArray(value)) {
        return UNKNOWN;
      }
      // As the engine reads it shortest: 2:1 of a parent at 1:1, 1:1 of one at 1:2.
      const ratio = (DETAIL_ENLARGEMENT * value[0]) / value[1];
      return ratio >= 1 ? [ratio, 1] : [1, 1 / ratio];
    }
    return value;
  }

  private static valueOf(code: string, tree: TSTree, call: TSNode, method: Inherited, depth: number): unknown {
    const [own] = ChainEdits.linksOf(code, call).filter((link) => link.method === method);
    if (own) {
      return DrawingEdit.literalOf(method, own.args);
    }
    return DrawingEdit.inheritedValue(code, tree, chainBaseCall(call), chainRootCallee(call), method, depth);
  }

  private static literalOf(method: Inherited, args: TSNode[]): unknown {
    const values = args.map((arg) => literalValueOf(arg));
    if (method === 'scale') {
      return values.length === 2 && values.every((value) => typeof value === 'number') ? values : UNKNOWN;
    }
    if (method === 'hiddenLines' || method === 'centerlines') {
      return values.length === 0 ? true : typeof values[0] === 'boolean' ? values[0] : UNKNOWN;
    }
    return typeof values[0] === 'string' ? values[0] : UNKNOWN;
  }

  /** The whole chain of the view a `projectedView(parent, …)`, `sectionView(parent)` or `detailView(parent)` call names: the call itself when written in place, else the last declaration of the variable before it. */
  private static parentCall(tree: TSTree, root: TSNode): TSNode | null {
    const [parent] = DrawingEdit.argsOf(root);
    if (!parent) {
      return null;
    }
    if (parent.type === 'call_expression') {
      return parent;
    }
    if (parent.type !== 'identifier') {
      return null;
    }
    let found: TSNode | null = null;
    for (const node of walkTree(tree.rootNode)) {
      if (node.type !== 'variable_declarator' || node.startIndex >= root.startIndex) {
        continue;
      }
      const name = node.childForFieldName('name');
      const value = node.childForFieldName('value');
      if (name?.type === 'identifier' && name.text === parent.text && value?.type === 'call_expression') {
        found = value;
      }
    }
    return found;
  }

  // ---------------------------------------------------------------------------
  // Insert
  // ---------------------------------------------------------------------------

  private static async insertView(code: string, tree: TSTree, lines: string[], spec: Extract<DrawingEditSpec, { op: 'insert-view' }>): Promise<DrawingEditResult> {
    const fail = (error: string): DrawingEditResult => ({ newCode: code, error });
    const model = spec.model;
    if (!model || typeof model.exportName !== 'string' || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(model.exportName)) {
      return fail(`"${model?.exportName}" is not an importable identifier`);
    }
    if (model.importFrom !== null && (typeof model.importFrom !== 'string' || model.importFrom === '')) {
      return fail(`${model.exportName} needs the module it is imported from`);
    }
    const orientation = spec.orientation ?? 'front';
    if (!DrawingEdit.isOrientation(orientation)) {
      return fail("orientation is a view's name ('front', 'iso', 'xz') or { direction, up }");
    }
    if (spec.at !== undefined && !DrawingEdit.isPoint(spec.at)) {
      return fail('a view is placed by two finite numbers of millimetres');
    }
    if (spec.scale !== undefined && !DrawingEdit.isScale(spec.scale)) {
      return fail('a scale is two positive numbers — [1, 2] is 1:2');
    }
    if (spec.configuration !== undefined && (typeof spec.configuration !== 'string' || spec.configuration.trim() === '')) {
      return fail("configuration is the name of a row of the part's configurations()");
    }
    const sheet = DrawingEdit.locateSheet(tree, lines, spec.sheetLine);
    if ('error' in sheet) {
      return fail(sheet.error);
    }
    const own = DrawingEdit.sheetStatements(sheet);
    let anchor = own[own.length - 1] ?? sheet.statement;
    if (spec.afterLine !== undefined) {
      const after = DrawingEdit.locate(tree, lines, spec.afterLine);
      const statement = after ? DrawingEdit.childOf(sheet.statement.parent, after.statement) : null;
      if (!statement || (statement.startIndex !== sheet.statement.startIndex && !own.some((node) => node.startIndex === statement.startIndex))) {
        return fail(`line ${spec.afterLine} is no statement of the sheet at line ${spec.sheetLine}`);
      }
      anchor = statement;
    }

    const local = model.importFrom ? await importLocalName(code, model.exportName, model.importFrom) : model.exportName;
    const name = spec.name?.trim() ? spec.name : DrawingEdit.nameFor(tree, 'View', 'view');
    const text = `view(${local}${model.kind === 'factory' ? '()' : ''}, ${DrawingEdit.orientationText(orientation)})`
      + DrawingEdit.nameChain(name)
      + (spec.at ? `.at(${DrawingEdit.point(spec.at)})` : '')
      + (spec.scale && !(spec.scale[0] === 1 && spec.scale[1] === 1) ? `.scale(${DrawingEdit.scaleArgs(spec.scale)})` : '')
      + (spec.configuration !== undefined && spec.configuration !== 'Default' ? `.configuration(${renderString(spec.configuration)})` : '')
      + ';';
    const written = DrawingEdit.insertAfter(code, lines, anchor, indentOf(lines, sheet.statement.startPosition.row), text);
    let out = written.code;
    if (model.importFrom) {
      out = await ensureSymbolImport(out, model.exportName, model.importFrom, local);
    }
    out = await ensureSymbolImport(out, 'view', DRAWING_MODULE);
    return { newCode: out, line: written.line + (splitLines(out).length - splitLines(written.code).length) };
  }

  private static async insertProjectedView(code: string, tree: TSTree, lines: string[], spec: Extract<DrawingEditSpec, { op: 'insert-projected-view' }>): Promise<DrawingEditResult> {
    const fail = (error: string): DrawingEditResult => ({ newCode: code, error });
    if (!DrawingEdit.isSide(spec.side)) {
      return fail("side is 'above', 'below', 'left' or 'right'");
    }
    if (spec.at !== undefined && !DrawingEdit.isPoint(spec.at)) {
      return fail('a view is placed by two finite numbers of millimetres');
    }
    const parent = DrawingEdit.locateView(tree, lines, spec.parentLine);
    if ('error' in parent) {
      return fail(parent.error);
    }
    const bound = resolveStatement(parent.call);
    if ('error' in bound) {
      return fail(bound.error.replace('the producing call', 'the parent view'));
    }
    const edits: SpliceEdit[] = [];
    let variable = bound.varName;
    if (variable === null) {
      variable = DrawingEdit.variableFor(tree, parent);
      edits.push({ start: bound.statement.startIndex, end: bound.statement.startIndex, text: `const ${variable} = ` });
    }
    const name = spec.name?.trim() ? spec.name : DrawingEdit.nameFor(tree, 'Projected view', 'projectedView');
    const text = `projectedView(${variable}, ${renderString(spec.side)})`
      + DrawingEdit.nameChain(name)
      + (spec.aligned === false ? '.aligned(false)' : '')
      + (spec.at ? `.at(${DrawingEdit.point(spec.at)})` : '')
      + ';';
    const own = DrawingEdit.blockStatementOf(parent.statement);
    const anchor = DrawingEdit.lastProjectedFrom(own, variable);
    const end = DrawingEdit.lineEnd(code, anchor);
    edits.push({ start: end, end, text: `${DrawingEdit.lineBreakOf(code)}${indentOf(lines, own.startPosition.row)}${text}` });
    let out = applySpliceEdits(code, edits);
    const line = anchor.endPosition.row + 2;
    const before = splitLines(out).length;
    out = await ensureSymbolImport(out, 'projectedView', DRAWING_MODULE);
    return { newCode: out, line: line + (splitLines(out).length - before) };
  }

  /**
   * The statement a new projected view of `parent` is written after, so
   * the file reads in the order the views were made: the last of the
   * projected views that follow the parent directly — those projected from
   * it (bound to `variable`) and from one another — or the parent itself.
   * The run ends at the first statement that is none of them: a view made
   * later, of another parent or of none, stays below.
   */
  private static lastProjectedFrom(parent: TSNode, variable: string): TSNode {
    const siblings = (parent.parent?.namedChildren ?? []).filter((node) => node.type !== 'comment');
    const from = siblings.findIndex((node) => node.startIndex === parent.startIndex);
    const family = new Set([variable]);
    let last = parent;
    for (const sibling of from < 0 ? [] : siblings.slice(from + 1)) {
      const call = [...DrawingEdit.evaluatedCalls(sibling)].find((candidate) => chainRootCallee(candidate) !== null);
      const [source] = call && chainRootCallee(call) === 'projectedView' ? DrawingEdit.argsOf(chainBaseCall(call)) : [];
      if (source?.type !== 'identifier' || !family.has(source.text)) {
        break;
      }
      for (const name of DrawingEdit.declaredNames(sibling)) {
        family.add(name);
      }
      last = sibling;
    }
    return last;
  }

  /** A statement as a child of the block it runs in: an `export` around a declaration counts as the statement. */
  static blockStatementOf(statement: TSNode): TSNode {
    return statement.parent?.type === 'export_statement' ? statement.parent : statement;
  }

  /** `node`, or the ancestor of it, that is a child of `block`; null when it is not inside. */
  static childOf(block: TSNode | null, node: TSNode): TSNode | null {
    if (!block) {
      return null;
    }
    for (let current: TSNode | null = node; current; current = current.parent) {
      if (current.parent && current.parent.startIndex === block.startIndex && current.parent.endIndex === block.endIndex && current.parent.type === block.type) {
        return current;
      }
    }
    return null;
  }

  /** `text` on a line of its own after the line `anchor` ends on; the 1-based line it is written on. */
  private static insertAfter(code: string, lines: string[], anchor: TSNode, indent: string, text: string): { code: string; line: number } {
    const end = DrawingEdit.lineEnd(code, anchor);
    return {
      code: applySpliceEdits(code, [{ start: end, end, text: `${DrawingEdit.lineBreakOf(code)}${indent}${text}` }]),
      line: anchor.endPosition.row + 2,
    };
  }

  /**
   * The variable a view is bound to when a projected view needs to name
   * it: the view's orientation when that is a word no one uses (`front`,
   * `top`), else `view1`, `view2`, … — the first no identifier of the file
   * has.
   */
  static variableFor(tree: TSTree, view: Located): string {
    const used = collectIdentifiers(tree);
    if (view.callee === 'view') {
      const orientation = DrawingEdit.argsOf(view.root)[1];
      const word = orientation ? stringLiteralValue(orientation) : null;
      if (word && /^[A-Za-z_][A-Za-z0-9_]*$/.test(word) && !used.has(word) && !RESERVED_WORDS.has(word)) {
        return word;
      }
    }
    return DrawingEdit.freeVariable(used, VIEW_WORDS[view.callee]?.variable ?? 'view');
  }

  /** `<word>1`, `<word>2`, … — the first no identifier of `used` is. */
  private static freeVariable(used: ReadonlySet<string>, word: string): string {
    for (let n = 1; ; n++) {
      if (!used.has(`${word}${n}`)) {
        return `${word}${n}`;
      }
    }
  }

  /**
   * The statement a new view made of `parent` is written after: the last
   * statement of the parent's sheet that hangs off it — a view projected
   * from it, a section or a detail of it, what is written about any of
   * them — or the parent itself. The views of a drawing are lettered in the
   * order they are written, so a new one goes last among its own.
   */
  private static lastDependentOf(parent: TSNode, variable: string): TSNode {
    const siblings = (parent.parent?.namedChildren ?? []).filter((node) => node.type !== 'comment');
    const from = siblings.findIndex((node) => node.startIndex === parent.startIndex);
    const family = new Set([variable, ...DrawingEdit.declaredNames(parent)]);
    let last = parent;
    for (const sibling of from < 0 ? [] : siblings.slice(from + 1)) {
      if (DrawingEdit.statementCallee(sibling) === 'sheet') {
        break;
      }
      let reads = false;
      for (const node of walkTree(sibling)) {
        if (node.type === 'identifier' && family.has(node.text) && isReferenceUse(node)) {
          reads = true;
          break;
        }
      }
      if (!reads) {
        continue;
      }
      for (const name of DrawingEdit.declaredNames(sibling)) {
        family.add(name);
      }
      last = sibling;
    }
    return last;
  }

  /**
   * A section, a detail or an auxiliary view of the view at `parentLine`:
   * `const section1 = sectionView(front).through([20, 0]).vertical().name('Section view 1');`.
   * Bound to a variable from the start: what is written about it next — a
   * dimension, a detail of the section — names it.
   */
  private static async insertDerivedView(
    code: string,
    tree: TSTree,
    lines: string[],
    spec: Extract<DrawingEditSpec, { op: 'insert-section-view' | 'insert-detail-view' | 'insert-auxiliary-view' }>,
  ): Promise<DrawingEditResult> {
    const fail = (error: string): DrawingEditResult => ({ newCode: code, error });
    const callee = spec.op === 'insert-section-view' ? 'sectionView' : spec.op === 'insert-auxiliary-view' ? 'auxiliaryView' : 'detailView';
    const rectangle = spec.op === 'insert-detail-view' && spec.rectangle !== undefined;
    const given: ViewPointValue[] = spec.op === 'insert-section-view' ? spec.through
      : spec.op === 'insert-auxiliary-view' ? spec.edge
      : rectangle ? spec.rectangle! : [spec.center!];
    if (!Array.isArray(given) || given.length < 1 || !given.every((point) => DrawingEdit.isViewPoint(point))) {
      return fail(spec.op === 'insert-section-view'
        ? "a cutting line is one point or more, each { at: [x, y] } in the parent's plane or { reference }"
        : spec.op === 'insert-auxiliary-view'
          ? "the edge an auxiliary view is folded about is one { reference } to something straight in the parent, or two points, each { at: [x, y] } or { reference }"
          : rectangle
            ? "a detail's rectangle is its two opposite corners, each { at: [x, y] } in the parent's plane or { reference }"
            : "a detail's centre is { at: [x, y] } in the parent's plane or { reference }");
    }
    if (spec.at !== undefined && !DrawingEdit.isPoint(spec.at)) {
      return fail('a view is placed by two finite numbers of millimetres');
    }
    const label = spec.op === 'insert-auxiliary-view' ? undefined : spec.label;
    if (label !== undefined && (typeof label !== 'string' || label.trim() === '' || /[\r\n]/.test(label))) {
      return fail("a label is the view's letter, e.g. 'A'");
    }
    if (spec.op === 'insert-section-view') {
      if (spec.direction !== undefined && !DIRECTIONS.includes(spec.direction)) {
        return fail("direction is 'vertical' or 'horizontal'");
      }
      if (spec.stepped !== undefined && typeof spec.stepped !== 'boolean') {
        return fail('stepped is true or false');
      }
      if (spec.direction !== undefined && given.length > 1 && spec.stepped !== true) {
        return fail('two points say which way the cutting line runs — a direction is for a line through one point, and for a stepped one');
      }
      if (given.length > 2 && spec.stepped !== true) {
        return fail('three points or more are the places a stepped line passes through — say stepped, or give the line one point or two');
      }
      if (spec.stepped === true && given.length < 2) {
        return fail('an offset section passes through two points or more');
      }
    } else if (spec.op === 'insert-auxiliary-view') {
      if (given.length > 2 || (given.length === 1 && !('reference' in given[0]))) {
        return fail('one point is no edge — an auxiliary view is folded about one reference to something straight in the parent, or two points');
      }
    } else {
      if (rectangle ? given.length !== 2 || spec.center !== undefined || spec.radius !== undefined
        : typeof spec.radius !== 'number' || !Number.isFinite(spec.radius) || spec.radius <= 0) {
        return fail(rectangle ? "a detail is cut to a circle or to a rectangle of two corners, not both" : "a detail's radius is a positive number");
      }
      if (spec.scale !== undefined && !DrawingEdit.isScale(spec.scale)) {
        return fail('a scale is two positive numbers — [2, 1] is 2:1');
      }
    }
    const parent = DrawingEdit.locateView(tree, lines, spec.parentLine);
    if ('error' in parent) {
      return fail(parent.error);
    }
    const bound = resolveStatement(parent.call);
    if ('error' in bound) {
      return fail(bound.error.replace('the producing call', 'the parent view'));
    }
    const edits: SpliceEdit[] = [];
    const used = new Set(collectIdentifiers(tree));
    let parentVariable = bound.varName;
    if (parentVariable === null) {
      parentVariable = DrawingEdit.variableFor(tree, parent);
      used.add(parentVariable);
      edits.push({ start: bound.statement.startIndex, end: bound.statement.startIndex, text: `const ${parentVariable} = ` });
    }
    const words = VIEW_WORDS[callee];
    const variable = DrawingEdit.freeVariable(used, words.variable);
    const references = given.flatMap((point) => ('reference' in point ? [point.reference] : []));
    // The filters a reference calls, spelled as the file binds them.
    const spelled = [...(await AnnotationEdit.withFilters(code, references)).texts];
    const points: string[] = [];
    for (const point of given) {
      const written = DrawingEdit.viewPointText(parent.root, 'reference' in point ? { reference: spelled.shift()! } : point, parentVariable);
      if ('error' in written) {
        return fail(written.error);
      }
      points.push(written.text);
    }
    const name = spec.name?.trim() ? spec.name : DrawingEdit.nameFor(tree, words.display, callee);
    const local = await importLocalName(code, callee, DRAWING_MODULE);
    let chain: string;
    let args = '';
    if (spec.op === 'insert-section-view') {
      chain = `.through(${points.join(', ')})`
        + (spec.stepped === true ? '.stepped()' : '')
        // A line through one point, and a stepped one, is upright unless told: said, so the statement reads whole.
        + (given.length === 1 || spec.stepped === true ? `.${spec.direction ?? 'vertical'}()` : '')
        + (spec.flip === true ? '.flip()' : '');
    } else if (spec.op === 'insert-auxiliary-view') {
      // The edge is an argument of the statement itself, after the parent.
      args = `, ${points.join(', ')}`;
      chain = spec.flip === true ? '.flip()' : '';
    } else {
      chain = (rectangle ? `.rectangle(${points.join(', ')})` : `.circle(${points[0]}, ${DrawingEdit.number(spec.radius!, MODEL_DECIMALS)})`)
        + (spec.scale ? `.scale(${DrawingEdit.scaleArgs(spec.scale)})` : '');
    }
    const text = `const ${variable} = ${local}(${parentVariable}${args})${chain}`
      + (label !== undefined ? `.label(${renderString(label.trim())})` : '')
      + DrawingEdit.nameChain(name)
      + (spec.op !== 'insert-detail-view' && spec.aligned === false ? '.aligned(false)' : '')
      + (spec.at ? `.at(${DrawingEdit.point(spec.at)})` : '')
      + ';';
    const own = DrawingEdit.blockStatementOf(parent.statement);
    const anchor = DrawingEdit.lastDependentOf(own, parentVariable);
    const end = DrawingEdit.lineEnd(code, anchor);
    edits.push({ start: end, end, text: `${DrawingEdit.lineBreakOf(code)}${indentOf(lines, own.startPosition.row)}${text}` });
    let out = applySpliceEdits(code, edits);
    const line = anchor.endPosition.row + 2;
    const before = splitLines(out).length;
    out = (await AnnotationEdit.withFilters(out, references)).code;
    out = await ensureSymbolImport(out, callee, DRAWING_MODULE, local);
    return { newCode: out, line: line + (splitLines(out).length - before) };
  }

  // ---------------------------------------------------------------------------
  // Delete
  // ---------------------------------------------------------------------------

  /**
   * What deleting the statement at `line` takes along: a view's projected
   * views (and theirs), a sheet's views, and every statement that names a
   * variable one of them binds — the closure the timeline's Remove shows
   * before it deletes a feature with its dependants.
   */
  static async analyze(code: string, line: number): Promise<DrawingDeleteAnalysis> {
    const parser = await getJavaScriptParser();
    const tree = parser.parse(code);
    const renamed = DrawingEdit.renamedStatement(tree);
    if (renamed) {
      return { ok: false, reason: renamed };
    }
    const resolved = DrawingEdit.closure(code, tree, splitLines(code), line);
    if ('error' in resolved) {
      return { ok: false, reason: resolved.error };
    }
    return {
      ok: true,
      kind: resolved.kind,
      expectedText: code.slice(resolved.target.startIndex, resolved.target.endIndex),
      dependents: resolved.doomed
        .filter((statement) => statement.startIndex !== resolved.target.startIndex)
        .map((statement) => DrawingEdit.dependentOf(tree, statement)),
    };
  }

  /** Whether a row of `kind` is a view: what has a place on a sheet, and annotations of its own. */
  static isViewKind(kind: DrawingRowStatementKind | null): boolean {
    return kind === 'view' || kind === 'projected-view' || kind === 'section-view' || kind === 'detail-view' || kind === 'auxiliary-view';
  }

  /**
   * What a statement whose first call is `callee(…)` is a row of: a view, a
   * sheet, or an annotation — a statement `fluidcad/drawing` gives that is
   * none of those, whichever it is. Null for anything else.
   */
  static rowKindOf(tree: TSTree, callee: string | null): DrawingRowStatementKind | null {
    if (callee === 'sheet') {
      return 'sheet';
    }
    if (callee !== null && callee in VIEW_ROW_KINDS) {
      return VIEW_ROW_KINDS[callee];
    }
    if (DrawingEdit.isViewCallee(tree, callee)) {
      return 'view';
    }
    const binding = callee === null ? undefined : namedImportBindings(tree).get(callee);
    return binding?.source === DRAWING_MODULE && !DRAWING_STATEMENTS.includes(binding.imported) ? 'annotation' : null;
  }

  private static dependentOf(tree: TSTree, statement: TSNode): DrawingDeleteDependent {
    const kind = DrawingEdit.rowKindOf(tree, DrawingEdit.statementCallee(statement)) ?? 'statement';
    let name: string | null = null;
    for (const node of walkTree(statement)) {
      if (node.type !== 'call_expression') {
        continue;
      }
      const fn = node.childForFieldName('function');
      if (fn?.type === 'member_expression' && fn.childForFieldName('property')?.text === 'name') {
        const [literal] = DrawingEdit.argsOf(node);
        name = literal ? stringLiteralValue(literal) : null;
        break;
      }
    }
    return { name: name ?? DrawingEdit.labelFor(statement, 'statement'), line: statement.startPosition.row + 1, kind };
  }

  private static closure(code: string, tree: TSTree, lines: string[], line: number): { target: TSNode; kind: DrawingRowStatementKind; doomed: TSNode[] } | { error: string } {
    const located = DrawingEdit.locate(tree, lines, line);
    const kind = located ? DrawingEdit.rowKindOf(tree, located.callee) : null;
    if (!located || kind === null) {
      return { error: `line ${line} is not a view, a sheet or an annotation of the drawing — the code changed since it was rendered` };
    }
    const block = located.statement.parent;
    const target = located.statement;
    const doomed = new Map<number, TSNode>([[target.startIndex, target]]);
    if (located.callee === 'sheet') {
      for (const statement of DrawingEdit.sheetStatements(located)) {
        doomed.set(statement.startIndex, statement);
      }
    }
    const inDoomed = (node: TSNode) => [...doomed.values()].some((statement) => DrawingEdit.within(node, statement));
    for (let changed = true; changed; ) {
      changed = false;
      const names = new Set([...doomed.values()].flatMap((statement) => DrawingEdit.declaredNames(statement)));
      if (names.size === 0) {
        break;
      }
      for (const node of walkTree(tree.rootNode)) {
        if (node.type !== 'identifier' || !names.has(node.text) || !isReferenceUse(node) || inDoomed(node)) {
          continue;
        }
        // The statement of the same block that names it; one from elsewhere goes whole.
        const consumer = DrawingEdit.childOf(block, node) ?? enclosingStatementOf(node);
        if (consumer && !doomed.has(consumer.startIndex)) {
          doomed.set(consumer.startIndex, consumer);
          changed = true;
        }
      }
    }
    const all = [...doomed.values()].sort((a, b) => a.startIndex - b.startIndex);
    return {
      target,
      kind,
      doomed: all.filter((statement) => !all.some((other) => other !== statement && DrawingEdit.within(statement, other))),
    };
  }

  private static async remove(code: string, tree: TSTree, lines: string[], spec: Extract<DrawingEditSpec, { op: 'delete' }>): Promise<DrawingEditResult> {
    const resolved = DrawingEdit.closure(code, tree, lines, spec.line);
    if ('error' in resolved) {
      return { newCode: code, error: resolved.error };
    }
    if (spec.expectedText !== undefined && code.slice(resolved.target.startIndex, resolved.target.endIndex) !== spec.expectedText) {
      return { newCode: code, error: `the code at line ${spec.line} changed since the drawing rendered — wait for the render and try again` };
    }
    // A comment after a statement on its line is about the statement, and goes with it.
    const spans = resolved.doomed.map((statement) => DrawingEdit.withTrailingComment(code, lines, statement));
    const edits = DrawingEdit.removalEdits(code, lines, spans as unknown as TSNode[]).map((edit) => {
      // Statements taken from the top of a block leave no blank line under its brace.
      const before = code.slice(0, edit.start).replace(/\r?\n$/, '');
      const blank = /^[ \t]*\r?\n/.exec(code.slice(edit.end));
      const opensBlock = edit.start > 0 && code[edit.start - 1] === '\n' && before.trimEnd().endsWith('{');
      if (opensBlock && blank) {
        return { ...edit, end: edit.end + blank[0].length };
      }
      // Nor do statements taken from its bottom leave one above the closing brace.
      const blankAbove = /\n([ \t]*\r?\n)$/.exec(code.slice(0, edit.start));
      const closesBlock = edit.start > 0 && code[edit.start - 1] === '\n' && /^[ \t]*\}/.test(code.slice(edit.end));
      return closesBlock && blankAbove ? { ...edit, start: edit.start - blankAbove[1].length } : edit;
    });
    return { newCode: await DrawingEdit.withoutUnusedParts(applySpliceEdits(code, edits), tree, resolved.doomed) };
  }

  /**
   * `code` without the import of each part only the `removed` statements
   * drew: a part no view is left of is no longer loaded. So with whatever
   * else they alone named (a filter of a dimension's reference), and with
   * an annotation's own statement once the last one written with it is
   * gone (`dimension`). The statements a drawing is made of — `drawing`,
   * `sheet`, `view`, `projectedView`, `sectionView`, `detailView` — stay
   * imported, used or not.
   */
  private static async withoutUnusedParts(code: string, tree: TSTree, removed: TSNode[]): Promise<string> {
    const bindings = namedImportBindings(tree);
    const named = new Set<string>();
    for (const statement of removed) {
      for (const node of walkTree(statement)) {
        const binding = node.type === 'identifier' ? bindings.get(node.text) : undefined;
        if (binding && (binding.source !== DRAWING_MODULE || !DRAWING_STATEMENTS.includes(binding.imported))) {
          named.add(node.text);
        }
      }
    }
    let out = code;
    for (const local of named) {
      if (countIdentifierUses((await getJavaScriptParser()).parse(out), local) > 0) {
        continue;
      }
      const binding = bindings.get(local)!;
      out = await removeSymbolImport(out, binding.imported, binding.source);
    }
    return out;
  }

  /** The statement's span, reaching to the end of its last line when only a `//` comment follows it there. */
  private static withTrailingComment(code: string, lines: string[], statement: TSNode): Pick<TSNode, 'startIndex' | 'endIndex' | 'startPosition' | 'endPosition'> {
    const row = statement.endPosition.row;
    const rest = lines[row].slice(statement.endPosition.column);
    if (!/^\s*\/\/[^\n]*$/.test(rest) || rest.trim() === '') {
      return statement;
    }
    const length = rest.replace(/\r$/, '').length;
    return {
      startIndex: statement.startIndex,
      startPosition: statement.startPosition,
      endIndex: statement.endIndex + length,
      endPosition: { row, column: statement.endPosition.column + length },
    };
  }

  // ---------------------------------------------------------------------------
  // Sheets
  // ---------------------------------------------------------------------------

  /** The second argument of `sheet()` for a standard and an orientation, the ones `size` has anyway left out; `''` when none is left. */
  private static sheetOptions(size: SheetSizeValue, standard: string | undefined, orientation: string | undefined, kept: string[] = []): string {
    const pairs = [...kept];
    if (standard !== undefined && standard !== DrawingEdit.defaultStandard(size)) {
      pairs.push(`standard: ${renderString(standard)}`);
    }
    if (orientation !== undefined && orientation !== 'landscape') {
      pairs.push(`orientation: ${renderString(orientation)}`);
    }
    return pairs.length > 0 ? `{ ${pairs.join(', ')} }` : '';
  }

  private static sheetProblem(size: SheetSizeValue | undefined, standard: unknown, orientation: unknown): string | null {
    if (size !== undefined && !DrawingEdit.isSheetSize(size)) {
      return "a sheet's size is 'A0' to 'A4', 'A' to 'E', or { width, height } in millimetres";
    }
    if (standard !== undefined && standard !== 'iso' && standard !== 'asme') {
      return "a sheet's standard is 'iso' or 'asme'";
    }
    if (orientation !== undefined && orientation !== 'landscape' && orientation !== 'portrait') {
      return "a sheet's orientation is 'landscape' or 'portrait'";
    }
    return null;
  }

  private static addSheet(code: string, tree: TSTree, lines: string[], spec: Extract<DrawingEditSpec, { op: 'add-sheet' }>): DrawingEditResult {
    const fail = (error: string): DrawingEditResult => ({ newCode: code, error });
    const problem = DrawingEdit.sheetProblem(spec.size, spec.standard, spec.orientation);
    if (problem || spec.size === undefined) {
      return fail(problem ?? 'a new sheet needs its size');
    }
    if (typeof spec.size !== 'string' && spec.orientation !== undefined) {
      return fail('a size given as { width, height } is already lying or standing — leave the orientation out');
    }
    const body = DrawingEdit.drawingBody(tree);
    if (!body) {
      return fail("the file has no drawing('Name', () => { … }) to add a sheet to");
    }
    const name = spec.name?.trim() ? spec.name : DrawingEdit.nameFor(tree, 'Sheet', 'sheet');
    const options = DrawingEdit.sheetOptions(spec.size, spec.standard, spec.orientation);
    const text = `sheet(${DrawingEdit.sizeText(spec.size)}${options ? `, ${options}` : ''})${DrawingEdit.nameChain(name)};`;
    const lineBreak = DrawingEdit.lineBreakOf(code);
    const statements = body.namedChildren.filter((node) => node.type !== 'comment');
    const last = body.namedChildren[body.namedChildren.length - 1];
    if (!last) {
      // An empty body, `() => {}` on one line or with its brace on the next: opened onto lines of its own.
      const indent = indentOf(lines, body.startPosition.row);
      return {
        newCode: applySpliceEdits(code, [{ start: body.startIndex + 1, end: body.endIndex - 1, text: `${lineBreak}${indent}  ${text}${lineBreak}${indent}` }]),
        line: body.startPosition.row + 2,
      };
    }
    const indent = indentOf(lines, (statements[statements.length - 1] ?? last).startPosition.row);
    const end = DrawingEdit.lineEnd(code, last);
    // A blank line between the sheet before and this one.
    return {
      newCode: applySpliceEdits(code, [{ start: end, end, text: `${lineBreak}${lineBreak}${indent}${text}` }]),
      line: last.endPosition.row + 3,
    };
  }

  private static setSheet(code: string, tree: TSTree, lines: string[], spec: Extract<DrawingEditSpec, { op: 'set-sheet' }>): DrawingEditResult {
    const fail = (error: string): DrawingEditResult => ({ newCode: code, error });
    const problem = DrawingEdit.sheetProblem(spec.size, spec.standard, spec.orientation);
    if (problem) {
      return fail(problem);
    }
    const sheet = DrawingEdit.locateSheet(tree, lines, spec.line);
    if ('error' in sheet) {
      return fail(sheet.error);
    }
    const args = getArgumentsNode(sheet.root);
    const [sizeNode, optionsNode, ...others] = DrawingEdit.argsOf(sheet.root);
    if (!args || others.length > 0) {
      return fail('the sheet() statement is not written as sheet(size, options) — change it in the code');
    }

    // The size as written, and as it will be: the one asked for, else the one written.
    const writtenSize = sizeNode ? DrawingEdit.writtenSize(sizeNode) : null;
    const size: SheetSizeValue | null = spec.size ?? writtenSize;
    if (size === null) {
      return fail(sizeNode ? "the sheet's size is not written as a plain value — change it in the code" : 'the sheet() statement names no size');
    }

    // The options as written: `standard` and `orientation` are rewritten, any other is kept as it is.
    const written: { standard?: string; orientation?: string } = {};
    const kept: string[] = [];
    const opaque = new Set<string>();
    if (optionsNode) {
      if (optionsNode.type !== 'object') {
        return fail("the sheet's options are not written as a plain object — change them in the code");
      }
      for (const pair of optionsNode.namedChildren) {
        if (pair.type === 'comment') {
          continue;
        }
        const key = pair.type === 'pair' ? pair.childForFieldName('key') : null;
        const value = pair.type === 'pair' ? pair.childForFieldName('value') : null;
        const name = pair.type === 'shorthand_property_identifier' ? pair.text : key?.type === 'string' ? stringLiteralValue(key) : key?.text;
        if (name !== 'standard' && name !== 'orientation') {
          kept.push(pair.text);
          continue;
        }
        const literal = value ? stringLiteralValue(value) : null;
        if (literal !== null) {
          written[name] = literal;
        } else if (spec[name] === undefined) {
          // Written as an expression and not asked to change: it stays as it is.
          kept.push(pair.text);
          opaque.add(name);
        }
      }
    }

    // The standard the sheet has now — written, else its size's — stays unless
    // another is asked for: a resize from 'A3' to 'B' does not turn a first
    // angle sheet into a third angle one. `'ansi'` reads as `'asme'`.
    const effective = (standard: string | undefined, of: SheetSizeValue | null): string | undefined =>
      standard === 'ansi' ? 'asme' : standard ?? (of === null ? undefined : DrawingEdit.defaultStandard(of));
    const standard = spec.standard ?? (opaque.has('standard') ? undefined : effective(written.standard, writtenSize));
    if (typeof size !== 'string' && spec.orientation !== undefined) {
      return fail('a size given as { width, height } is already lying or standing — leave the orientation out');
    }
    const orientation = typeof size === 'string' ? spec.orientation ?? written.orientation : undefined;
    const options = DrawingEdit.sheetOptions(size, standard, orientation, kept);
    const sizeText = spec.size !== undefined || !sizeNode ? DrawingEdit.sizeText(size) : sizeNode.text;
    const text = `(${sizeText}${options ? `, ${options}` : ''})`;
    if (code.slice(args.startIndex, args.endIndex) === text) {
      return { newCode: code, line: sheet.call.startPosition.row + 1 };
    }
    return {
      newCode: applySpliceEdits(code, [{ start: args.startIndex, end: args.endIndex, text }]),
      line: sheet.call.startPosition.row + 1,
    };
  }

  /** The size a `sheet()` statement's first argument spells, or null for one that is no plain value. */
  private static writtenSize(node: TSNode): SheetSizeValue | null {
    const format = stringLiteralValue(node);
    if (format !== null) {
      return format;
    }
    if (node.type !== 'object') {
      return null;
    }
    const size: { width?: number; height?: number } = {};
    for (const pair of node.namedChildren) {
      const key = pair.type === 'pair' ? pair.childForFieldName('key')?.text : null;
      const value = pair.type === 'pair' ? pair.childForFieldName('value') : null;
      const number = value ? literalValueOf(value) : undefined;
      if ((key !== 'width' && key !== 'height') || typeof number !== 'number') {
        return null;
      }
      size[key] = number;
    }
    return size.width !== undefined && size.height !== undefined ? { width: size.width, height: size.height } : null;
  }
}

/** Words a variable cannot be. */
const RESERVED_WORDS = new Set([
  'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else',
  'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'let',
  'new', 'null', 'return', 'static', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void',
  'while', 'with', 'yield',
]);
