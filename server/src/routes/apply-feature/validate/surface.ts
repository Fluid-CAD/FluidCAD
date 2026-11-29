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
