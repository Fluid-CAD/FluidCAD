// What the mouse writes about a view of a drawing: a dimension, a
// centerline, a center mark or a note inserted after the view's other
// annotations, the values of one set or taken off (where its value stands,
// how it is stated, what a note says), and one of its references written
// again — how a dangling one is attached to new geometry. Pure transforms
// of the file's text, as the view and sheet edits of `drawing-edit.ts` are,
// and carried the same way (`DrawingEditSpec`).
//
// A reference arrives as the text that follows its view's variable —
// `feature('Bore').internalFaces()` — already resolved against the model
// (`DrawingPicks`); this file only knows where it goes.

import {
  applySpliceEdits,
  ensureSymbolImport,
  getArgumentsNode,
  getJavaScriptParser,
  importLocalName,
  indentOf,
  namedImportBindings,
  removeSymbolImport,
  splitLines,
  walkTree,
  type SpliceEdit,
  type TSNode,
  type TSTree,
} from '../code-editor/index.ts';
import { countIdentifierUses } from '../code-editor/imports.ts';
import { isReferenceUse } from '../lint-fluid-js.ts';
import { StatementAnalysis } from '../statement-analysis.ts';
import { resolveStatement } from '../apply-feature-edit/producers/bindings.ts';
import { renderString } from '../part-catalog/insert-edit.ts';
import { ChainEdits } from './chain.ts';
import { DRAWING_MODULE, DrawingEdit, type DrawingEditResult, type Located } from './drawing-edit.ts';

/** The module a reference's filters are imported from: `edge()`, `face()`. */
export const FILTERS_MODULE = 'fluidcad/filters';

/** The statements written about a view, as `fluidcad/drawing` exports them. */
export type AnnotationCallee = 'dimension' | 'diameter' | 'radius' | 'angle' | 'centerline' | 'centerMark' | 'note';

export type DimensionOrientationValue = 'horizontal' | 'vertical' | 'aligned';

/**
 * A palette's changes of one annotation. A key left out is left as
 * written; `null` takes the call off the chain; a value is written — unless
 * it is what the annotation has without the call (`'aligned'`, an empty
 * prefix), when the call goes instead.
 */
export type AnnotationPropertyChanges = {
  /** Where the value stands, in the dimension's own frame, paper millimetres: `.labelAt(u, v)`. On a note, where its first line starts on the sheet: `.at(x, y)`. */
  labelAt?: [number, number] | null;
  /** A `dimension()` only. */
  orientation?: DimensionOrientationValue | null;
  /** An `angle()` only: `true` measures the sector beside the one that holds both lines (`.supplement()`); `false` or null takes the call off. */
  supplement?: boolean | null;
  /** How many decimals a dimension's value is stated to, 0 to 8. */
  precision?: number | null;
  prefix?: string | null;
  suffix?: string | null;
  /** What a note says, its lines parted by a line feed. */
  text?: string;
};

export type AnnotationEditSpec =
  /**
   * An annotation's statement, written after the last annotation of its
   * view, else at the end of the view's sheet. `references` are the texts
   * that follow the view's variable, which the view is bound to when it was
   * a bare statement; a note's one reference is its leader's. A note
   * without a leader names its sheet (`sheetLine`) instead of a view.
   */
  | {
    op: 'insert-annotation';
    callee: AnnotationCallee;
    viewLine?: number;
    sheetLine?: number;
    references: string[];
    /** A note's text. */
    text?: string;
    orientation?: DimensionOrientationValue;
    /** An `angle()` of the sector beside the one that holds both lines: `.supplement()`. */
    supplement?: boolean;
    labelAt?: [number, number];
    precision?: number;
    prefix?: string;
    suffix?: string;
    name?: string;
  }
  | { op: 'annotation-properties'; line: number; set: AnnotationPropertyChanges }
  /**
   * One reference of the annotation at `line` replaced: its `index`-th
   * argument — a note's leader — by `reference`, which hangs off the view
   * at `viewLine`.
   */
  | { op: 'reattach-annotation'; line: number; index: number; viewLine: number; reference: string };

/** An annotation's statement as its text reads. */
export type AnnotationInfo = {
  callee: AnnotationCallee;
  /** How many references it is written with: a note's leader counts as one. */
  references: number;
};

const ANNOTATIONS: readonly string[] = ['dimension', 'diameter', 'radius', 'angle', 'centerline', 'centerMark', 'note'];
const DIMENSIONS: readonly string[] = ['dimension', 'diameter', 'radius', 'angle'];
const ORIENTATIONS: readonly string[] = ['horizontal', 'vertical', 'aligned'];
/** How many references each statement takes, least and most; a note's is its leader's. */
const REFERENCES: Record<AnnotationCallee, [number, number]> = {
  dimension: [1, 2], diameter: [1, 1], radius: [1, 1], angle: [2, 2], centerline: [1, 2], centerMark: [1, 1], note: [0, 1],
};
/** The most decimals `.precision()` takes. */
const MOST_DECIMALS = 8;

export class AnnotationEdit extends StatementAnalysis {
  static isCallee(value: unknown): value is AnnotationCallee {
    return typeof value === 'string' && ANNOTATIONS.includes(value);
  }

  static isOrientation(value: unknown): value is DimensionOrientationValue {
    return typeof value === 'string' && ORIENTATIONS.includes(value);
  }

  static isPrecision(value: unknown): value is number {
    return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MOST_DECIMALS;
  }

  /** Whether `value` is a text a value is stated with: one line. */
  static isAffix(value: unknown): value is string {
    return typeof value === 'string' && !/[\r\n]/.test(value);
  }

  static async apply(code: string, tree: TSTree, lines: string[], spec: AnnotationEditSpec): Promise<DrawingEditResult> {
    switch (spec.op) {
      case 'insert-annotation':
        return AnnotationEdit.insert(code, tree, lines, spec);
      case 'annotation-properties':
        return AnnotationEdit.properties(code, tree, lines, spec);
      case 'reattach-annotation':
        return AnnotationEdit.reattach(code, tree, lines, spec);
    }
  }

  /** The annotation at `line` of `code`: what it is and how many references it has; null for any other line. */
  static async at(code: string, line: number): Promise<AnnotationInfo | null> {
    const parser = await getJavaScriptParser();
    const tree = parser.parse(code);
    const found = AnnotationEdit.locate(tree, splitLines(code), line);
    if ('error' in found) {
      return null;
    }
    const references = found.callee === 'note'
      ? (new ChainEdits(code, found.located.call).has('leader') ? 1 : 0)
      : DrawingEdit.argsOf(found.located.root).length;
    return { callee: found.callee, references };
  }

  // ---------------------------------------------------------------------------
  // Finding statements
  // ---------------------------------------------------------------------------

  /** The annotation's statement at `line` with the statement it is as `fluidcad/drawing` names it, whatever the file imports it as. */
  private static locate(tree: TSTree, lines: string[], line: number): { located: Located; callee: AnnotationCallee } | { error: string } {
    const located = DrawingEdit.locate(tree, lines, line);
    const binding = located ? namedImportBindings(tree).get(located.callee) : undefined;
    if (!located || binding?.source !== DRAWING_MODULE || !AnnotationEdit.isCallee(binding.imported)) {
      return { error: `line ${line} is not a dimension, a centerline, a center mark or a note — the code changed since the drawing was rendered` };
    }
    return { located, callee: binding.imported };
  }

  /**
   * The variable the view at `viewLine` is named by, and the edit that
   * binds it when it was a bare statement — the name `DrawingEdit` gives a
   * view a projected view is made of: its orientation when that is a free
   * word (`front`), else `view1`, `view2`, ….
   */
  private static viewVariable(tree: TSTree, lines: string[], viewLine: number): { view: Located; variable: string; binding: SpliceEdit[] } | { error: string } {
    const view = DrawingEdit.locateView(tree, lines, viewLine);
    if ('error' in view) {
      return view;
    }
    const bound = resolveStatement(view.call);
    if ('error' in bound) {
      return { error: bound.error.replace('the producing call', 'the view') };
    }
    if (bound.varName !== null) {
      return { view, variable: bound.varName, binding: [] };
    }
    const variable = DrawingEdit.variableFor(tree, view);
    return { view, variable, binding: [{ start: bound.statement.startIndex, end: bound.statement.startIndex, text: `const ${variable} = ` }] };
  }

  /** The statements that follow `statement` in its block, up to the next `sheet()`: the rest of its sheet. */
  private static restOfSheet(statement: TSNode): TSNode[] {
    const siblings = (statement.parent?.namedChildren ?? []).filter((node) => node.type !== 'comment');
    const from = siblings.findIndex((node) => node.startIndex === statement.startIndex);
    const rest: TSNode[] = [];
    for (const sibling of from < 0 ? [] : siblings.slice(from + 1)) {
      if (DrawingEdit.statementCallee(sibling) === 'sheet') {
        break;
      }
      rest.push(sibling);
    }
    return rest;
  }

  /**
   * The statements among `rest` written about the view bound to
   * `variable`: those that read it, or a reference of it held in a variable
   * (`const bore = top.feature('Bore').internalFaces()`), the holder
   * included. A view projected from it is another view, and what is
   * written about that one is not about this.
   */
  private static about(tree: TSTree, rest: TSNode[], variable: string): TSNode[] {
    const family = new Set([variable]);
    const about: TSNode[] = [];
    for (const statement of rest) {
      const kind = DrawingEdit.rowKindOf(tree, DrawingEdit.statementCallee(statement));
      if (kind === 'view' || kind === 'projected-view' || kind === 'sheet' || ![...family].some((name) => AnnotationEdit.reads(statement, name))) {
        continue;
      }
      for (const name of AnnotationEdit.declaredNames(statement)) {
        family.add(name);
      }
      about.push(statement);
    }
    return about;
  }

  /** Whether `statement` reads the variable `name`. */
  private static reads(statement: TSNode, name: string): boolean {
    for (const node of walkTree(statement)) {
      if (node.type === 'identifier' && node.text === name && isReferenceUse(node)) {
        return true;
      }
    }
    return false;
  }

  /** `text` with its filter makers spelled as the file binds them, and the file's text with the imports they need. */
  private static async withFilters(code: string, texts: string[]): Promise<{ code: string; texts: string[] }> {
    let out = code;
    let written = texts;
    for (const maker of ['edge', 'face']) {
      const call = new RegExp(`\\b${maker}\\(`, 'g');
      if (!texts.some((text) => new RegExp(`\\b${maker}\\(`).test(text))) {
        continue;
      }
      const local = await importLocalName(out, maker, FILTERS_MODULE);
      if (local !== maker) {
        written = written.map((text) => text.replace(call, `${local}(`));
      }
      out = await ensureSymbolImport(out, maker, FILTERS_MODULE, local);
    }
    return { code: out, texts: written };
  }

  private static coordinates(at: [number, number]): string {
    return `${DrawingEdit.number(at[0], 2)}, ${DrawingEdit.number(at[1], 2)}`;
  }

  // ---------------------------------------------------------------------------
  // Insert
  // ---------------------------------------------------------------------------

  private static async insert(code: string, tree: TSTree, lines: string[], spec: Extract<AnnotationEditSpec, { op: 'insert-annotation' }>): Promise<DrawingEditResult> {
    const fail = (error: string): DrawingEditResult => ({ newCode: code, error });
    if (!AnnotationEdit.isCallee(spec.callee)) {
      return fail(`${JSON.stringify(spec.callee)} is no annotation of a drawing`);
    }
    const references = spec.references ?? [];
    const [least, most] = REFERENCES[spec.callee];
    if (!Array.isArray(references) || references.length < least || references.length > most || !references.every((reference) => typeof reference === 'string' && reference.trim() !== '')) {
      return fail(`${spec.callee}() takes ${least === most ? least : `${least} or ${most}`} reference${most === 1 ? '' : 's'}`);
    }
    const note = spec.callee === 'note';
    const dimension = DIMENSIONS.includes(spec.callee);
    if (note && (typeof spec.text !== 'string' || spec.text.trim() === '')) {
      return fail('a note needs its text');
    }
    if (spec.labelAt !== undefined && (!DrawingEdit.isPoint(spec.labelAt) || (!note && !dimension))) {
      return fail(note ? 'a note is placed by two finite numbers of millimetres' : dimension ? 'a value is placed by two finite numbers of millimetres' : `${spec.callee}() has no value to place`);
    }
    if (spec.orientation !== undefined && (!AnnotationEdit.isOrientation(spec.orientation) || spec.callee !== 'dimension')) {
      return fail("only a dimension() measures 'horizontal', 'vertical' or 'aligned'");
    }
    if (spec.supplement !== undefined && (typeof spec.supplement !== 'boolean' || (spec.supplement && spec.callee !== 'angle'))) {
      return fail('only an angle() has a supplement');
    }
    if ((spec.precision !== undefined || spec.prefix !== undefined || spec.suffix !== undefined) && !dimension) {
      return fail(`${spec.callee}() states no value: it takes no precision, prefix or suffix`);
    }
    if (spec.precision !== undefined && !AnnotationEdit.isPrecision(spec.precision)) {
      return fail(`precision is the number of decimals to state, 0 to ${MOST_DECIMALS}`);
    }
    if ((spec.prefix !== undefined && !AnnotationEdit.isAffix(spec.prefix)) || (spec.suffix !== undefined && !AnnotationEdit.isAffix(spec.suffix))) {
      return fail('a prefix and a suffix are texts of one line');
    }

    // Where it goes: after the last annotation written about its view, else at the end of the view's sheet.
    const edits: SpliceEdit[] = [];
    let variable: string | null = null;
    let anchor: TSNode;
    let indentRow: number;
    if (references.length > 0) {
      if (spec.viewLine === undefined) {
        return fail('a reference needs the view it is picked in');
      }
      const named = AnnotationEdit.viewVariable(tree, lines, spec.viewLine);
      if ('error' in named) {
        return fail(named.error);
      }
      variable = named.variable;
      edits.push(...named.binding);
      const own = DrawingEdit.blockStatementOf(named.view.statement);
      const rest = AnnotationEdit.restOfSheet(own);
      const about = AnnotationEdit.about(tree, rest, named.variable);
      anchor = about[about.length - 1] ?? rest[rest.length - 1] ?? own;
      indentRow = own.startPosition.row;
    } else {
      if (spec.sheetLine === undefined) {
        return fail('a note without a leader needs the sheet it is written on');
      }
      const sheet = DrawingEdit.locateSheet(tree, lines, spec.sheetLine);
      if ('error' in sheet) {
        return fail(sheet.error);
      }
      const own = DrawingEdit.sheetStatements(sheet);
      anchor = own[own.length - 1] ?? sheet.statement;
      indentRow = sheet.statement.startPosition.row;
    }

    const local = await importLocalName(code, spec.callee, DRAWING_MODULE);
    const filtered = await AnnotationEdit.withFilters(code, references);
    const written = filtered.texts.map((reference) => `${variable}.${reference}`);
    const text = (note ? `${local}(${renderString(spec.text!)})` : `${local}(${written.join(', ')})`)
      + (spec.orientation !== undefined && spec.orientation !== 'aligned' ? `.${spec.orientation}()` : '')
      + (spec.supplement === true ? '.supplement()' : '')
      + (spec.labelAt ? `.${note ? 'at' : 'labelAt'}(${AnnotationEdit.coordinates(spec.labelAt)})` : '')
      + (note && written.length > 0 ? `.leader(${written[0]})` : '')
      + (spec.precision !== undefined ? `.precision(${spec.precision})` : '')
      + (spec.prefix ? `.prefix(${renderString(spec.prefix)})` : '')
      + (spec.suffix ? `.suffix(${renderString(spec.suffix)})` : '')
      + (spec.name?.trim() ? DrawingEdit.nameChain(spec.name) : '')
      + ';';
    const end = DrawingEdit.lineEnd(code, anchor);
    edits.push({ start: end, end, text: `${DrawingEdit.lineBreakOf(code)}${indentOf(lines, indentRow)}${text}` });
    let out = applySpliceEdits(code, edits);
    const line = anchor.endPosition.row + 2;
    const before = splitLines(out).length;
    out = (await AnnotationEdit.withFilters(out, references)).code;
    out = await ensureSymbolImport(out, spec.callee, DRAWING_MODULE, local);
    return { newCode: out, line: line + (splitLines(out).length - before) };
  }

  // ---------------------------------------------------------------------------
  // Properties
  // ---------------------------------------------------------------------------

  private static properties(code: string, tree: TSTree, lines: string[], spec: Extract<AnnotationEditSpec, { op: 'annotation-properties' }>): DrawingEditResult {
    const fail = (error: string): DrawingEditResult => ({ newCode: code, error });
    const found = AnnotationEdit.locate(tree, lines, spec.line);
    if ('error' in found) {
      return fail(found.error);
    }
    const set = spec.set;
    if (!set || typeof set !== 'object' || Array.isArray(set)) {
      return fail('no property to set');
    }
    const { located, callee } = found;
    const note = callee === 'note';
    const dimension = DIMENSIONS.includes(callee);
    const chain = new ChainEdits(code, located.call);

    if (set.labelAt !== undefined) {
      if (!note && !dimension) {
        return fail(`${callee}() has no value to place`);
      }
      if (set.labelAt === null) {
        chain.remove(note ? 'at' : 'labelAt');
      } else if (!DrawingEdit.isPoint(set.labelAt)) {
        return fail(note ? 'a note is placed by two finite numbers of millimetres' : 'a value is placed by two finite numbers of millimetres');
      } else {
        chain.set(note ? 'at' : 'labelAt', AnnotationEdit.coordinates(set.labelAt));
      }
    }
    if (set.orientation !== undefined) {
      if (callee !== 'dimension') {
        return fail(`only a dimension() measures across, up or along — ${callee}() has no orientation`);
      }
      if (set.orientation !== null && !AnnotationEdit.isOrientation(set.orientation)) {
        return fail("orientation is 'horizontal', 'vertical' or 'aligned'");
      }
      // One of the three is in force: the others go, and 'aligned' is what a dimension does without a call.
      for (const method of ORIENTATIONS) {
        if (method !== set.orientation || method === 'aligned') {
          chain.remove(method);
        }
      }
      if (set.orientation !== null && set.orientation !== 'aligned') {
        chain.set(set.orientation, '');
      }
    }
    if (set.supplement !== undefined) {
      if (callee !== 'angle') {
        return fail(`only an angle() has a supplement — ${callee}() measures no sector`);
      }
      if (set.supplement !== null && typeof set.supplement !== 'boolean') {
        return fail('supplement is true or false');
      }
      if (set.supplement === true) {
        chain.set('supplement', '');
      } else {
        chain.remove('supplement');
      }
    }
    if (set.precision !== undefined) {
      if (!dimension) {
        return fail(`${callee}() states no value: it has no precision`);
      }
      if (set.precision === null) {
        chain.remove('precision');
      } else if (!AnnotationEdit.isPrecision(set.precision)) {
        return fail(`precision is the number of decimals to state, 0 to ${MOST_DECIMALS}`);
      } else {
        chain.set('precision', String(set.precision));
      }
    }
    for (const affix of ['prefix', 'suffix'] as const) {
      const value = set[affix];
      if (value === undefined) {
        continue;
      }
      if (!dimension) {
        return fail(`${callee}() states no value: it has no ${affix}`);
      }
      if (value === null || value === '') {
        chain.remove(affix);
      } else if (!AnnotationEdit.isAffix(value)) {
        return fail(`a ${affix} is a text of one line`);
      } else {
        chain.set(affix, renderString(value));
      }
    }
    if (set.text !== undefined) {
      if (!note) {
        return fail(`only a note has a text — ${callee}() states what it measures`);
      }
      if (typeof set.text !== 'string' || set.text.trim() === '') {
        return fail('a note needs its text');
      }
      const args = getArgumentsNode(located.root);
      const [first, ...others] = DrawingEdit.argsOf(located.root);
      if (!args || others.length > 0) {
        return fail('the note() statement is not written as note(text) — change it in the code');
      }
      chain.add(first
        ? { start: first.startIndex, end: first.endIndex, text: renderString(set.text) }
        : { start: args.startIndex, end: args.endIndex, text: `(${renderString(set.text)})` });
    }
    const edits = chain.collected().filter((edit) => code.slice(edit.start, edit.end) !== edit.text);
    return { newCode: applySpliceEdits(code, edits), line: located.call.startPosition.row + 1 };
  }

  // ---------------------------------------------------------------------------
  // Re-attach
  // ---------------------------------------------------------------------------

  private static async reattach(code: string, tree: TSTree, lines: string[], spec: Extract<AnnotationEditSpec, { op: 'reattach-annotation' }>): Promise<DrawingEditResult> {
    const fail = (error: string): DrawingEditResult => ({ newCode: code, error });
    if (typeof spec.reference !== 'string' || spec.reference.trim() === '') {
      return fail('no reference to attach');
    }
    const found = AnnotationEdit.locate(tree, lines, spec.line);
    if ('error' in found) {
      return fail(found.error);
    }
    const { located, callee } = found;
    const named = AnnotationEdit.viewVariable(tree, lines, spec.viewLine);
    if ('error' in named) {
      return fail(named.error);
    }
    if (named.view.statement.startIndex > located.statement.startIndex) {
      return fail('the view is written after the annotation — move the annotation below its view in the code');
    }
    const filtered = await AnnotationEdit.withFilters(code, [spec.reference]);
    const written = `${named.variable}.${filtered.texts[0]}`;
    const edits: SpliceEdit[] = [...named.binding];
    let replaced = '';
    if (callee === 'note') {
      if (spec.index !== 0) {
        return fail('a note has one leader');
      }
      const chain = new ChainEdits(code, located.call);
      replaced = chain.links('leader').map((link) => code.slice(link.argsStart, link.argsEnd)).join(' ');
      edits.push(...chain.set('leader', written).collected());
    } else {
      const args = DrawingEdit.argsOf(located.root);
      const target = Number.isInteger(spec.index) ? args[spec.index] : undefined;
      if (!target) {
        return fail(`${callee}() at line ${spec.line} has ${args.length} reference${args.length === 1 ? '' : 's'}: there is no reference ${spec.index + 1} to attach`);
      }
      replaced = target.text;
      edits.push({ start: target.startIndex, end: target.endIndex, text: written });
    }
    let out = applySpliceEdits(code, edits);
    const line = located.call.startPosition.row + 1;
    const before = splitLines(out).length;
    out = (await AnnotationEdit.withFilters(out, [spec.reference])).code;
    // A filter maker only the reference that went called is no longer imported.
    const parser = await getJavaScriptParser();
    for (const [localName, binding] of namedImportBindings(tree)) {
      if (binding.source === FILTERS_MODULE && new RegExp(`\\b${localName}\\(`).test(replaced) && countIdentifierUses(parser.parse(out), localName) === 0) {
        out = await removeSymbolImport(out, binding.imported, binding.source);
      }
    }
    return { newCode: out, line: line + (splitLines(out).length - before) };
  }
}
