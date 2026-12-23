// POST /apply-feature for a tool written from rows of curve or surface picks: the synthesis its rows share, the same-file check, the statement under the namer's variables, and the preview or the transform.

import type { RouteResponse } from '../../http/router.ts';
import {
  extractNumericParams,
  makeProducerNamer,
  resolveParamValues,
  type ApplyFeatureEditSpec,
  type RowPicks,
} from '../../apply-feature-edit/index.ts';
import { EndInputs } from './end-inputs.ts';
import { scopeCrossFileError, type SketchLoc } from './locations.ts';
import { OperandInputs, type RowInputs, type RowKinds } from './operand-inputs.ts';
import type { Pick as EntityPick, VertexPick } from './picks.ts';
import { allocateProducerVars, makeProducerMerger, mergeScopeProducers, type SynthesisKind } from './synthesis.ts';
import type { ApplyFeatureRequestContext } from './context.ts';

/**
 * The tools written from rows of operand picks: each the spec's feature and
 * its synthesis kind. `'curve'` is the composite curve, the feature — not
 * the kind of a row of curve picks; `'thicken'` the one tool among them that
 * makes a solid, `'offset-surface'` the one that makes a surface; `'fill'`
 * the one that makes a surface and joins it to the surfaces whose rim it
 * runs along — a solid once that closes them — unless `.new()` keeps it
 * apart; `'split'` the one whose row is its cut alone, a surface or a
 * curve (its plane cuts are written by its own route); `'delete-face'` the
 * one that changes the body its faces belong to; `'bend'` the one that
 * folds a sheet metal part along its lines, whose picked edges are named
 * as a composite curve's pieces are ({@link operandRowSynthesis}); `'jog'`
 * the one that steps it along its line, named as a bend's are.
 */
export type OperandRowFeature = 'intersection-curve' | 'projected-curve' | 'offset-curve' | 'curve' | 'thicken' | 'offset-surface' | 'fill' | 'split' | 'delete-face' | 'bend' | 'jog';

/**
 * The synthesis kind of a tool's picks: its own feature — but a bend's and
 * a jog's, which have none of their own: their lines are straight edges,
 * named as the edges of a composite curve are.
 */
export function operandRowSynthesis(feature: OperandRowFeature): SynthesisKind {
  return feature === 'bend' || feature === 'jog' ? 'curve' : feature;
}

/** A tool's payload under its own key on the spec. */
export type OperandRowSpecPayload =
  | Pick<ApplyFeatureEditSpec, 'intersectionCurve'>
  | Pick<ApplyFeatureEditSpec, 'projectedCurve'>
  | Pick<ApplyFeatureEditSpec, 'offsetCurve'>
  | Pick<ApplyFeatureEditSpec, 'compositeCurve'>
  | Pick<ApplyFeatureEditSpec, 'thicken'>
  | Pick<ApplyFeatureEditSpec, 'offsetSurface'>
  | Pick<ApplyFeatureEditSpec, 'fill'>
  | Pick<ApplyFeatureEditSpec, 'split'>
  | Pick<ApplyFeatureEditSpec, 'deleteFace'>
  | Pick<ApplyFeatureEditSpec, 'bend'>
  | Pick<ApplyFeatureEditSpec, 'jog'>;

/**
 * What a request picks besides its rows (a direction) is resolved through:
 * the rows' own producer merger and synthesis, and the request's refusal.
 */
export type RowSynthesis = {
  /** Folds a statement into the request's producers once (see `makeProducerMerger`). */
  merge: (producer: ApplyFeatureEditSpec['producers'][number]) => number;
  /**
   * Synthesizes picked edges or faces into selector parts — under `kind`
   * when given, else the tool's own: the indices of the parts added, or
   * null once it has refused the request.
   */
  synthesize: (picks: EntityPick[], kind?: SynthesisKind) => Promise<number[] | null>;
  /** The symbols the statement imports: what the payload writes beyond its picks joins them (the `plane` a picked face is wrapped in). */
  imports: Set<string>;
  /** Refuses the request (422) with `reason`. */
  refuse: (reason: string) => void;
  /** The `.scope(…)` targets the request names ({@link OperandRowCreation.scope}), as producers: their indices, in pick order. */
  scope: number[];
};

/**
 * One operand-row tool's create request, as {@link createFromOperandRows}
 * runs it: its rows, what else it names, and how its payload and statement
 * are made from the resolved picks. `G` names its guide rows, whose picks
 * may be vertices.
 */
export type OperandRowCreation<R extends string, P, G extends R = never> = {
  /** The spec's feature, which also gives the synthesis kind of every pick ({@link operandRowSynthesis}). */
  feature: OperandRowFeature;
  /** What each row takes, in argument order (`OperandRows.kinds`). */
  kinds: RowKinds<R>;
  /** The rows resolved pick by pick (`OperandRows.ordered`): an ordered rest row, each of whose picks is an argument of its own. None when absent. */
  ordered?: readonly R[];
  /** Each row's picks, as the request sent them. */
  rows: RowInputs<R>;
  /** The call sites the request names besides its rows (a direction's statement), for the same-file check. */
  sites?: SketchLoc[];
  /**
   * The solid statements the request's `.scope(…)` names, by call site:
   * folded into the producers after the rows (a solid a picked face
   * already reads is that one producer), and checked to be in the
   * statement's own file. None when absent.
   */
  scope?: SketchLoc[];
  /**
   * The synthesis kind of a row's picks where it is not the tool's own
   * (`feature`): a row that reads faces as another tool's row does. None
   * when absent.
   */
  rowSynthesis?: Partial<Record<R, SynthesisKind>>;
  /**
   * The file the request names for the statement — where it lands when
   * nothing it picks names one (a split of every solid at an origin plane),
   * and the file every pick must come from. None when absent: the picks
   * name it.
   */
  filePath?: string;
  /** The refusal when the picks come from more than one file. */
  differentFiles: string;
  /**
   * The payload the spec carries, from the rows' resolved picks and
   * whatever else the request picks, resolved through the same synthesis
   * after the rows; null once that has refused the request (it has
   * answered).
   */
  payload: (rows: RowPicks<R, G>, synthesis: RowSynthesis) => Promise<P | null> | P | null;
  /** The statement the payload writes, each producer under `varFor`'s variable: the tool's own renderer, which the transform shares. */
  statement: (payload: P, parts: ApplyFeatureEditSpec['parts'], varFor: (producer: number) => string | null) => string;
  /** The payload under the tool's key on the spec. */
  spec: (payload: P) => OperandRowSpecPayload;
  /**
   * The dry run of what the transform authors before it writes the
   * statement — the sketch exports a picked sketch point is named through —
   * so the preview shows the names the apply writes: the buffer and the
   * spec once staged, and the payload that spec carries. None when the
   * tool stages nothing.
   */
  stage?: (code: string, spec: ApplyFeatureEditSpec) => Promise<{ code: string; spec: ApplyFeatureEditSpec; payload: P } | { error: string }>;
};

/** One synthesis answer, as an arm reads it. */
type Synthesis =
  | { ok: true; spec: Pick<ApplyFeatureEditSpec, 'filePath' | 'producers' | 'parts' | 'imports'> }
  | { ok: false; reason: string; pick?: unknown };

/**
 * Runs an operand-row tool's create request: each row resolved in argument
 * order — a whole object bound as a producer, a row's edges or faces
 * synthesized together into selectors, an ordered row's each on its own, a
 * guide row's vertices through the point synthesis — then the scope's
 * solids, then the tool's payload; the picks, the
 * statements and `sites` checked to come from one file, and the scope to
 * come from that file too; the statement rendered under the variables the
 * transform will allocate; then
 * the preview answered, or the spec dispatched to the transform. The
 * synthesis setup (namer, parameters) is built on the first pick that needs
 * it, so a request of whole objects and literals runs none. Every refusal
 * answers the request itself.
 */
export async function createFromOperandRows<R extends string, P, G extends R = never>(
  ctx: ApplyFeatureRequestContext,
  res: RouteResponse,
  creation: OperandRowCreation<R, P, G>,
): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  try {
    const code = fluidCadServer.getCurrentCode();
    const merger = makeProducerMerger();
    const parts: ApplyFeatureEditSpec['parts'] = [];
    const imports = new Set<string>();
    const files = [
      ...(creation.filePath !== undefined ? [creation.filePath] : []),
      ...[...OperandInputs.rowStatements(creation.rows), ...(creation.sites ?? [])].map(loc => loc.filePath),
    ];

    let options: { namer: Awaited<ReturnType<typeof makeProducerNamer>>; params: { name: string; value: number }[] } | undefined;
    const synthesize = async (picks: EntityPick[], kind: SynthesisKind = operandRowSynthesis(creation.feature)): Promise<number[] | null> => {
      if (!options && code) {
        options = {
          namer: await makeProducerNamer(code, await ctx.currentCallees()),
          params: resolveParamValues(await extractNumericParams(code), fluidCadServer.getParamDefinitions()),
        };
      }
      const synthesis: Synthesis | null = fluidCadServer.synthesizeApplyFeature(picks, kind, undefined, [], options);
      if (!synthesis) {
        res.status(404).json({ success: false, reason: 'No rendered scene' });
        return null;
      }
      if (synthesis.ok !== true) {
        res.status(422).json({ success: false, reason: synthesis.reason, pick: synthesis.pick });
        return null;
      }
      files.push(synthesis.spec.filePath);
      const remap = synthesis.spec.producers.map(merger.merge);
      const added: number[] = [];
      for (const part of synthesis.spec.parts) {
        added.push(parts.length);
        parts.push({
          ...part,
          producer: part.producer === null ? null : remap[part.producer],
          refs: part.refs ? part.refs.map(i => remap[i]) : part.refs,
        });
      }
      for (const symbol of synthesis.spec.imports) {
        imports.add(symbol);
      }
      return added;
    };

    const points = (vertices: VertexPick[]) => EndInputs.points(vertices, { merge: merger.merge, parts, imports, files }, {
      server: fluidCadServer,
      code,
      callees: ctx.currentCallees,
      refuse: (status, reason, pick) => {
        res.status(status).json({ success: false, reason, ...(pick !== undefined ? { pick } : {}) });
      },
    });
    const rows = await OperandInputs.resolveRows<R, G>(
      creation.rows, creation.kinds, merger, (picks, row) => synthesize(picks, creation.rowSynthesis?.[row]), creation.ordered, points,
    );
    if (!rows) {
      return;
    }
    const payload = await creation.payload(rows, {
      merge: merger.merge,
      synthesize,
      imports,
      refuse: reason => {
        res.status(422).json({ success: false, reason });
      },
      scope: mergeScopeProducers(merger.producers, creation.scope ?? [], merger.merge),
    });
    if (payload === null) {
      return;
    }
    if (!OperandInputs.sameFile(files)) {
      res.status(422).json({ success: false, reason: creation.differentFiles });
      return;
    }
    const filePath = files[0] ?? fluidCadServer.getCurrentFileName();
    if (!filePath) {
      res.status(404).json({ success: false, reason: 'No rendered scene' });
      return;
    }
    const scopeElsewhere = scopeCrossFileError(creation.scope ?? [], filePath);
    if (scopeElsewhere) {
      res.status(422).json({ success: false, reason: scopeElsewhere });
      return;
    }

    const activePart = activePartFor(filePath);
    const spec: ApplyFeatureEditSpec = {
      feature: creation.feature,
      ...creation.spec(payload),
      filePath,
      producers: merger.producers,
      parts,
      imports: [...imports],
      newVariables,
      ...(activePart ? { activePart } : {}),
    };
    // Truthful preview: stage what the transform will, then name producers
    // by the same allocation walk it runs.
    const staged = creation.stage && code ? await creation.stage(code, spec) : { code, spec, payload };
    if ('error' in staged) {
      res.status(422).json({ success: false, reason: staged.error });
      return;
    }
    const producerVars = await allocateProducerVars(staged.spec.producers, staged.code, await ctx.currentCallees());
    const statement = creation.statement(staged.payload, staged.spec.parts, i => producerVars[i]);
    if (preview === true) {
      res.json({ success: true, preview: statement });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: statement });
  } catch (err) {
    res.status(500).json({ success: false, reason: thrownReason(err) });
  }
}

/** What a thrown value says, as every route's 500 answers it: its message, else the value as text. */
function thrownReason(err: unknown): unknown {
  return (err as { message?: unknown } | null | undefined)?.message ?? String(err);
}
