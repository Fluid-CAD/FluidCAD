import type { BuildError } from "../common/build-error.js";
import type { SolidOnlyCall } from "./extrude-base.js";

/**
 * The one guard by which a feature on `ExtrudeBase` turns down the chained
 * calls it has no use for: a surface the calls that shape or place a solid,
 * a thickened surface those that shape a profile's solid. The calls are
 * read as the statement wrote them (`ExtrudeBase.solidCalls()`), so the
 * order of the chain does not matter, and each refusal names its call.
 */
export class WrittenCalls {

  /** The calls that shape a solid's walls or what it is filled from: `.thin()`, `.draft()`, `.drill()`, `.region()`. */
  static readonly SHAPING: readonly SolidOnlyCall[] = ['thin', 'draft', 'drill', 'region'];

  /**
   * Refuses the first of `refused` that `written` holds, in the order of
   * `refused`, with the error `refusal` words for that call.
   */
  static refuse(
    written: ReadonlySet<SolidOnlyCall>,
    refused: readonly SolidOnlyCall[],
    refusal: (call: SolidOnlyCall) => BuildError,
  ): void {
    const call = refused.find(candidate => written.has(candidate));
    if (call) {
      throw refusal(call);
    }
  }
}
