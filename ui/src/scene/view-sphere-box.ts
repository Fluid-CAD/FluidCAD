/**
 * The box of the view sphere (three-viewport-gizmo, SceneContext): a square
 * this wide, this far in from the scene's top and right edges, CSS px. The
 * axes cross at its middle. Said here and not left to the library's own
 * default, because the pen mode button stands level with that middle
 * (PenModeToggle in ui/settings-panel.ts), and the constraint bar and the
 * column of circles keep clear of the box.
 */
export const VIEW_SPHERE_SIZE = 80;
export const VIEW_SPHERE_INSET = 10;
