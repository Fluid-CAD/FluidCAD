import { SceneObject } from "../common/scene-object.js";
import { RepeatBase } from "../features/repeat-base.js";
import { Edge } from "../common/edge.js";
import { Face } from "../common/face.js";
import { Plane } from "../math/plane.js";
import { FaceOps } from "../oc/face-ops.js";
import { FaceProps } from "../oc/face-props.js";
import { Shape } from "../common/shape.js";
import type { BodyShape } from "../common/body-shape.js";
import { FilterBuilderBase } from "../filters/filter-builder-base.js";
import { ShapeFilter } from "../filters/filter.js";
import { EdgeFilterBuilder } from "../filters/edge/edge-filter.js";
import { FaceFilterBuilder } from "../filters/face/face-filter.js";
import { MirrorIndex } from "../filters/mirror-index.js";
import { SelectionIndex, BucketRecord, SubShapeKind } from "./selection-index.js";
import { PickAttribution, inPartScope, pickPartScope } from "./attribution.js";
import { ParameterLink, EdgeSource, FaceSource, FromSource, kindFilterName } from "./atoms.js";
import { PickChainKind, PickRef, SelectionScene } from "./types.js";
import {
  bucketContext,
  curveContext,
  globalContext,
  induceFilterArgs,
  induceFilterCandidates,
  newBuilder,
  resolvesExactly,
  InducedFilter,
  InductionContext,
} from "./filter-search.js";
import { mmTol } from "../units/tolerance.js";
import { SubShapeLineage } from "../helpers/sub-shape-lineage.js";

export type SelectorPart = {
  /** Producer to bind (tiers 0–2, 4), or null for a global `select()` (tier 3). */
  producer: SceneObject | null;
  /** Accessor on the producer's variable, or `select` when producer is null. */
  accessor: string;
  /** Bucket indices (tier 4), or null. */
  indices: number[] | null;
  /** Rendered filter-builder argument list, e.g. `edge().circle(5)` (tiers 1–3). */
  filterArgs: string | null;
  /**
   * Producers `filterArgs` references through `{{r<n>}}` tokens
   * (plane-reference atoms); each needs a bound variable at render time.
   */
  refs?: SceneObject[];
  /** The subset of `refs` the filter only passes whole — `from({{r0}})`. */
  wholeRefs?: SceneObject[];
  /** Geometry constants the filter bakes that no user parameter tracks (filter forms). */
  bakedConstants?: number;
  /** The accessor reads a bucket of whole bodies (`BucketDef.bodies`, a split's pieces). */
  bodies?: boolean;
  tier: 0 | 1 | 2 | 3 | 4;
};

/**
 * Statement-level bindability probe (see `SynthesizeOptions.bindable`).
 * `whole` asks whether the statement can be bound for a whole-feature
 * reference — its variable passed as is, `from(f)` — which any
 * feature-producing call satisfies; otherwise the emitted code chains an
 * accessor on the variable and the call must provide it.
 */
export type StatementBindable = (feature: SceneObject, whole?: boolean) => boolean;

/**
 * The producer type the code transform validates a producer's statement
 * against: `'feature'` when every selector referencing it only passes its
 * variable whole (an owner `from()` scope), otherwise the producer's own
 * type — an accessor chained on the variable needs a call that provides it.
 */
export function producerFeatureType(producer: SceneObject, parts: SelectorPart[]): string {
  const referencing = parts.filter(part => part.producer === producer || part.refs?.includes(producer));
  const wholeOnly = referencing.length > 0 && referencing.every(part =>
    part.producer !== producer && part.wholeRefs?.includes(producer));
  return wholeOnly ? 'feature' : producer.getType();
}

/** One selector group: the winning form plus verified runner-up forms. */
export type SelectorGroup = {
  winner: SelectorPart;
  alternatives: SelectorPart[];
};

/**
 * A chain pick: the edge or face the user right-clicked plus the group it
 * expanded to, and how it is written (see `PickChainKind`); absent `kind`
 * is a tangent chain.
 */
export type SelectorChain = {
  seed: PickAttribution;
  members: PickAttribution[];
  kind?: PickChainKind;
};

export type SelectorSynthesis =
  | {
    ok: true;
    producers: SceneObject[];
    /** Statement to anchor scope/insertion on when no producer is bound. */
    anchor: SceneObject | null;
    groups: SelectorGroup[];
  }
  | { ok: false; reason: string; pick?: PickRef };

/**
 * Selector synthesis over edge and face picks, following the design's tier
 * ladder. Picks whose producer can be bound to a variable go through the
 * bucket tiers: 0 (whole bucket), 1–2 (bucket + induced filter conjunction),
 * 4 (bucket indices). Picks that cannot be bound — repeat/mirror clones,
 * loop/helper call sites, unclassified geometry — go through tier 3: a
 * scene-wide `select()` with an induced filter, which needs no variable.
 * When no geometric filter isolates them (a coincident twin on another
 * solid), the filter may scope by the feature owning the picks' solid —
 * `from(f)` — as a last resort.
 * Tangent chains synthesize a seed-isolating filter with `.withTangents()`.
 * Every candidate is verified by executing the same resolution the emitted
 * code would run; each group also keeps its verified runner-up forms so the
 * UI can offer alternatives. `preferBucketIndices` ranks the index form
 * (tier 4) above induced filters within a bucket — plane-only consumers like
 * sketch want the compact `sideFaces(2)` over a filter with baked-in
 * geometry constants; the filter forms stay on as alternatives. Independent
 * of that flag, an induced filter that bakes a geometry constant not linked
 * to a user parameter always ranks below a verified index form (see
 * `synthesizeBucketCandidates`).
 */
export function synthesizeSelectors(
  scene: SelectionScene,
  index: SelectionIndex,
  attributions: PickAttribution[],
  chains: SelectorChain[] = [],
  params: ParameterLink[] = [],
  preferBucketIndices: boolean = false,
  stmtBindable?: StatementBindable,
): SelectorSynthesis {
  const allAttributions = [
    ...attributions,
    ...chains.flatMap(c => c.members),
  ];
  for (const attr of allAttributions) {
    if (attr.ref.sub.type === 'vertex') {
      return { ok: false, reason: 'Vertex picks require point synthesis, not a face/edge selector.', pick: attr.ref };
    }
    if (attr.error) {
      return { ok: false, reason: attr.error, pick: attr.ref };
    }
  }

  // One statement executes in one part() scope. The global-select and chain
  // paths refuse multi-part pools individually below, but bucket-tier picks
  // (and mixes of routes) used to sail through synthesis and only fail at
  // apply time, deep in the transform — after the preview had rendered a
  // plausible expression. Refuse up front, over every pick synthesis routes.
  const scopePool = [...attributions, ...chains.flatMap(c => [c.seed, ...c.members])];
  let scopePart: SceneObject | null | undefined;
  for (const attr of scopePool) {
    if (!attr.solidOwner) {
      continue;
    }
    const enclosing = scene.findEnclosingPart(attr.solidOwner);
    if (scopePart === undefined) {
      scopePart = enclosing;
    } else if (enclosing !== scopePart) {
      return {
        ok: false,
        reason: 'the picked entities live in different part() scopes — one statement cannot select across parts; apply the feature per part',
        pick: attr.ref,
      };
    }
  }

  // Route free picks: bindable classified picks group by (producer, bucket);
  // everything else pools into a per-kind global select() attempt. A
  // feature's picks that exactly fill one of its buckets are named by it.
  const bucketGroups = new Map<BucketRecord, PickAttribution[]>();
  const globalPools: { edge: PickAttribution[]; face: PickAttribution[] } = { edge: [], face: [] };
  // A curve's edges stand outside the scene-wide universe: they route
  // through the curve object, never a bare select().
  const curvePools = new Map<SceneObject, PickAttribution[]>();

  for (const attr of WholeOnly.apply(ExactFill.apply(index, WholeBodies.apply(scene, index, attributions, stmtBindable)))) {
    if (isCurveEdgePick(attr)) {
      const list = curvePools.get(attr.solidOwner!) ?? [];
      list.push(attr);
      curvePools.set(attr.solidOwner!, list);
    } else if (attr.producer && canBindProducer(index, attr.producer.bucket.feature, stmtBindable)) {
      const bucket = attr.producer.bucket;
      let list = bucketGroups.get(bucket);
      if (!list) {
        list = [];
        bucketGroups.set(bucket, list);
      }
      list.push(attr);
    } else {
      globalPools[attr.ref.sub.type].push(attr);
    }
  }

  const producers: SceneObject[] = [];
  const groups: SelectorGroup[] = [];

  const addGroup = (result: GroupResult): { ok: false; reason: string; pick?: PickRef } | null => {
    if (result.ok === false) {
      return result;
    }
    const winner = result.candidates[0];
    const bound = winner.producer;
    if (bound && !producers.includes(bound)) {
      producers.push(bound);
    }
    // Referenced producers (plane-reference tokens) bind a variable exactly
    // like bucket producers — only the winner's; an alternative-only
    // reference must not cost the emitted code an unused binding.
    for (const ref of winner.refs ?? []) {
      if (!producers.includes(ref)) {
        producers.push(ref);
      }
    }
    groups.push({ winner, alternatives: result.candidates.slice(1) });
    return null;
  };

  const groupSources: GroupSources = {
    faces: collectFaceSources(index, stmtBindable),
    edges: collectEdgeSources(index, stmtBindable),
  };

  // Bucket groups synthesize first but commit last: a global pool that can't
  // resolve on its own may need to absorb same-kind bucket picks (see below),
  // and an absorbed group must not have bound its producer already.
  const bucketResults = new Map<BucketRecord, { attrs: PickAttribution[]; result: GroupResult }>();
  for (const [bucket, groupAttrs] of bucketGroups) {
    bucketResults.set(bucket, {
      attrs: groupAttrs,
      result: synthesizeBucketCandidates(index, bucket, groupAttrs, params, preferBucketIndices),
    });
  }

  const globalResults: GroupResult[] = [];
  const absorbed = new Set<BucketRecord>();
  for (const kind of ['edge', 'face'] as const) {
    const sameKind = () => [...bucketResults.entries()]
      .filter(([bucket]) => bucket.def.kind === kind && !absorbed.has(bucket))
      .map(([bucket, group]) => ({ bucket, attrs: group.attrs }));

    const pool = globalPools[kind];
    if (pool.length > 0) {
      const entries = sameKind();
      const wholeFamilies = [...collectWholeFamilies(entries).values()].flat();
      let result: GroupResult | null = null;
      let merged: FamilyGroup[] = [];

      // A whole repeat family alongside the pool (the rim arcs a pattern of
      // cuts left on the body, plus the cuts' own arcs on every instance):
      // one select() over pool and family describes the pattern, so it
      // leads when it needs no baked constant.
      if (wholeFamilies.length > 0) {
        const attempt = synthesizeGlobalCandidates(
          scene, index, kind, [...pool, ...wholeFamilies.flatMap(e => e.attrs)], params, groupSources, stmtBindable,
        );
        if (attempt.ok && (attempt.candidates[0].bakedConstants ?? 0) === 0) {
          result = attempt;
          merged = wholeFamilies;
        }
      }

      let alone: GroupResult | null = null;
      if (!result) {
        alone = synthesizeGlobalCandidates(scene, index, kind, pool, params, groupSources, stmtBindable);
        if (alone.ok) {
          result = alone;
        }
      }

      if (!result) {
        // The pool must resolve to exactly its own picks — but a pick that
        // no bucket binds (a clone the repeat cannot address, an edge born
        // in a later boolean) often has geometrically identical twins that
        // did bind, and no filter separates it from them. Retry over the
        // union: first the pool plus the buckets of the unbindable clones'
        // source features, then plus every whole repeat family, then plus
        // every same-kind bucket. On success the merged select() replaces
        // the absorbed bucket groups.
        const sources = new Set(pool.map(a =>
          a.producer ? a.producer.bucket.feature.getCloneSource() : null));
        const cloneFamily = entries.filter(e => sources.has(e.bucket.feature));
        const tried = new Set<string>();
        for (const merge of [cloneFamily, wholeFamilies, entries]) {
          const key = merge.map(e => e.bucket.feature.id + e.bucket.def.key).sort().join(',');
          if (merge.length === 0 || tried.has(key)) {
            continue;
          }
          tried.add(key);
          const mergedPool = [...pool, ...merge.flatMap(e => e.attrs)];
          const retry = synthesizeGlobalCandidates(scene, index, kind, mergedPool, params, groupSources, stmtBindable);
          if (retry.ok) {
            result = retry;
            merged = merge;
            break;
          }
        }
      }

      if (!result) {
        // Last resort: a pick with a coincident twin on another solid (the
        // shared edge of two touching `.new()` bodies) passes every
        // geometric predicate its twin does, and only naming the owning
        // feature — `from(f)` — separates them. It comes after every
        // geometric form because ownership moves to whichever later feature
        // rebuilds the solid, which a geometric filter survives.
        const owned = synthesizeGlobalCandidates(
          scene, index, kind, pool, params, groupSources, stmtBindable, true,
        );
        if (owned.ok) {
          result = owned;
        }
      }

      if (!result) {
        return alone && alone.ok === false
          ? alone
          : { ok: false, reason: globalFailureReason(kind, pool), pick: pool[0].ref };
      }
      for (const e of merged) {
        absorbed.add(e.bucket);
      }
      globalResults.push(result);
    }

    // A whole repeat family: bucket groups on one repeat's instances (the
    // original and its clones bind separately — `c.endEdges()`,
    // `r.instance(1).endEdges()`, …) that between them reach every instance.
    // The user selected the pattern, not particular instances, so one
    // scene-wide select() describing the pattern's geometry reads better
    // than a per-instance list — but only when it needs no baked constant;
    // the instance forms survive dimension edits, a gap cut does not. A
    // partial family keeps its instance addresses.
    for (const family of collectWholeFamilies(sameKind()).values()) {
      const familyPool = family.flatMap(e => e.attrs);
      const merged = synthesizeGlobalCandidates(scene, index, kind, familyPool, params, groupSources, stmtBindable);
      if (merged.ok && (merged.candidates[0].bakedConstants ?? 0) === 0) {
        for (const e of family) {
          absorbed.add(e.bucket);
        }
        globalResults.push(merged);
      }
    }
  }

  for (const [bucket, { result }] of bucketResults) {
    if (absorbed.has(bucket)) {
      continue;
    }
    const failure = addGroup(result);
    if (failure) {
      return failure;
    }
  }

  for (const result of globalResults) {
    const failure = addGroup(result);
    if (failure) {
      return failure;
    }
  }

  for (const [curve, curveAttrs] of curvePools) {
    const failure = addGroup(synthesizeCurveCandidates(scene, index, curve, curveAttrs, params, preferBucketIndices, stmtBindable));
    if (failure) {
      return failure;
    }
  }

  for (const chain of chains) {
    const failure = addGroup(synthesizeChainCandidates(scene, index, chain, params, groupSources, stmtBindable));
    if (failure) {
      return failure;
    }
  }

  let anchor: SceneObject | null = null;
  if (producers.length === 0) {
    anchor = findAnchor(allAttributions);
    if (!anchor) {
      return {
        ok: false,
        reason: 'no source location is available to anchor the edit',
        pick: allAttributions[0].ref,
      };
    }
  }

  return { ok: true, producers, anchor, groups };
}

/** Angular half of the coplanar test — unit: dimensionless; the linear half is mmTol(1e-7). */
const PLANE_SOURCE_TOLERANCE = 1e-7;

/**
 * Face groups usable as filter references: every bindable feature's face
 * bucket with its as-built members, plus the members' shared plane when
 * they have one (`onPlane`/`above`/`below` references). The plane is read
 * off the members as they stand now — the faces the emitted
 * `onPlane(<var>.<accessor>())` resolves to, of which `resolvePlaneRef`
 * takes the first's `face.getPlane()` — so a group whose faces are flat
 * for a filter only offers no plane reference: the filter written from it
 * could not resolve — and requiring them all coplanar with a same-side
 * normal keeps the reference meaningful under member reordering, and
 * offers none once a fold has left a member's heirs on several planes.
 * Consumption doesn't
 * disqualify a group: a bucket accessor resolves its recorded as-built
 * faces, and a reference only reads them (the same contract sketch-on-face
 * relies on).
 */
function collectFaceSources(
  index: SelectionIndex,
  stmtBindable?: StatementBindable,
): FaceSource[] {
  const sources: FaceSource[] = [];
  for (const bucket of index.buckets) {
    // A reference is written `<var>.<accessor>()`: a bucket read by fixed arguments (a fold's wall) is not offered.
    if (bucket.def.kind !== 'face' || bucket.members.length === 0 || bucket.def.args !== undefined
      || checkBindable(index, bucket.feature) !== null
      || !(stmtBindable?.(bucket.feature) ?? true)) {
      continue;
    }
    const members = bucket.members.filter((m): m is Face => m instanceof Face);
    if (members.length !== bucket.members.length) {
      continue;
    }
    // The plane is read off the faces the accessor resolves to: the members as the features since left them.
    const standing = SubShapeLineage.asTheyStand(members, bucket.feature);
    const planes: Plane[] = [];
    for (const member of standing) {
      const plane = member instanceof Face ? FaceOps.tryGetPlane(member) : null;
      if (!plane) {
        break;
      }
      planes.push(plane);
    }
    let plane: Plane | null = null;
    if (planes.length === standing.length && planes.length > 0) {
      const first = planes[0];
      const shared = planes.every(p =>
        first.isCoplanarWith(p, mmTol(1e-7), PLANE_SOURCE_TOLERANCE)
        && first.normal.dot(p.normal) > 0);
      plane = shared ? first : null;
    }
    const binding = producerBinding(bucket.feature);
    const accessor = `${binding.accessorPrefix}${bucket.def.accessor}`;
    sources.push({
      feature: binding.producer,
      accessor,
      members,
      plane,
      // Evaluate through the very accessor object the emitted code names —
      // the lazy selection resolves the recorded group on demand.
      resolve: () => binding.resolveAccessor(bucket.def.accessor),
    });
  }
  // The index scans latest-first, which puts a repeat's clones ahead of
  // their original. A reference should name the original's group
  // (`e.endFaces()`, not `r.instance(2).endFaces()`) when both describe the
  // same plane, so originals lead; the sort is stable within each half.
  return sources.sort((a, b) => Number(a.accessor.startsWith('instance(')) - Number(b.accessor.startsWith('instance(')));
}

/** The bindable features' face and edge groups a filter may reference (`onPlane(e.endFaces())`, `adjacentTo(s.boundaryEdges())`). */
type GroupSources = { faces: FaceSource[]; edges: EdgeSource[] };

/**
 * Edge groups usable as filter references — `adjacentTo(s.boundaryEdges())`
 * — every bindable feature's edge bucket with its as-built members, the
 * edge counterpart of {@link collectFaceSources}, originals ahead of a
 * repeat's copies.
 */
function collectEdgeSources(
  index: SelectionIndex,
  stmtBindable?: StatementBindable,
): EdgeSource[] {
  const sources: EdgeSource[] = [];
  for (const bucket of index.buckets) {
    if (bucket.def.kind !== 'edge' || bucket.members.length === 0
      || checkBindable(index, bucket.feature) !== null
      || !(stmtBindable?.(bucket.feature) ?? true)) {
      continue;
    }
    const members = bucket.members.filter((m): m is Edge => m instanceof Edge);
    if (members.length !== bucket.members.length) {
      continue;
    }
    const binding = producerBinding(bucket.feature);
    sources.push({
      feature: binding.producer,
      accessor: `${binding.accessorPrefix}${bucket.def.accessor}`,
      members,
      resolve: () => binding.resolveAccessor(bucket.def.accessor),
    });
  }
  return sources.sort((a, b) => Number(a.accessor.startsWith('instance(')) - Number(b.accessor.startsWith('instance(')));
}

/**
 * How emitted code reaches a producer's accessors: through the feature's
 * own variable, or — for a feature `repeat()` cloned into one of its slots —
 * through the repeat's variable and `instance(k)`, which forwards the clone's
 * bucket accessors. `producer` is what binds a variable; `accessorPrefix`
 * goes between the variable and the bucket accessor; `resolveAccessor`
 * evaluates an accessor, called with `args`, exactly as the rendered code
 * would.
 */
export type ProducerBinding = {
  producer: SceneObject;
  accessorPrefix: string;
  resolveAccessor: (accessor: string, args?: unknown[]) => SceneObject;
};

/**
 * The repeat slot `feature` is a root clone of, when its repeat can address
 * it: the clone sits directly under the repeat container, its slot holds
 * exactly one repeated feature (so `instance(k)` forwards unambiguously),
 * and the pick attributes to that feature — not to a dependency clone the
 * repeat pulled in alongside it.
 */
function cloneSlot(feature: SceneObject): { repeat: RepeatBase; slot: number } | null {
  if (!feature.getCloneSource()) {
    return null;
  }
  const parent = feature.getParent();
  if (!(parent instanceof RepeatBase)) {
    return null;
  }
  const slot = parent.slotOf(feature);
  if (slot === null || parent.getInstanceRoots(slot).length !== 1) {
    return null;
  }
  return { repeat: parent, slot };
}

type FamilyGroup = { bucket: BucketRecord; attrs: PickAttribution[] };

/**
 * Bucket groups that together cover a whole repeat: for every repeat some
 * group's clone binds through, the groups on any of its slots (the
 * original's included), kept only when they reach every live slot.
 */
function collectWholeFamilies(groups: FamilyGroup[]): Map<RepeatBase, FamilyGroup[]> {
  const repeats = new Set<RepeatBase>();
  for (const { bucket } of groups) {
    const clone = cloneSlot(bucket.feature);
    if (clone) {
      repeats.add(clone.repeat);
    }
  }
  const families = new Map<RepeatBase, FamilyGroup[]>();
  for (const repeat of repeats) {
    const family = groups.filter(g => repeat.slotOf(g.bucket.feature) !== null);
    const slots = new Set(family.map(g => repeat.slotOf(g.bucket.feature)));
    const live = repeat.getInstanceSlots().filter(slot => slot !== null).length;
    if (slots.size >= 2 && slots.size >= live) {
      families.set(repeat, family);
    }
  }
  return families;
}

export function producerBinding(feature: SceneObject): ProducerBinding {
  const clone = cloneSlot(feature);
  if (!clone) {
    return {
      producer: feature,
      accessorPrefix: '',
      resolveAccessor: (accessor, args = []) => callAccessor(feature, accessor, args),
    };
  }
  return {
    producer: clone.repeat,
    accessorPrefix: `instance(${clone.slot}).`,
    resolveAccessor: (accessor, args = []) => callAccessor(clone.repeat.instance(clone.slot), accessor, args),
  };
}

function callAccessor(target: object, accessor: string, args: unknown[]): SceneObject {
  return (target as unknown as Record<string, (...a: unknown[]) => SceneObject>)[accessor](...args);
}

/**
 * The whole-body rule: picks that are every face of one body a bucket lists
 * whole (`BucketDef.bodies` — a split's pieces) are named through that
 * bucket, whatever bucket each face would take on its own. A split leaves
 * the faces its cut did not reach with the feature that made them, whose
 * bucket attribution prefers, so a whole piece would otherwise be written
 * partly through that feature and partly through the split. The first such
 * bucket in index order wins — the latest feature, then its preference
 * order: a side before every piece — among those of the pick's own part()
 * scope whose feature the emitted code can bind. {@link ExactFill} then
 * names the picks by the bucket alone when they are all of it; otherwise
 * the bucket's tiers narrow it to them.
 */
class WholeBodies {

  /** `attributions` with each whole body's face picks re-attributed to the bucket that lists it. */
  static apply(
    scene: SelectionScene,
    index: SelectionIndex,
    attributions: PickAttribution[],
    stmtBindable?: StatementBindable,
  ): PickAttribution[] {
    const byBody = new Map<Shape, PickAttribution[]>();
    for (const attr of attributions) {
      if (attr.ref.sub.type !== 'face' || attr.pickedKey === null || !attr.solidShape?.isBody()) {
        continue;
      }
      const list = byBody.get(attr.solidShape) ?? [];
      list.push(attr);
      byBody.set(attr.solidShape, list);
    }

    const moved = new Map<PickAttribution, PickAttribution>();
    for (const [body, attrs] of byBody) {
      const picked = new Set(attrs.map(attr => attr.pickedKey!));
      const faceKeys = (body as BodyShape).getFaces().map(face => index.keyOf(face));
      if (!faceKeys.every(key => picked.has(key))) {
        continue;
      }
      const scope = pickPartScope(scene, attrs[0].solidOwner);
      const hit = index.findHits(attrs[0].pickedKey!, 'face').find(({ bucket }) =>
        bucket.def.bodies === true
        && faceKeys.every(key => bucket.memberKeys.includes(key))
        && inPartScope(scene, bucket.feature, scope)
        && canBindProducer(index, bucket.feature, stmtBindable));
      if (!hit) {
        continue;
      }
      for (const attr of attrs) {
        if (attr.producer?.bucket !== hit.bucket) {
          moved.set(attr, { ...attr, producer: { bucket: hit.bucket, index: hit.bucket.memberKeys.indexOf(attr.pickedKey!) } });
        }
      }
    }
    return attributions.map(attr => moved.get(attr) ?? attr);
  }
}

/**
 * The exact-fill rule: when one feature's picks of a kind are exactly the
 * members of one of its buckets, that bucket names them — the first such
 * bucket in the feature's preference order (a custom feature's declared
 * buckets, then the standard ones) — whatever bucket each pick would take
 * on its own. Picking every side face of a gear writes `g.sideFaces()`, not
 * its flank, tip and root buckets one by one. Built-in and custom features
 * alike.
 */
class ExactFill {

  /** `attributions` with each exactly-filled feature's picks re-attributed to the bucket they fill. */
  static apply(index: SelectionIndex, attributions: PickAttribution[]): PickAttribution[] {
    const byFeature = new Map<SceneObject, Map<SubShapeKind, PickAttribution[]>>();
    for (const attr of attributions) {
      if (!attr.producer || attr.pickedKey === null || attr.ref.sub.type === 'vertex') {
        continue;
      }
      const feature = attr.producer.bucket.feature;
      let byKind = byFeature.get(feature);
      if (!byKind) {
        byKind = new Map();
        byFeature.set(feature, byKind);
      }
      const list = byKind.get(attr.ref.sub.type) ?? [];
      list.push(attr);
      byKind.set(attr.ref.sub.type, list);
    }

    const filled = new Map<PickAttribution, PickAttribution>();
    for (const [feature, byKind] of byFeature) {
      for (const [kind, attrs] of byKind) {
        const keys = new Set(attrs.map(attr => attr.pickedKey!));
        // The index lists one feature's buckets in its preference order.
        const bucket = index.buckets.find(b => b.feature === feature && b.def.kind === kind && ExactFill.fills(b, keys));
        if (!bucket) {
          continue;
        }
        for (const attr of attrs) {
          if (attr.producer!.bucket !== bucket) {
            filled.set(attr, { ...attr, producer: { bucket, index: bucket.memberKeys.indexOf(attr.pickedKey!) } });
          }
        }
      }
    }
    return attributions.map(attr => filled.get(attr) ?? attr);
  }

  /** Whether `keys` are exactly the bucket's members, each once. */
  private static fills(bucket: BucketRecord, keys: Set<number>): boolean {
    return bucket.memberKeys.length === keys.size && bucket.memberKeys.every(key => keys.has(key));
  }
}

/**
 * The whole-only rule: a bucket its accessor reads by fixed arguments
 * (`BucketDef.args` — a fold's wall, `jg.farWall("back")`) takes no index
 * and no filter, so it names its picks only when they are all of it, or
 * when the consumer reads their plane alone and the bucket was checked to
 * lie on it (`PickAttribution.planeOnly`). Picks of part of one otherwise
 * lose it and go the way of a pick no bucket holds.
 */
class WholeOnly {

  /** `attributions` with the picks of part of a whole-only bucket left unattributed. */
  static apply(attributions: PickAttribution[]): PickAttribution[] {
    const byBucket = new Map<BucketRecord, PickAttribution[]>();
    for (const attr of attributions) {
      const bucket = attr.producer?.bucket;
      if (!bucket || bucket.def.args === undefined) {
        continue;
      }
      byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), attr]);
    }
    const dropped = new Set<PickAttribution>();
    for (const [bucket, attrs] of byBucket) {
      const keys = new Set(attrs.map(attr => attr.pickedKey));
      const whole = bucket.memberKeys.length === keys.size && bucket.memberKeys.every(key => keys.has(key));
      if (!whole && !attrs.every(attr => attr.planeOnly)) {
        attrs.forEach(attr => dropped.add(attr));
      }
    }
    return attributions.map(attr => dropped.has(attr) ? { ...attr, producer: null } : attr);
  }
}

/**
 * The arguments emitted code passes a bucket accessor, and how a candidate
 * over them is verified. A feature's own bucket reads its arguments over the
 * bucket as it is, so induction's oracle — which runs over the members — is
 * the accessor's. A repeat copy's bucket is reached through
 * `r.instance(k).<accessor>(…)`, which forwards to the copy's own accessor:
 * that reads indices and filters in the root original's frame and carries
 * them by the copy's move (`SceneObject.bucketOrigin`) — on a mirrored copy,
 * index `i` names the copy's member nearest the mirror image of the root's
 * member `i` (`MirrorIndex`). So a copy's candidates are verified by calling
 * that very accessor, and its index form writes, per pick, the index that
 * names it there.
 */
export class BucketArguments {

  private constructor(
    private readonly index: SelectionIndex,
    private readonly bucket: BucketRecord,
  ) {}

  static of(index: SelectionIndex, bucket: BucketRecord): BucketArguments {
    return new BucketArguments(index, bucket);
  }

  /** The index emitted code writes for one classified pick: the one {@link indicesFor} finds, else its place in the bucket. */
  static indexFor(index: SelectionIndex, attr: PickAttribution): number {
    const producer = attr.producer!;
    const written = BucketArguments.of(index, producer.bucket).indicesFor([attr], new Set([attr.pickedKey!]));
    return written ? written[0] : producer.index;
  }

  /**
   * Whether a filter induction verified over the members also holds as
   * emitted: always on a feature's own bucket; on a copy's, when its
   * accessor called with `builders` resolves to exactly `pickKeys`.
   */
  verifies(builders: unknown[], pickKeys: Set<number>): boolean {
    return !this.isCopy() || this.resolves(builders, pickKeys);
  }

  /**
   * The indices, sorted, that make the accessor resolve to exactly the
   * picks: their own places in the bucket when those do — on a feature's own
   * bucket, or a copy's under any move but a mirror, an order-keeping
   * mirror, or an accessor that reads indices as they are — else, on a
   * mirrored copy, the root's members the picks are the mirror images of.
   * Null when neither does.
   */
  indicesFor(attrs: PickAttribution[], pickKeys: Set<number>): number[] | null {
    const own = attrs.map(attr => attr.producer!.index).sort((a, b) => a - b);
    if (!this.isCopy()) {
      return this.picksOut(own, pickKeys) ? own : null;
    }
    if (this.resolves(own, pickKeys)) {
      return own;
    }
    const mirrored = this.mirroredIndices(attrs);
    if (mirrored && this.resolves(mirrored, pickKeys)) {
      return mirrored;
    }
    return null;
  }

  private isCopy(): boolean {
    return this.bucket.feature.getCloneSource() !== null;
  }

  /** Whether picking `indices` out of the bucket's members gives exactly `pickKeys`. */
  private picksOut(indices: number[], pickKeys: Set<number>): boolean {
    const members = this.bucket.members;
    const builders = this.bucket.def.kind === 'edge'
      ? indices.map(i => new EdgeFilterBuilder().atIndex(i, members as Edge[]))
      : indices.map(i => new FaceFilterBuilder().atIndex(i, members as Face[]));
    return resolvesExactly(this.index, new ShapeFilter(members, ...builders).apply(), pickKeys);
  }

  /**
   * Whether the accessor, called with `args` as emitted code calls it,
   * resolves to exactly `pickKeys`. One that fails to resolve at all names
   * nothing, so it is no candidate either.
   */
  private resolves(args: unknown[], pickKeys: Set<number>): boolean {
    try {
      const selection = producerBinding(this.bucket.feature).resolveAccessor(this.bucket.def.accessor, args);
      selection.build();
      return resolvesExactly(this.index, selection.getShapes(), pickKeys);
    } catch {
      return false;
    }
  }

  /** For each pick, the root's member whose mirror image it is — null when the copy is not mirrored or the root's bucket is unknown. */
  private mirroredIndices(attrs: PickAttribution[]): number[] | null {
    const transform = this.bucket.feature.getTransform();
    if (!transform || !transform.isMirroring()) {
      return null;
    }
    const origin = this.bucket.feature.bucketOrigin();
    const root = this.index.buckets.find(b => b.feature === origin && b.def.key === this.bucket.def.key);
    if (!root) {
      return null;
    }
    const rule = MirrorIndex.of(this.bucket.def.kind);
    const indices = attrs.map(attr => rule.preimage(this.bucket.members[attr.producer!.index], root.members, transform));
    if (indices.some(i => i < 0)) {
      return null;
    }
    return indices.sort((a, b) => a - b);
  }
}

/**
 * The repeat instance every pick in `pool` lives on, as a `from()` scope
 * source — when all picks sit on solids owned by features in one slot of one
 * bindable repeat. This reaches the clones bucket accessors cannot: a slot
 * that repeats several features, or a dependency clone whose solid a
 * repeated modifier owns. Empty when the picks span slots or repeats, or
 * when the repeat cannot be bound.
 */
function sharedInstanceSources(
  index: SelectionIndex,
  pool: PickAttribution[],
  stmtBindable?: StatementBindable,
): FromSource[] {
  let shared: { repeat: RepeatBase; slot: number } | null = null;
  for (const attr of pool) {
    const owner = attr.solidOwner;
    const parent = owner ? owner.getParent() : null;
    if (!owner || !(parent instanceof RepeatBase)) {
      return [];
    }
    const slot = parent.slotOf(owner);
    if (slot === null) {
      return [];
    }
    if (shared && (shared.repeat !== parent || shared.slot !== slot)) {
      return [];
    }
    shared = { repeat: parent, slot };
  }
  if (!shared || !canBindProducer(index, shared.repeat, stmtBindable)) {
    return [];
  }
  const { repeat, slot } = shared;
  return [{ feature: repeat, accessor: `instance(${slot})`, resolve: () => repeat.instance(slot) }];
}

/**
 * The features owning the picks' solids, as `from()` scope sources — the
 * last resort for a pick no geometric filter separates from a coincident
 * twin on another solid. Every distinct owner that binds through its own
 * variable is offered; induction keeps one only when it holds for every
 * pick the conjunction covers. A clone's address is its repeat's
 * `instance(k)`, which {@link sharedInstanceSources} already offers.
 */
function ownerSources(
  index: SelectionIndex,
  pool: PickAttribution[],
  stmtBindable?: StatementBindable,
): FromSource[] {
  const owners: SceneObject[] = [];
  for (const attr of pool) {
    const owner = attr.solidOwner;
    if (!owner || owners.includes(owner) || owner.getCloneSource()
      || !canBindProducer(index, owner, stmtBindable, true)) {
      continue;
    }
    owners.push(owner);
  }
  return owners.map(feature => ({ feature, accessor: null, resolve: () => feature }));
}

/** `from()` scope sources for a select() over `pool`; owners only when asked. */
function fromSources(
  index: SelectionIndex,
  pool: PickAttribution[],
  scopeByOwner: boolean,
  stmtBindable?: StatementBindable,
): FromSource[] {
  return [
    ...sharedInstanceSources(index, pool, stmtBindable),
    ...(scopeByOwner ? ownerSources(index, pool, stmtBindable) : []),
  ];
}

/**
 * Whether the emitted code can reference `feature` through a bound variable:
 * bindable structurally ({@link checkBindable}) and accepted by the
 * statement-level probe the server resolves from the live buffer. The one
 * rule every producer-binding route — bucket routing and the plane/surface
 * stand-in searches — decides by. `whole` asks for a whole-feature
 * reference (`from(f)`) rather than an accessor producer.
 */
export function canBindProducer(
  index: SelectionIndex,
  feature: SceneObject,
  stmtBindable?: StatementBindable,
  whole = false,
): boolean {
  return checkBindable(index, feature) === null
    && (stmtBindable?.(producerBinding(feature).producer, whole) ?? true);
}

/**
 * Returns a failure reason when the producer cannot be bound to a variable,
 * null when it can. A repeat clone binds through its repeat's variable
 * (`r.instance(k)`), so it is bindable exactly when the repeat is.
 */
export function checkBindable(index: SelectionIndex, feature: SceneObject): string | null {
  if (feature.getCloneSource()) {
    const clone = cloneSlot(feature);
    if (!clone) {
      return `this selection belongs to a repeated ${feature.getType()}() instance (repeat/mirror) `
        + `that instance(k) cannot address`;
    }
    return checkBindable(index, clone.repeat);
  }
  if (!feature.getSourceLocation()) {
    return `the producing ${feature.getType()}() has no recorded source location`;
  }
  if (index.isSharedCallSite(feature)) {
    return `the ${feature.getType()}() call site produces multiple features (loop or helper)`;
  }
  return null;
}

type GroupResult =
  | { ok: true; candidates: SelectorPart[] }
  | { ok: false; reason: string; pick: PickRef };

/**
 * Bucket-tier candidates, ranked: tier 0 (whole bucket), tiers 1–2 (induced
 * filter), tier 4 (indices) — except when the induced filter carries an
 * unlinked geometry constant, where the verified index form ranks above it.
 * Bucket accessors never inject `belongsToFace` scope, so those atoms are
 * excluded here; the evaluation mirrors `resolveEdges`/`resolveFaces`
 * exactly.
 */
function synthesizeBucketCandidates(
  index: SelectionIndex,
  bucket: BucketRecord,
  groupAttrs: PickAttribution[],
  params: ParameterLink[],
  preferIndices: boolean = false,
): GroupResult {
  const pickKeys = new Set(groupAttrs.map(a => a.pickedKey!));
  const { producer: feature, accessorPrefix } = producerBinding(bucket.feature);
  const accessor = `${accessorPrefix}${bucket.def.accessor}`;
  const args = BucketArguments.of(index, bucket);
  const candidates: SelectorPart[] = [];
  const bodies = bucket.def.bodies === true ? { bodies: true } : {};

  // A bucket read by fixed arguments (a fold's wall) is named whole, by those arguments: `WholeOnly` routed its picks here.
  if (bucket.def.args !== undefined) {
    return {
      ok: true,
      candidates: [{ producer: feature, accessor, indices: null, filterArgs: bucket.def.args || null, tier: 0 }],
    };
  }

  const wholeBucket = bucket.memberKeys.length === pickKeys.size
    && bucket.memberKeys.every(k => pickKeys.has(k));
  if (wholeBucket && resolvesExactly(index, new ShapeFilter(bucket.members).apply(), pickKeys)) {
    candidates.push({
      producer: feature, accessor, indices: null, filterArgs: null, tier: 0, ...bodies,
    });
  }

  // Every verified filter form, best first; each remembers whether it bakes
  // a geometry constant so the ranking below can place it against the index.
  if (!wholeBucket) {
    for (const induced of induceFilterCandidates(index, bucketContext(bucket, false, params), groupAttrs, pickKeys)) {
      if (!args.verifies(induced.builders, pickKeys)) {
        continue;
      }
      const part: SelectorPart = {
        producer: feature,
        accessor,
        indices: null,
        filterArgs: induced.filterArgs,
        tier: induced.constants === 0 ? 1 : 2,
        ...bodies,
      };
      part.bakedConstants = induced.bakedConstants;
      candidates.push(part);
    }
  }

  const indices = args.indicesFor(groupAttrs, pickKeys);
  if (indices) {
    candidates.push({
      producer: feature, accessor, indices, filterArgs: null, tier: 4, ...bodies,
    });
  }

  if (candidates.length === 0) {
    const call = `${accessor}(${groupAttrs.map(a => a.producer!.index).sort((a, b) => a - b).join(', ')})`;
    return {
      ok: false,
      reason: `synthesized selector ${call} did not resolve back to the picked ${bucket.def.kind}s — refusing to write it`,
      pick: groupAttrs[0].ref,
    };
  }
  // A filter that only resolves by baking a geometry constant — a measured
  // length like `line(63.30447167189937)` or a positional offset like
  // `onPlane('yz', 233.74)` that no user parameter tracks — silently breaks
  // on dimension edits. The index form survives those, so it outranks such
  // a filter; constant-free and parameter-linked filters keep winning unless
  // the consumer asked for indices first. Whole bucket always leads; the
  // sort is stable, so induction's own order holds within each rank.
  candidates.sort((a, b) => selectorRank(a, preferIndices) - selectorRank(b, preferIndices));
  return { ok: true, candidates };
}

/**
 * Tier 3: a scene-wide `select()` over the same universe the emitted call
 * would see at end-of-scope — every solid's sub-shapes — with select()'s
 * `belongsToFace` scope injection replicated for both atom evaluation and
 * final verification. `scopeByOwner` adds the picks' owning features as
 * `from()` scopes (see {@link ownerSources}).
 */
function synthesizeGlobalCandidates(
  scene: SelectionScene,
  index: SelectionIndex,
  kind: 'edge' | 'face',
  pool: PickAttribution[],
  params: ParameterLink[],
  sources: GroupSources,
  stmtBindable?: StatementBindable,
  scopeByOwner = false,
): GroupResult {
  const scope = resolvePartScope(scene, pool);
  if (scope.ok === false) {
    return scope;
  }

  const pickKeys = new Set(pool.map(a => a.pickedKey!));
  const ctx = globalContext(
    scene, index, kind, params, scope.part, sources.faces, fromSources(index, pool, scopeByOwner, stmtBindable), sources.edges,
  );
  const induced = induceFilterCandidates(index, ctx, pool, pickKeys);
  if (induced.length === 0) {
    return { ok: false, reason: globalFailureReason(kind, pool), pick: pool[0].ref };
  }
  return {
    ok: true,
    candidates: induced.map(candidate => selectPart(candidate)),
  };
}

/**
 * Whether a pick is an edge of a curve standing on its own — a helix, a
 * curve tool's result, a loaded curve: the shape it was made on is an edge
 * or a wire, which is what `select(edge().from(c))` takes of an object and
 * {@link curveContext} searches. The one test that sends a pick, free or a
 * chain's seed, down the curve routes.
 */
export function isCurveEdgePick(attr: PickAttribution): boolean {
  return attr.ref.sub.type === 'edge' && attr.solidOwner !== null
    && attr.solidShape !== null && (attr.solidShape.isEdge() || attr.solidShape.isWire());
}

/** A scene-wide or curve-wide `select()` form of an induced filter; `suffix` is chained after it. */
function selectPart(induced: InducedFilter, suffix = ''): SelectorPart {
  return {
    producer: null,
    accessor: 'select',
    indices: null,
    filterArgs: `${induced.filterArgs}${suffix}`,
    refs: induced.refs,
    wholeRefs: induced.wholeRefs,
    bakedConstants: induced.bakedConstants,
    tier: 3,
  };
}

/**
 * Candidates for picks on one curve object's edges, in route order: the
 * forms over the object's `edges` bucket (`c.edges(2)`), found by the caller
 * when its statement binds for an accessor, then the `select(edge().from(c)…)`
 * forms `selectForms` finds among the curve's own edges, which name the
 * curve whole. A curve is never in the scene-wide universe, so no bare
 * `select()` is tried. A repeat's copy of a curve has no variable of its own
 * to name in `from()`. `unresolved` is the refusal when the curve can be
 * named and no form resolves.
 */
function synthesizeCurveRoutes(
  scene: SelectionScene,
  index: SelectionIndex,
  curve: SceneObject,
  attrs: PickAttribution[],
  params: ParameterLink[],
  bucketForms: SelectorPart[],
  selectForms: (ctx: InductionContext) => SelectorPart[],
  unresolved: string,
  stmtBindable?: StatementBindable,
): GroupResult {
  const candidates = [...bucketForms];
  const named = !curve.getCloneSource() && canBindProducer(index, curve, stmtBindable, true);
  if (named) {
    const scope = resolvePartScope(scene, attrs);
    if (scope.ok === false) {
      return scope;
    }
    candidates.push(...selectForms(curveContext(scene, index, curve, params, scope.part)));
  }

  if (candidates.length === 0) {
    return {
      ok: false,
      reason: named ? unresolved
        : `the picked edges belong to a ${curve.getType()}() curve, which a selection names through its variable `
          + `(its edges(), or select(edge().from(…))) — that statement cannot be bound to one`,
      pick: attrs[0].ref,
    };
  }
  return { ok: true, candidates };
}

/** {@link synthesizeCurveRoutes} for free picks on one curve object's edges. */
function synthesizeCurveCandidates(
  scene: SelectionScene,
  index: SelectionIndex,
  curve: SceneObject,
  attrs: PickAttribution[],
  params: ParameterLink[],
  preferIndices: boolean,
  stmtBindable?: StatementBindable,
): GroupResult {
  const bucketForms: SelectorPart[] = [];
  const bucket = attrs[0].producer ? attrs[0].producer.bucket : null;
  if (bucket && attrs.every(a => a.producer?.bucket === bucket)
    && canBindProducer(index, bucket.feature, stmtBindable)) {
    const result = synthesizeBucketCandidates(index, bucket, attrs, params, preferIndices);
    if (result.ok) {
      bucketForms.push(...result.candidates);
    }
  }

  const pickKeys = new Set(attrs.map(a => a.pickedKey!));
  return synthesizeCurveRoutes(
    scene, index, curve, attrs, params, bucketForms,
    ctx => induceFilterCandidates(index, ctx, attrs, pickKeys).map(induced => selectPart(induced)),
    `no geometric filter distinguishes the picked edges from the rest of the ${curve.getType()}() curve — `
      + `select them in code instead`,
    stmtBindable,
  );
}

/**
 * A chain's forms over one bucket, when every member classifies into one
 * bindable bucket: tier 0 if the chain covers it exactly, then a
 * seed-isolating filter with `.withTangents()` (the runtime `ShapeFilter`
 * expands tangency over the same bucket array), then a plain member
 * conjunction, then indices. Empty when the members share no such bucket,
 * or the chain crosses what the bucket can express.
 */
function bucketChainForms(
  index: SelectionIndex,
  chain: SelectorChain,
  params: ParameterLink[],
  stmtBindable?: StatementBindable,
): SelectorPart[] {
  const members = chain.members;
  const memberKeys = new Set(members.map(a => a.pickedKey!));
  const buckets = members.map(a => a.producer ? a.producer.bucket : null);
  const bucket = buckets[0];
  // A bucket read by fixed arguments (a fold's wall) takes no filter to chain from.
  if (!bucket || !buckets.every(b => b === bucket) || bucket.def.args !== undefined
    || !canBindProducer(index, bucket.feature, stmtBindable)) {
    return [];
  }

  const candidates: SelectorPart[] = [];
  const { producer: feature, accessorPrefix } = producerBinding(bucket.feature);
  const accessor = `${accessorPrefix}${bucket.def.accessor}`;
  const args = BucketArguments.of(index, bucket);
  const bodies = bucket.def.bodies === true ? { bodies: true } : {};

  const wholeBucket = bucket.memberKeys.length === memberKeys.size
    && bucket.memberKeys.every(k => memberKeys.has(k));
  if (wholeBucket && resolvesExactly(index, new ShapeFilter(bucket.members).apply(), memberKeys)) {
    candidates.push({
      producer: feature, accessor, indices: null, filterArgs: null, tier: 0, ...bodies,
    });
  }

  const ctx = bucketContext(bucket, false, params);
  const seedInduced = induceFilterArgs(index, ctx, [chain.seed], new Set([chain.seed.pickedKey!]));
  if (seedInduced) {
    for (const builder of seedInduced.builders) {
      builder.withTangents();
    }
    if (resolvesExactly(index, ctx.evaluate(seedInduced.builders), memberKeys) && args.verifies(seedInduced.builders, memberKeys)) {
      candidates.push({
        producer: feature,
        accessor,
        indices: null,
        filterArgs: `${seedInduced.filterArgs}.withTangents()`,
        tier: seedInduced.constants === 0 ? 1 : 2,
        ...bodies,
      });
    }
  }

  if (!wholeBucket) {
    const plain = induceFilterArgs(index, ctx, members, memberKeys);
    if (plain && args.verifies(plain.builders, memberKeys)) {
      candidates.push({
        producer: feature,
        accessor,
        indices: null,
        filterArgs: plain.filterArgs,
        tier: plain.constants === 0 ? 1 : 2,
        ...bodies,
      });
    }
  }

  const indices = args.indicesFor(members, memberKeys);
  if (indices) {
    candidates.push({
      producer: feature, accessor, indices, filterArgs: null, tier: 4, ...bodies,
    });
  }
  return candidates;
}

/**
 * A chain's `select()` forms over one universe: a seed-isolating filter with
 * `.withTangents()`, kept when running the real filter — expansion included
 * — resolves to exactly the chain, then a plain conjunction over the members.
 */
function selectChainForms(index: SelectionIndex, ctx: InductionContext, chain: SelectorChain): SelectorPart[] {
  const memberKeys = new Set(chain.members.map(a => a.pickedKey!));
  const candidates: SelectorPart[] = [];

  const seedInduced = induceFilterArgs(index, ctx, [chain.seed], new Set([chain.seed.pickedKey!]));
  if (seedInduced) {
    for (const builder of seedInduced.builders) {
      builder.withTangents();
    }
    if (resolvesExactly(index, ctx.evaluate(seedInduced.builders), memberKeys)) {
      candidates.push(selectPart(seedInduced, '.withTangents()'));
    }
  }

  const plain = induceFilterArgs(index, ctx, chain.members, memberKeys);
  if (plain) {
    candidates.push(selectPart(plain));
  }
  return candidates;
}

/** One step of a written filter: its code and the builder call it makes, kept in lockstep. */
type FilterStep = { code: string; addTo: (builder: FilterBuilderBase<Shape>) => void };

type RankSeedBuilder = {
  nearest(axis: 'x' | 'y' | 'z'): unknown;
  farthest(axis: 'x' | 'y' | 'z'): unknown;
  largest(measure?: 'size' | 'radius'): unknown;
  smallest(measure?: 'size' | 'radius'): unknown;
};

const rankStep = (code: string, call: (builder: RankSeedBuilder) => unknown): FilterStep =>
  ({ code, addTo: builder => { call(builder as unknown as RankSeedBuilder); } });

/**
 * The ranks a loop's seed may be planted by, written as the filter's last
 * stage, plainest reading first: the loop at the bottom, at an end, the one
 * of the longest or shortest edges, the largest or smallest faces.
 */
const LOOP_SEED_RANKS: FilterStep[] = [
  ...(['z', 'x', 'y'] as const).flatMap(axis => [
    rankStep(`.nearest('${axis}')`, b => b.nearest(axis)),
    rankStep(`.farthest('${axis}')`, b => b.farthest(axis)),
  ]),
  rankStep('.largest()', b => b.largest()),
  rankStep('.smallest()', b => b.smallest()),
  rankStep(".largest('radius')", b => b.largest('radius')),
  rankStep(".smallest('radius')", b => b.smallest('radius')),
];

/** How many rank-seeded forms a loop lists: the winner and a runner-up. */
const MAX_RANK_SEEDED_FORMS = 2;

/**
 * A loop chain — a right-click `loop` group the UI keeps whole — written as
 * a loop rather than member by member:
 *
 * 1. the loop is a whole bucket (a one-loop surface's `boundaryEdges()`) or
 *    all its territory holds (`select(edge().boundary())`): that, plainly;
 * 2. else, for a rim loop or a run of connected faces, a filter for the
 *    territory the loop runs through — the bucket itself, the rim
 *    (`edge().boundary()`), the seed's face kind (`face().cylinderCurve()`)
 *    — with a seed rule and `.withChain()`: a
 *    rank as the last stage (`boundaryEdges(edge().smallest().withChain())`,
 *    the loop of the shortest rim edges), else `at(k)`, the seed's place
 *    among what the territory holds. A `.withChain()` without a seed rule
 *    throws where it is written, so every form carries one;
 * 3. the loop's members described outright, as any picks are; a face's loop
 *    on a solid is here, where `outerOf(ref)` / `holeOf(ref)` name it;
 * 4. in a bucket, its indices.
 *
 * A constant-free description (3) ranks above `at(k)`, an index into the
 * territory's order, as a filter ranks above bucket indices; one baking a
 * dimension below it. Every form is verified by running its builders as
 * the emitted code runs them — `withChain()`'s seed check included — and
 * kept only when they resolve to exactly the loop.
 */
class LoopForms {

  /** The loop's forms over the bucket all its members share, when that bucket binds; empty otherwise. */
  static inBucket(
    index: SelectionIndex,
    chain: SelectorChain,
    params: ParameterLink[],
    stmtBindable?: StatementBindable,
  ): SelectorPart[] {
    const members = chain.members;
    const memberKeys = new Set(members.map(a => a.pickedKey!));
    const buckets = members.map(a => a.producer ? a.producer.bucket : null);
    const bucket = buckets[0];
    if (!bucket || !buckets.every(b => b === bucket) || !canBindProducer(index, bucket.feature, stmtBindable)) {
      return [];
    }
    const { producer: feature, accessorPrefix } = producerBinding(bucket.feature);
    const accessor = `${accessorPrefix}${bucket.def.accessor}`;
    const args = BucketArguments.of(index, bucket);
    const part = (filterArgs: string | null, tier: SelectorPart['tier'], indices: number[] | null = null): SelectorPart =>
      ({ producer: feature, accessor, indices, filterArgs, tier });

    const wholeBucket = bucket.memberKeys.length === memberKeys.size
      && bucket.memberKeys.every(k => memberKeys.has(k));
    if (wholeBucket && resolvesExactly(index, new ShapeFilter(bucket.members).apply(), memberKeys)) {
      return [part(null, 0), ...LoopForms.indexForms(args, members, memberKeys, part)];
    }

    const ctx = bucketContext(bucket, false, params);
    const chained = LoopForms.chained(index, ctx, chain, LoopForms.territories(chain, 'bucket'),
      builders => args.verifies(builders, memberKeys));
    const plain = induceFilterArgs(index, ctx, members, memberKeys);
    const plainPart = plain && args.verifies(plain.builders, memberKeys)
      ? { ...part(plain.filterArgs, plain.constants === 0 ? 1 : 2), bakedConstants: plain.bakedConstants }
      : null;
    return LoopForms.ranked(
      chained.whole ? [] : chained.ranked.map(code => part(code, 1)),
      plainPart,
      chained.atSeed ? part(chained.atSeed, 1) : null,
      LoopForms.indexForms(args, members, memberKeys, part),
    );
  }

  /**
   * The loop's `select()` forms over one universe: the scene's, or a curve's
   * (`select(edge().from(c)…)`), where a curve has no rim and no face, so
   * only a description of the members is tried.
   */
  static inSelect(index: SelectionIndex, ctx: InductionContext, chain: SelectorChain): SelectorPart[] {
    const memberKeys = new Set(chain.members.map(a => a.pickedKey!));
    const select = (filterArgs: string): SelectorPart => ({
      producer: null, accessor: 'select', indices: null, filterArgs, refs: [], wholeRefs: [], bakedConstants: 0, tier: 3,
    });
    const chained = (ctx.prefix ?? []).length === 0
      ? LoopForms.chained(index, ctx, chain, LoopForms.territories(chain, 'select'), () => true)
      : { whole: null, ranked: [], atSeed: null };
    const plain = induceFilterArgs(index, ctx, chain.members, memberKeys);
    return LoopForms.ranked(
      chained.whole ? [select(chained.whole)] : chained.ranked.map(select),
      plain ? selectPart(plain) : null,
      chained.atSeed ? select(chained.atSeed) : null,
      [],
    );
  }

  /** Forms in the ladder's order (see the class comment), each filter text once. */
  private static ranked(
    loops: SelectorPart[],
    plain: SelectorPart | null,
    atSeed: SelectorPart | null,
    indices: SelectorPart[],
  ): SelectorPart[] {
    const robustPlain = plain && (plain.bakedConstants ?? 0) === 0 ? [plain] : [];
    const bakedPlain = plain && (plain.bakedConstants ?? 0) > 0 ? [plain] : [];
    const seen = new Set<string>();
    return [...loops, ...robustPlain, ...(atSeed ? [atSeed] : []), ...bakedPlain, ...indices].filter(part => {
      const key = `${part.filterArgs}|${part.indices?.join(',')}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  }

  /** The bucket's index form for the members, when one names them. */
  private static indexForms(
    args: BucketArguments,
    members: PickAttribution[],
    memberKeys: Set<number>,
    part: (filterArgs: string | null, tier: SelectorPart['tier'], indices?: number[] | null) => SelectorPart,
  ): SelectorPart[] {
    const indices = args.indicesFor(members, memberKeys);
    return indices ? [part(null, 4, indices)] : [];
  }

  /**
   * The territories a loop may be grown through, most specific last: in a
   * bucket the bucket itself, then the rim (edges) or the seed's kind
   * (faces) within it; scene-wide the rim, or the seed's kind. The loop of
   * a face an edge bounds — on a solid, or inside a surface — grows through
   * none: `outerOf(ref)` / `holeOf(ref)` and the other atoms describe it,
   * as they describe any picks.
   */
  private static territories(chain: SelectorChain, where: 'bucket' | 'select'): FilterStep[][] {
    if (chain.seed.ref.sub.type === 'edge') {
      if (!chain.members.every(attr => LoopForms.isRimEdge(attr))) {
        return [];
      }
      const boundary: FilterStep = { code: '.boundary()', addTo: b => { (b as unknown as EdgeFilterBuilder).boundary(); } };
      return where === 'bucket' ? [[], [boundary]] : [[boundary]];
    }
    const kinds = chain.members.map(attr => attr.picked instanceof Face ? kindFilterName(FaceProps.of(attr.picked)) : null);
    const kind = kinds[0];
    if (!kind || !kinds.every(k => k === kind)) {
      return where === 'bucket' ? [[]] : [];
    }
    const step: FilterStep = { code: `.${kind}()`, addTo: b => { (b as unknown as FaceFilterBuilder)[kind](); } };
    return where === 'bucket' ? [[], [step]] : [[step]];
  }

  /** Whether a picked edge is on the open rim of the surface it was picked on. */
  private static isRimEdge(attr: PickAttribution): boolean {
    const body = attr.solidShape;
    return !!body && body.isSheet() && attr.picked instanceof Edge
      && (body as unknown as BodyShape).isBoundaryEdge(attr.picked.getShape());
  }

  /**
   * Over the first territory that holds the whole loop: `whole`, the
   * territory's own filter when it holds nothing else; else the verified
   * rank-seeded `.withChain()` forms, and the `at(k)` one.
   */
  private static chained(
    index: SelectionIndex,
    ctx: InductionContext,
    chain: SelectorChain,
    territories: FilterStep[][],
    verify: (builders: FilterBuilderBase<Shape>[]) => boolean,
  ): { whole: string | null; ranked: string[]; atSeed: string | null } {
    const memberKeys = new Set(chain.members.map(a => a.pickedKey!));
    const render = (steps: FilterStep[], chained: boolean) =>
      `${ctx.kindFn}()${steps.map(step => step.code).join('')}${chained ? '.withChain()' : ''}`;
    const run = (steps: FilterStep[], chained: boolean): { builder: FilterBuilderBase<Shape>; shapes: Shape[] } | null => {
      const builder = newBuilder(ctx.kindFn);
      for (const step of steps) {
        step.addTo(builder);
      }
      if (chained) {
        builder.withChain();
      }
      try {
        return { builder, shapes: ctx.evaluate([builder]) };
      } catch {
        return null;
      }
    };
    const holdsLoop = (steps: FilterStep[], chained: boolean) => {
      const result = run(steps, chained);
      return !!result && resolvesExactly(index, result.shapes, memberKeys) && verify([result.builder]);
    };

    for (const territory of territories) {
      const held = run(territory, false);
      if (!held) {
        continue;
      }
      const keys = held.shapes.map(shape => index.keyOf(shape));
      if (![...memberKeys].every(key => keys.includes(key))) {
        continue;
      }
      if (territory.length > 0 && holdsLoop(territory, false)) {
        return { whole: render(territory, false), ranked: [], atSeed: null };
      }
      const ranked: string[] = [];
      for (const rank of LOOP_SEED_RANKS) {
        if (ranked.length >= MAX_RANK_SEEDED_FORMS) {
          break;
        }
        if (holdsLoop([...territory, rank], true)) {
          ranked.push(render([...territory, rank], true));
        }
      }
      const k = keys.indexOf(chain.seed.pickedKey!);
      const at: FilterStep = { code: `.at(${k})`, addTo: b => { b.at(k); } };
      const atSeed = k >= 0 && holdsLoop([...territory, at], true) ? render([...territory, at], true) : null;
      if (ranked.length > 0 || atSeed) {
        return { whole: null, ranked, atSeed };
      }
    }
    return { whole: null, ranked: [], atSeed: null };
  }
}

/**
 * Chain candidates: the chain's forms over its members' bucket, else the
 * same ladder over the scene-wide `select()` universe — a tangent chain's
 * ({@link bucketChainForms}, {@link selectChainForms}) or a loop's
 * ({@link LoopForms}). A chain whose seed is a curve's edge takes the curve
 * routes, as free picks on it do: the bucket forms, then the ladder over
 * `select(edge().from(c)…)`.
 */
function synthesizeChainCandidates(
  scene: SelectionScene,
  index: SelectionIndex,
  chain: SelectorChain,
  params: ParameterLink[],
  sources: GroupSources,
  stmtBindable?: StatementBindable,
): GroupResult {
  const kind = chain.seed.ref.sub.type;
  const loop = chain.kind === 'loop';
  if (kind === 'vertex') {
    return { ok: false, reason: loop ? 'Loops require faces or edges.' : 'Tangent chains require faces or edges.', pick: chain.seed.ref };
  }
  const unresolved = loop
    ? `no filter names the loop the picked ${kind} lies on — select it in code with a filter that holds it `
      + `(edge().boundary(), face().<kind>()), a seed (at(i), first(), a rank) and .withChain()`
    : `no geometric filter isolates the tangent chain's seed ${kind} — `
      + `select the chain in code with a geometric filter and .withTangents()`;
  const selectForms = (ctx: InductionContext) => loop ? LoopForms.inSelect(index, ctx, chain) : selectChainForms(index, ctx, chain);

  const bucketForms = loop ? LoopForms.inBucket(index, chain, params, stmtBindable) : bucketChainForms(index, chain, params, stmtBindable);
  if (isCurveEdgePick(chain.seed)) {
    return synthesizeCurveRoutes(
      scene, index, chain.seed.solidOwner!, [chain.seed, ...chain.members], params, bucketForms,
      selectForms, unresolved, stmtBindable,
    );
  }
  if (bucketForms.length > 0) {
    return { ok: true, candidates: bucketForms };
  }

  // The chain crosses what a bucket can express: the scene-wide universe.
  const scope = resolvePartScope(scene, [chain.seed]);
  if (scope.ok === false) {
    return scope;
  }
  const globalForms = (scopeByOwner: boolean): SelectorPart[] => selectForms(globalContext(
    scene, index, kind, params, scope.part, sources.faces,
    fromSources(index, [chain.seed, ...chain.members], scopeByOwner, stmtBindable), sources.edges,
  ));

  // Owner scopes only as a last resort, exactly as for free picks (see
  // `synthesizeSelectors`).
  let candidates = globalForms(false);
  if (candidates.length === 0) {
    candidates = globalForms(true);
  }
  if (candidates.length === 0) {
    return { ok: false, reason: unresolved, pick: chain.seed.ref };
  }
  return { ok: true, candidates };
}

/**
 * The part() scope a select()-based edit will execute in: the container all
 * picked solids live in (null = unparted, which sees the whole scene). One
 * statement executes in one scope, so picks spanning different parts are
 * refused rather than emitting a select() that cannot reach half of them.
 */
function resolvePartScope(
  scene: SelectionScene,
  pool: PickAttribution[],
): { ok: true; part: SceneObject | null } | { ok: false; reason: string; pick: PickRef } {
  const parts = new Set(pool.map(a => scene.findEnclosingPart(a.solidOwner!)));
  if (parts.size > 1) {
    return {
      ok: false,
      reason: 'the picked entities live in different part() scopes — one statement cannot select across parts; apply the feature per part',
      pick: pool[0].ref,
    };
  }
  return { ok: true, part: parts.values().next().value ?? null };
}

/** Honest failure message for picks even a scene-wide filter can't separate. */
function globalFailureReason(kind: 'edge' | 'face', pool: PickAttribution[]): string {
  const attr = pool[0];
  const producer = attr.producer ? attr.producer.bucket.feature : null;
  if (producer && producer.getCloneSource()) {
    return `this ${kind} belongs to a repeated ${producer.getType()}() instance and no geometric filter `
      + `distinguishes it from its twins — select it in code directly`;
  }
  if (producer) {
    return `the ${producer.getType()}() call site produces multiple features (loop or helper) and no `
      + `geometric filter distinguishes the picked ${kind}s — select them in code directly`;
  }
  if (attr.lineage && attr.lineage.classified) {
    const origin = attr.lineage.classified.bucket.feature.getType();
    const mods = [...new Set(attr.lineage.modifiedBy.map(m => m.getType()))].join(', ');
    return `these ${kind}s come from ${origin}() and were reshaped by ${mods}, so no ${origin}() accessor `
      + `names them any more, and no geometric filter distinguishes them — select them in code with a geometric filter`;
  }
  return `no geometric filter distinguishes the picked ${kind}s from the rest of the model — `
    + `select them in code instead`;
}

/**
 * A statement to anchor scope and insertion on when no producer is bound:
 * the first pick-related feature that recorded a source location.
 */
function findAnchor(attributions: PickAttribution[]): SceneObject | null {
  for (const attr of attributions) {
    const feature = attr.producer ? attr.producer.bucket.feature : null;
    const candidates = [
      feature,
      feature ? feature.getCloneSource() : null,
      attr.solidOwner,
      attr.solidOwner ? attr.solidOwner.getCloneSource() : null,
    ];
    for (const candidate of candidates) {
      if (candidate && candidate.getSourceLocation()) {
        return candidate;
      }
    }
  }
  return null;
}

/** Shared ranking for bucket alternatives and the incident edges of a vertex. */
export function selectorRank(part: SelectorPart, preferIndices = false): number {
  if (part.tier === 0) {
    return 0;
  }
  if (part.tier === 4) {
    return preferIndices ? 1 : 2;
  }
  if ((part.bakedConstants ?? 0) > 0) {
    return 4;
  }
  if (part.tier === 3) {
    return 3;
  }
  return preferIndices ? 2 : 1;
}
