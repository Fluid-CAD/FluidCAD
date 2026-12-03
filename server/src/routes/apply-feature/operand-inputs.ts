// One curve or surface operand row's request input, as every operand-taking route reads it.

import type {
  ApplyFeatureEditSpec,
  EndSpec,
  KeptOperand,
  OperandEditPick,
  OperandPick,
  OperandRowKind,
  RowEdit,
  RowEdits,
  RowPick,
  RowPicks,
} from '../../apply-feature-edit/index.ts';
import { normalizePath } from '../../normalize-path.ts';
import { isKeepSlot } from './validate/common.ts';
import type { Pick, VertexPick } from './picks.ts';

/**
 * One pick of a curve or surface operand row on the wire, as the dialog's
 * row holds it (`OperandSlotControl.picks()`): a whole object by its
 * statement's call site — a surface in a surface row, a sketch or a curve in
 * a curve row — or an edge (a curve row) or a face (a surface row) of a body
 * by its viewport address; in a guide row, an edge or a vertex; in a curve
 * or a guide row, one entity of a sketch on its own
 * ({@link SketchEntityInput}), and the edges of one curve as one pick
 * ({@link EdgesInput}). The preview takes the same list (`GhostOperandRef`,
 * `GhostGuideRef`, the column aside — a sketch entity there by its own
 * statement), so a dialog sends one list to both.
 */
export type OperandInput =
  | { kind: 'statement'; filePath: string; line: number; column: number }
  | { kind: 'edge' | 'face'; shapeId: string; index: number }
  | { kind: 'vertex'; shapeId: string; index: number }
  | EdgesInput
  | SketchEntityInput;

/**
 * Several edges of one shape picked as one, in a curve or a guide row: one
 * curve of a curve object that holds several (the two loops of an
 * intersection), every edge of its wire by the wire's shapeId and each
 * edge's index in it. It is one pick — one element of an ordered row, where
 * a lone edge is an element of its own: its edges are synthesized together
 * into the one selector that names them through the object, a filter of
 * its `edges` bucket where one tells the curve apart
 * (`ic.edges(edge().open())`), else their indices (`ic.edges(1, 2)`). In a
 * row resolved together it is its edges given one by one.
 */
export type EdgesInput = { kind: 'edges'; shapeId: string; indices: number[] };

/** A statement by its call site. */
type StatementLoc = { filePath: string; line: number; column: number };

/**
 * One entity of a sketch picked on its own, on the wire: the sketch
 * statement it is drawn in and the entity's own statement, each by call
 * site. It is written through the sketch's return value
 * (`s.geometries.l1`), which the transform exports first.
 */
export type SketchEntityInput = { kind: 'sketch-entity'; sketch: StatementLoc; entity: StatementLoc };

/**
 * One element of a row an edit replaces, on the wire: a new pick, or one of
 * the statement's own operands kept as written, by its place in the row —
 * `{kind: "verbatim", sourceIndex}`, as an edited loft names a profile it
 * keeps. The elements come in the order the statement is to hold them.
 */
export type OperandEditInput = OperandInput | KeptOperand;

/** What each row of an operand-row tool takes, by row, in argument order (`OperandRows.kinds`). */
export type RowKinds<R extends string> = Readonly<Record<R, OperandRowKind>>;

/** Each row's picks on the wire, by row. */
export type RowInputs<R extends string> = Record<R, OperandInput[]>;

/** The rows an edit replaces, by row, each its elements in their new order; a kept row is absent. */
export type RowEditInputs<R extends string> = Partial<Record<R, OperandEditInput[]>>;

/** One element of a request's row, as sent. */
type RawInput = {
  kind?: unknown; filePath?: unknown; line?: unknown; column?: unknown; shapeId?: unknown; index?: unknown; sourceIndex?: unknown;
  sketch?: unknown; entity?: unknown; indices?: unknown;
};

/** What each kind of row takes, as a refusal says it. */
const TAKES = { curve: 'curves and edges', surface: 'surfaces and faces', guide: 'curves, edges and points' } as const;

/** The entities each kind of row takes by their viewport address. */
const ENTITIES = { curve: ['edge'], surface: ['face'], guide: ['edge', 'vertex'] } as const;

/** What a picked entity is, as a refusal says it. */
const ENTITY_NAMES = { edge: 'an edge', face: 'a face', vertex: 'a vertex' } as const;

/**
 * Names the picked vertices of a guide row as points, in pick order
 * (`EndInputs.points`); null once it has refused the request.
 */
export type PointSynthesis = (vertices: VertexPick[]) => Promise<EndSpec[] | null>;

/** The producer list an arm builds and the merge that folds a statement into it once (see `makeProducerMerger`). */
type ProducerMerger = {
  producers: ApplyFeatureEditSpec['producers'];
  merge: (producer: ApplyFeatureEditSpec['producers'][number]) => number;
};

/**
 * The picks of a curve or surface operand row: read off a request, and
 * resolved into the {@link OperandPick}s a statement writes — whole objects
 * bound as producers, edges and faces synthesized into selector parts.
 */
export class OperandInputs {
  /**
   * Reads `raw` as the picks of the row `slot`: a non-empty list, each a
   * statement by call site or an entity of the row's kind. An `optional`
   * row may hold none, absent or an empty list. The refusal names the slot.
   */
  static validate(raw: unknown, kind: OperandRowKind, slot: string, optional = false): OperandInput[] | { error: string } {
    if (optional && (raw === undefined || raw === null)) {
      return [];
    }
    if (!Array.isArray(raw) || (raw.length === 0 && !optional)) {
      return { error: OperandInputs.emptyError(kind, slot, optional) };
    }
    const inputs: OperandInput[] = [];
    for (const pick of raw as RawInput[]) {
      const input = OperandInputs.read(pick, kind, slot);
      if ('error' in input) {
        return input;
      }
      inputs.push(input);
    }
    return inputs;
  }

  /**
   * Reads `raw` as the elements an edit replaces the row `slot` with: a
   * non-empty list, each a pick as {@link validate} reads one or one of the
   * statement's own operands kept, `{kind: "verbatim", sourceIndex}`. An
   * `optional` row may be replaced with an empty list: the row then holds
   * nothing. The refusal names the slot.
   */
  static validateEdit(raw: unknown, kind: OperandRowKind, slot: string, optional = false): OperandEditInput[] | { error: string } {
    if (!Array.isArray(raw) || (raw.length === 0 && !optional)) {
      return { error: OperandInputs.emptyError(kind, slot, optional) };
    }
    const inputs: OperandEditInput[] = [];
    for (const pick of raw as RawInput[]) {
      if (pick?.kind === 'verbatim') {
        if (!Number.isInteger(pick.sourceIndex) || (pick.sourceIndex as number) < 0) {
          return { error: `${slot} keeps an operand without its {sourceIndex}` };
        }
        inputs.push({ kind: 'verbatim', sourceIndex: pick.sourceIndex as number });
        continue;
      }
      const input = OperandInputs.read(pick, kind, slot);
      if ('error' in input) {
        return input;
      }
      inputs.push(input);
    }
    return inputs;
  }

  /** The refusal of a row that is no list, or an empty one where the row must hold a pick. */
  private static emptyError(kind: OperandRowKind, slot: string, optional: boolean): string {
    const entities = ENTITIES[kind].map(entity => `"${entity}"`).join('|');
    return `${slot} must be a ${optional ? '' : 'non-empty '}list of picks: {kind: "statement", filePath, line, column} or {kind: ${entities}, shapeId, index}`;
  }

  /**
   * One pick of the row `slot`: a statement by call site, an entity of the
   * row's kind, or — in a curve or a guide row — one entity of a sketch, or
   * the edges of one curve.
   */
  private static read(pick: RawInput | null | undefined, kind: OperandRowKind, slot: string): OperandInput | { error: string } {
    if (pick?.kind === 'statement') {
      const loc = OperandInputs.loc(pick);
      return loc ? { kind: 'statement', ...loc } : { error: `${slot} holds a statement pick without its {filePath, line, column}` };
    }
    if (pick?.kind === 'sketch-entity') {
      if (kind === 'surface') {
        return { error: `${slot} takes ${TAKES[kind]}, not an entity of a sketch` };
      }
      const sketch = OperandInputs.loc(pick.sketch);
      const entity = OperandInputs.loc(pick.entity);
      if (!sketch || !entity) {
        return { error: `${slot} holds a sketch entity pick without its {sketch, entity} call sites` };
      }
      if (normalizePath(sketch.filePath) !== normalizePath(entity.filePath)) {
        return { error: `${slot} holds a sketch entity that is not in its sketch's file` };
      }
      return { kind: 'sketch-entity', sketch, entity };
    }
    if (pick?.kind === 'edges') {
      if (!(ENTITIES[kind] as readonly string[]).includes('edge')) {
        return { error: `${slot} takes ${TAKES[kind]}, not edges` };
      }
      const indices = pick.indices;
      if (typeof pick.shapeId !== 'string' || pick.shapeId.length === 0 || !Array.isArray(indices) || indices.length === 0
        || !indices.every(index => Number.isInteger(index) && index >= 0)) {
        return { error: `${slot} holds an edges pick without its {shapeId, indices}` };
      }
      return { kind: 'edges', shapeId: pick.shapeId, indices: [...new Set(indices as number[])] };
    }
    if (pick?.kind === 'edge' || pick?.kind === 'face' || pick?.kind === 'vertex') {
      if (!(ENTITIES[kind] as readonly string[]).includes(pick.kind)) {
        return { error: `${slot} takes ${TAKES[kind]}, not ${ENTITY_NAMES[pick.kind]}` };
      }
      if (typeof pick.shapeId !== 'string' || pick.shapeId.length === 0
        || !Number.isInteger(pick.index) || (pick.index as number) < 0) {
        return { error: `${slot} holds a ${pick.kind} pick without its {shapeId, index}` };
      }
      return { kind: pick.kind, shapeId: pick.shapeId, index: pick.index as number } as OperandInput;
    }
    return { error: `${slot} holds a pick of an unknown kind` };
  }

  /** `raw` as a statement's call site, the column 0 when it carries none; null when it names no file and line. */
  private static loc(raw: unknown): StatementLoc | null {
    const loc = raw as { filePath?: unknown; line?: unknown; column?: unknown } | null | undefined;
    if (typeof loc?.filePath !== 'string' || loc.filePath.length === 0 || !Number.isInteger(loc.line) || (loc.line as number) < 1) {
      return null;
    }
    const column = Number.isInteger(loc.column) && (loc.column as number) >= 0 ? loc.column as number : 0;
    return { filePath: loc.filePath, line: loc.line as number, column };
  }

  /**
   * Reads a create request's rows: each row's field of `body`, by its name,
   * as the picks of its kind ({@link validate}), the rows of `optional`
   * (`OperandRows.optional`) allowed to hold none. The first refusal, in
   * row order, is the answer.
   */
  static validateRows<R extends string>(body: unknown, kinds: RowKinds<R>, optional: readonly R[] = []): RowInputs<R> | { error: string } {
    const rows = {} as RowInputs<R>;
    for (const row of rowNames(kinds)) {
      const inputs = OperandInputs.validate(fieldOf(body, row), kinds[row], row, optional.includes(row));
      if ('error' in inputs) {
        return inputs;
      }
      rows[row] = inputs;
    }
    return rows;
  }

  /**
   * Reads an edit request's rows: a row absent or `{kind: "keep"}` keeps
   * the statement's own argument and is left out; any other is the row's
   * new elements, in their new order ({@link validateEdit}) — picks as a
   * create's row holds them, and operands of the statement kept as written
   * — none at all for a row of `optional` (`OperandRows.optional`) the edit
   * empties.
   */
  static validateRowEdits<R extends string>(body: unknown, kinds: RowKinds<R>, optional: readonly R[] = []): RowEditInputs<R> | { error: string } {
    const rows: RowEditInputs<R> = {};
    for (const row of rowNames(kinds)) {
      const raw = fieldOf(body, row);
      if (isKeepSlot(raw)) {
        continue;
      }
      const inputs = OperandInputs.validateEdit(raw, kinds[row], row, optional.includes(row));
      if ('error' in inputs) {
        return inputs;
      }
      rows[row] = inputs;
    }
    return rows;
  }

  /** Whether any row picks an edge, a face or a vertex — what needs synthesis (and, in an edit, a boundary). */
  static rowsPickGeometry(rows: Partial<Record<string, OperandEditInput[]>>): boolean {
    return Object.values(rows).some(inputs => inputs !== undefined && OperandInputs.picksGeometry(inputs));
  }

  /** The call sites of the whole objects the rows pick, row by row in pick order. */
  static rowStatements(rows: Partial<Record<string, OperandEditInput[]>> | undefined): { filePath: string; line: number; column: number }[] {
    return Object.values(rows ?? {}).flatMap(inputs => inputs === undefined ? [] : OperandInputs.statements(inputs));
  }

  /**
   * Every row's picks ({@link resolveElements}), in row order, through one
   * merger and one synthesis, told which row it synthesizes; null once
   * `synthesize` has refused the request. The rows of `ordered`
   * (`OperandRows.ordered`) are resolved pick by pick; `points` names the
   * vertices of the guide rows `G`.
   */
  static async resolveRows<R extends string, G extends R = never>(
    rows: RowInputs<R>,
    kinds: RowKinds<R>,
    merger: ProducerMerger,
    synthesize: (picks: Pick[], row: R) => Promise<number[] | null> | number[] | null,
    ordered: readonly R[] = [],
    points?: PointSynthesis,
  ): Promise<RowPicks<R, NoInfer<G>> | null> {
    const picks = {} as Record<R, RowPick[]>;
    for (const row of rowNames(kinds)) {
      // No kept operand goes in, so none comes out.
      const resolved = await OperandInputs.resolveElements(
        rows[row], kinds[row], merger, entities => synthesize(entities, row), ordered.includes(row), points,
      );
      if (!resolved) {
        return null;
      }
      picks[row] = resolved as RowPick[];
    }
    return picks as RowPicks<R, G>;
  }

  /**
   * An edit's replaced rows as the edit spec writes them — each `{kind:
   * "picks"}` with its elements resolved ({@link resolve}; an operand the
   * statement keeps stays in its place), in row order; a kept row is left
   * out. Null once `synthesize` has refused the request. The rows of
   * `ordered` (`OperandRows.ordered`) are resolved pick by pick; `points`
   * names the vertices of the guide rows `G`.
   */
  static async resolveRowEdits<R extends string, G extends R = never>(
    rows: RowEditInputs<R>,
    kinds: RowKinds<R>,
    merger: ProducerMerger,
    synthesize: (picks: Pick[]) => Promise<number[] | null> | number[] | null,
    ordered: readonly R[] = [],
    points?: PointSynthesis,
  ): Promise<RowEdits<R, NoInfer<G>> | null> {
    const edits: Partial<Record<R, RowEdit>> = {};
    for (const row of rowNames(kinds)) {
      const inputs = rows[row];
      if (!inputs) {
        continue;
      }
      const picks = await OperandInputs.resolveElements(inputs, kinds[row], merger, synthesize, ordered.includes(row), points);
      if (!picks) {
        return null;
      }
      edits[row] = { kind: 'picks', picks };
    }
    return edits as RowEdits<R, G>;
  }

  /** Whether any of the inputs is an edge, a face, a curve's edges or a vertex — what needs synthesis (and, in an edit, a boundary). */
  static picksGeometry(inputs: OperandEditInput[]): boolean {
    return inputs.some(input => input.kind === 'edge' || input.kind === 'face' || input.kind === 'edges' || input.kind === 'vertex');
  }

  /**
   * The call sites of the statements the inputs name, in pick order: the
   * whole objects, and the sketches the picked entities are drawn in.
   */
  static statements(inputs: OperandEditInput[]): StatementLoc[] {
    return inputs.flatMap((input): StatementLoc[] => {
      if (input.kind === 'sketch-entity') {
        return [input.sketch];
      }
      return input.kind === 'statement' ? [{ filePath: input.filePath, line: input.line, column: input.column }] : [];
    });
  }

  /**
   * The picks the inputs come to, in pick order: a whole object as a
   * producer merged into `merger` — typed as a curve (`wire`) or a surface,
   * which it then is for every part that also reads it — and the edges or
   * faces — a curve's edges among them ({@link EdgesInput}) — synthesized
   * together by `synthesize`, whose selector parts stand where the first of
   * them was picked. With `each` — an ordered row, whose picks are each an
   * argument of their own — every pick is synthesized on its own (together,
   * the picks of one body merge into one selector) and stands where it was
   * picked: a lone edge, or a curve's edges together, its one selector the
   * one element; a pick given twice counts once, where it is first given.
   * An entity of a sketch stands where it was picked,
   * by its sketch — bound as a producer — and its own line, for the
   * transform's staging to export. `synthesize` answers the indices of the
   * parts it added, or null once it has refused the request; null is
   * passed on.
   */
  static async resolve(
    inputs: OperandInput[],
    kind: 'curve' | 'surface',
    merger: ProducerMerger,
    synthesize: (picks: Pick[]) => Promise<number[] | null> | number[] | null,
    each = false,
  ): Promise<OperandPick[] | null> {
    // No kept operand goes in, so none comes out.
    return await OperandInputs.resolveElements(inputs, kind, merger, synthesize, each) as OperandPick[] | null;
  }

  /**
   * {@link resolve} for the elements an edit replaces a row with: an
   * operand the statement keeps stays as it is, in its place among the
   * picks. The vertices of a guide row are named in one pass by `points`
   * and stand, as points, where they were picked.
   */
  static async resolveElements(
    inputs: OperandEditInput[],
    kind: 'curve' | 'surface',
    merger: ProducerMerger,
    synthesize: (picks: Pick[]) => Promise<number[] | null> | number[] | null,
    each?: boolean,
  ): Promise<OperandEditPick[] | null>;

  static async resolveElements(
    inputs: OperandEditInput[],
    kind: OperandRowKind,
    merger: ProducerMerger,
    synthesize: (picks: Pick[]) => Promise<number[] | null> | number[] | null,
    each?: boolean,
    points?: PointSynthesis,
  ): Promise<(RowPick | KeptOperand)[] | null>;

  static async resolveElements(
    inputs: OperandEditInput[],
    kind: OperandRowKind,
    merger: ProducerMerger,
    synthesize: (picks: Pick[]) => Promise<number[] | null> | number[] | null,
    each = false,
    points?: PointSynthesis,
  ): Promise<(RowPick | KeptOperand)[] | null> {
    const given = each ? OperandInputs.distinct(inputs) : inputs;
    // The entities a pick of geometry names: an edge or a face, or every edge of a curve.
    const entitiesOf = (input: OperandEditInput): Pick[] => {
      if (input.kind === 'edges') {
        return input.indices.map(index => ({ shapeId: input.shapeId, sub: { type: 'edge' as const, index } }));
      }
      return input.kind === 'edge' || input.kind === 'face' ? [{ shapeId: input.shapeId, sub: { type: input.kind, index: input.index } }] : [];
    };
    const selectorsOf = async (entities: Pick[]): Promise<OperandPick[] | null> => {
      const parts = await synthesize(entities);
      return parts === null ? null : parts.map(part => ({ kind: 'selector', part }));
    };
    const vertices = given.flatMap(input => input.kind === 'vertex'
      ? [{ shapeId: input.shapeId, sub: { type: 'vertex' as const, index: input.index } }]
      : []);
    if (vertices.length > 0 && !points) {
      throw new Error('a row that takes no point was given a vertex');
    }
    const named = vertices.length > 0 ? await points!(vertices) : [];
    if (named === null) {
      return null;
    }
    let selectors: OperandPick[] = [];
    if (!each) {
      const entities = given.flatMap(entitiesOf);
      if (entities.length > 0) {
        const together = await selectorsOf(entities);
        if (together === null) {
          return null;
        }
        selectors = together;
      }
    }
    const featureType = kind === 'surface' ? 'surface' : 'wire';
    const picks: (RowPick | KeptOperand)[] = [];
    let selectorsPlaced = false;
    let point = 0;
    for (const input of given) {
      if (input.kind === 'statement') {
        const producer = merger.merge({
          line: input.line, column: input.column, featureType, nameHint: kind === 'surface' ? 's' : 'c', bind: true,
        });
        // A statement a selector part also reads keeps one entry: taken
        // whole, it is a curve or a surface, and binds as one.
        merger.producers[producer] = { ...merger.producers[producer], featureType, bind: true };
        picks.push({ kind: 'producer', producer });
      } else if (input.kind === 'sketch-entity') {
        const producer = merger.merge({
          line: input.sketch.line, column: input.sketch.column, featureType: 'sketch', nameHint: 's', bind: true,
        });
        // A sketch a whole pick also names keeps one entry: its entity is
        // read through its return value, so it is a sketch, and bound.
        merger.producers[producer] = { ...merger.producers[producer], featureType: 'sketch', bind: true };
        picks.push({ kind: 'sketch', producer, target: { line: input.entity.line } });
      } else if (input.kind === 'verbatim') {
        picks.push({ kind: 'verbatim', sourceIndex: input.sourceIndex });
      } else if (input.kind === 'vertex') {
        picks.push({ kind: 'point', point: named[point++] });
      } else if (each) {
        const own = await selectorsOf(entitiesOf(input));
        if (own === null) {
          return null;
        }
        picks.push(...own);
      } else if (!selectorsPlaced) {
        picks.push(...selectors);
        selectorsPlaced = true;
      }
    }
    return picks;
  }

  /**
   * The inputs with each named once, the first time it is given: the same
   * statement, the same edge or face, the same curve, the same kept operand
   * a second time is the same piece.
   */
  static distinct<I extends OperandEditInput>(inputs: I[]): I[] {
    const seen = new Set<string>();
    return inputs.filter(input => {
      const key = OperandInputs.key(input);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  }

  /** What names an input: two inputs with one key are the same piece of geometry. */
  static key(input: OperandEditInput): string {
    switch (input.kind) {
      case 'statement':
        return `statement:${normalizePath(input.filePath)}:${input.line}:${input.column}`;
      case 'verbatim':
        return `verbatim:${input.sourceIndex}`;
      case 'sketch-entity':
        return `sketch-entity:${normalizePath(input.entity.filePath)}:${input.entity.line}:${input.entity.column}`;
      case 'edges':
        return `edges:${input.shapeId}:${[...input.indices].sort((a, b) => a - b).join(',')}`;
      default:
        return `${input.kind}:${input.shapeId}:${input.index}`;
    }
  }

  /** Whether every path names the same file (normalized). */
  static sameFile(paths: string[]): boolean {
    return new Set(paths.map(path => normalizePath(path))).size <= 1;
  }
}

/** The rows of a tool, in argument order. */
function rowNames<R extends string>(kinds: RowKinds<R>): R[] {
  return Object.keys(kinds) as R[];
}

/** A request body's field, by name; undefined when the body is not an object. */
function fieldOf(body: unknown, name: string): unknown {
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined;
}
