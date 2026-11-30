// A profile given as curves: the request's picks, and the arguments they come to.

import type { Response } from 'express';
import {
  COMPOSITE_CURVE_FEATURE,
  SurfaceProfiles,
  type ApplyFeatureEditSpec,
  type FeatureCallees,
  type ProfileEditPick,
  type ProfilePick,
} from '../../apply-feature-edit/index.ts';
import { normalizePath } from '../../normalize-path.ts';
import { validateSketchLoc, type SketchLoc } from './locations.ts';
import { OperandInputs, type OperandEditInput, type OperandInput } from './operand-inputs.ts';
import type { Pick, PickChain } from './picks.ts';
import { allocateProducerVars, type makeSelectorSynthesizer } from './synthesis.ts';

/** The producer list an arm builds and the merge that folds a statement into it once (see `makeProducerMerger`). */
type ProducerMerger = Parameters<typeof OperandInputs.resolve>[2];

/** A statement by its call site. */
type StatementLoc = { filePath: string; line: number; column: number };

/**
 * One entity of a sketch picked on its own, on the wire: the sketch
 * statement it is drawn in and the entity's own statement, each by call
 * site. It is written through the sketch's return value
 * (`s.geometries.l1`), which the transform exports first.
 */
export type SketchEntityInput = { kind: 'sketch-entity'; sketch: StatementLoc; entity: StatementLoc };

/** One pick of a profile on the wire: a curve operand's, or one entity of a sketch. */
export type ProfileInput = OperandInput | SketchEntityInput;

/** One element of a profile an edit replaces, on the wire: a pick, or an argument of the statement kept as written. */
export type ProfileEditInput = OperandEditInput | SketchEntityInput;

/**
 * The profile of a create request whose feature sweeps a sketch — revolve,
 * sweep: the sketch by its statement, `active` consumed implicitly or
 * `bound` to a variable, or, for a surface alone, `curves`: the picks of a
 * curve operand's row, written one argument each after the feature's own.
 */
export type ProfileRequest =
  | ({ mode: 'active' | 'bound' } & SketchLoc)
  | { mode: 'curves'; picks: ProfileInput[] };

/**
 * The profile of a surface when it is no one sketch: curves picked whole —
 * a sketch among them — single entities of a sketch, and edges of bodies,
 * as many as the dialog's row holds: what a profile feature in surface mode
 * sweeps without filling (extrude, revolve and sweep). On the wire it is
 * the picks of a curve operand's row, read and resolved by the layer every
 * tool that takes curves shares (`OperandInputs`), with a sketch's entities
 * beside them ({@link SketchEntityInput}); in the statement each whole
 * curve and each entity is an argument of its own and the edges are the
 * selectors the engine writes them as, after the feature's own arguments.
 * The engine reads the curves of them all as one profile. Each profile of
 * a loft's surface is such picks that come to one argument.
 */
export class CurveProfile {
  /**
   * The synthesis kind the picked edges are written by: the engine's kind
   * for a curve operand's edges — edges of a solid or a surface, the picks
   * of one call merged into as few selectors as name them.
   */
  static readonly SYNTHESIS = COMPOSITE_CURVE_FEATURE;

  /** The field the picks travel in — `profile: {mode: "curves", picks}` — as a refusal names it. */
  static readonly FIELD = 'profile.picks';

  /** The refusal of picked edges whose statements live in another file than the rest of the feature's inputs. */
  static readonly CROSS_FILE = 'the profile picks come from different files';

  /** The refusal of a create request's profile that is neither a sketch's statement nor a surface's picks. */
  static readonly REQUEST_SHAPE = 'profile must be {mode: "active"|"bound", filePath, line} of the sketch, or {mode: "curves", picks} of a surface\'s curve or edges';

  /**
   * Reads `raw` as a create request's profile ({@link ProfileRequest}): the
   * sketch by its call site, or the picks of a surface's curves as
   * {@link validate} reads them.
   */
  static request(raw: any): ProfileRequest | { error: string } {
    if (raw?.mode === 'curves') {
      const picks = CurveProfile.validate(raw.picks);
      return 'error' in picks ? picks : { mode: 'curves', picks };
    }
    const loc = validateSketchLoc(raw);
    if ((raw?.mode !== 'active' && raw?.mode !== 'bound') || !loc) {
      return { error: CurveProfile.REQUEST_SHAPE };
    }
    return { mode: raw.mode, ...loc };
  }

  /** The file a create request's profile names up front: its sketch's, or that of the first statement picked; none for picked edges alone. */
  static fileOf(profile: ProfileRequest): string | undefined {
    return profile.mode === 'curves' ? CurveProfile.statements(profile.picks)[0]?.filePath : profile.filePath;
  }

  /**
   * Reads `raw` as the profile's picks: a non-empty list, each a sketch or
   * a curve whole by its statement's call site, an entity of a sketch by
   * its sketch's and its own, or an edge of a body by its viewport address.
   * The refusal names `field`, the request's field they travel in.
   */
  static validate(raw: unknown, field: string = CurveProfile.FIELD): ProfileInput[] | { error: string } {
    // No kept argument is read, so none comes out.
    return CurveProfile.read(raw, false, field) as ProfileInput[] | { error: string };
  }

  /**
   * {@link validate} for an edit, whose list also names the arguments of
   * the statement it keeps as written (`{kind: "verbatim", sourceIndex}`),
   * each in the place it is to stand.
   */
  static validateEdit(raw: unknown): ProfileEditInput[] | { error: string } {
    return CurveProfile.read(raw, true, CurveProfile.FIELD);
  }

  private static read(raw: unknown, edit: boolean, field: string): ProfileEditInput[] | { error: string } {
    if (!Array.isArray(raw) || raw.length === 0) {
      // The curve operand layer's own words for a row that is no list, or an empty one.
      return OperandInputs.validate(raw, 'curve', field);
    }
    const inputs: ProfileEditInput[] = [];
    for (const pick of raw as { kind?: unknown; sketch?: unknown; entity?: unknown }[]) {
      if (pick?.kind === 'sketch-entity') {
        const sketch = CurveProfile.loc(pick.sketch);
        const entity = CurveProfile.loc(pick.entity);
        if (!sketch || !entity) {
          return { error: `${field} holds a sketch entity pick without its {sketch, entity} call sites` };
        }
        if (normalizePath(sketch.filePath) !== normalizePath(entity.filePath)) {
          return { error: `${field} holds a sketch entity that is not in its sketch's file` };
        }
        inputs.push({ kind: 'sketch-entity', sketch, entity });
        continue;
      }
      const one = edit
        ? OperandInputs.validateEdit([pick], 'curve', field)
        : OperandInputs.validate([pick], 'curve', field);
      if ('error' in one) {
        return one;
      }
      inputs.push(one[0]);
    }
    return inputs;
  }

  private static loc(raw: unknown): StatementLoc | null {
    const loc = raw as { filePath?: unknown; line?: unknown; column?: unknown } | null | undefined;
    if (typeof loc?.filePath !== 'string' || loc.filePath.length === 0 || !Number.isInteger(loc.line) || (loc.line as number) < 1) {
      return null;
    }
    const column = Number.isInteger(loc.column) && (loc.column as number) >= 0 ? loc.column as number : 0;
    return { filePath: loc.filePath, line: loc.line as number, column };
  }

  /** Whether any of the inputs is an edge: what needs synthesis (and, in an edit, a boundary). */
  static picksGeometry(inputs: ProfileEditInput[]): boolean {
    return OperandInputs.picksGeometry(CurveProfile.operands(inputs));
  }

  /**
   * The call sites of the statements the inputs name, in pick order: the
   * whole objects, and the sketches the picked entities are drawn in.
   */
  static statements(inputs: ProfileEditInput[]): StatementLoc[] {
    return inputs.flatMap((input): StatementLoc[] => {
      if (input.kind === 'sketch-entity') {
        return [input.sketch];
      }
      return input.kind === 'statement' ? [{ filePath: input.filePath, line: input.line, column: input.column }] : [];
    });
  }

  /** The inputs the curve operand layer resolves: all but the sketch entities. */
  private static operands(inputs: ProfileEditInput[]): OperandEditInput[] {
    return inputs.filter((input): input is OperandEditInput => input.kind !== 'sketch-entity');
  }

  /**
   * The picks the profile is written from, in pick order: each whole curve
   * bound as a producer of `merger`, the selector parts `synthesize` makes
   * of the edges together standing where the first edge was picked, each
   * entity of a sketch by its sketch — bound as a producer — and its own
   * line, and an argument an edit keeps left as it is. Null once the
   * request is refused by `synthesize`, which answers its own refusals.
   */
  static async resolve(
    inputs: ProfileEditInput[],
    merger: ProducerMerger,
    synthesize: (edges: Pick[]) => Promise<number[] | null> | number[] | null,
  ): Promise<ProfileEditPick[] | null> {
    const resolved = await OperandInputs.resolveElements(CurveProfile.operands(inputs), 'curve', merger, synthesize);
    if (resolved === null) {
      return null;
    }
    // The operand layer answers one pick per statement or kept argument, in
    // order, and the edges' selectors where the first edge stood.
    const selectors = resolved.filter(pick => pick.kind === 'selector');
    const others = resolved.filter(pick => pick.kind !== 'selector');
    const picks: ProfileEditPick[] = [];
    let selectorsPlaced = false;
    for (const input of inputs) {
      if (input.kind === 'sketch-entity') {
        const producer = merger.merge({
          line: input.sketch.line, column: input.sketch.column, featureType: 'sketch', nameHint: 's', bind: true,
        });
        // A sketch a whole pick also names keeps one entry: its entity is
        // read through its return value, so it is a sketch, and bound.
        merger.producers[producer] = { ...merger.producers[producer], featureType: 'sketch', bind: true };
        picks.push({ kind: 'sketch', producer, target: { line: input.entity.line } });
      } else if (input.kind === 'edge' || input.kind === 'face') {
        if (!selectorsPlaced) {
          picks.push(...selectors);
          selectorsPlaced = true;
        }
      } else {
        picks.push(others.shift()!);
      }
    }
    return picks;
  }

  /**
   * A create arm's profile picks resolved ({@link resolve}): the edges
   * synthesized together by the arm's `synthesis`, which they must share a
   * file with ({@link CROSS_FILE}), with the tangent-chain groups they were
   * picked in. `multi` refuses edges that come to more than one selector:
   * picks that must be one argument (a loft's profile). Null once the
   * request is refused.
   */
  static async resolveCreated(
    inputs: ProfileInput[],
    merger: ProducerMerger,
    synthesis: ReturnType<typeof makeSelectorSynthesizer>,
    options: { multi?: string; chains?: PickChain[] } = {},
  ): Promise<ProfilePick[] | null> {
    const errors = { crossFile: CurveProfile.CROSS_FILE, ...(options.multi !== undefined ? { multi: options.multi } : {}) };
    // No kept argument goes in, so none comes out.
    return await CurveProfile.resolve(
      inputs,
      merger,
      async edges => (await synthesis.synthesize(edges, CurveProfile.SYNTHESIS, errors, options.chains))?.parts ?? null,
    ) as ProfilePick[] | null;
  }

  /**
   * A create arm's spec as its preview reads it, truthfully: the sketch
   * entities of the profile exported the way the transform will export
   * them, then the producers named by the same resolution it runs (reused
   * consts, collision-suffixed hints) in one pass, so collision suffixes
   * stay consistent across every input. Answers the staged spec — the one
   * to render; the transform stages the arm's own again — and the variable
   * of each producer: `varFor` for an argument, `scopeVars` for the
   * `.scope(…)` targets. `prepare` is the transform's staging of the arm's
   * exports: the profile's entities, and beside them whatever else the
   * feature exports in the same pass (a loft's connection points). Null
   * once the export is refused, which is answered here.
   */
  static async stageCreated(
    res: Response,
    code: string | null,
    spec: ApplyFeatureEditSpec,
    callees: () => Promise<FeatureCallees>,
    prepare: typeof SurfaceProfiles.prepare = SurfaceProfiles.prepare,
  ): Promise<{
    spec: ApplyFeatureEditSpec;
    varFor: (producer: number) => string | null;
    scopeVars: (scope: number[]) => string[];
  } | null> {
    const staged = code ? await prepare(code, spec) : { code, spec };
    if ('error' in staged) {
      res.status(422).json({ success: false, reason: staged.error });
      return null;
    }
    const vars = await allocateProducerVars(staged.spec.producers, staged.code, await callees());
    return {
      spec: staged.spec,
      varFor: producer => vars[producer] ?? null,
      scopeVars: scope => scope.map(producer => vars[producer] ?? 'f'),
    };
  }
}
