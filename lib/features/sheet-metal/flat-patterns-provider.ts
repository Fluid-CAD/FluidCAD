import { defineProvider, ProviderArgsError } from "../../sdk/provider.js";
import { Providers } from "../../sdk/provider-registry.js";
import type { LengthUnit } from "../../units/units.js";
import { FlatFaceRequestError, FlatFaceRequests, type FlatFaceRequest } from "./flat-face-request.js";
import type { FlatScene } from "./flat-pattern-service.js";
import { FlatPatternViews, type FlatPatternView } from "./flat-pattern-view.js";

/**
 * What the `flat-patterns` provider computes with: the faces to lay on the
 * bench, at most one a part, as `GET /api/flat-pattern` takes them in its
 * `fixed` parameter (empty for each part's first wall), and `slabs` when
 * the plain slabs are asked for too — flat plates of one thickness that no
 * sheet metal tool built. `slabs` is only ever `true`: a request that
 * leaves it out or sends `false` reads as the one that never named it, so
 * they share one answer.
 */
export type FlatPatternsArgs = { fixed: FlatFaceRequest[]; slabs?: true };

/** Reading and answering a `flat-patterns` query. */
export class FlatPatternsQuery {

  /** The arguments the provider takes, as the messages name them. */
  private static readonly FIELDS = ['fixed', 'slabs'];

  /**
   * The arguments a query sent (parsed JSON), read: `{ fixed, slabs }`,
   * where `fixed` is the list `GET /api/flat-pattern` takes and `slabs`
   * (true or false) asks for the plain slabs too. No arguments, `{}` and
   * `{ fixed: [], slabs: false }` all put no face on the bench and ask for
   * no slab, so they share one answer. Anything else is a
   * `ProviderArgsError`; a `fixed` that does not read is refused in the
   * words the flat pattern route uses for it.
   */
  static readArgs(raw: unknown): FlatPatternsArgs {
    if (raw === undefined || raw === null) {
      return { fixed: [] };
    }
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ProviderArgsError('flat-patterns takes an object, { fixed, slabs }: fixed lists the faces to lay on the bench, slabs: true unfolds plain flat plates too. Send none for each sheet metal part on its first wall.');
    }
    const extra = Object.keys(raw).filter(key => !FlatPatternsQuery.FIELDS.includes(key));
    if (extra.length > 0) {
      throw new ProviderArgsError(`${extra.join(', ')} ${extra.length === 1 ? 'is not an argument' : 'are not arguments'} of flat-patterns: it takes fixed, the faces to lay on the bench, and slabs, true to unfold plain flat plates too.`);
    }
    const { fixed, slabs } = raw as { fixed?: unknown; slabs?: unknown };
    if (slabs !== undefined && typeof slabs !== 'boolean') {
      throw new ProviderArgsError('slabs must be true or false: true unfolds the plain flat plates too, those no sheet metal tool built.');
    }
    const asked = slabs === true ? { slabs: true as const } : {};
    if (fixed === undefined) {
      return { fixed: [], ...asked };
    }
    const problem = FlatFaceRequests.check(fixed);
    if (problem) {
      throw new ProviderArgsError(`fixed: ${problem}`);
    }
    return { fixed: [...fixed as FlatFaceRequest[]], ...asked };
  }

  /**
   * Every sheet metal part's flat pattern (`FlatPatternViews.of`). A face
   * the scene cannot find (a part it does not hold, a face past the part's
   * faces) is arguments the query cannot use: a `ProviderArgsError` with
   * the same message, holding the `FlatFaceRequestError` as its `cause`.
   */
  static compute(scene: FlatScene, unit: LengthUnit, args: FlatPatternsArgs): FlatPatternView[] {
    try {
      return FlatPatternViews.of(scene, unit, args.fixed, { slabs: args.slabs === true });
    } catch (error) {
      if (error instanceof FlatFaceRequestError) {
        throw new ProviderArgsError(error.message, { cause: error });
      }
      throw error;
    }
  }

  /**
   * The request error a refusal stands for, when it is one this provider
   * made from a face the scene cannot find; null for anything else.
   */
  static requestErrorOf(error: unknown): FlatFaceRequestError | null {
    if (error instanceof ProviderArgsError && error.cause instanceof FlatFaceRequestError) {
      return error.cause;
    }
    return null;
  }
}

/**
 * `flat-patterns`: every sheet metal part of the scene unfolded, as the
 * flat pane draws it and the bend table lists it (`FlatPatternView`), with
 * the faces `fixed` names on the bench. Parts that are not sheet metal are
 * left out; one that cannot be unfolded carries its error. With `slabs`,
 * the plain slabs too — flat plates of one thickness that no sheet metal
 * tool built, each with its outline as its flat pattern, no bend and the
 * thickness found — and every other solid with why it is no slab as its
 * error (`not-a-slab`). On an assembly,
 * each part template once — a part as one `insert()` built it, so a
 * configuration is its own — in the part's own frame, with `quantity`, the
 * instances the assembly holds, and those instances. The answer is plain
 * data: the unfold itself is cached per solid below it
 * (`FlatPattern.cache`), so there is nothing to dispose.
 *
 * Registered when this module loads, which the scene manager's does, so it
 * is there before any query. Exported so an output that writes flat
 * patterns can name it as its source.
 */
export const flatPatternsProvider = defineProvider<FlatPatternsArgs, FlatPatternView[]>({
  id: 'flat-patterns',
  args: raw => FlatPatternsQuery.readArgs(raw),
  compute: ({ scene, unit }, args) => FlatPatternsQuery.compute(scene, unit, args),
});

Providers.register(flatPatternsProvider);
