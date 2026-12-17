import { SceneObject } from "../common/scene-object.js";
import { Shape } from "../common/shape.js";
import { Explorer } from "../oc/explorer.js";
import { SelectionIndex, BucketHit, SubShapeKind } from "./selection-index.js";
import { PickRef, SelectionScene } from "./types.js";

export type LineageInfo = {
  /** Classified ancestor's bucket, when one was found walking history back. */
  classified: BucketHit | null;
  /**
   * Set instead of `classified` when the walk ended on an ancestor claimed by
   * a creator (added-sub-shape) record rather than a bucket — e.g. a fillet
   * arc face that a later fillet trimmed. A classified ancestor anywhere in
   * the walk wins over a creator hit: a bucket says what the ancestor was (an
   * end face, a side edge), a creator record only who made it.
   */
  creator: SceneObject | null;
  /** Features that modified the sub-shape between classification and now. */
  modifiedBy: SceneObject[];
};

export type PickAttribution = {
  ref: PickRef;
  /** The concrete sub-shape wrapper on the rendered solid, if resolved. */
  picked: Shape | null;
  pickedKey: number | null;
  /** The SceneObject whose added shape owns the rendered solid. */
  solidOwner: SceneObject | null;
  /** The rendered solid the pick was resolved against. */
  solidShape: Shape | null;
  /** Classified origin — the winning bucket hit, if any. */
  producer: BucketHit | null;
  /** Set when no bucket contains the pick but lineage found an ancestor. */
  lineage: LineageInfo | null;
  /**
   * The feature whose added-sub-shape record claims the pick directly, when
   * neither a bucket nor lineage resolves it — e.g. an untouched fillet arc
   * face. Creation provenance only; never feeds selector synthesis.
   */
  creator: SceneObject | null;
  /**
   * The consumer reads only the plane the pick lies on (a sketch, a plane):
   * set where the pick's bucket was checked to name that one plane whole,
   * so a bucket that is named whole or not at all (`BucketDef.args`, a
   * fold's wall) may name it by a pick of part of it.
   */
  planeOnly?: boolean;
  error?: string;
};

const LINEAGE_MAX_DEPTH = 8;

/**
 * The part() scope a pick belongs to: the part enclosing the statement that
 * owns the picked solid, or null for unparted geometry. Everything synthesis
 * emits for the pick — a bucket accessor on a bound variable, a stand-in on
 * the same plane, a scene-wide `select()` — executes inside that scope, so
 * only features declared in it can NAME the pick: another part's variable is
 * out of scope there, and the emitted statement inserts at its producers, so
 * a foreign producer would land it in the wrong part() body. Provenance
 * (which feature created a sub-shape) is a different question and stays
 * unscoped.
 */
export function pickPartScope(scene: SelectionScene, solidOwner: SceneObject | null): SceneObject | null {
  return solidOwner ? scene.findEnclosingPart(solidOwner) : null;
}

/** True when `feature` is declared in `scope` — see {@link pickPartScope}. */
export function inPartScope(scene: SelectionScene, feature: SceneObject, scope: SceneObject | null): boolean {
  return scene.findEnclosingPart(feature) === scope;
}

/** Bucket memberships that can name a pick here, preferring its actual creator. */
function scopedHits(
  scene: SelectionScene,
  index: SelectionIndex,
  key: number,
  kind: SubShapeKind,
  scope: SceneObject | null,
): BucketHit[] {
  const hits = index.findHits(key, kind).filter(hit => inPartScope(scene, hit.bucket.feature, scope));
  const creator = index.creatorOf(key);
  // A later fusion can merge a face with existing stock and incidentally
  // acquire its boundary edges. That membership can disappear when a
  // dimension changes. Prefer the creator's matching classified bucket;
  // provenance alone never invents an accessor or crosses a part boundary.
  // Keep the index's ordering when the creator has no eligible bucket. The
  // sort is stable, so the creator's own buckets keep the index's order too:
  // a custom feature's declared buckets before its standard ones.
  return hits.sort((a, b) =>
    Number(b.bucket.feature === creator) - Number(a.bucket.feature === creator));
}

/**
 * Resolve a pick to the concrete sub-shape it refers to, using the same
 * exploration order the mesh was baked with (`Explorer.find*Wrapped`), then
 * reverse-look it up in the classified buckets of the pick's own part()
 * scope. Pure read over a built scene.
 */
export function attributePick(scene: SelectionScene, index: SelectionIndex, ref: PickRef): PickAttribution {
  const none: PickAttribution = {
    ref, picked: null, pickedKey: null, solidOwner: null, solidShape: null, producer: null, lineage: null, creator: null,
  };

  const resolved = resolvePickShape(scene, ref);
  if (!resolved) {
    return { ...none, error: 'pick does not resolve to a sub-shape in the current scene' };
  }

  if (ref.sub.type === 'vertex') {
    return { ...none, picked: resolved.sub, solidOwner: resolved.owner, solidShape: resolved.shape };
  }

  const scope = pickPartScope(scene, resolved.owner);
  const pickedKey = index.keyOf(resolved.sub);
  const hits = scopedHits(scene, index, pickedKey, ref.sub.type, scope);
  const producer = hits.length > 0 ? hits[0] : null;
  const lineage = producer ? null : findLineage(scene, index, pickedKey, ref.sub.type, scope);
  // Direct creator claims rank below lineage: a sub-shape that descends from
  // an earlier one names its origin through the modification walk, and the
  // creator record answers for what a feature made outright.
  const creator = producer || lineage ? null : index.creatorOf(pickedKey);

  return {
    ref,
    picked: resolved.sub,
    pickedKey,
    solidOwner: resolved.owner,
    solidShape: resolved.shape,
    producer,
    lineage,
    creator,
  };
}

export function resolvePickShape(
  scene: SelectionScene,
  ref: PickRef,
): { owner: SceneObject; shape: Shape; sub: Shape } | null {
  for (const obj of scene.getAllSceneObjects()) {
    for (const shape of obj.getAddedShapes()) {
      if (shape.id !== ref.shapeId) {
        continue;
      }
      const subs = ref.sub.type === 'face'
        ? Explorer.findFacesWrapped(shape)
        : ref.sub.type === 'edge' ? Explorer.findEdgesWrapped(shape) : Explorer.findVerticesWrapped(shape);
      const picked = Number.isInteger(ref.sub.index) ? subs[ref.sub.index] : undefined;
      for (const sub of subs) {
        if (sub !== picked) {
          sub.dispose();
        }
      }
      if (!picked) {
        return null;
      }
      return { owner: obj, shape, sub: picked };
    }
  }
  return null;
}

/**
 * Walk the `modifiedEdges`/`modifiedFaces` records backwards (results →
 * sources) looking for a classified ancestor of the picked sub-shape in the
 * pick's own part() `scope`. Phase-1 consumers use this only to explain
 * *why* a pick is unattributable; an ancestor's accessor would resolve to
 * the pre-modification shape, which no longer exists on the final solid.
 */
function findLineage(
  scene: SelectionScene,
  index: SelectionIndex,
  pickedKey: number,
  kind: SubShapeKind,
  scope: SceneObject | null,
): LineageInfo | null {
  type ModRecord = { resultKeys: Set<number>; sources: Shape[]; modifiedBy: SceneObject };
  const records: ModRecord[] = [];
  for (const obj of scene.getAllSceneObjects()) {
    const recs = kind === 'edge' ? obj.getModifiedEdges() : obj.getModifiedFaces();
    for (const rec of recs) {
      records.push({
        resultKeys: new Set(rec.results.map((r: Shape) => index.keyOf(r))),
        sources: rec.sources,
        modifiedBy: rec.modifiedBy,
      });
    }
  }
  if (records.length === 0) {
    return null;
  }

  const visited = new Set<number>([pickedKey]);
  let frontier: { key: number; chain: SceneObject[] }[] = [{ key: pickedKey, chain: [] }];
  // A classified ancestor anywhere in the walk beats a creator claim at any
  // depth (the bucket says what the ancestor was, the creator record only who
  // made it), so a creator hit is only remembered while the walk keeps going.
  let creatorCandidate: { creator: SceneObject; modifiedBy: SceneObject[] } | null = null;

  for (let depth = 0; depth < LINEAGE_MAX_DEPTH && frontier.length > 0; depth++) {
    const next: typeof frontier = [];
    for (const { key, chain } of frontier) {
      for (const rec of records) {
        if (!rec.resultKeys.has(key)) {
          continue;
        }
        const newChain = [rec.modifiedBy, ...chain];
        for (const source of rec.sources) {
          const sourceKey = index.keyOf(source);
          if (visited.has(sourceKey)) {
            continue;
          }
          visited.add(sourceKey);
          const hits = scopedHits(scene, index, sourceKey, kind, scope);
          if (hits.length > 0) {
            return { classified: hits[0], creator: null, modifiedBy: newChain };
          }
          if (!creatorCandidate) {
            const creator = index.creatorOf(sourceKey);
            if (creator) {
              creatorCandidate = { creator, modifiedBy: newChain };
            }
          }
          next.push({ key: sourceKey, chain: newChain });
        }
      }
    }
    frontier = next;
  }

  if (creatorCandidate) {
    return { classified: null, creator: creatorCandidate.creator, modifiedBy: creatorCandidate.modifiedBy };
  }
  return null;
}
