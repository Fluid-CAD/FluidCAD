import { getOC } from "../oc/init.js";

/**
 * Where an extrude runs along the normal of its profile's plane, measured
 * from that plane. The one place that turns the statement's distances and
 * options into sweeps: the solid build, the surface build and the preview
 * all read it, so they agree on where the result starts and ends.
 *
 * An extrude is one sweep from the plane, or two, one each way
 * (`.symmetric()`, `extrude(d1, d2)`). Each sweep is a **leg**: its signed
 * distance along the normal, as asked for. `.endOffset()` then pulls the
 * end of every leg back toward the plane, which gives the leg's **reach**.
 */
export class ExtrudeExtent {

  private constructor(
    /** The signed distance of each sweep from the plane, before the end offset: one, or one each way. */
    readonly legs: readonly number[],
    /** What `.endOffset()` pulls each sweep's end back by; undefined when it was not given. */
    readonly endOffset: number | undefined,
  ) {}

  /** `extrude(d)`: one sweep of `distance` along the normal (against it when negative). */
  static oneWay(distance: number, endOffset?: number): ExtrudeExtent {
    return new ExtrudeExtent([distance], endOffset);
  }

  /** `extrude(d1, d2)`: `along` the normal, and `against` it. */
  static twoWay(along: number, against: number, endOffset?: number): ExtrudeExtent {
    return new ExtrudeExtent([along, -against], endOffset);
  }

  /** `.symmetric()`: `distance` shared equally between the two sides of the plane. */
  static symmetric(distance: number, endOffset?: number): ExtrudeExtent {
    return ExtrudeExtent.twoWay(distance / 2, distance / 2, endOffset);
  }

  /** The extent mirrored in the plane: a cut's tool runs into the material, against the normal. */
  reversed(): ExtrudeExtent {
    return new ExtrudeExtent(this.legs.map(leg => -leg), this.endOffset);
  }

  /** Where a sweep of `distance` ends once `endOffset` has pulled its end back toward the plane. */
  static reach(distance: number, endOffset?: number | null): number {
    return endOffset ? distance - Math.sign(distance) * endOffset : distance;
  }

  /**
   * {@link reach}, refused when it leaves nothing to sweep. A sweep shorter
   * than the kernel's coincidence tolerance still "builds": a body with no
   * extent, on which a later boolean never returns (#103). Failing here
   * makes it a recoverable build error.
   */
  static sweepReach(distance: number, endOffset?: number | null): number {
    const reach = ExtrudeExtent.reach(distance, endOffset);
    // unit: OCCT floor
    if (!(Math.abs(reach) > getOC().Precision.Confusion())) {
      throw new Error(endOffset
        ? "Cannot extrude by a zero distance: the end offset leaves nothing to extrude"
        : "Cannot extrude by a zero distance");
    }
    return reach;
  }

  /**
   * Where the result's start and end stand along the normal, as the
   * accessors name them (`startFaces()`, `endEdges()`): one sweep starts on
   * the plane and ends at its reach; of two, the first's end is the start
   * and the second's the end. A sweep of no length is refused, as
   * {@link sweepReach} refuses it.
   */
  ends(): { start: number; end: number } {
    const reaches = this.legs.map(leg => ExtrudeExtent.sweepReach(leg, this.endOffset));
    return reaches.length === 1 ? { start: 0, end: reaches[0] } : { start: reaches[0], end: reaches[1] };
  }

  /**
   * The stretch of the normal the result covers, for a preview that draws
   * it as one body: one sweep from the plane to its reach, two from the
   * lower reach to the higher. Null when there is nothing to show: a leg of
   * no distance, or an end offset that takes the whole stretch.
   */
  span(): { from: number; to: number } | null {
    if (this.legs.some(leg => leg === 0)) {
      return null;
    }
    const reaches = this.legs.map(leg => ExtrudeExtent.reach(leg, this.endOffset));
    const span = reaches.length === 1
      ? { from: 0, to: reaches[0] }
      : { from: Math.min(...reaches), to: Math.max(...reaches) };
    return span.from === span.to ? null : span;
  }
}
