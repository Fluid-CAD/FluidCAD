import { Edge } from "../common/edge.js";
import { SceneObject } from "../common/scene-object.js";
import { Face } from "../common/face.js";
import { Shape } from "../common/shape.js";
import { Solid } from "../common/solid.js";
import { SelectionScene } from "./types.js";
import { ShapeFilter } from "../filters/filter.js";
import { FilterBuilderBase } from "../filters/filter-builder-base.js";
import { EdgeFilterBuilder } from "../filters/edge/edge-filter.js";
import { FaceFilterBuilder } from "../filters/face/face-filter.js";
import { injectFilterScope } from "../filters/scope-injection.js";
import { injectFromMembership } from "../filters/from-object.js";
import { applyBucketFilters } from "../filters/bucket-scope.js";
import { SelectionIndex, BucketRecord } from "./selection-index.js";
import { PickAttribution } from "./attribution.js";
import {
  Atom, ParameterLink, FaceSource, FromSource, instantiateEdgeAtoms, instantiateFaceAtoms,
} from "./atoms.js";
import { induceConjunctions } from "./induction.js";
import { probeEdge, probeFace } from "./probe.js";

/**
 * One induction universe: the shapes a candidate filter runs over and the
 * exact evaluation the emitted code would perform there. Bucket contexts
 * mirror `resolveEdges`/`resolveFaces` (including their as-built-solid scope
 * injection); the global context mirrors what a `select()` sees at
 * end-of-scope, including its scene-wide scope injection.
 */
export type InductionContext = {
  universeKeys: number[];
  /** The universe's shapes, positionally aligned with `universeKeys`. */
  universe: Shape[];
  kindFn: 'edge' | 'face';
  /**
   * Runs builders exactly as the emitted code would — over the whole
   * universe, or over `shapes` (a subset of it, in universe order) when a
   * contextual stage is evaluated against the survivors of a prefix.
   */
  evaluate: (builders: FilterBuilderBase<Shape>[], shapes?: Shape[]) => Shape[];
  /** Instantiates candidate atoms from the given picks' geometry. */
  instantiate: (attrs: PickAttribution[]) => Atom<FilterBuilderBase<Shape>>[];
  /** Allow degrading to one filter arg per pick (OR across args). */
  orSplit: boolean;
};

export type InducedFilter = {
  /** Rendered argument list, e.g. `edge().circle(5)` — one entry per builder. */
  filterArgs: string;
  constants: number;
  /** Geometry-valued constants not linked to a user parameter. */
  bakedConstants: number;
  /** The composed builders, exactly as the rendered text would build them. */
  builders: FilterBuilderBase<Shape>[];
  /**
   * Producers the rendered text references through `{{r<n>}}` tokens
   * (plane-reference atoms) — the writer must bind each to a variable and
   * substitute its name for the token.
   */
  refs: SceneObject[];
  /** The subset of `refs` the text only ever passes whole (`from({{r0}})`). */
  wholeRefs: SceneObject[];
};

export function bucketContext(
  bucket: BucketRecord,
  orSplit: boolean,
  params: ParameterLink[] = [],
): InductionContext {
  return {
    universeKeys: bucket.memberKeys,
    universe: bucket.members,
    kindFn: bucket.def.kind,
    // Exactly what the accessor runs: scope-aware filters see the feature's
    // as-built solid, so convexity atoms are valid at the bucket tiers too.
    evaluate: (builders, shapes = bucket.members) => applyBucketFilters(shapes, builders, bucket.feature),
    instantiate: attrs => bucket.def.kind === 'edge'
      ? instantiateEdgeAtoms(
        attrs.map(a => probeEdge(a.picked as Edge, a.solidShape)),
        bucket.members as Edge[],
        true,
        params,
      ) as Atom<FilterBuilderBase<Shape>>[]
      : instantiateFaceAtoms(
        attrs.map(a => probeFace(a.picked as Face)),
        bucket.members as Face[],
        params,
      ) as Atom<FilterBuilderBase<Shape>>[],
    orSplit,
  };
}

export function globalContext(
  scene: SelectionScene,
  index: SelectionIndex,
  kind: 'edge' | 'face',
  params: ParameterLink[] = [],
  partScope: SceneObject | null = null,
  faceSources: FaceSource[] = [],
  fromSources: FromSource[] = [],
): InductionContext {
  // A face-group reference renders as `<var>.<accessor>()`, and the
  // variable only exists inside the part() callback that declared it — a
  // source from another part (or from a part when the picks are unparted)
  // would emit an out-of-scope identifier that dies as an undefined variable
  // at build time. Scope the sources exactly like the universe below.
  const scopedFaceSources = faceSources.filter(
    source => scene.findEnclosingPart(source.feature) === partScope,
  );
  const scopedFromSources = fromSources.filter(
    source => scene.findEnclosingPart(source.feature) === partScope,
  );
  const solids: Solid[] = [];
  const seenSolids = new Set<string>();
  const objects = scene.getAllSceneObjects();
  // Removal scope: a solid only counts as consumed when its consumer is in
  // this scene's object list. Under an edit boundary the scene is truncated,
  // and a solid eaten by the edited statement (or anything after it) is still
  // present in the world the emitted select() executes in — the same scope
  // rule renderRollback applies.
  const scope = new Set(objects);
  for (const obj of objects) {
    // A container re-exposes its children's shapes, every child — a part()
    // that opens before an edit boundary would hand back the solids of the
    // statements past it. Its children are in the list themselves.
    if (obj.isContainer()) {
      continue;
    }
    // A select() statement inserted inside a part() body only sees that
    // part's objects (getPartScopedObjectsUpTo); mirror it here so
    // verification runs over the same universe the emitted code will.
    if (partScope && scene.findEnclosingPart(obj) !== partScope) {
      continue;
    }
    for (const shape of obj.getShapes({}, 'solid', scope)) {
      if (shape instanceof Solid && !seenSolids.has(shape.id)) {
        seenSolids.add(shape.id);
        solids.push(shape);
      }
    }
  }

  const universe: Shape[] = [];
  const universeKeys: number[] = [];
  const seenKeys = new Set<number>();
  for (const solid of solids) {
    for (const sub of solid.getSubShapes(kind)) {
      const key = index.keyOf(sub);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        universe.push(sub);
        universeKeys.push(key);
      }
    }
  }

  return {
    universeKeys,
    universe,
    kindFn: kind,
    evaluate: (builders, shapes = universe) => {
      injectFilterScope(builders, () => ({ solids, extraFaces: [] }));
      // `from()` membership reads removals through the same scope as the
      // universe: under an edit boundary the owner still holds the solid
      // the edited statement consumed.
      const releaseFrom = injectFromMembership(builders, scope);
      try {
        return new ShapeFilter(shapes, ...builders).apply();
      } finally {
        releaseFrom();
      }
    },
    instantiate: attrs => kind === 'edge'
      ? instantiateEdgeAtoms(
        attrs.map(a => probeEdge(a.picked as Edge, a.solidShape)),
        universe as Edge[],
        true,
        params,
        scopedFaceSources,
        scopedFromSources,
      ) as Atom<FilterBuilderBase<Shape>>[]
      : instantiateFaceAtoms(
        attrs.map(a => probeFace(a.picked as Face)),
        universe as Face[],
        params,
        scopedFaceSources,
        scopedFromSources,
      ) as Atom<FilterBuilderBase<Shape>>[],
    orSplit: true,
  };
}

/**
 * Induce filter-builder arguments that resolve to exactly the picked set:
 * one conjunction covering all picks, or (when allowed) one per pick. The
 * returned `filterArgs` is the rendered argument list; a final oracle pass
 * over the composed builders guards against any drift between induction and
 * the code that will be written. The best candidate of
 * {@link induceFilterCandidates}.
 */
export function induceFilterArgs(
  index: SelectionIndex,
  ctx: InductionContext,
  attrs: PickAttribution[],
  pickKeys: Set<number>,
): InducedFilter | null {
  return induceFilterCandidates(index, ctx, attrs, pickKeys, 1)[0] ?? null;
}

/**
 * Ranked verified filter candidates for the picks, best first: the distinct
 * conjunctions induction finds over all picks (constant-free ones first),
 * each re-verified by executing the composed builders exactly as emitted.
 * When no single conjunction covers the picks and the context allows it,
 * the one candidate is an OR-split — one builder argument per pick.
 */
export function induceFilterCandidates(
  index: SelectionIndex,
  ctx: InductionContext,
  attrs: PickAttribution[],
  pickKeys: Set<number>,
  limit = 3,
): InducedFilter[] {
  const universeSet = new Set(ctx.universeKeys);
  for (const key of pickKeys) {
    if (!universeSet.has(key)) {
      return [];
    }
  }

  const keysOf = (resolved: Shape[]) => new Set(resolved.map(s => index.keyOf(s)));
  const evaluateAtoms = (atoms: Atom<FilterBuilderBase<Shape>>[]) => {
    const matches = new Map<Atom<FilterBuilderBase<Shape>>, Set<number>>();
    for (const atom of atoms) {
      if (atom.contextual) {
        continue;
      }
      const builder = newBuilder(ctx.kindFn);
      atom.addTo(builder);
      matches.set(atom, keysOf(ctx.evaluate([builder])));
    }
    return matches;
  };
  // A contextual atom is evaluated as the closing stage of the conjunction
  // built so far: the one new stage runs over the survivors induction has
  // already narrowed the universe to — the exact set the emitted chain would
  // hand that stage — rather than replaying every earlier stage (each an
  // OCCT probe per candidate) from the full universe. Induction evaluates
  // dozens of rank atoms at every step, so this replay was the synthesizer's
  // whole cost on scene-wide picks.
  const evaluateContextual = (
    _conjunction: Atom<FilterBuilderBase<Shape>>[],
    atom: Atom<FilterBuilderBase<Shape>>,
    survivors: Set<number>,
  ) => {
    const builder = newBuilder(ctx.kindFn);
    atom.addTo(builder);
    const shapes = ctx.universe.filter((_, i) => survivors.has(ctx.universeKeys[i]));
    return keysOf(ctx.evaluate([builder], shapes));
  };

  const atoms = ctx.instantiate(attrs);
  let candidates: Atom<FilterBuilderBase<Shape>>[][][] = induceConjunctions(
    atoms, evaluateAtoms(atoms), pickKeys, universeSet, 4, evaluateContextual, limit,
  ).map(conjunction => [conjunction]);

  if (candidates.length === 0 && ctx.orSplit && attrs.length >= 2 && attrs.length <= 3) {
    const split: Atom<FilterBuilderBase<Shape>>[][] = [];
    for (const attr of attrs) {
      const single = ctx.instantiate([attr]);
      const singleConjunction = induceConjunctions(
        single, evaluateAtoms(single), new Set([attr.pickedKey!]), universeSet, 4, evaluateContextual, 1,
      )[0];
      if (!singleConjunction) {
        return [];
      }
      split.push(singleConjunction);
    }
    candidates = [split];
  }

  const results: InducedFilter[] = [];
  for (const conjunctions of candidates) {
    // Final oracle pass over the composed builders, exactly as emitted.
    const builders = conjunctions.map(conj => {
      const builder = newBuilder(ctx.kindFn);
      for (const atom of conj) {
        atom.addTo(builder);
      }
      return builder;
    });
    if (!resolvesExactly(index, ctx.evaluate(builders), pickKeys)) {
      continue;
    }

    const refs: SceneObject[] = [];
    const filterArgs = conjunctions
      .map(conj => `${ctx.kindFn}()${conj.map(a => renderAtomCode(a, refs)).join('')}`)
      .join(', ');
    const accessorRefs = new Set(conjunctions.flat().filter(a => a.ref && !a.wholeRef).map(a => a.ref!));
    const wholeRefs = refs.filter(ref => !accessorRefs.has(ref));
    const constants = conjunctions.reduce(
      (sum, conj) => sum + conj.reduce((s, a) => s + a.constants, 0), 0,
    );
    const bakedConstants = conjunctions.reduce(
      (sum, conj) => sum + conj.reduce((s, a) => s + (a.bakedConstants ?? 0), 0), 0,
    );
    results.push({ filterArgs, constants, bakedConstants, builders, refs, wholeRefs });
  }
  return results;
}

/**
 * Render one atom's code fragment, resolving its `{{ref}}` placeholder to a
 * positional `{{r<n>}}` token over the accumulated producer-reference list
 * (deduplicated — two atoms naming the same feature share one token).
 */
function renderAtomCode(atom: Atom<FilterBuilderBase<Shape>>, refs: SceneObject[]): string {
  if (!atom.ref) {
    return atom.code;
  }
  let index = refs.indexOf(atom.ref);
  if (index < 0) {
    refs.push(atom.ref);
    index = refs.length - 1;
  }
  return atom.code.replaceAll('{{ref}}', `{{r${index}}}`);
}

export function newBuilder(kind: 'edge' | 'face'): FilterBuilderBase<Shape> {
  return kind === 'edge'
    ? new EdgeFilterBuilder() as unknown as FilterBuilderBase<Shape>
    : new FaceFilterBuilder() as unknown as FilterBuilderBase<Shape>;
}

export function resolvesExactly(index: SelectionIndex, resolved: Shape[], pickKeys: Set<number>): boolean {
  const keys = new Set(resolved.map(s => index.keyOf(s)));
  if (keys.size !== pickKeys.size) {
    return false;
  }
  for (const key of pickKeys) {
    if (!keys.has(key)) {
      return false;
    }
  }
  return true;
}
