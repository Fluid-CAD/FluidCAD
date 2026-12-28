/** Anything that can say whether another of its kind matches it: a scene object, a lazy vertex. */
type Comparable<T> = { compareTo(other: T): boolean };

/**
 * Whether two lists hold matching items in the same order, as `same` judges
 * each pair. An absent list is an empty one, so a statement written without
 * targets matches another written without them.
 */
export function sameList<T>(
  a: readonly T[] | null | undefined,
  b: readonly T[] | null | undefined,
  same: (x: T, y: T) => boolean,
): boolean {
  const xs = a ?? [];
  const ys = b ?? [];
  return xs.length === ys.length && xs.every((x, i) => same(x, ys[i]));
}

/** {@link sameList} over items that compare themselves with `compareTo`: the operands of a feature's own `compareTo`. */
export function sameObjects<T extends Comparable<T>>(
  a: readonly T[] | null | undefined,
  b: readonly T[] | null | undefined,
): boolean {
  return sameList(a, b, (x, y) => x.compareTo(y));
}
