import { Camera, Group, Object3D } from 'three';
import { SceneIndex } from '../helpers/scene-index';
import { MeshRenderOptions, SceneObjectRender } from '../types';
import { SketchMesh } from './containers/sketch-mesh';
import { PlaneMesh } from './containers/plane-mesh';
import { AxisMesh } from './containers/axis-mesh';
import { ConnectorMesh } from './containers/connector-mesh';
import { ShapeGroup } from './containers/shape-group';
import { themeColors } from '../scene/theme-colors';
import { rowWithHiddenShapes } from '../helpers/scene-utils';
import { resolveAppearance } from '../../../lib/common/appearances';

/** Ids of the consumed rows (sketches, planes, axes) to draw anyway — the viewer's eye and dialog reveals. */
const NO_SHOWN_ROWS: ReadonlySet<string> = new Set();
/** Ids of the rows that still draw (unconsumed sketches, planes, axes) the viewer's eye hid. */
const NO_HIDDEN_ROWS: ReadonlySet<string> = new Set();


// ---------------------------------------------------------------------------
// Preset render options for special object types
// ---------------------------------------------------------------------------

function getSelectOptions(): MeshRenderOptions {
  const edgeColor = '#' + themeColors.selectEdgeColor.getHexString();
  const faceColor = '#' + themeColors.selectFaceColor.getHexString();
  return {
    edge: { color: edgeColor, lineWidth: 3, depthWrite: false },
    face: { color: faceColor, opacity: 1 },
  };
}

// ---------------------------------------------------------------------------
// Option resolution
// ---------------------------------------------------------------------------

/**
 * Determine the render options for a given object.  Priority:
 *  1. Inherited options from a parent (e.g. a `select` ancestor).
 *  2. Per-type overrides (`select` → selection highlight colours).
 *
 * Sketch-mode ghosting is applied as a runtime color-tint pass in the viewer
 * (see Viewer.applySketchModeGhosting) rather than baked into materials here,
 * to avoid the three.js transparency cost on complex scenes.
 */
function resolveOptions(
  uniqueType: string | undefined,
  inherited?: MeshRenderOptions,
): MeshRenderOptions | undefined {
  // A part's appearance rides `inherited` too, but it is not a style: a
  // select under an oak part still draws as a selection.
  const styled = inherited && (inherited.face || inherited.edge) ? inherited
    : uniqueType === 'select' ? getSelectOptions()
    : undefined;
  if (!inherited?.appearance) return styled;
  return { ...styled, appearance: inherited.appearance };
}

/**
 * The options a part row hands its subtree: `inherited` plus the part's
 * `.appearance(id)`, resolved against the built-in table. An id the table
 * lacks shades plain (the row carries the warning).
 */
function withPartAppearance(obj: SceneObjectRender, inherited?: MeshRenderOptions): MeshRenderOptions | undefined {
  if (obj.type !== 'part' || typeof obj.object?.appearance !== 'string') {
    return inherited;
  }
  const appearance = resolveAppearance(obj.object.appearance);
  return appearance ? { ...inherited, appearance } : inherited;
}

/**
 * Whether a row puts anything on screen. Invisible rows are skipped, except a
 * consumed row the user showed again and every sketch in sketch-edit mode
 * (kept up for reference). A hidden sketch hides its guides with it.
 */
function isDrawn(obj: SceneObjectRender, activeSketchId: string | null, shown: boolean): boolean {
  return obj.visible || shown || (!!activeSketchId && obj.type === 'sketch');
}

/**
 * Whether a row gets a mesh at all: it draws ({@link isDrawn}) and the
 * timeline's eye did not hide it — except the sketch being edited, which
 * sketch mode needs on screen. A row that fails this adds nothing to the
 * tree: most rows of a finished part are consumed sketches, planes and
 * constraints, and an object for each, in every instance of an assembly, is
 * walked every frame for nothing.
 */
function hasMesh(
  obj: SceneObjectRender,
  activeSketchId: string | null,
  shownIds: ReadonlySet<string>,
  hiddenIds: ReadonlySet<string>,
): boolean {
  if (hiddenIds.has(obj.id) && obj.id !== activeSketchId) {
    return false;
  }
  return isDrawn(obj, activeSketchId, shownIds.has(obj.id));
}

// ---------------------------------------------------------------------------
// Public factory functions
// ---------------------------------------------------------------------------

/**
 * Build the Three.js object tree for a single `SceneObjectRender`.
 *
 * Objects with dedicated visual representations (sketch, plane, axis) are
 * routed to their specialised mesh classes.  Everything else is handled by
 * `ShapeGroup` which converts the raw shape data into faces / edges / solids.
 *
 * Child objects are resolved recursively so the entire sub-tree is built in
 * one call.
 */
export function buildObjectMesh(
  obj: SceneObjectRender,
  allObjects: SceneObjectRender[],
  activeSketchId: string | null,
  camera: Camera,
  inherited?: MeshRenderOptions,
  isRollback: boolean = false,
  shownIds: ReadonlySet<string> = NO_SHOWN_ROWS,
  hiddenIds: ReadonlySet<string> = NO_HIDDEN_ROWS,
): Object3D {
  // A row the timeline eye hid draws nothing, and neither does an invisible
  // one (e.g. a child of a part hidden by `remove(part)`). The container
  // types — connector/plane/axis/sketch — build their visuals from
  // `obj.object` rather than `obj.sceneShapes`, so they need this guard to
  // honor the `visible` flag the renderer set (see `isDrawn` for the
  // invisible rows that still draw). A caller that asked for this row gets
  // an empty group; the rows under a drawn one are left out before they get
  // here, as `buildSceneMesh` leaves out the roots.
  if (!hasMesh(obj, activeSketchId, shownIds, hiddenIds)) {
    return new Group();
  }
  const shown = shownIds.has(obj.id);

  // --- dedicated mesh classes for construction geometry ---
  // A shown plane or axis draws the quad or line its consumer hid.
  switch (obj.type) {
    case 'sketch':
      return new SketchMesh(obj, allObjects, activeSketchId, camera, isRollback, shown);
    case 'plane':
      return new PlaneMesh(shown ? rowWithHiddenShapes(obj) : obj, camera);
    case 'axis':
      return new AxisMesh(shown ? rowWithHiddenShapes(obj) : obj);

    case 'connector':
      return new ConnectorMesh(obj, camera);
  }

  // --- generic objects: resolve options and recurse into children ---
  const isSelect = obj.uniqueType === 'select';
  const options = resolveOptions(obj.uniqueType, withPartAppearance(obj, inherited));
  const children = SceneIndex.of(allObjects).children(obj.id);

  let result: Object3D;

  if (children.length > 0) {
    const group = new Group();
    // A row can own shapes AND have rows under it: a copy() of solids and
    // connectors draws its solid copies itself and each connector copy on
    // its own row. (Containers own none — their children carry the shapes.)
    if (obj.sceneShapes.length > 0) {
      group.add(new ShapeGroup(obj, options));
    }
    for (const child of children) {
      if (hasMesh(child, activeSketchId, shownIds, hiddenIds)) {
        group.add(buildObjectMesh(child, allObjects, activeSketchId, camera, options, isRollback, shownIds, hiddenIds));
      }
    }
    result = group;
  } else {
    // Leaf node — build geometry from shape data
    result = new ShapeGroup(obj, options);
  }

  // Select overlays render last so they always appear on top.
  if (isSelect) {
    result.traverse(child => { child.renderOrder = 999; });
  }

  return result;
}

/**
 * Build the top-level scene container holding all visible root objects.
 */
export function buildSceneMesh(
  sceneObjects: SceneObjectRender[],
  activeSketchId: string | null,
  camera: Camera,
  isRollback: boolean = false,
  shownIds: ReadonlySet<string> = NO_SHOWN_ROWS,
  hiddenIds: ReadonlySet<string> = NO_HIDDEN_ROWS,
): Object3D {
  const container = new Group();
  container.name = 'compiledMesh';

  for (const obj of sceneObjects) {
    if (obj.parentId) continue;
    if (!hasMesh(obj, activeSketchId, shownIds, hiddenIds)) continue;
    container.add(buildObjectMesh(obj, sceneObjects, activeSketchId, camera, undefined, isRollback, shownIds, hiddenIds));
  }

  return container;
}
