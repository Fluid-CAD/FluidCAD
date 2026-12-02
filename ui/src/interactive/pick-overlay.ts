/**
 * A layer of pick targets a dialog draws over the scene (the region picker's
 * faces). The viewer consults the installed layer on hover and click — see
 * `Viewer.setPickOverlay` for who wins the pointer. Positions are client
 * coordinates.
 */
export interface PickOverlay {
  /** One of the layer's targets lies under the position. */
  contains(clientX: number, clientY: number): boolean;
  /** Light the target under the position, in place of the one lit before. */
  hoverAt(clientX: number, clientY: number): void;
  /** The pointer left the layer's targets. */
  clearHover(): void;
  /** The target under the position was clicked. */
  clickAt(clientX: number, clientY: number): void;
}
