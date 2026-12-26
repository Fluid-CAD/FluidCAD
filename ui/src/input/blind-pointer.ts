/**
 * Whether a pointer lands blind: it presses without having shown where.
 *
 * A mouse and a pen that hovers show a preview under themselves before they
 * press, so their press can be the commit: a click places the dimension that
 * was riding the cursor, cuts the stretch that was lit. A finger has no
 * events before contact, and neither has a pen that was never seen above the
 * glass (`pointer-hover.ts`): the first they show of a place is the press
 * itself. For them the press is the preview and the lift is the commit —
 * press, slide to refine, lift.
 *
 * Asked of the event in hand, at the press: the kind is the event's own, and
 * a pen's hover is what has been seen of it so far.
 */

import { pointerCanHover } from './pointer-hover';
import { pointerKindOf, type PointerKind } from './pointer-kind';

export function landsBlind(e: object | null | undefined): boolean {
  return kindLandsBlind(pointerKindOf(e));
}

/**
 * The same for a pointer of `kind`, where the event is no longer in hand (a
 * press remembered by its kind) — the one statement of the rule: the 3D
 * view's press highlight, the sketch's pick at the press and the drawing
 * tools' strokes all ask it here.
 */
export function kindLandsBlind(kind: PointerKind): boolean {
  // `pointerCanHover` answers for the pointer in use, which the kind tracker
  // has already made the pointer of the event being handled: for a pen it
  // says whether one has been seen hovering.
  return kind === 'touch' || (kind === 'pen' && !pointerCanHover());
}
