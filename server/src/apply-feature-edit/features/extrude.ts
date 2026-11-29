// extrude(): option types and statement rendering.

import { isScopeTargetProducer } from '../producers/predicates.ts';
import { renderOpChains, renderRegionChain } from '../render/chains.ts';
import { renderSelectorPartExpr } from '../render/selectors.ts';
import type { ApplyFeatureEditSpec } from '../spec.ts';
import { formatValue, type RegionName, type RegionPickSpec, type ValueExpr } from '../value-expr.ts';
import { ValueSlots, type BooleanSlot } from '../value-slots.ts';
import { OperandPicks, type OperandPick } from './operand-picks.ts';

/**
 * The face an up-to-face extrude ends on when it is not a picked one: the
 * nearest / farthest face the extrusion runs into, which the kernel resolves
 * itself at build time.
 */
export type ExtrudeFaceTarget = 'first-face' | 'last-face';

/**
 * Which face an up-to-face extrude ends on: `selector` a picked one, rendered
 * from the statement's single selector part; the others render as their own
 * literal.
 */
export type ExtrudeTargetKind = 'selector' | ExtrudeFaceTarget;

/** The literal first argument a first/last-face target renders as. */
export function renderFaceTargetExpr(target: ExtrudeFaceTarget): string {
  return `'${target}'`;
}

/** The profile slot as a refusal names it. */
export const EXTRUDE_PROFILE_SLOT = 'the profile';

/**
 * How an extrude statement is rendered and placed. A sketch profile is the
 * first producer, the profile *sketch* call: `implicit` consumes the scope's
 * last sketch (`extrude(25)`); `bound` binds the sketch to a variable
 * (`const s = …; extrude(25, s)`). A `face` profile is a picked face instead
 * — the selector part at `profilePart`, rendered as the trailing argument
 * (`extrude(25, e.endFaces())`), which the kernel sweeps as it stands. A
 * `curves` profile is what a surface is swept from when it is no sketch: a
 * curve picked whole or edges of a body, as a curve operand's one pick
 * (`profilePick`) — `extrude(25, c).surface()`, `extrude(25,
 * e.endEdges()).surface()`. Every form inserts at end of scope.
 */
export type ExtrudeEditOptions = {
  /** The operation; a surface is always a body of its own, so `surface` writes none. */
  op: 'add' | 'remove' | 'new';
  /**
   * `.surface()`: the profile's curves are extruded without being filled.
   * Written last, in place of the chains a surface cannot carry: with it no
   * `.thin()`, `.draft()`, `.drill()`, `.region()`, `.new()` or `.scope()`
   * is written and the callee is `extrude`, whatever the other options hold.
   * It excludes `toFace` and a `face` profile.
   */
  surface?: boolean;
  /** Extrusion distance; null renders a through-all `cut()` (remove only). */
  distance: ValueExpr | null;
  /**
   * Opposite-direction distance; non-null renders the two-distance form
   * `extrude(d1, d2)`. Excludes `symmetric` and a through-all `distance`.
   */
  distance2: ValueExpr | null;
  /** `.symmetric()` — the distance is split equally across the sketch plane. */
  symmetric: boolean;
  /** `.draft(angle)` taper in degrees, or null for a straight extrude. */
  draft: ValueExpr | null;
  /**
   * `.endOffset(value)` — pulls the swept end back by that much (negative
   * pushes it past), including the face an up-to-face extrude stops on. Null
   * renders no chain.
   */
  endOffset: ValueExpr | null;
  /** False renders `.drill(false)` — inner closed regions extrude as solid; an expression renders `.drill(<expr>)`. */
  drill: BooleanSlot;
  /** `.thin(a)` / `.thin(a, b)` offsets, or null for a plain extrude. */
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  profile: 'implicit' | 'bound' | 'face' | 'curves';
  /**
   * The selector part a `face` profile renders from. A face is swept as it
   * stands, so it excludes `thin`, `regions` and a through-all `distance`.
   */
  profilePart?: number;
  /**
   * The one pick a `curves` profile renders from: a sketch or a curve bound
   * by its statement, or the selector part of the picked edges. Curves
   * enclose nothing a solid could be filled from, so it goes with `surface`
   * alone.
   */
  profilePick?: OperandPick;
  /**
   * Up-to-face mode: the target renders as the call's first argument — a
   * selector part (a picked face) for `selector`, the literal for
   * `first-face` / `last-face` — as `extrude(<target>[, s])` /
   * `cut(<target>[, s])`, in place of the distance(s). Excludes
   * `distance`/`distance2`/`symmetric`.
   */
  toFace?: ExtrudeTargetKind;
  /** The selector part a `selector` target renders from; absent reads as the first. */
  toFacePart?: number;
  /**
   * Producer indices of the `.scope(…)` targets, in pick order — the
   * solid-bearing statements the boolean fuses with or cuts from (rib's
   * contract). Absent or empty writes no chain (whole-scene fusion).
   */
  scope?: number[];
  /**
   * The `.region(…)` chain — the names of the profile regions the operation
   * builds. Absent or empty writes no chain (every region). The transform
   * derives them from `regionPicks`; a caller that already knows the names
   * (a rendered preview) passes them directly.
   */
  regions?: RegionName[];
  /**
   * The dialog's region picks. The transform declares each picked boundary
   * in the profile sketch (`region('r1', …)`, reusing a declaration that
   * already lists it) and writes the names into `regions`.
   */
  regionPicks?: RegionPickSpec[];
  /** The profile sketch statement the picks belong to — where their declarations are written. */
  regionSketch?: { line: number; column: number };
};

/**
 * Render an extrude statement from its options: `extrude(25)` / `cut()`
 * (through-all) / `extrude(10, 20)` (two distances) / `extrude(25, s)` for a
 * bound profile (`profileExpr` its variable) or a face one (`profileExpr` the
 * face's selector) / `extrude(<faceExpr>)` for an up-to-face extrude — a
 * picked face's selector or a `'first-face'` / `'last-face'` literal — plus
 * `.symmetric()` / `.draft(…)` / `.endOffset(…)` / `.drill(false)` /
 * `.thin(…)` / `.new()` chains. A surface — `extrude(25).surface()`,
 * `extrude(10, 5, c).symmetric().endOffset(1).surface()` — keeps the
 * distances, the profile, `.symmetric()` and `.endOffset(…)`, and ends with
 * `.surface()` in place of every other chain. Shared with the route's
 * preview so the previewed text is exactly what the transform writes.
 */
export function renderExtrudeStatement(
  ext: ExtrudeEditOptions,
  profileExpr: string | null,
  faceExpr: string | null = null,
  scopeExprs: string[] = [],
): string {
  const callee = extrudeCallee(ext);
  const callArgs: string[] = [];
  if (faceExpr !== null) {
    callArgs.push(faceExpr);
  } else if (ext.distance !== null) {
    callArgs.push(formatValue(ext.distance));
    if (ext.distance2 !== null) {
      callArgs.push(formatValue(ext.distance2));
    }
  }
  if (ext.profile === 'bound' || ext.profile === 'face' || ext.profile === 'curves') {
    callArgs.push(profileExpr ?? 's');
  }
  // What shapes a solid — its regions, its taper, its drilled holes — is
  // left out of a surface's statement, as the chains that close it are.
  const solid = ext.surface !== true;
  let statement = `${callee}(${callArgs.join(', ')})` + renderRegionChain(ext.regions, !solid);
  if (ext.symmetric) {
    statement += '.symmetric()';
  }
  if (solid && ext.draft !== null) {
    statement += `.draft(${formatValue(ext.draft)})`;
  }
  if (ext.endOffset !== null) {
    statement += `.endOffset(${formatValue(ext.endOffset)})`;
  }
  if (solid && ext.drill !== true) {
    // True is the API default, so only the opt-out — or an expression — is written.
    statement += `.drill(${ValueSlots.source(ext.drill, String)})`;
  }
  // The removal is the callee's to say (`cut`), never a chained `.remove()`.
  return statement + renderOpChains(ext, scopeExprs, 'callee');
}

/**
 * The function an extrude statement calls: an extrude that removes material
 * is a `cut(…)`; a surface is always an `extrude(…)` — a cut takes material
 * away and leaves none.
 */
export function extrudeCallee(ext: Pick<ExtrudeEditOptions, 'op' | 'surface'>): 'extrude' | 'cut' {
  return ext.op === 'remove' && ext.surface !== true ? 'cut' : 'extrude';
}

/**
 * Render a create spec's extrude statement, its arguments read off the spec:
 * the up-to-face target a selector part or its literal, the profile the
 * bound sketch (`producers[0]`, the extrude contract), a face's selector
 * part, or the pick of a `curves` profile, each producer under `varFor`'s
 * variable. Shared by the transform, which passes its bindings' names, and
 * the route's preview, which passes its namer's.
 */
export function renderCreatedExtrude(
  ext: ExtrudeEditOptions,
  parts: ApplyFeatureEditSpec['parts'],
  varFor: (producer: number) => string | null,
  scopeExprs: string[],
): string {
  const partExpr = (index: number): string => {
    const part = parts[index];
    return renderSelectorPartExpr(part, part.producer === null ? null : varFor(part.producer), varFor);
  };
  let faceExpr: string | null = null;
  if (ext.toFace === 'selector') {
    faceExpr = partExpr(ext.toFacePart ?? 0);
  } else if (ext.toFace !== undefined) {
    faceExpr = renderFaceTargetExpr(ext.toFace);
  }
  return renderExtrudeStatement(ext, profileExpr(), faceExpr, scopeExprs);

  function profileExpr(): string | null {
    if (ext.profile === 'face') {
      return partExpr(ext.profilePart!);
    }
    if (ext.profile === 'curves') {
      return OperandPicks.render([ext.profilePick!], parts, varFor)[0];
    }
    // A sketch profile is producers[0].
    return varFor(0);
  }
}

/**
 * Why a create spec's extrude cannot be written, or null. The profile
 * sketch (implicit consumption or a bound variable) is always producers[0].
 * A picked-face target carries exactly one selector part — the face, whose
 * own producers follow the profile in the list; a distance or
 * first/last-face extrude carries none beyond its scope targets, which are
 * bound feature producers trailing the list. A face profile has no sketch
 * producer: it is one more selector part (`profilePart`), its producers
 * riding the list like the target's. A curves profile has none either: its
 * pick is a bound curve producer, or one more selector part naming edges.
 *
 * What a surface cannot be written with is refused here by its shape
 * ({@link surfaceShapeError}); the chains its statement leaves out are the
 * renderer's to leave out.
 */
export function extrudeCreateError(spec: ApplyFeatureEditSpec): string | null {
  const malformed = 'malformed extrude edit spec';
  const ext = spec.extrude;
  const scope = ext?.scope ?? [];
  const partAt = (index: number | undefined): boolean =>
    Number.isInteger(index) && index! >= 0 && index! < spec.parts.length;
  const selectorTarget = ext?.toFace === 'selector';
  const faceProfile = ext?.profile === 'face';
  const curvesProfile = ext?.profile === 'curves';
  const toFacePart = ext?.toFacePart ?? 0;
  let curvesPart: number | null = null;
  if (curvesProfile) {
    const pick = curvesProfilePick(ext?.profilePick, spec);
    if ('error' in pick) {
      return `${malformed}: ${pick.error}`;
    }
    curvesPart = pick.kind === 'selector' ? pick.part : null;
  }
  const valid = ext !== undefined && spec.producers.length >= 1
    && ValueSlots.validBoolean(ext.drill)
    && (ext.surface === undefined || typeof ext.surface === 'boolean')
    && scope.every(p => isScopeTargetProducer(spec, p))
    && spec.parts.length === (selectorTarget ? 1 : 0) + (faceProfile ? 1 : 0) + (curvesPart !== null ? 1 : 0)
    && (!selectorTarget || partAt(toFacePart))
    && (!faceProfile || (partAt(ext.profilePart) && !(selectorTarget && ext.profilePart === toFacePart)))
    && (curvesPart === null || !(selectorTarget && curvesPart === toFacePart))
    && (selectorTarget || faceProfile || curvesProfile || spec.producers.length === 1 + scope.length);
  if (!valid) {
    return malformed;
  }
  const shape = surfaceShapeError({
    surface: ext.surface === true, toFace: ext.toFace !== undefined, faceProfile, curvesProfile, scoped: scope.length > 0,
  });
  if (shape) {
    return `${malformed}: ${shape}`;
  }
  if (faceProfile) {
    return faceProfileRefusal({
      distance: ext.distance, thin: ext.thin, toFace: ext.toFace,
      regionCount: (ext.regions?.length ?? 0) + (ext.regionPicks?.length ?? 0),
    });
  }
  return null;
}

/**
 * What a spec gets wrong about a surface by its shape, as the detail of a
 * malformed spec, or null: a surface runs a distance, from curves, and is
 * fused with nothing; curves are the profile of a surface alone. The routes
 * refuse each of these first, in the engine's words; this is the transform's
 * own guard.
 */
export function surfaceShapeError(shape: {
  surface: boolean;
  toFace: boolean;
  faceProfile: boolean;
  curvesProfile: boolean;
  scoped: boolean;
}): string | null {
  if (!shape.surface) {
    return shape.curvesProfile ? 'curves are the profile of a surface only' : null;
  }
  if (shape.toFace) {
    return 'a surface is extruded a distance, not up to a face';
  }
  if (shape.faceProfile) {
    return 'a surface is extruded from curves, not from a face';
  }
  return shape.scoped ? 'a surface is a body of its own and takes no scope' : null;
}

/**
 * The pick of a `curves` profile, checked as a curve operand's: a bound
 * sketch or curve producer, or a selector part that names edges.
 */
export function curvesProfilePick(
  pick: unknown,
  spec: Pick<ApplyFeatureEditSpec, 'producers' | 'parts'>,
): OperandPick | { error: string } {
  const valid = OperandPicks.validate('curve', [pick], EXTRUDE_PROFILE_SLOT, spec);
  return 'error' in valid ? valid : valid[0];
}

/**
 * What a face profile cannot carry, as the kernel refuses it: the face is
 * swept as it stands, so there is nothing to offset into a thin wall, no
 * region to pick out of it, and — with one argument reading as the
 * up-to-face target — no through-all form. Null when the options fit.
 */
export function faceProfileRefusal(ext: {
  distance: ValueExpr | null;
  thin: unknown;
  toFace?: unknown;
  regionCount: number;
}): string | null {
  if (ext.thin) {
    return 'a face profile cannot be extruded thin';
  }
  if (ext.regionCount > 0) {
    return 'a face profile has no regions to pick';
  }
  if (ext.distance === null && (ext.toFace === undefined || ext.toFace === null)) {
    return 'a face profile cannot cut through all — give it a depth';
  }
  return null;
}
