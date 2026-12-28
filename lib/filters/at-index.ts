import { Matrix4 } from "../math/matrix4.js";
import { Shape } from "../common/shapes.js";
import { FilterBase } from "./filter-base.js";
import { MirrorIndex } from "./mirror-index.js";

/**
 * A filter that names one member of a bucket by its index — the faces or the
 * edges a feature classified, in the order it built them. `rule` says how
 * the index crosses a mirroring move ({@link MirrorIndex}): a mirror image's
 * members can come back in another order, so on a mirrored copy the index
 * follows the member, not the number.
 */
abstract class IndexFilterBase<T extends Shape> extends FilterBase<T> {
  constructor(
    protected readonly rule: MirrorIndex<T>,
    protected readonly index: number,
    protected readonly shapes: T[],
    private readonly originalShapes?: T[],
  ) {
    super();
  }

  compareTo(other: IndexFilterBase<T>): boolean {
    return this.index === other.index && this.shapes.length === other.shapes.length;
  }

  transform(matrix: Matrix4): FilterBase<T> {
    if (matrix.isMirroring() && this.originalShapes) {
      return this.at(this.rule.image(this.index, this.shapes, this.originalShapes, matrix));
    }
    return this.at(this.index);
  }

  /** The same filter over the same bucket, naming the member at `index`. */
  protected abstract at(index: number): FilterBase<T>;
}

/** Keeps the bucket member at the index. */
export class AtIndexFilter<T extends Shape> extends IndexFilterBase<T> {
  match(shape: T): boolean {
    return this.shapes[this.index] === shape;
  }

  protected at(index: number): AtIndexFilter<T> {
    return new AtIndexFilter<T>(this.rule, index, this.shapes);
  }
}

/** Keeps every bucket member but the one at the index. */
export class NotAtIndexFilter<T extends Shape> extends IndexFilterBase<T> {
  match(shape: T): boolean {
    return this.shapes[this.index] !== shape;
  }

  protected at(index: number): NotAtIndexFilter<T> {
    return new NotAtIndexFilter<T>(this.rule, index, this.shapes);
  }
}
