import type { Navbar } from '../../ui/navbar';

// The part bench's shared toolbar groups. Whichever tool of a group is built
// first registers it, the others join it, so the group's options live here
// once. Every group shows whatever the scene holds; only the sketch toolbar
// taking over the bar and the workbench switch take one off.

/**
 * Sketch, Plane, Extrude, Revolve, Sweep, Loft and Shell. It is `immune`: it
 * stays on the bar while the sketch toolbar owns it, its buttons giving way
 * to Finish Sketch.
 */
export function createGroup(navbar: Navbar): HTMLElement {
  return navbar.getGroup('create') ?? navbar.addGroup('create', { immune: true });
}

/** Fillet, Chamfer and the modify-group custom features (Draft). */
export function modifyGroup(navbar: Navbar): HTMLElement {
  return navbar.getGroup('modify') ?? navbar.addGroup('modify');
}

/** Wrap, Rib and Hole, the tools that work a sketch or a point set onto a body. */
export function detailGroup(navbar: Navbar): HTMLElement {
  return navbar.getGroup('detail') ?? navbar.addGroup('detail');
}

/** Repeat and Copy, the tools that replay bodies or features. */
export function repeatGroup(navbar: Navbar): HTMLElement {
  return navbar.getGroup('repeat') ?? navbar.addGroup('repeat');
}

/** Boolean and Split, the tools that combine or part bodies. */
export function booleanGroup(navbar: Navbar): HTMLElement {
  return navbar.getGroup('boolean') ?? navbar.addGroup('boolean');
}
