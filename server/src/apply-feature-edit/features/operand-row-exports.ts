// The sketch exports an operand-row statement's picks need before it is written: single entities of sketches, and sketch points.

import type { SketchExportRequest } from '../../../../lib/dist/selection/sketch-target.js';
import { isSketchProducer } from '../producers/predicates.ts';
import { SketchExports } from '../sketch-exports.ts';
import type { ApplyFeatureEditSpec } from '../spec.ts';
import { EndSpecs } from './end.ts';
import { OperandPicks, type KeptOperand } from './operand-picks.ts';
import type { OperandRows, RowEdit, RowEdits, RowPick, RowPicks } from './operand-rows.ts';

/** Where a tool's specs carry its rows: a create's picks and an edit's rows, read and put back. */
export type RowsHost<R extends string, G extends R = never> = {
  /** The spec's feature: any other spec stages nothing here. */
  feature: ApplyFeatureEditSpec['feature'];
  /** A create spec's rows; undefined when the spec carries none. */
  created(spec: ApplyFeatureEditSpec): RowPicks<R, G> | undefined;
  /** `spec`, a create, with its rows replaced. */
  withCreated(spec: ApplyFeatureEditSpec, rows: RowPicks<R, G>): ApplyFeatureEditSpec;
  /** An edit spec's rows; undefined when the edit carries none. */
  edited(spec: ApplyFeatureEditSpec): RowEdits<R, G> | undefined;
  /** `spec`, an edit, with its rows replaced. */
  withEdited(spec: ApplyFeatureEditSpec, rows: RowEdits<R, G>): ApplyFeatureEditSpec;
};

/** One element of a row, as a create or an edit carries it. */
type Element = RowPick | KeptOperand;

/**
 * The picks of an operand-row statement that are named through a sketch's
 * return value, which may not exist yet: one entity of a sketch taken as a
 * curve of its own (`s.geometries.l1`, a fill's boundary side) and a sketch
 * point among a guide row's picks (`s.geometries.p1`). The exports are
 * authored first, all of them in one pass against the original buffer, and
 * the spec then names each pick by the expression its export wrote — so an
 * Apply is one write and a refusal never leaves a half-edited file. Any
 * tool written from {@link OperandRows} stages its rows through one of
 * these; the profile features stage theirs the same way
 * (`SurfaceProfiles.prepare`).
 */
export class OperandRowExports<R extends string, G extends R = never> {
  constructor(private readonly rows: OperandRows<R, G>, private readonly host: RowsHost<R, G>) {}

  /** Whether the spec's rows hold a pick a sketch must export first. */
  needsStaging(spec: ApplyFeatureEditSpec): boolean {
    return this.lists(spec).some(({ elements }) => elements.some(element => OperandRowExports.exported(element) !== null));
  }

  /**
   * Authors every export the spec's rows need and hands back the staged
   * buffer and the spec naming each such pick by its expression, with its
   * producers', its edit's and its active part's lines followed across the
   * export (a `const s = ` binding or a new `return { … }` line shifts what
   * comes after). Nothing to stage gives both back as they were.
   */
  async prepare(code: string, spec: ApplyFeatureEditSpec): Promise<{ code: string; spec: ApplyFeatureEditSpec } | { error: string }> {
    const lists = this.lists(spec);
    const refs: SketchExportRequest[] = [];
    for (const element of lists.flatMap(list => list.elements)) {
      const exported = OperandRowExports.exported(element);
      if (exported === null) {
        continue;
      }
      if (!isSketchProducer(spec, exported.producer)) {
        return { error: `a sketch ${exported.entity ? 'entity' : 'point'} needs its sketch producer` };
      }
      const producer = spec.producers[exported.producer];
      refs.push({
        sketch: { filePath: spec.filePath, line: producer.line, column: producer.column },
        target: exported.target,
        // An entity is taken as the whole curve: a bezier or a spline as well as a solver entity.
        ...(exported.entity ? { entities: 'geometry' as const } : {}),
      });
    }
    if (refs.length === 0) {
      return { code, spec };
    }
    const staged = await SketchExports.applyCreates(code, refs, SketchExports.trackedLines(spec));
    if ('error' in staged) {
      return staged;
    }
    let expression = 0;
    const named = lists.map(({ row, elements }) => ({
      row,
      elements: elements.map((element): Element => {
        const exported = OperandRowExports.exported(element);
        if (exported === null) {
          return element;
        }
        const staging = { kind: 'expression' as const, expression: staged.expressions[expression++] };
        return exported.entity ? staging : { kind: 'point', point: staging };
      }),
    }));
    return { code: staged.code, spec: this.withLists(SketchExports.relocated(spec, staged.anchors), named) };
  }

  /** What a pick's export is asked by: its sketch producer and its target, an entity's or a point's; null for a pick that needs none. */
  private static exported(element: Element): { producer: number; target: SketchExportRequest['target']; entity: boolean } | null {
    if (OperandPicks.isSketchEntity(element)) {
      return { producer: element.producer, target: element.target, entity: true };
    }
    if (element.kind === 'point' && EndSpecs.isSketchPoint(element.point)) {
      return { producer: element.point.producer, target: element.point.target, entity: false };
    }
    return null;
  }

  /** The rows of the spec that hold picks, in row order: a create's every row, an edit's re-picked ones. None for another feature's spec. */
  private lists(spec: ApplyFeatureEditSpec): { row: R; elements: Element[] }[] {
    if (spec.feature !== this.host.feature) {
      return [];
    }
    if (!spec.edit) {
      const created = this.host.created(spec) as Partial<Record<R, RowPick[]>> | undefined;
      // A spec that is no list of picks is the spec check's to refuse.
      return this.rows.names.flatMap(row => Array.isArray(created?.[row]) ? [{ row, elements: created![row]! }] : []);
    }
    const edited = this.host.edited(spec) as Partial<Record<R, RowEdit>> | undefined;
    return this.rows.names.flatMap((row) => {
      const edit = edited?.[row];
      return edit?.kind === 'picks' && Array.isArray(edit.picks) ? [{ row, elements: edit.picks }] : [];
    });
  }

  /** `spec` with the rows of `lists` replaced by their elements. */
  private withLists(spec: ApplyFeatureEditSpec, lists: { row: R; elements: Element[] }[]): ApplyFeatureEditSpec {
    if (!spec.edit) {
      const rows = { ...this.host.created(spec) } as Record<R, RowPick[]>;
      for (const { row, elements } of lists) {
        // A create keeps no operand of a statement.
        rows[row] = elements as RowPick[];
      }
      return this.host.withCreated(spec, rows as RowPicks<R, G>);
    }
    const rows = { ...this.host.edited(spec) } as Partial<Record<R, RowEdit>>;
    for (const { row, elements } of lists) {
      rows[row] = { kind: 'picks', picks: elements };
    }
    return this.host.withEdited(spec, rows as RowEdits<R, G>);
  }
}
