// Selector synthesis helpers: pick synthesizers, producer merging and variable allocation.

import type { RouteResponse } from '../../http/router.ts';
import type { FluidCadServer } from '../../fluidcad-server/index.ts';
import {
  extractNumericParams,
  FeatureCallees,
  makeProducerBindable,
  makeProducerNamer,
  resolveParamValues,
  type ApplyFeatureEditSpec,
  type FeatureCalleeSource,
} from '../../apply-feature-edit/index.ts';
import { createHash } from 'crypto';
import { platform } from '../../../../lib/dist/platform/index.js';
import { normalizePath } from '../../normalize-path.ts';
import type { SketchLoc } from './locations.ts';
import type { Pick, PickChain } from './picks.ts';

/**
 * Producers merged by call site across per-pick synthesis calls (and the
 * request's own sketch/plane inputs); a bind:true entry wins over an anchor.
 * Shared by the loft and plane branches.
 */
export function makeProducerMerger(): {
  producers: ApplyFeatureEditSpec['producers'];
  merge: (producer: ApplyFeatureEditSpec['producers'][number]) => number;
} {
  const producers: ApplyFeatureEditSpec['producers'] = [];
  const index = new Map<string, number>();
  const merge = (producer: ApplyFeatureEditSpec['producers'][number]): number => {
    const key = `${producer.line}:${producer.column}`;
    const existing = index.get(key);
    if (existing === undefined) {
      index.set(key, producers.length);
      producers.push(producer);
      return producers.length - 1;
    }
    if (producer.bind && !producers[existing].bind) {
      producers[existing] = producer;
    }
    return existing;
  };
  return { producers, merge };
}

/**
 * Fold a create request's `.scope(…)` locs into an arm's producer list,
 * returning the producer indices in pick order. A loc already in the list —
 * a selector part's own producer doubling as the scope target — is reused
 * with its featureType intact (the transform's scope check accepts any
 * bound solid-bearing producer); the rest append as bound `feature`
 * producers. Matching is by LINE, the statement key everywhere else — a
 * duplicate producer for one statement would bind `const` twice. A new
 * entry goes in through `merge` — an arm's producer merger, so a statement
 * merged after it by call site finds it — or is appended. Shared by the
 * extrude, sweep, revolve, loft and operand-row arms (rib's merger-based
 * arm folds its own).
 */
export function mergeScopeProducers(
  producers: ApplyFeatureEditSpec['producers'],
  scope: SketchLoc[],
  merge: (producer: ApplyFeatureEditSpec['producers'][number]) => number = producer => producers.push(producer) - 1,
): number[] {
  return scope.map(loc => {
    const existing = producers.findIndex(p => p.line === loc.line);
    return existing >= 0
      ? existing
      : merge({ line: loc.line, column: loc.column, featureType: 'feature', nameHint: 'f', bind: true });
  });
}

/** The synthesis kinds a create arm hands the engine its picks under. */
export type SynthesisKind = Parameters<FluidCadServer['synthesizeApplyFeature']>[1];

/** One synthesis folded into a create arm's spec: the parts it added, and what the engine wrote of them. */
export type FoldedSynthesis = {
  /** The indices of the selector parts it added to the spec, in order. */
  parts: number[];
  /** The selector arguments as the engine renders them, e.g. `e.endEdges(2)`. */
  args: string;
  /** Other selectors that name the same picks, as the engine offers them. */
  alternatives?: string[];
};

/**
 * Picks of a create arm synthesized against the rendered scene and folded
 * into its spec — the producers through `mergeProducer` (merged by call
 * site), the selector parts appended to `parts`, the imports to `imports` —
 * by one synthesis per call: a picked face of an extrude, picked edges of a
 * surface's profile, a revolve's axis edge, a sweep's path edges with the
 * tangent-chain groups (`chains`) they were picked in. The file the statement lands in
 * is `filePath` when the arm knows it up front (a sketch or a curve names
 * it), else the first synthesis answers it; every synthesis must agree, or
 * the request is refused with `errors.crossFile`. `errors.multi` refuses a
 * synthesis that is more than one selector part: an argument that is ONE
 * SceneObject has no rendering for several. The namer and params are built
 * on the first call, so a pick-less request never runs synthesis. Each call
 * answers what it folded, or null after refusing with a response.
 */
export function makeSelectorSynthesizer(deps: {
  res: RouteResponse;
  fluidCadServer: FluidCadServer;
  code: string | null;
  /** The statement's file when the arm knows it before any synthesis; null lets the first answer it. */
  filePath: string | null;
  mergeProducer: (producer: ApplyFeatureEditSpec['producers'][number]) => number;
  parts: ApplyFeatureEditSpec['parts'];
  imports: Set<string>;
  /** The custom features `code` imports, for truthful producer names. */
  callees: () => Promise<FeatureCallees>;
}): {
  synthesize: (
    picks: Pick[],
    kind: SynthesisKind,
    errors: { multi?: string; crossFile: string },
    chains?: PickChain[],
  ) => Promise<FoldedSynthesis | null>;
  /** The statement's file: the one known up front, or the one the syntheses answered; null before either. */
  filePath: () => string | null;
} {
  let filePath = deps.filePath;
  let synthOptions: {
    namer?: Awaited<ReturnType<typeof makeProducerNamer>>;
    params?: { name: string; value: number }[];
  } | undefined;
  let synthOptionsReady = false;
  const synthesize = async (
    picks: Pick[],
    kind: SynthesisKind,
    errors: { multi?: string; crossFile: string },
    chains: PickChain[] = [],
  ): Promise<FoldedSynthesis | null> => {
    if (!synthOptionsReady) {
      synthOptionsReady = true;
      if (deps.code) {
        synthOptions = {
          namer: await makeProducerNamer(deps.code, await deps.callees()),
          params: resolveParamValues(
            await extractNumericParams(deps.code),
            deps.fluidCadServer.getParamDefinitions(),
          ),
        };
      }
    }
    const synthesis = deps.fluidCadServer.synthesizeApplyFeature(
      picks, kind, undefined, chains, synthOptions,
    );
    if (!synthesis) {
      deps.res.status(404).json({ success: false, reason: 'No rendered scene' });
      return null;
    }
    if (!synthesis.ok) {
      deps.res.status(422).json({ success: false, reason: synthesis.reason, pick: synthesis.pick });
      return null;
    }
    if (errors.multi !== undefined && synthesis.spec.parts.length !== 1) {
      deps.res.status(422).json({ success: false, reason: errors.multi });
      return null;
    }
    if (filePath !== null && synthesis.spec.filePath !== filePath) {
      deps.res.status(422).json({ success: false, reason: errors.crossFile });
      return null;
    }
    filePath = synthesis.spec.filePath;
    const remap = synthesis.spec.producers.map(deps.mergeProducer);
    const added: number[] = [];
    for (const part of synthesis.spec.parts as ApplyFeatureEditSpec['parts']) {
      added.push(deps.parts.length);
      deps.parts.push({
        ...part,
        producer: part.producer === null ? null : remap[part.producer],
        refs: part.refs ? part.refs.map((i: number) => remap[i]) : part.refs,
      });
    }
    for (const symbol of synthesis.spec.imports) {
      deps.imports.add(symbol);
    }
    return { parts: added, args: synthesis.args, alternatives: synthesis.alternatives };
  };
  return { synthesize, filePath: () => filePath };
}

/**
 * One picked create-arm input (axis edge / mirror face) synthesized into its
 * own selector part ({@link makeSelectorSynthesizer} over the arm's known
 * file), reusing the single-selection synthesis kinds ('revolve' names one
 * edge, 'plane' one face) and importing the `axis` / `plane` the argument
 * is wrapped in — shared by the repeat, copy, mirror and rotate arms, which
 * used to carry a copy each. It returns the part index, or null after
 * refusing with a response.
 */
export function makePickSynthesizer(deps: {
  res: RouteResponse;
  fluidCadServer: FluidCadServer;
  code: string | null;
  filePath: string;
  mergeProducer: (producer: ApplyFeatureEditSpec['producers'][number]) => number;
  parts: ApplyFeatureEditSpec['parts'];
  imports: Set<string>;
  /** The custom features `code` imports, for truthful producer names. */
  callees: () => Promise<FeatureCallees>;
}): (
  pick: Pick,
  kind: 'revolve' | 'plane',
  errors: { multi: string; crossFile: string },
) => Promise<number | null> {
  const { synthesize } = makeSelectorSynthesizer(deps);
  return async (pick, kind, errors) => {
    const folded = await synthesize([pick], kind, errors);
    if (!folded) {
      return null;
    }
    deps.imports.add(kind === 'plane' ? 'plane' : 'axis');
    return folded.parts[0];
  };
}

/** The picked-edge refusals the axis-consuming create arms share. */
export const AXIS_PICK_ERRORS = {
  crossFile: 'an axis edge and the targets come from different files',
};

/**
 * Truthful preview names: one namer pass over the bound producers in spec
 * order — the same allocation walk the transform runs, over the same custom
 * feature `callees`. Unnamed producers fall back to collision-suffixed
 * hints; unbound (anchor) entries stay null.
 */
export async function allocateProducerVars(
  producers: ApplyFeatureEditSpec['producers'],
  code: string | null,
  callees: FeatureCallees = FeatureCallees.BUILT_IN,
): Promise<(string | null)[]> {
  const names: (string | null)[] = producers.map((): null => null);
  if (code) {
    const namer = await makeProducerNamer(code, callees);
    const bound = producers
      .map((producer, index) => ({ producer, index }))
      .filter(entry => entry.producer.bind);
    const resolved = namer(bound.map(({ producer }) => ({
      line: producer.line, nameHint: producer.nameHint, featureType: producer.featureType,
    })));
    bound.forEach((entry, i) => {
      names[entry.index] = resolved[i];
    });
  }
  const used = new Set(names.filter((n): n is string => n !== null));
  return producers.map((producer, i) => {
    if (!producer.bind) {
      return null;
    }
    if (names[i]) {
      return names[i];
    }
    const hint = producer.nameHint || 'f';
    let name = hint;
    let suffix = 1;
    while (used.has(name)) {
      suffix++;
      name = `${hint}${suffix}`;
    }
    used.add(name);
    return name;
  });
}

/**
 * The file-coupled synthesis options (producer namer + linkable params)
 * built over the file the emitted statement will land in. Synthesis
 * derives that file from the picked producers' own sourceLocations —
 * under an assembly render it is the PART file, so building these over
 * `getCurrentCode()` (the assembly buffer) would preview wrong binding
 * names and link assembly-file constants into part-file selectors. The
 * current buffer serves the open file; other files read from disk (an
 * unsaved part buffer can be stale here — the editor round-trip is what
 * verifies the final transform). Shared with the assembly-mate route's
 * tangent find-or-create.
 *
 * `key` identifies what the options were built from (the file, its code,
 * its custom feature callees and the resolved params) — the stand-in for
 * the function-valued options that `synthesizeApplyFeatureCached` keys its
 * per-scene memo by. `callees` follows the file's imports to the custom
 * features its calls build, so their picks bind like the built-ins'.
 */
export function makeSynthesisOptionsForFile(
  fluidCadServer: FluidCadServer,
  callees: FeatureCalleeSource = FeatureCallees.BUILT_IN_SOURCE,
) {
  return async (
    filePath: string | null | undefined,
  ): Promise<{
    namer: Awaited<ReturnType<typeof makeProducerNamer>>;
    bindable: Awaited<ReturnType<typeof makeProducerBindable>>;
    params: ReturnType<typeof resolveParamValues>;
    key: string;
  } | undefined> => {
    const currentFile = fluidCadServer.getCurrentFileName();
    let code: string | null = null;
    if (!filePath || (currentFile && normalizePath(filePath) === normalizePath(currentFile))) {
      code = fluidCadServer.getCurrentCode();
    } else {
      try {
        code = await platform.files.readTextLater(filePath);
      } catch {
        code = null;
      }
    }
    if (!code) {
      return undefined;
    }
    const params = resolveParamValues(
      await extractNumericParams(code),
      fluidCadServer.getParamDefinitions(),
    );
    const sourceFile = filePath ?? currentFile;
    const fileCallees = sourceFile ? await callees.calleesFor(code, sourceFile) : FeatureCallees.BUILT_IN;
    return {
      namer: await makeProducerNamer(code, fileCallees),
      bindable: await makeProducerBindable(code, fileCallees),
      params,
      key: createHash('sha1')
        .update(filePath ?? '').update('\0').update(code).update('\0').update(JSON.stringify(params))
        .update('\0').update(fileCallees.key())
        .digest('hex'),
    };
  };
}
