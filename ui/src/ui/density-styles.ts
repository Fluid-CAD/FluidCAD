/**
 * What a control that is smaller than a fingertip adds under the comfortable
 * density (`comfortable:`, see styles.css and ui/density.ts): the same glyph
 * in a box a finger can hit. Each string is inert under the compact density,
 * where the control is exactly what its own classes say.
 *
 * The box is the control's own, grown by real size and handed back to the
 * layout by a negative margin of the same amount, so nothing around the
 * control moves. Not an unseen fringe drawn by a pseudo-element: Chromium
 * aims a tap at the nearest clickable box, and inside a clickable row a tap
 * on such a fringe went to the row underneath (the tab close button in
 * `editor/tabs.ts` is where that was found).
 *
 * Named by the size the control has on screen, which is what decides the
 * margin: 44 px less that size, halved. The margin is on all four sides, so
 * it replaces any margin utility the control has of its own: one that is
 * pushed along its row by `ml-auto` cannot wear these (the History rows'
 * buttons have a string of their own in rail-styles.ts for that reason).
 */

/** A 16 px control (a parameter's pencil, a pick's clear button): 44 px to hit. */
export const HIT_AREA_FROM_16 = 'comfortable:size-11 comfortable:-m-3.5';

/** A 20 px control (a header's icon button, a dismiss cross, a tile's pin). */
export const HIT_AREA_FROM_20 = 'comfortable:size-11 comfortable:-m-3';

/** A 24 px control. */
export const HIT_AREA_FROM_24 = 'comfortable:size-11 comfortable:-m-2.5';

/**
 * A button in a panel section's header (the History's menu, the Parameters'
 * add and reset): a `btn-xs`, which the size tokens of this density make
 * 33 px. 44 px here, and the margins above and below hand the height back:
 * the header is then the 44 px every other header is, not the 51 a 33 px
 * button made of it. Nothing is handed back sideways by this string: these
 * buttons are pushed to the header's end by an `ml-auto`, their own or
 * their group's, which a margin here would replace.
 */
export const HEADER_BTN_COMFORTABLE = 'comfortable:size-11 comfortable:-my-2.5';

/**
 * For the last of a header's buttons, or for the group they stand in: it
 * reaches 10 px into the header's own padding, so the glyph stays where it
 * was, near the header's edge.
 */
export const HEADER_BTN_END_COMFORTABLE = 'comfortable:-mr-2.5';

/**
 * A pill that is 20 px tall and as wide as its words (Reset, a badge that
 * opens a list): 32 px tall, which shows. Its row grows with it.
 */
export const PILL_COMFORTABLE = 'comfortable:h-8';

/** A text link set in a line of text (`h-auto`): a line 32 px tall to hit. */
export const LINK_COMFORTABLE = 'comfortable:min-h-8';
