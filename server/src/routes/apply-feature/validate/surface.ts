// A request that asks for a surface: its flag, and the engine's refusal of what a surface cannot be combined with.

import { BuildError } from '../../../../../lib/dist/common/build-error.js';
import type { SolidOnlyCall } from '../../../../../lib/dist/features/extrude-base.js';
import { SurfaceMode } from '../../../../../lib/dist/features/surface-mode.js';
import type { ValueExpr } from '../../../apply-feature-edit/index.ts';

/** The options every profile feature's request shares that write a chained call no surface carries. */
type SolidOptions = {
  op: 'add' | 'remove' | 'new';
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** How many solids the request scopes its boolean to. */
  scope?: number;
  /** How many regions of its profile the request picks. */
  regions?: number;
};

/**
 * The `surface` flag of a profile feature's request — extrude, and revolve,
 * sweep and loft as each gains it — and what it cannot be sent with. A
 * request that would write `.surface()` beside a call the engine refuses is
 * refused before a statement is written, in the engine's own words: its
 * refusals are run here (`SurfaceMode`), never copied.
 */
export class SurfaceRequests {
  /** Reads `raw` as the flag: absent is a solid. */
  static flag(raw: unknown): { surface: boolean } | { error: string } {
    if (raw === undefined || raw === null) {
      return { surface: false };
    }
    return typeof raw === 'boolean' ? { surface: raw } : { error: 'surface must be a boolean' };
  }

  /**
   * The chained calls a request's shared options would write that no
   * surface carries: thin walls, an operation that fuses or cuts — a
   * surface is a body of its own, so only `new` passes — a scope, region
   * picks. A feature adds its own beside them (an extrude's taper).
   */
  static held(options: SolidOptions): SolidOnlyCall[] {
    const calls: SolidOnlyCall[] = [];
    if (options.thin) {
      calls.push('thin');
    }
    if ((options.regions ?? 0) > 0) {
      calls.push('region');
    }
    if (options.op !== 'new') {
      calls.push(options.op);
    }
    if ((options.scope ?? 0) > 0) {
      calls.push('scope');
    }
    return calls;
  }

  /**
   * How many solids a request scopes its boolean to and regions of its
   * profile it picks — the counts {@link held} weighs — read off the body as
   * sent: a field that is no list counts none, its shape left to the
   * field's own reader.
   */
  static picked(body: any): { scope: number; regions: number } {
    return { scope: countOf(body?.scope), regions: countOf(body?.regions) };
  }

  /**
   * Why a profile feature's result kind and the rest of its request do not
   * go together, in the engine's words, or null. A solid: curves as its
   * profile, which hold no face to fill (`noFace`, the engine's refusal of
   * such a source). A surface: the first call its shared options would
   * chain that no surface carries ({@link held}), with the feature's own
   * `extra` beside them (an extrude's taper), as {@link refusal} says it.
   * What a feature refuses of a surface before these (an extrude's cut and
   * target face) is its own to say first.
   */
  static kindRefusal(
    feature: string,
    request: SolidOptions & {
      surface: boolean;
      curvesProfile: boolean;
      extra?: readonly SolidOnlyCall[];
      alsoRefused?: readonly SolidOnlyCall[];
    },
    noFace: () => BuildError,
  ): string | null {
    if (!request.surface) {
      return request.curvesProfile ? noFace().diagnostic : null;
    }
    return SurfaceRequests.refusal(feature, [...SurfaceRequests.held(request), ...(request.extra ?? [])], request.alsoRefused);
  }

  /**
   * The engine's refusal of `.surface()` beside the calls `held`, or null
   * when it refuses none: the first it would name, whatever their order.
   * `feature` is the statement's callee, which the refusal leads with;
   * `alsoRefused` names the calls this feature takes for a solid only,
   * beyond those no surface takes (a sweep's `.endOffset()`).
   */
  static refusal(feature: string, held: readonly SolidOnlyCall[], alsoRefused: readonly SolidOnlyCall[] = []): string | null {
    return SurfaceRequests.said(() => SurfaceMode.refuseSolidCalls(new Set(held), feature, alsoRefused));
  }

  /**
   * What the engine's own check `refuse` says, as a request's refusal reads
   * it — the diagnostic, as its preview answers it — or null when it lets
   * the request through.
   */
  static said(refuse: () => void): string | null {
    try {
      refuse();
      return null;
    } catch (error) {
      if (error instanceof BuildError) {
        return error.diagnostic;
      }
      throw error;
    }
  }
}

/** How many entries a request's list field holds; none when it is no list. */
function countOf(raw: unknown): number {
  return Array.isArray(raw) ? raw.length : 0;
}
