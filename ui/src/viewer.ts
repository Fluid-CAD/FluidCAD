import { Box3, BufferAttribute, BufferGeometry, Color, Group, Intersection, LineSegments, Material, Mesh, Object3D, Plane, Raycaster, Vector3 } from 'three';
import { FIT_PADDING, SceneContext } from './scene/scene-context';
import { meshCache } from './scene/mesh-cache';
import type { FitMode } from './scene/camera-fit';
import { DialogViewOffset } from './scene/dialog-view-offset';
import { SceneModeManager, sketchCameraDistance } from './scene/scene-mode';
import { ReferenceImageController } from './scene/reference-image-controller';
import { ReferenceImageLoader } from './scene/reference-image-loader';
import { worldFromMm } from './units/scene-scale';
import { sceneUnit } from './units/scene-unit';
import { GridScaleBar } from './ui/grid-scale-bar';
import { setBottomRightRowVisible } from './ui/bottom-right-row';
import { buildSceneMesh } from './meshes/mesh-factory';
import type { SketchMesh } from './meshes/containers/sketch-mesh';
import { refreshSketchConstraintGlyphs } from './meshes/containers/sketch-constraint-visibility';
import { PlaneData, SceneObjectPart, SceneObjectRender, SerializedAssembly, SerializedAssemblyMate, SubSelection } from './types';
import { AssemblyController, DragValueHandler, InstanceDragReleaseHandler, SolverUpdateHandler } from './scene/assembly-controller';
import { CONNECTOR_HOVER_SCALE, ConnectorGizmoPicker, type ConnectorPickCandidate } from './scene/connector-gizmo-picker';
import { FaceMesh } from './meshes/shape-meshes/face-mesh';
import { EdgeMesh } from './meshes/shape-meshes/edge-mesh';
import { PenModeToggle, SettingsPanel } from './ui/settings-panel';
import { captureScreenshot, type ScreenshotOptions } from './screenshot';
import { resolveView, type ScreenshotView } from './screenshot-view';
import type { EngineClient } from './engine-client';
import { CentroidIndicator } from './scene/centroid-indicator';
import { connectorHostHidden } from './scene/connector-host';
import { LineageShapeState } from './scene/shape-state';
import { pickRadiusPxFor, viewerSettings } from './scene/viewer-settings';
import {
  edgePickRadiusPx, lastPointerKind, pickRadiusScale, tapTogglesSelection,
  type PointerKind,
} from './input/pointer-kind';
import { ViewerGestures, type GesturePoint, type GestureRelease } from './input/viewer-gestures';
import { SceneLook, themeColors, type SceneLookName } from './scene/theme-colors';
import { STANDARD_PLANE_IDS, StandardPlaneId, StandardPlanes } from './scene/standard-planes';
import { StandardAxes, StandardAxisId } from './scene/standard-axes';
import { SectionClipper } from './scene/section-clipper';
import { collectPickCandidates, pickInstanceId } from './interactive/pick-candidates';
import type { PickOverlay } from './interactive/pick-overlay';
import { VertexPicking, type VertexPickScope } from './interactive/vertex-picking';
import {
  chooseEdgeHit, hitIsClipped, hitIsOnSurface, hitIsSectioned, pointIsVisible, type VisibleEdgeHit,
} from './interactive/pick-visibility';
import { EntityGeometry, type BodyEdge } from './meshes/entity-geometry';
import { BodyEdges } from './meshes/shape-meshes/body-edges';
import { SceneIndex } from './helpers/scene-index';
import { carryShownKeys, findActiveSketch, isHideableRow, isSceneEmpty, isShowableConsumedRow, sketchIdentityKey, sourceLocKey } from './helpers/scene-utils';
import { findGeometryRoot, geometryBoundsOf, geometryPartsOf, sceneGeometryBounds, unionBox } from './scene/scene-geometry-bounds';
import { filterToReferencedParts } from './scene/referenced-parts';

/**
 * How the viewport frames the scene: the standing answer to "what should the
 * camera be looking at", rather than a decision each fit call makes for
 * itself. The fit button, the automatic fit on first render, a scene change
 * and a resize all read the same policy, so a host sets the picture it wants
 * once and every later re-frame keeps it.
 */
export type FitPolicy = {
  /**
   * The angle an automatic fit looks from. `current` leaves the angle alone,
   * which is what an editing session wants — a re-fit after a scene change
   * must never spin the view out from under the person working in it. A
   * named view is for a host that owns the picture.
   */
  view: ScreenshotView;
  /** See {@link FitMode}. `sphere` is the editing default. */
  mode: FitMode;
  /** Air around the model, as a multiple of its framed extent. */
  padding: number;
  /**
   * `once` fits on first render and then leaves the camera to the visitor —
   * the editing default.
   *
   * `auto` re-frames on every scene change and every resize, so a viewport
   * that exists to show a model keeps showing all of it however the page is
   * laid out and whichever model is loaded. It stops for good the moment the
   * visitor moves the camera themselves: from then on the view is theirs.
   */
  refit: 'once' | 'auto';
};

const DEFAULT_FIT_POLICY: FitPolicy = {
  view: { kind: 'current' },
  mode: 'sphere',
  padding: FIT_PADDING,
  refit: 'once',
};

const HIGHLIGHT_EDGE_LINE_WIDTH = 2;
/** Gizmo enlargement for a timeline "show connector" — bigger than the hover feedback (1.35) so it reads at a glance. */
const CONNECTOR_SHOW_SCALE = 2;
const HOVER_EDGE_LINE_WIDTH = 2;
// Sketch wires already render at width 2 — a selected sketch needs the extra
// width on top of the highlight color to stand out from its neighbors.
const HIGHLIGHT_SKETCH_WIRE_LINE_WIDTH = 3;
/** A hovered sketch wire reads like a selected one: the width is what makes it stand out of its sketch. */
const HOVER_SKETCH_WIRE_LINE_WIDTH = HIGHLIGHT_SKETCH_WIRE_LINE_WIDTH;

/** See {@link Viewer.setContextMenuHandler}. */
export type ContextMenuHandler = (
  shapeId: string | null, sub: SubSelection, clientX: number, clientY: number, instanceId: string | null,
) => void | boolean | (() => void);

export type SelectionModifiers = {
  /**
   * The pick joins the selection (and leaves it when already in) instead of
   * replacing it: Ctrl, Cmd or Shift held, or a finger's or a pen's tap on
   * something — see {@link clickIsAdditive}.
   */
  additive: boolean;
  /** The pointer that made the pick. Absent on a selection no pointer made. */
  pointerKind?: PointerKind;
  /** Where the click landed (viewport-relative popovers anchor here). */
  clientX?: number;
  clientY?: number;
  /**
   * Every connector gizmo the click could have meant, nearest first, when
   * more than one sits under the cursor (an assembly connector on top of a
   * part connector) — the dialog asks which. Absent on unambiguous picks.
   * `instanceId` is null for a part scene's own connectors.
   */
  connectorCandidates?: { instanceId: string | null; connectorId: string }[];
};

/** What pickAt() resolves: a sub-shape (with its owning assembly instance,
 *  when the hit landed inside one), a shown origin plane, or a shown world
 *  axis. */
type PickResult =
  | {
    shapeId: string;
    sub: SubSelection;
    instanceId?: string | null;
    /** Connector picks: the overlapping candidates when there are several. */
    connectorCandidates?: { instanceId: string | null; connectorId: string }[];
  }
  | { standardPlane: StandardPlaneId }
  | { standardAxis: StandardAxisId };

/**
 * Whether a construction plane under the cursor — a `plane()` quad, or a
 * shown origin plane — is the pick. Planes are the lowest-priority targets of
 * every pick, hover and click alike: they reach well past the model, so
 * wherever one lies in front of it it would otherwise take the faces, edges
 * and vertices behind it. Anything else under the cursor wins whatever its
 * depth — a vertex dot, a connector, a sketch wire, an axis, an edge (a plane
 * hides none of them), and a visible face, pickable or not under the current
 * filter. Between the two kinds a `plane()` quad comes first. By the time
 * this is asked every other target has been tried, so what is left to ask is
 * whether a face is there.
 */
export function planeTakes(planeUnderCursor: boolean, faceUnderCursor: boolean): boolean {
  return planeUnderCursor && !faceUnderCursor;
}

function isPlanePick(result: PickResult | null): result is { standardPlane: StandardPlaneId } {
  return result !== null && 'standardPlane' in result;
}

function isAxisPick(result: PickResult | null): result is { standardAxis: StandardAxisId } {
  return result !== null && 'standardAxis' in result;
}

/** An origin-plane or world-axis pick — routed to its dialog, never a selection. */
function isDatumPick(
  result: PickResult | null,
): result is { standardPlane: StandardPlaneId } | { standardAxis: StandardAxisId } {
  return isPlanePick(result) || isAxisPick(result);
}

/**
 * A scene pick the pick overlay does not take the pointer from: anything
 * finer than a face. A face — or nothing — under the pointer yields to an
 * overlay target there.
 */
function outranksPickOverlay(result: PickResult | null): boolean {
  return result !== null && (isDatumPick(result) || result.sub?.type !== 'face');
}

// Sketch-wire, axis, plane and connector picks route a dialog action and are
// never held as a selection.
export type SelectedEntity = {
  shapeId: string;
  sub: Exclude<
    NonNullable<SubSelection>,
    { type: 'sketch' } | { type: 'axis' } | { type: 'plane' } | { type: 'connector' } | { type: 'vertex' }
  > | {
    type: 'vertex'; index: number;
    /** Optional for stored/API identities; the viewer resolves the current payload on every frame. */
    position?: { x: number; y: number; z: number };
    alternates?: { shapeId: string; index: number; instanceId?: string | null }[];
  };
  /**
   * The assembly instance the pick landed in. Instances of one part share a
   * shapeId, so highlights and measurements scope to this id; absent (or
   * null) in part mode.
   */
  instanceId?: string | null;
};

/**
 * The section-view toggle the viewer drives — implemented by the sketch dialog,
 * the only place section view is offered (it clips at the sketch plane).
 */
export interface SectionViewControl {
  setVisible(visible: boolean): void;
  setActive(active: boolean): void;
}

// How much to blend non-sketch object colors toward the scene background while
// sketch mode is active. Higher = more faded. Opaque tint avoids the three.js
// transparency sort/overdraw cost on complex scenes.
const SKETCH_GHOST_TINT_FACTOR = 0.75;
// A solid's edges take only a light tint: faded like the faces they would sink
// into them, and the ghosted model would lose the outline picks aim at.
const SKETCH_GHOST_EDGE_TINT_FACTOR = 0.3;


/**
 * Whether a click adds its pick to the selection. With a mouse that is Ctrl,
 * Cmd or Shift, as ever. A finger and a pen have no modifier to hold, so
 * their tap on an entity adds it (and takes a selected one back out) — but
 * their tap on empty space (`hit` false) is NOT additive: additive misses
 * keep the selection, which is right for a Ctrl-click that slipped and wrong
 * for the only gesture a tablet has to clear with.
 */
export function clickIsAdditive(
  e: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>,
  kind: PointerKind,
  hit: boolean,
): boolean {
  return e.ctrlKey || e.metaKey || e.shiftKey || (hit && tapTogglesSelection(kind));
}

/**
 * The model edges are fat lines (LineSegments2), and three.js tests those in
 * screen space with `(linewidth + Line2.threshold) / 2` as the reach from
 * the line's centre — the threshold is added to the WIDTH, then halved. So
 * the threshold that gives a reach of `radiusPx` CSS px is `2 × radius −
 * width`, stated here for the 1 px model edge (wider lines — sketch wires,
 * a highlighted edge — reach half their extra width further).
 */
const MODEL_EDGE_LINE_WIDTH_PX = 1;
export function fatLineThresholdFor(radiusPx: number): number {
  return 2 * radiusPx - MODEL_EDGE_LINE_WIDTH_PX;
}

/**
 * The closest point of a line hit to its own line, in world space:
 * LineSegments2 hits expose it as `pointOnLine`, legacy Line hits carry it as
 * `point`.
 */
function pointOnLineOf(hit: Intersection): Vector3 {
  return (hit as { pointOnLine?: Vector3 }).pointOnLine ?? hit.point;
}

/**
 * Line hits reordered for a pointer with a wide pick band: nearest the
 * pointer on screen first, to the whole pixel, and as the raycaster had them
 * (nearest the camera first) among hits equally near.
 *
 * The raycaster's own order is good enough under a mouse: inside a 4.5 px
 * band, whichever edge it lists first is as good as under the cursor. Inside
 * a finger's band that stops being true. Near a corner three edges are in
 * reach, and across a narrow chamfer two: by depth alone a tap right ON one
 * of them would take whichever comes nearest the eye, and the far edge of
 * the chamfer could not be picked at all.
 */
export function nearestOnScreenFirst(hits: Intersection[], screenDistancePx: (point: Vector3) => number): Intersection[] {
  return hits
    .map(hit => ({ hit, px: Math.round(screenDistancePx(pointOnLineOf(hit))) }))
    .sort((a, b) => a.px - b.px)
    .map(entry => entry.hit);
}

/**
 *  - SceneContext      — scene, camera, renderer, controls
 *  - SceneModeManager  — default / sketch mode transitions
 *  - buildSceneMesh    — object-type → mesh factory
 */
export class Viewer {
  private ctx: SceneContext;
  /** Stops the mesh cache counting this viewport's objects as drawing (see {@link MeshCache.watch}). */
  private readonly unwatchMeshes: () => void;
  private modeManager: SceneModeManager;
  /** The sketches' reference pictures: loaded once per path, placed on every render, previewed by the Image tool. */
  readonly referenceImage: ReferenceImageController;
  private settingsPanel: SettingsPanel;
  /** The switch for pen mode: the pen acts, fingers move the view. */
  private penModeToggle: PenModeToggle;
  private gridScaleBar: GridScaleBar;
  private sceneObjects: SceneObjectRender[] = [];
  private highlightedShapeId: string | null = null;
  private highlightedSolidShapeIds: string[] = [];
  private highlightedSketchWires: string[] = [];
  private highlightedPlaneQuads: string[] = [];
  /** Part-view connector gizmos enlarged by highlightConnector (timeline "show"). */
  private highlightedConnectorIds = new Set<string>();
  /** Part-view connector gizmo under the cursor while a dialog picks connectors — drawn enlarged. */
  private hoveredConnectorId: string | null = null;
  /** Part-view connectors filling an open dialog's slots — drawn enlarged ({@link setPickedConnectors}). */
  private pickedConnectorIds = new Set<string>();
  /**
   * Part view: every connector gizmo shows, whatever the Connectors toggle
   * or a hidden host says — an armed connector slot needs the whole pick set
   * ({@link setConnectorPicking}).
   */
  private revealAllConnectors = false;
  /** Screen-space connector picking in the part view (the assembly controller owns its own). */
  private readonly connectorPicker: ConnectorGizmoPicker;
  /** Overlay groups built by highlightDetachedShapes — disposed on clearHighlight. */
  private detachedHighlightGroups: Group[] = [];
  /**
   * What the selection draws over the bodies: a face's triangles again, an
   * edge's run of its body's line again (a fat line is a mesh too). Removed
   * and freed when the highlight clears.
   */
  private highlightOverlays: Mesh[] = [];
  private hasRendered = false;
  private lastFitBox: Box3 | null = null;
  private fitPolicy: FitPolicy = { ...DEFAULT_FIT_POLICY };
  /** Set by the visitor's first camera gesture — see {@link FitPolicy.refit}. */
  private cameraIsTheVisitors = false;
  /**
   * Restricts what pickAt() returns while a pick mode is active (e.g. edge-only
   * for fillet/chamfer). Faces still participate in occlusion testing so edges
   * hidden behind the solid don't become pickable — they just can't be *hit*.
   * `none` turns solid picking off entirely while the independent channels
   * (`pickSketchWires`, `pickAxes`) stay live — the revolve dialog's
   * profile-armed mode, where only sketch wires may be picked.
   */
  private _pickFilter: 'all' | 'edge' | 'face' | 'vertex' | 'none' = 'all';
  private vertexPicking: VertexPicking | null = null;

  get pickFilter(): 'all' | 'edge' | 'face' | 'vertex' | 'none' {
    return this._pickFilter;
  }

  set pickFilter(filter: 'all' | 'edge' | 'face' | 'vertex' | 'none') {
    if (this._pickFilter === filter) {
      return;
    }
    if (this.ctx) {
      this.clearHover();
    }
    this._pickFilter = filter;
    this.syncVertexChannel();
  }

  private _pickVertices = false;

  /**
   * Opt-in vertex picking that lives BESIDE the face/edge channels (the hole
   * dialog): a vertex dot within the pick radius wins, otherwise the pick
   * falls through to the normal path — unlike `pickFilter = 'vertex'` (the
   * loft's connections), which picks vertices and nothing else.
   */
  get pickVertices(): boolean {
    return this._pickVertices;
  }

  set pickVertices(armed: boolean) {
    if (this._pickVertices === armed) {
      return;
    }
    if (this.ctx) {
      this.clearHover();
    }
    this._pickVertices = armed;
    this.syncVertexChannel();
  }

  private syncVertexChannel(): void {
    this.vertexPicking?.setActive(this._pickFilter === 'vertex' || this._pickVertices);
  }

  /** null includes all visible shapes; [] arms the channel with no candidates. */
  setVertexPickScope(shapeIds: readonly VertexPickScope[] | null): void {
    if (this.ctx) {
      this.clearHover();
    }
    this.vertexPicking?.setScope(shapeIds);
  }

  setVertexPickEmphasis(entities: SelectedEntity[] | null): void {
    this.vertexPicking?.setEmphasized(entities);
  }
  /**
   * Makes sketch wires pickable, independent of `pickFilter` — the armed
   * create dialogs (extrude/sweep/loft) enable it so clicking a sketch's
   * geometry selects that sketch as an input. A hit returns the wire's
   * shapeId with `sub.type === 'sketch'`; the owning sketch is resolved by
   * the consumer.
   */
  pickSketchWires = false;
  /**
   * Makes axis lines (the dashed `axis(…)` guides) pickable, independent of
   * `pickFilter` — the armed revolve dialog enables it so clicking an axis
   * selects it as the revolve axis. A hit returns the line's shapeId with
   * `sub.type === 'axis'`; the owning axis object is resolved by the
   * consumer.
   */
  pickAxes = false;
  /**
   * Makes construction-plane quads (the translucent `plane(…)` faces)
   * pickable, independent of `pickFilter` — the armed sketch mode enables it
   * so clicking a plane sketches on it. A hit returns the quad's shapeId with
   * `sub.type === 'plane'`; the owning plane object is resolved by the
   * consumer.
   */
  pickPlanes = false;
  /**
   * Makes connector gizmos pickable, independent of `pickFilter` — an armed
   * mate dialog enables it in an assembly, a part dialog's connector slot
   * through {@link setConnectorPicking}. Connector hits resolve by screen
   * distance ({@link ConnectorGizmoPicker}; the gizmos render depth-test-off
   * on top of everything) and outrank every raycast channel. A hit returns
   * the connector scene object's id with `sub.type === 'connector'` plus the
   * owning instance id (null in a part scene).
   */
  pickConnectors = false;

  private selectionHandler: ((shapeId: string | null, sub: SubSelection, instanceId: string | null, modifiers: SelectionModifiers) => void) | null = null;
  private hoverHandler: ((shapeId: string | null, sub: SubSelection, clientX: number, clientY: number, instanceId: string | null) => void) | null = null;
  private hoverMoveHandler: ((shapeId: string, sub: SubSelection, clientX: number, clientY: number, instanceId: string | null) => void) | null = null;
  private selectedHoverHandler: ((shapeId: string, sub: SubSelection) => void) | null = null;
  /** The selected sub-shape the cursor last rested on, so its handler hears of it once. */
  private selectedHoverKey: string | null = null;
  private contextMenuHandler: ContextMenuHandler | null = null;
  private doubleClickHandler: ((shapeId: string | null, sub: SubSelection) => void) | null = null;
  private centroidIndicator = new CentroidIndicator();
  private hoverState: { shapeId: string; sub: SubSelection; instanceId: string | null } | null = null;
  /** What the hover draws over the bodies, as {@link highlightOverlays} for the selection. */
  private hoverOverlays: Mesh[] = [];
  /**
   * Identifies the assembly instance whose geometry was last selected. Stored
   * as an id (not a Group reference) so it stays valid across diff updates
   * that may replace the underlying Three.js objects. Null in part-design
   * scenes and when nothing is selected.
   */
  private highlightedInstanceId: string | null = null;
  private hoverRafId: number | null = null;
  /** A button, a finger or a pen's tip is down on the canvas: no hover paints under a press. */
  private isPointerDown = false;
  /** Reads taps, double taps, long presses and hovers off the canvas's pointer events. */
  private gestures: ViewerGestures | null = null;
  /**
   * After a drag-release inside the assembly controller, the cursor sits
   * on the just-dropped part. We don't want hover to instantly re-paint
   * its face. Track the dropped instance id and suppress hover that lands
   * on it; clear the suppression as soon as the cursor moves to a
   * different instance or to empty space (i.e. the user "let go" of the
   * part with their cursor too).
   */
  private hoverSuppressForInstance: string | null = null;
  private standardPlanes = new StandardPlanes();
  private standardPlanePickHandler: ((plane: StandardPlaneId) => void) | null = null;
  private standardAxes = new StandardAxes();
  private standardAxisPickHandler: ((axis: StandardAxisId) => void) | null = null;
  private highlightedEntities: SelectedEntity[] = [];
  private activeSketchId: string | null = null;
  private sectionViewControl: SectionViewControl | null = null;
  /** The last render's rollback flags — replayed by a self-healing resume. */
  private lastRenderIsRollback = false;
  private lastRenderStop: number | undefined;
  /**
   * A dialog holds sketch editing suspended ({@link suspendSketchEditing}).
   * Tracked here rather than read back off the mode manager: region picking
   * flips `sketchEnabled` for its own reasons on every render, so the flag
   * doesn't say who suspended what.
   */
  private sketchEditingSuspended = false;
  /** A render landed while sketch editing was suspended — see {@link missedSketchRender}. */
  private renderedWhileSuspended = false;
  /**
   * The suspension kept the sketch view ({@link suspendSketchEditing} with
   * `keepCamera`): the mode manager stays in sketch mode — camera, lock, grid
   * and datum axes untouched — while the scene draws and picks as plain 3D.
   */
  private sketchCameraHeld = false;
  /**
   * Which sketch is open in sketch mode, as {@link sketchIdentityKey} names
   * it: a render ending in a different one opened that sketch, and frames the
   * scene the way entering sketch mode does. Null outside sketch mode.
   */
  private openSketchKey: string | null = null;
  private readonly sectionClipper = new SectionClipper();
  /**
   * The shapes panel's hidden and transparency state, keyed by lineage so
   * it survives a render that mints new shape ids; indexed against every
   * render in {@link applyShapeOverridesAndPrune}. Readers that work on
   * shape ids ({@link applyConnectorVisibility}, the panel callbacks) go
   * through its per-render views.
   */
  private readonly shapeState = new LineageShapeState();
  /**
   * Consumed sketches, planes and axes drawn anyway, by source-location key
   * (scene ids change every render): the ones the timeline eye showed, and
   * the ones an open dialog reveals while they are its pick. View state only
   * — nothing in the file changes.
   */
  private shownKeys = new Set<string>();
  /**
   * Sketches, planes and axes no feature used that the timeline eye hid, by
   * source-location key. View state only, like {@link shownKeys}.
   */
  private hiddenRowKeys = new Set<string>();
  /** Source-location keys of the `image()` rows the timeline eye hid. View state only. */
  private hiddenImageKeys = new Set<string>();
  private revealedKeys = new Set<string>();
  /**
   * Consumed rows a highlight asked for: a dialog lighting up the wires of
   * the sketch it holds, the line of its axis or the quad of its plane (an
   * edit session's own pick, a create pick) draws that row for as long as
   * the highlight stands.
   */
  private highlightRevealedKeys = new Set<string>();

  private assemblyController: AssemblyController | null = null;
  /**
   * Generic gesture-ownership hooks for overlay tools (the transform
   * gizmo). `clickInterceptor` runs first when a click's release is handled:
   * returning true swallows the click entirely — the tool already managed
   * its own state and a selection pass would fight it. `hoverSuppressor`
   * gates {@link updateHover} the same way `isDragGestureActive` does,
   * so hover overlays never paint under a pointer that sits on a tool
   * handle.
   */
  private readonly clickInterceptors = new Set<() => boolean>();
  private readonly hoverSuppressors = new Set<() => boolean>();
  /** The layer of pick targets a dialog draws over the scene — see {@link setPickOverlay}. */
  private pickOverlay: PickOverlay | null = null;
  /** The pointer rests on a target of {@link pickOverlay}. */
  private pickOverlayHovered = false;
  /**
   * Fired after every change to the scene's geometry tree — a render, a mesh
   * rebuild, a visibility or opacity change: what a layer built over the
   * meshes (the live section view) re-applies itself on.
   */
  private readonly sceneMeshListeners = new Set<() => void>();
  /**
   * The clipping planes an overlay built after the fact (a hover highlight)
   * must share while a section view is on, so it never paints on the
   * removed half. Null when nothing clips.
   */
  overlayClipPlanes: Plane[] | null = null;
  private pendingDragReleaseHandler: InstanceDragReleaseHandler | null = null;
  private pendingSolverUpdateHandler: SolverUpdateHandler | null = null;
  private pendingDragValueHandler: DragValueHandler | null = null;

  /** The full-size outer element every floating overlay and chip is hung on. */
  private readonly chromeContainer: HTMLElement;

  constructor(containerId: string, client: EngineClient) {
    const container = document.getElementById(containerId)!;
    this.chromeContainer = container;
    // The stylesheet is also an embedding page's (viewer-ui.ts), and a rule
    // of it that goes by a class name alone would reach that page's own
    // elements: such rules are written for what is inside this element.
    container.setAttribute('data-fluidcad-viewer', '');
    // The renderer fills a dedicated sub-container inset below the toolbar
    // (see #fluidcad-scene in styles.css); it sizes, resizes, and raycasts
    // against this element, so the scene starts under the toolbar with no
    // coordinate offsets. UI chrome stays on the full-size outer container.
    const sceneContainer = document.getElementById('fluidcad-scene') ?? container;
    this.ctx = new SceneContext(sceneContainer);
    // What the viewport draws counts as drawn: the mesh cache frees no
    // geometry an object of this scene still uses.
    this.unwatchMeshes = meshCache.watch(this.ctx.scene);
    this.connectorPicker = new ConnectorGizmoPicker(() => this.ctx.camera, this.ctx.renderer.domElement);
    this.vertexPicking = new VertexPicking(this.ctx);
    this.modeManager = new SceneModeManager(this.ctx);
    this.referenceImage = new ReferenceImageController(this.ctx.scene, new ReferenceImageLoader(), () => this.ctx.requestRender());
    new DialogViewOffset(this.ctx);
    this.settingsPanel = new SettingsPanel(container, client, (mode) => this.ctx.switchCamera(mode));
    this.settingsPanel.setFitHandler(() => this.fitViewToScene());
    // Beside the view sphere; shows itself at the first pen contact, and not before.
    this.penModeToggle = new PenModeToggle(container);
    this.gridScaleBar = new GridScaleBar(container, (key, value) => client.savePreference(key, value));
    this.modeManager.subscribeGridSpacing((spacing, visible) => this.gridScaleBar.update(spacing, visible));
    if (viewerSettings.current.cameraMode === 'perspective') {
      this.ctx.switchCamera('perspective');
    }

    // The document unit is set from scene-rendered BEFORE the render lands.
    // Nothing on screen yet: re-seat the cameras on the unit's defaults so
    // an inch or metre file opens on the same picture a mm file does. A
    // scene already up: its geometry is about to be replaced at a different
    // scale, so let the next render auto-fit rather than keep a camera that
    // may now be inside — or a kilometre from — the model.
    sceneUnit.subscribe(() => {
      if (!this.hasRendered) {
        this.ctx.applyUnitDefaults();
        return;
      }
      this.hasRendered = false;
      this.lastFitBox = null;
    });

    // The "Connectors" view toggle: re-sync the part-view gizmos on change.
    viewerSettings.subscribe(() => {
      this.applyConnectorVisibility();
      this.ctx.requestRender();
    });

    // The framing policy's two triggers. A gesture hands the camera to the
    // visitor for good; a resize re-frames a scene that is still the host's.
    this.ctx.subscribeUserCameraInput(() => {
      this.cameraIsTheVisitors = true;
    });
    this.ctx.subscribeViewportResize(() => this.refitForViewport());

    this.initGestures();
  }

  get sceneContext(): SceneContext {
    return this.ctx;
  }

  get currentSceneObjects(): SceneObjectRender[] {
    return this.sceneObjects;
  }

  /**
   * One solid alone, rendered to a small transparent PNG from the standard
   * iso view — the top bar's Export rows preview themselves with these.
   *
   * The other shapes are hidden only across the synchronous
   * {@link captureScreenshot} render (bounds fitting skips invisible objects,
   * so the solid fills the frame), which is why the interactive canvas never
   * sees the toggle. `solidsOnly` drops what has no shape id — sketch glyphs,
   * overlays — and lifts the sketch-mode ghost tint, so the row looks the
   * same whether or not a sketch is open.
   */
  captureSolidThumbnail(shapeId: string, size = 128): Promise<Blob> {
    return this.captureSolidsThumbnail([shapeId], size);
  }

  /**
   * {@link captureSolidThumbnail} for several solids framed together, each
   * where it sits — the Export list's "Whole part" row. A solid the user hid
   * is drawn all the same: the picture is of what the row exports.
   */
  captureSolidsThumbnail(shapeIds: readonly string[], size = 128): Promise<Blob> {
    const wanted = new Set(shapeIds);
    const touched: Array<[Object3D, boolean]> = [];
    this.ctx.scene.traverse((child) => {
      const id = child.userData.shapeId as string | undefined;
      if (id === undefined) {
        return;
      }
      const show = wanted.has(id);
      if (!show && child.visible) {
        touched.push([child, true]);
        child.visible = false;
      } else if (show && !child.visible) {
        touched.push([child, false]);
        child.visible = true;
      }
    });
    try {
      return this.captureSceneThumbnail(size);
    } finally {
      for (const [child, visible] of touched) {
        child.visible = visible;
      }
    }
  }

  /**
   * Every solid on screen, framed together in the same transparent iso view
   * the per-solid thumbnails use — the top bar's "Whole assembly" Export
   * row previews itself with this. Hidden instances stay hidden: the picture
   * is of what the viewport shows.
   */
  captureSceneThumbnail(size = 128): Promise<Blob> {
    return captureScreenshot(this.ctx, {
      width: size,
      height: size,
      transparent: true,
      solidsOnly: true,
      view: { kind: 'named', name: 'iso-ftr' },
    });
  }

  /**
   * The document is blank — nothing modelled, only construction geometry at
   * most. The Curves menu's Helix cell, which greys while the scene offers
   * nothing to build a helix on, stays live here: a blank document builds one
   * around a world axis.
   *
   * A rolled-back view is never empty: the services are handed an empty list
   * on rollbacks (see their `handleSceneRendered`), and that truncated scene
   * is no blank document.
   */
  get sceneIsEmpty(): boolean {
    return !this.lastRenderIsRollback && isSceneEmpty(this.sceneObjects);
  }

  /** The scene is the model as it is made: no blank document, none rolled back, and none cut open for the sketch that is edited. */
  get showsWholeModel(): boolean {
    return !this.lastRenderIsRollback && !this.isSketchMode && !isSceneEmpty(this.sceneObjects);
  }

  setSelectionHandler(fn: (shapeId: string | null, sub: SubSelection, instanceId: string | null, modifiers: SelectionModifiers) => void): void {
    this.selectionHandler = fn;
  }

  /** Notified when the hovered sub-shape changes (null = nothing hovered). */
  setHoverHandler(fn: (shapeId: string | null, sub: SubSelection, clientX: number, clientY: number, instanceId: string | null) => void): void {
    this.hoverHandler = fn;
  }

  /**
   * Notified when the cursor comes to rest on a sub-shape the view shows as
   * selected (a dialog's picks), which the hover handler is not told of: it
   * paints no hover over them. Once per sub-shape, until the cursor leaves it.
   */
  setSelectedHoverHandler(fn: (shapeId: string, sub: SubSelection) => void): void {
    this.selectedHoverHandler = fn;
  }

  /** Notified when the cursor moves but stays on the hovered sub-shape. */
  setHoverMoveHandler(fn: (shapeId: string, sub: SubSelection, clientX: number, clientY: number, instanceId: string | null) => void): void {
    this.hoverMoveHandler = fn;
  }

  /**
   * Notified when the context menu is asked for over the canvas (pick may be
   * null): a right click that was no drag, a pen's barrel button, or a
   * finger or a pen held still — which arrives here as the right click does,
   * at the point of the press, and needs no `contextmenu` event.
   *
   * A handler may return `false` to say it opened nothing for this pick. A
   * long press is then no long press: the press stays one, and its lift
   * selects as a tap does. Returning nothing counts as having answered.
   * Returning a function says how to close what it opened: called when a long
   * press turns out to have been a tap whose lift was heard late.
   */
  setContextMenuHandler(fn: ContextMenuHandler): void {
    this.contextMenuHandler = fn;
  }

  /** Notified on a non-drag double-click, or a finger's or a pen's double tap, over the canvas (pick may be null). */
  setDoubleClickHandler(fn: (shapeId: string | null, sub: SubSelection) => void): void {
    this.doubleClickHandler = fn;
  }

  /** Notified of a quick tap with two fingers on the canvas, in every mode, whatever is under them; null for nobody. */
  setTwoFingerTapHandler(fn: (() => void) | null): void {
    this.ctx.twoFingerTap.onTap = fn;
  }

  get settingsPanelHost(): HTMLElement {
    return this.settingsPanel.panelHost;
  }

  /** Where a circle goes that stays while a dialog is docked — see {@link SettingsPanel.stayingHost}. */
  get stayingCirclesHost(): HTMLElement {
    return this.settingsPanel.stayingHost;
  }

  /**
   * The section-view toggle lives in the sketch dialog, which the modify-pick
   * service owns; it registers the control here so the viewer can drive its
   * visibility (see {@link syncSectionViewVisible}) and checked state.
   */
  setSectionViewControl(control: SectionViewControl | null): void {
    this.sectionViewControl = control;
    this.syncSectionViewVisible();
    control?.setActive(viewerSettings.current.sectionView);
  }

  /**
   * Show the sketch dialog's options row (section view + snapping) whenever
   * the scene has a sketch for them to act on. That includes a suspended
   * sketch: re-picking the sketch's face/plane frees the camera from the
   * sketch view for the pick, but the dialog — and its sketch — are still
   * there, so its toggles must not blink out for the duration.
   */
  private syncSectionViewVisible(): void {
    this.sectionViewControl?.setVisible(this.modeManager.isSketchMode || this.hasSuspendedSketch());
  }

  /** Sketch editing is suspended, but the scene still ends in its sketch. */
  private hasSuspendedSketch(): boolean {
    if (!this.sketchEditingSuspended || this.lastRenderIsRollback) {
      return false;
    }
    const active = findActiveSketch(this.sceneObjects);
    return active !== undefined && !!active.object?.plane;
  }

  /**
   * A render landed while sketch editing was suspended and drew that sketch
   * as a plain 3D scene — no camera lock, no ghosting, no options row. It
   * beat the apply response that was going to lift the suspension, so the
   * lazy resume's "a render is on its way" no longer holds: that render has
   * been and gone, and nothing else will make the transition it skipped.
   */
  get missedSketchRender(): boolean {
    return this.renderedWhileSuspended && this.hasSuspendedSketch();
  }

  /** Clip the scene at the sketch plane, or stop clipping. */
  setSectionViewEnabled(enabled: boolean): void {
    viewerSettings.update({ sectionView: enabled });
    if (enabled) {
      this.applySectionView();
    } else {
      this.clearSectionView();
    }
  }

  /**
   * The view is held square to the sketch: "Lock camera" is on and the viewer
   * is in sketch mode. Nothing can tilt it then. A drag, one finger and the
   * view sphere do not rotate, entering the mode and engaging the lock both
   * swing the camera to the plane's normal, and so does every full render.
   *
   * The setting alone does not say so, since only sketch mode applies it: a
   * feature dialog cancelled over a rolled-back model gives the sketch its
   * tools back while the camera is still the free 3D one.
   */
  get sketchViewHeld(): boolean {
    return this.modeManager.isSketchMode && viewerSettings.current.sketchLockCamera;
  }

  /**
   * The sketch dialog's Lock-camera toggle: while in sketch mode, rotation
   * is blocked (pan/zoom only) so a drag can't tilt the view off the sketch
   * plane. The setting sticks for later sketches; leaving sketch mode always
   * frees the camera.
   */
  setSketchCameraLockEnabled(enabled: boolean): void {
    viewerSettings.update({ sketchLockCamera: enabled });
    if (!this.modeManager.isSketchMode) {
      return;
    }
    this.ctx.setRotationLocked(enabled);
    // Re-engaging the lock re-squares the view: free rotation while unlocked
    // may have tilted the camera, and a locked camera must face the plane.
    if (enabled) {
      const active = findActiveSketch(this.sceneObjects);
      if (active?.object?.plane) {
        this.modeManager.enforceSketchNormal(active.object.plane);
      }
    }
  }

  /**
   * The sketch dialog's constraint-visibility toggles. Dimensional =
   * distance/angle/radius/diameter annotations; positional = every other
   * constraint's badges and dots. Session-wide (like the camera lock), and
   * applied to the live sketch meshes in place — no server round-trip.
   */
  setSketchDimensionsVisible(enabled: boolean): void {
    viewerSettings.update({ sketchShowDimensions: enabled });
    this.refreshSketchConstraintGlyphs();
  }

  setSketchPositionalVisible(enabled: boolean): void {
    viewerSettings.update({ sketchShowPositional: enabled });
    this.refreshSketchConstraintGlyphs();
  }

  private refreshSketchConstraintGlyphs(): void {
    refreshSketchConstraintGlyphs(this.ctx.scene);
    this.ctx.requestRender();
  }

  /**
   * The viewport's own controls: the scene-settings dial and fit-to-view. An
   * embedding host that drives the camera itself hides them so the frame is
   * geometry and nothing else.
   */
  setSettingsVisible(visible: boolean): void {
    this.settingsPanel.setSettingsButtonVisible(visible);
    this.settingsPanel.setFitButtonEnabled(visible);
  }

  /** The orientation gizmo in the corner of the viewport. */
  setGizmoVisible(visible: boolean): void {
    this.ctx.setGizmoVisible(visible);
    this.penModeToggle.setSphereVisible(visible);
  }

  /**
   * The bottom-right status chips: grid pitch, document unit, coordinate
   * readout, measure result. Each reports on a scene someone is working in,
   * so a host showing the scene as a picture wants the same answer for all of
   * them — they are switched as the one row they share, and a chip added to
   * that row later needs no new switch here.
   */
  setStatusChipsVisible(visible: boolean): void {
    setBottomRightRowVisible(this.chromeContainer, visible);
  }

  /**
   * Frame the whole model, the way the fit-to-view button does. `transition`
   * false snaps instead of flying: a render an agent asked to be framed is
   * acknowledged as "on screen" the moment it is applied, and a screenshot
   * taken on that acknowledgement must not catch the camera mid-flight.
   */
  fitView(options: Partial<FitPolicy> = {}, { transition = true }: { transition?: boolean } = {}): void {
    this.fitViewToScene(options, transition);
  }

  /**
   * Frame the whole model as {@link fitView} does, in the part of the canvas
   * a panel laid over its left edge leaves free: `coverLeft` CSS pixels are
   * under it. The model fits the free width and is centred in it. A camera
   * move like any fit — Fit to view afterwards frames the whole canvas again.
   * A host framing in its own way (`tight`, a named view) gets a plain fit.
   */
  fitViewBeside(coverLeft: number): void {
    const policy = this.fitPolicy;
    if (coverLeft <= 0 || policy.mode !== 'sphere' || policy.view.kind !== 'current') {
      this.fitViewToScene();
      return;
    }
    const parts = this.sceneGeometryParts();
    if (!parts) {
      return;
    }
    const box = unionBox(parts);
    if (box.isEmpty()) {
      return;
    }
    this.ctx.fitToBox(box, true, { mode: 'sphere', padding: policy.padding, coverLeft });
    this.lastFitBox = box.clone();
  }

  /**
   * The standing framing policy — see {@link FitPolicy}. Merged into what is
   * already set, so a host can name only the part it cares about, and applied
   * at once when the scene is already up: a page that asks for a tighter
   * frame does not have to wait for the next render to get one.
   */
  setFitPolicy(policy: Partial<FitPolicy>): void {
    this.fitPolicy = { ...this.fitPolicy, ...policy };
    // Setting the policy takes the camera back. A host only says this when it
    // is deciding what the viewport shows — before a different model, or
    // because its own layout changed — and without the reset an `auto` policy
    // would stay stood down from the visitor's last gesture and leave the next
    // model framed for the last one.
    this.cameraIsTheVisitors = false;
    if (this.hasRendered) {
      this.fitViewToScene();
    }
  }

  /** The framing policy as it currently stands. */
  getFitPolicy(): FitPolicy {
    return { ...this.fitPolicy };
  }

  /**
   * Look at the model from a named direction (or an explicit eye/target) and
   * frame it. Shares the screenshot API's view vocabulary, so a still and the
   * live scene can be composed to line up — which is what lets an embedder
   * cross-fade a poster into the running viewport without the model jumping.
   */
  setCameraView(view: ScreenshotView, transition = true): void {
    const box = this.sceneGeometryBounds();
    this.frameScene(box, { ...this.fitPolicy, view }, transition);
  }

  /**
   * Point the camera and frame the box in one move: the angle first, then the
   * distance or zoom that fills the frame at that angle.
   *
   * Both halves read the same `policy`, and the fit is computed against the
   * angle `setLookAt` is heading for rather than the one on screen, so a
   * transitioning view and its framing arrive together.
   */
  private frameScene(box: Box3 | null, policy: FitPolicy, transition: boolean, parts?: readonly Box3[]): void {
    if (policy.view.kind !== 'current') {
      const center = box ? box.getCenter(new Vector3()) : new Vector3();
      const diameter = box ? box.getSize(new Vector3()).length() : 1;
      const cc = this.ctx.cameraControls;
      const eye = cc.getPosition(new Vector3());
      const target = cc.getTarget(new Vector3());
      const resolved = resolveView(policy.view, center, diameter, eye, target);
      if (resolved) {
        cc.setLookAt(
          resolved.eye.x, resolved.eye.y, resolved.eye.z,
          resolved.target.x, resolved.target.y, resolved.target.z,
          transition,
        );
      }
    }
    if (box && !box.isEmpty()) {
      this.ctx.fitToBox(box, transition, {
        mode: policy.mode,
        padding: policy.padding,
        parts: parts ?? this.sceneGeometryParts(),
      });
    }
  }

  /** The drawn pieces a tight fit frames between, rather than the box around them all. */
  private sceneGeometryParts(): Box3[] | undefined {
    const root = findGeometryRoot(this.ctx.scene, this.assemblyController?.getContainer() ?? null);
    return root ? geometryPartsOf(root) : undefined;
  }

  /**
   * Whether a render the caller has already judged fit-eligible should
   * actually re-frame. Normally not, when the new geometry is still inside
   * the frame the last fit claimed — a fit that changes nothing visible is a
   * camera move the visitor did not ask for.
   *
   * Under an `auto` policy it always does: a tight frame is a function of the
   * geometry, so a smaller model sitting well inside the old frame is exactly
   * the case that wants re-framing. That stops at the visitor's first
   * gesture, after which the camera is theirs.
   */
  private shouldAutoFit(box: Box3): boolean {
    if (this.fitPolicy.refit === 'auto' && !this.cameraIsTheVisitors) {
      return true;
    }
    return !this.isBoxContained(box);
  }

  /**
   * Re-frame after the canvas changed size. Only under `auto`, and only while
   * the camera is still the host's: a resize must never undo an orbit. No
   * transition — a drag-resize would otherwise chase the pointer a fit behind.
   */
  private refitForViewport(): void {
    if (this.fitPolicy.refit !== 'auto' || this.cameraIsTheVisitors || !this.hasRendered) {
      return;
    }
    this.reframeScene(this.fitPolicy, false);
  }

  /**
   * Slide the rendered model within the canvas without touching the camera:
   * positive `x` moves it left, positive `y` moves it up. An embedding host
   * uses this to keep the model clear of whatever it overlays on the frame.
   */
  setViewShift(x: number, y: number): void {
    this.ctx.setViewShift(y, x);
  }

  /**
   * The current scene as a PNG blob. See {@link captureScreenshot}.
   *
   * `look` takes the shot in that theme's scene colours (`'light'`: the
   * light faces, edges and background) whatever the page's theme is, and
   * puts the page's back once the pixels are read; the live view never
   * shows the switch, since nothing draws to the screen in between.
   */
  captureView(options: Partial<ScreenshotOptions> & { look?: SceneLookName } = {}): Promise<Blob> {
    const { look, ...screenshot } = options;
    if (!look) {
      return captureScreenshot(this.ctx, screenshot);
    }
    try {
      return SceneLook.during(look, () => {
        this.rebuildSceneMesh();
        return captureScreenshot(this.ctx, screenshot);
      });
    } finally {
      this.rebuildSceneMesh();
    }
  }

  setParamsToggleHandler(fn: () => void): void {
    this.settingsPanel.setParamsToggleHandler(fn);
  }

  setParamsButtonVisible(visible: boolean): void {
    this.settingsPanel.setParamsButtonVisible(visible);
  }

  setParamsButtonActive(active: boolean): void {
    this.settingsPanel.setParamsButtonActive(active);
  }

  /** The viewport's section-views button: `fn` opens the menu off the button it receives. */
  setSectionButtonHandler(fn: (anchor: HTMLElement) => void): void {
    this.settingsPanel.setSectionHandler(fn);
  }

  setSectionButtonActive(active: boolean): void {
    this.settingsPanel.setSectionButtonActive(active);
  }

  lookAlongSketchNormal(plane: PlaneData): void {
    this.modeManager.enforceSketchNormal(plane);
  }


  /**
   * Everything a pointer on the canvas means to the 3D view — a tap, a
   * double tap, a long press, a hover — is read from pointer events by one
   * recogniser ({@link ViewerGestures}) and lands in the methods below. They
   * are what the canvas's `mouseup`, `dblclick`, `contextmenu`, `mousemove`
   * and `mouseleave` listeners used to do; the mouse events themselves are
   * no longer listened to.
   */
  private initGestures(): void {
    this.gestures = new ViewerGestures(this.ctx.renderer.domElement, {
      press: () => this.onCanvasPress(),
      release: (release) => this.onCanvasRelease(release),
      doubleTap: (at) => this.onCanvasDoubleTap(at),
      contextMenuArmed: () => this.contextMenuHandler !== null && !this.sketchOwnsPointer,
      contextMenu: (at) => this.onCanvasContextMenu(at),
      hover: (at) => this.onCanvasHover(at),
      hoverEnd: () => this.onCanvasHoverEnd(),
      pressHighlight: (at) => this.onCanvasPressHighlight(at),
    });
  }

  /** The first button of a pointer came up over the canvas: a click when `release.tap`. */
  private onCanvasRelease(release: GestureRelease): void {
    this.isPointerDown = false;
    if (!this.selectionHandler || this.sketchOwnsPointer) {
      return;
    }
    // A gizmo gesture (drag, handle click, typed commit) owns this click
    // completely — no selection, no highlight churn.
    if (this.clickIntercepted()) {
      return;
    }
    // A drag of a draggable part shouldn't double as a face-selection
    // click — otherwise a drop leaves a stray face/edge highlight on the
    // part. Clear any pre-existing highlight too in case it was set by an
    // earlier click. A claim that never moved IS a click on the part: it
    // falls through to the ordinary pick below, so faces and edges of
    // movable parts select (and measure) exactly like locked ones, with
    // the pick's instance id attaching the transform gizmo.
    const dropped = this.assemblyController?.consumeRecentDrag();
    if (dropped?.moved) {
      this.clearHighlight();
      this.clearHover();
      // The parts panel may have called assemblyController.highlightInstance
      // earlier (whole-instance tint via assemblyOriginalColor); viewer's
      // clearHighlight only handles selection/hover overlays, so clear the
      // controller's own tint too.
      this.assemblyController?.clearHighlight();
      // Suppress hover on the part the user just dropped — they're still
      // over it, and re-painting its face on the next move would look like
      // the highlight didn't clear. Cleared in updateHover as soon as the
      // cursor moves to a different instance or empty space.
      this.hoverSuppressForInstance = dropped.instanceId;
      this.selectionHandler(null, null, null, { additive: false });
      return;
    }
    if (!release.tap) {
      return; // was a drag, or a long press that opened the menu
    }

    const { clientX, clientY, kind } = release;
    this.clearHover();
    const result = this.pickAt(clientX, clientY);
    const modifiers: SelectionModifiers = {
      additive: clickIsAdditive(release, kind, result !== null),
      pointerKind: kind,
      clientX,
      clientY,
    };
    if (this.pickOverlayHolds(result, clientX, clientY)) {
      this.pickOverlay!.clickAt(clientX, clientY);
      return;
    }
    if (isPlanePick(result)) {
      this.standardPlanePickHandler?.(result.standardPlane);
      return;
    }
    if (isAxisPick(result)) {
      this.standardAxisPickHandler?.(result.standardAxis);
      return;
    }
    if (result) {
      if (result.connectorCandidates) {
        modifiers.connectorCandidates = result.connectorCandidates;
      }
      this.selectionHandler(result.shapeId, result.sub, result.instanceId ?? null, modifiers);
    } else {
      this.selectionHandler(null, null, null, modifiers);
    }
  }

  /**
   * A double click, or a finger's or a pen's double tap. The two single
   * selections have already been made by the time this arrives, so the
   * handler sees the selection as the clicks left it.
   */
  private onCanvasDoubleTap(at: GesturePoint): void {
    if (!this.doubleClickHandler || this.sketchOwnsPointer) {
      return;
    }
    const result = this.pickAt(at.clientX, at.clientY);
    // The two clicks already went to the overlay — the shape behind it is
    // not what was double-clicked.
    if (isDatumPick(result) || this.pickOverlayHolds(result, at.clientX, at.clientY)) {
      return;
    }
    this.doubleClickHandler(result?.shapeId ?? null, result?.sub ?? null);
  }

  /**
   * The context menu is asked for: a right click that was no drag, a pen's
   * barrel button, a finger or a pen held still. Returns whether the pointer
   * was on something a menu is offered for — what tells a long press that
   * opened one from a press that merely took its time — or, better, what
   * closes that menu again.
   */
  private onCanvasContextMenu(at: GesturePoint): boolean | (() => void) {
    if (!this.contextMenuHandler || this.sketchOwnsPointer) {
      return false;
    }
    const result = this.pickAt(at.clientX, at.clientY);
    if (isDatumPick(result) || this.pickOverlayHolds(result, at.clientX, at.clientY)) {
      return false;
    }
    const instanceId = result?.instanceId ?? null;
    // Called on empty space too: that is what closes a menu left open.
    const answered = this.contextMenuHandler(result?.shapeId ?? null, result?.sub ?? null, at.clientX, at.clientY, instanceId);
    if (result === null || answered === false) {
      return false;
    }
    return typeof answered === 'function' ? answered : true;
  }

  /** Walk up parents looking for an `instanceId` user-data marker. */
  private findInstanceIdForObject(obj: Object3D): string | null {
    return pickInstanceId(obj);
  }

  /**
   * Resolves an instance scope to a traversal root. Returns the live
   * controller-owned Group when the id is known, the whole scene when no id
   * is given, and null when the id was given but no longer exists (caller
   * should treat as "nothing to highlight").
   */
  private resolveScope(instanceId: string | null | undefined): Object3D | null {
    if (!instanceId) {
      return this.ctx.scene;
    }
    return this.assemblyController?.getInstanceGroup(instanceId) ?? null;
  }

  /** The raycast every pick query shares: candidates collected, hits by distance. */
  private castPick(clientX: number, clientY: number): {
    raycaster: Raycaster;
    faceTargets: Mesh[];
    faceHits: Intersection[];
    edgeHits: Intersection[];
    sketchWireHits: Intersection[];
    axisHits: Intersection[];
    planeHits: Intersection[];
    planeQuadHits: Intersection[];
    standardAxisHits: Intersection[];
  } {
    const rect = this.ctx.renderer.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;

    const raycaster = this.ctx.createPickingRaycaster(ndcX, ndcY);
    // How near a pick must be to a line depends on what is pointing: a
    // fingertip hides the edge it aims at, a pen lands a few pixels off its
    // tip. The pointer in use is the one that last pressed or hovered, which
    // is also who sent the mouse event that got us here. A mouse keeps the
    // band it always had (a Line2 threshold of exactly 8: 4.5 px on a model
    // edge, so a click 4 px off takes it and one 5 px off does not); a pen
    // still takes it 8 px off and a finger 12. Kept modest on purpose: an
    // edge inside its band outranks the face under the pointer (pickAt), so
    // every pixel of band is taken from the faces beside the edge, and a
    // face narrower than two bands can no longer be picked at all. Until the
    // target is shown before the lift, that is the price of a wider one.
    const kind = lastPointerKind();
    raycaster.params.Line = { threshold: this.computeEdgePickThreshold() * pickRadiusScale(kind) };
    raycaster.params.Line2 = { threshold: fatLineThresholdFor(edgePickRadiusPx(kind)) };

    const candidates = collectPickCandidates(this.ctx.scene, {
      sketchWires: this.pickSketchWires,
      axes: this.pickAxes,
      planes: this.pickPlanes,
    });

    const faceHits = candidates.faces.length > 0 ? raycaster.intersectObjects(candidates.faces, false) : [];
    const edgeHits = candidates.edges.length > 0 ? raycaster.intersectObjects(candidates.edges, false) : [];
    const sketchWireHits = candidates.sketchWires.length > 0
      ? raycaster.intersectObjects(candidates.sketchWires, false)
      : [];
    const axisHits = candidates.axes.length > 0 ? raycaster.intersectObjects(candidates.axes, false) : [];
    // Origin-plane quads participate only while shown (armed sketch mode).
    const planeTargets = this.standardPlanes.pickTargets;
    const planeHits = planeTargets.length > 0 ? raycaster.intersectObjects(planeTargets, false) : [];
    const planeQuadHits = candidates.planeQuads.length > 0
      ? raycaster.intersectObjects(candidates.planeQuads, false)
      : [];
    // World-axis lines participate only while shown (an armed axis slot).
    const standardAxisTargets = this.standardAxes.pickTargets;
    const standardAxisHits = standardAxisTargets.length > 0
      ? raycaster.intersectObjects(standardAxisTargets, false)
      : [];

    return {
      raycaster, faceTargets: candidates.faces, faceHits, edgeHits, sketchWireHits, axisHits, planeHits,
      planeQuadHits, standardAxisHits,
    };
  }

  /**
   * The connector gizmos under the cursor, nearest first — the assembly
   * controller's instance and world connectors while an assembly is on
   * screen, else the part scene's own drawn gizmos. Both measure through
   * {@link ConnectorGizmoPicker}, so a pick means the same thing in either.
   */
  private connectorCandidatesAt(clientX: number, clientY: number): ConnectorPickCandidate[] {
    const controller = this.assemblyController;
    if (controller?.getContainer().parent) {
      return controller.pickConnectorCandidatesAt(clientX, clientY);
    }
    const compiled = this.ctx.scene.getObjectByName('compiledMesh');
    if (!compiled) {
      return [];
    }
    return this.connectorPicker.candidatesAt(ConnectorGizmoPicker.gizmosIn(compiled, null), clientX, clientY);
  }

  /** How far, in CSS px, the world `point` is drawn from a client position. */
  private screenDistancePx(point: Vector3, clientX: number, clientY: number): number {
    const rect = this.ctx.renderer.domElement.getBoundingClientRect();
    const ndc = point.clone().project(this.ctx.camera);
    const x = rect.left + (ndc.x + 1) / 2 * rect.width;
    const y = rect.top + (1 - ndc.y) / 2 * rect.height;
    return Math.hypot(x - clientX, y - clientY);
  }

  /**
   * Whether `point` is visible from the camera: no occluder strictly in
   * front of it (beyond `tolerance` world units) along the sight line
   * through the point itself.
   */
  private isPointVisible(point: Vector3, occluders: Object3D[], tolerance: number): boolean {
    return pointIsVisible(point, occluders, tolerance, this.ctx.camera,
      (x, y) => this.ctx.createPickingRaycaster(x, y));
  }

  /**
   * Client-side raycaster picking across all shapes.  Returns the closest
   * front-facing face or edge hit together with its shapeId — or the
   * `plane()` quad or shown origin plane under the cursor where nothing else
   * is: a plane is the lowest-priority target and never hides anything
   * behind it (see {@link planeTakes}).
   */
  private pickAt(clientX: number, clientY: number): PickResult | null {
    // Connector gizmos render on top of everything (depth-test off), so while
    // a dialog has them armed a nearby gizmo outranks all raycast hits — the
    // vertex dots included, which a hole dialog arms alongside them.
    if (this.pickConnectors) {
      const candidates = this.connectorCandidatesAt(clientX, clientY);
      const connectorHit = candidates[0];
      if (connectorHit) {
        return {
          shapeId: connectorHit.connectorId,
          sub: { type: 'connector', index: 0 },
          instanceId: connectorHit.instanceId,
          ...(candidates.length > 1
            ? { connectorCandidates: candidates.map(c => ({ instanceId: c.instanceId, connectorId: c.connectorId })) }
            : {}),
        };
      }
    }
    // The vertex channel is opt-in. `pickFilter = 'vertex'` picks vertices
    // and nothing else; `pickVertices` tries the dots first and falls through
    // to the face/edge path when none is within reach.
    // The dots take the pick radius of the pointer in use (see castPick).
    if (this.pickFilter === 'vertex') {
      return this.vertexPicking?.pick(clientX, clientY, pickRadiusPxFor()) ?? null;
    }
    if (this._pickVertices) {
      const vertexHit = this.vertexPicking?.pick(clientX, clientY, pickRadiusPxFor()) ?? null;
      if (vertexHit) {
        return vertexHit;
      }
    }
    const camera = this.ctx.camera;
    const {
      faceTargets, faceHits, edgeHits, sketchWireHits, axisHits, planeHits, planeQuadHits, standardAxisHits,
    } = this.castPick(clientX, clientY);

    if (faceHits.length === 0 && edgeHits.length === 0 && sketchWireHits.length === 0
      && axisHits.length === 0 && planeHits.length === 0 && planeQuadHits.length === 0
      && standardAxisHits.length === 0) {
      return null;
    }

    // Sketch wires render on top of the model (no depth test), so a visible
    // wire is pickable regardless of face occlusion, and as thin targets
    // they outrank face hits within the line threshold.
    for (const wireHit of sketchWireHits) {
      const shapeId = this.findShapeIdForObject(wireHit.object);
      if (shapeId) {
        return { shapeId, sub: { type: 'sketch', index: 0 } };
      }
    }

    // Axis lines are thin construction guides usually floating off the
    // solid — like sketch wires they outrank face hits so picking one never
    // needs pixel-perfect aim against the geometry behind it.
    for (const axisHit of axisHits) {
      if (hitIsClipped(axisHit, (axisHit as { pointOnLine?: Vector3 }).pointOnLine ?? axisHit.point)) {
        continue;
      }
      const shapeId = this.findShapeIdForObject(axisHit.object);
      if (shapeId) {
        return { shapeId, sub: { type: 'axis', index: 0 } };
      }
    }

    // Pick the closest face hit whose triangle normal faces the camera. The
    // raycaster ignores material clipping, so a hit on the half a section
    // view removed is skipped — the screen shows what lies behind it. Once
    // a section view has cut a solid open, the first kept hit is what the
    // screen shows even when it is the inside of a far wall (back-facing).
    // A surface has no inside: its back side is on screen like its front.
    const viewDir = new Vector3();
    camera.getWorldDirection(viewDir);
    let bestFace: (typeof faceHits)[number] | undefined;
    for (const hit of faceHits) {
      if (hitIsClipped(hit)) {
        continue;
      }
      if (!hit.face || hitIsSectioned(hit) || hitIsOnSurface(hit)) {
        bestFace = hit;
        break;
      }
      const worldNormal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
      if (worldNormal.dot(viewDir) < 0) {
        bestFace = hit;
        break;
      }
    }

    // Edge visibility test: an edge candidate wins iff the closest point on
    // it is itself visible — no face strictly in front of that point along
    // the sight line through it (a plane hides nothing). Testing against
    // the cursor ray's own face hit instead rejects every concave edge: near
    // a shelled pocket's floor edge the cursor lands on an adjacent face
    // that really is closer than the corner, so only a sub-pixel band over
    // the line ever passed. Through the edge point the adjacent faces sit at
    // the edge's own depth, so a visible concave edge ties within tolerance
    // while an edge behind other geometry stays strictly occluded.
    const occluders: Object3D[] = faceTargets;
    // ~2px worth of world units: forgiving of tessellation putting an
    // adjacent face marginally in front of the edge polyline, while a real
    // occluder (a wall between camera and edge) still rejects the edge.
    const tolerance = this.computeEdgePickThreshold() / 4;
    if (this.pickFilter === 'all' || this.pickFilter === 'edge') {
      // While a dialog takes curves whole (its sketch wires are armed), a
      // curve of its own lying on the nearest edge wins over it, so the
      // visible hits behind the nearest are read too; any other pick is the
      // nearest visible edge.
      const curvesWhole = this.pickSketchWires;
      const visible: VisibleEdgeHit[] = [];
      // A mouse reads the hits as the raycaster lists them, as it always
      // has; the wider bands of a pen and a finger take the edge nearest
      // the tap (see nearestOnScreenFirst).
      const candidates = lastPointerKind() === 'mouse'
        ? edgeHits
        : nearestOnScreenFirst(edgeHits, point => this.screenDistancePx(point, clientX, clientY));
      for (const edgeHit of candidates) {
        const pointOnLine = pointOnLineOf(edgeHit);
        // An edge point on the half a section view removed is not on screen.
        if (hitIsClipped(edgeHit, pointOnLine)) {
          continue;
        }
        // A line that names no edge there (a ghost's outline) is nothing to pick.
        if (EntityGeometry.edgeIndexOfHit(edgeHit) === undefined) {
          continue;
        }
        if (this.isPointVisible(pointOnLine, occluders, tolerance) && this.findShapeIdForObject(edgeHit.object)) {
          visible.push({ hit: edgeHit, point: pointOnLine });
          if (!curvesWhole) {
            break;
          }
        }
      }
      const edge = chooseEdgeHit(visible, curvesWhole, tolerance)?.hit;
      if (edge) {
        return {
          shapeId: this.findShapeIdForObject(edge.object),
          sub: { type: 'edge', index: EntityGeometry.edgeIndexOfHit(edge) as number },
          instanceId: this.findInstanceIdForObject(edge.object),
        };
      }
    }

    // A shown world axis is a thin target like an edge: it outranks faces
    // wherever its closest point is visible (an axis running through a solid
    // is hidden inside it, and stays unpickable there). A visible solid edge
    // under the cursor has already won above — an edge lying on the axis
    // picks as the edge, which the dialogs resolve to the same line.
    for (const axisHit of standardAxisHits) {
      const axisId = this.standardAxes.axisIdFor(axisHit.object);
      if (axisId && this.isPointVisible(axisHit.point, occluders, tolerance)) {
        return { standardAxis: axisId };
      }
    }

    // Last of all the planes, only where nothing else is under the cursor,
    // whatever lies nearer the camera: a `plane()` quad, then an origin plane.
    const faceUnderCursor = bestFace !== undefined;
    if (planeTakes(planeQuadHits.length > 0, faceUnderCursor)) {
      const shapeId = this.findShapeIdForObject(planeQuadHits[0].object);
      if (shapeId) {
        return { shapeId, sub: { type: 'plane', index: 0 } };
      }
    }
    if (planeTakes(planeHits.length > 0, faceUnderCursor)) {
      const planeId = this.standardPlanes.planeIdFor(planeHits[0].object);
      if (planeId) {
        return { standardPlane: planeId };
      }
    }

    if (bestFace && this.pickFilter !== 'edge') {
      const mapping: number[] | undefined = bestFace.object.userData.faceMapping;
      if (!mapping || bestFace.faceIndex == null) {
        return null;
      }
      const faceIndex = mapping[bestFace.faceIndex];
      if (faceIndex == null) {
        return null;
      }
      const shapeId = this.findShapeIdForObject(bestFace.object);
      if (shapeId) {
        return {
          shapeId,
          sub: { type: 'face', index: faceIndex },
          instanceId: this.findInstanceIdForObject(bestFace.object),
        };
      }
    }

    return null;
  }

  private findShapeIdForObject(obj: Object3D): string | null {
    let cur: Object3D | null = obj;
    while (cur) {
      if (cur.userData.shapeId && !cur.userData.isMetaShape) {
        return cur.userData.shapeId as string;
      }
      cur = cur.parent;
    }
    return null;
  }

  toggleSketchMode(enable: boolean): void {
    // While a dialog holds sketch editing suspended, nothing else may
    // re-enable the mode manager — only resumeSketchEditing (which clears
    // the suspension first) hands sketch mode back. Without this, a region
    // reset on an edit session's rollback render re-enables the manager and
    // the next full render locks the camera back onto the sketch normal.
    this.modeManager.sketchEnabled = enable && !this.sketchEditingSuspended;
  }

  /**
   * Show the origin planes (xy/xz/yz) as pick targets — the armed sketch mode
   * offers them for a plane sketch. A click on one calls `onPick` instead of
   * the selection handler; scene faces in front of a plane keep their picks.
   * Re-showing while visible re-sizes the planes to the current scene.
   * `only` narrows the set to the planes named (the plane dialog keeps just
   * its chosen bases once its list is full): the others leave the scene and
   * stop picking, and naming none is a hide.
   */
  showStandardPlanes(
    onPick: (plane: StandardPlaneId) => void,
    opts: { only?: readonly StandardPlaneId[] } = {},
  ): void {
    const planes = opts.only ?? STANDARD_PLANE_IDS;
    if (planes.length === 0) {
      this.hideStandardPlanes();
      return;
    }
    const hovered = this.standardPlanes.hoveredPlane;
    this.standardPlanePickHandler = onPick;
    this.standardPlanes.show(this.ctx.scene, this.sceneBoundsForPlanes(), planes);
    this.releaseStandardPlaneCursor(hovered);
    this.ctx.requestRender();
  }

  hideStandardPlanes(): void {
    if (!this.standardPlanes.visible) {
      return;
    }
    const hovered = this.standardPlanes.hoveredPlane;
    this.standardPlanePickHandler = null;
    this.standardPlanes.hide();
    this.releaseStandardPlaneCursor(hovered);
    this.ctx.requestRender();
  }

  /**
   * A hovered quad that just left the scene (hidden, or narrowed out of the
   * shown subset) takes the pointer cursor it owned with it. The hover
   * handler resets the cursor only on a hover *change* it sees itself, and
   * this one happened under it.
   */
  private releaseStandardPlaneCursor(hoveredBefore: StandardPlaneId | null): void {
    if (hoveredBefore !== null && this.standardPlanes.hoveredPlane === null) {
      this.ctx.renderer.domElement.style.cursor = '';
    }
  }

  /**
   * World-space bounds of the geometry on screen (the assembly's instances
   * as posed, or the part), meta shapes excluded; null with nothing drawn.
   */
  getGeometryBounds(): Box3 | null {
    return this.sceneGeometryBounds();
  }

  private sceneBoundsForPlanes(): Box3 | null {
    return this.sceneGeometryBounds();
  }

  /**
   * Show the world axes (x/y/z) as pick targets — the armed axis slot of a
   * feature dialog offers them for a standard axis. A click on one calls
   * `onPick` instead of the selection handler; solid edges in front keep
   * their picks. Re-showing while visible re-sizes the axes to the current
   * scene. The default axes helper steps aside while they are shown.
   */
  showStandardAxes(onPick: (axis: StandardAxisId) => void): void {
    this.standardAxisPickHandler = onPick;
    this.standardAxes.show(this.ctx.scene, this.sceneGeometryBounds());
    this.modeManager.setDefaultAxesSuppressed(true);
    this.ctx.requestRender();
  }

  hideStandardAxes(): void {
    if (!this.standardAxes.visible) {
      return;
    }
    this.standardAxisPickHandler = null;
    this.standardAxes.hide();
    this.modeManager.setDefaultAxesSuppressed(false);
    this.ctx.requestRender();
  }

  /** Tint the dialog's chosen world axes at full strength (no-op while hidden). */
  setSelectedStandardAxes(axes: readonly StandardAxisId[]): void {
    if (this.standardAxes.setSelected(axes)) {
      this.ctx.requestRender();
    }
  }

  /**
   * Bounds of whatever geometry is mounted right now — the assembly
   * container in assembly mode, the compiled part mesh otherwise. Every
   * "measure the scene" path goes through here so none of them can go
   * blind in one mode (fit-to-view used to read only `compiledMesh`, which
   * the assembly render removes, so the button was a no-op on assemblies).
   */
  private sceneGeometryBounds(): Box3 | null {
    return sceneGeometryBounds(this.ctx.scene, this.assemblyController?.getContainer() ?? null);
  }

  /**
   * World-space bounds of the given shapes as drawn (meta shapes excluded),
   * or null when none of them is on screen — the translate dialog stands its
   * gizmo at the center of the solids it moves.
   */
  shapeBounds(shapeIds: Iterable<string>): Box3 | null {
    const root = findGeometryRoot(this.ctx.scene, this.assemblyController?.getContainer() ?? null);
    if (!root) {
      return null;
    }
    const wanted = new Set(shapeIds);
    const parts: Box3[] = [];
    const visit = (node: Object3D): void => {
      if (node.userData.isMetaShape) {
        return;
      }
      if (wanted.has(node.userData.shapeId)) {
        parts.push(geometryBoundsOf(node));
        return;
      }
      for (const child of node.children) {
        visit(child);
      }
    };
    visit(root);
    const box = unionBox(parts);
    return box.isEmpty() ? null : box;
  }

  /**
   * Temporarily leave sketch editing while the scene still ends with a
   * sketch: restore the free 3D camera, unlock the projection, and rebuild
   * the mesh un-ghosted so faces can be picked (the sketch-on-face flow from
   * inside a sketch). {@link resumeSketchEditing} undoes it; scene updates
   * arriving while suspended stay in the default mode.
   *
   * With `keepCamera` the view stays exactly where it is (the projection
   * tool): the camera, its rotation lock, the grid and the datum axes remain
   * the sketch's, and only the mesh un-ghosts for 3D picking. The user frees
   * the camera through the Lock-camera toggle when a pick is out of sight.
   */
  suspendSketchEditing(opts: { keepCamera?: boolean } = {}): void {
    this.modeManager.sketchEnabled = false;
    this.sketchEditingSuspended = true;
    this.renderedWhileSuspended = false;
    this.sketchCameraHeld = !!opts.keepCamera && this.modeManager.isSketchMode;
    this.activeSketchId = null;
    if (!this.sketchCameraHeld) {
      if (this.modeManager.isSketchMode) {
        this.modeManager.enterDefaultMode();
      }
      this.settingsPanel.setProjectionLocked(false);
      this.settingsPanel.setSectionButtonVisible(true);
    }
    this.syncSectionViewVisible();
    this.clearHover();
    this.rebuildSceneMesh();
  }

  /**
   * Aim the camera down a sketch plane and hold it there while a 2D edit
   * dialog owns the view (the text edit): sketch editing itself stays
   * suspended — no toolbar, no sketch dialog — but the camera behaves like
   * sketch mode's, swung along the normal with rotation locked per the
   * user's "Lock camera" setting. {@link releaseSketchCamera} undoes the
   * hold; the render that follows the edit re-runs the real mode transition.
   */
  holdSketchCamera(plane: PlaneData): void {
    const cc = this.ctx.cameraControls;
    const normal = new Vector3(plane.normal.x, plane.normal.y, plane.normal.z);
    const yDir = new Vector3(plane.yDirection.x, plane.yDirection.y, plane.yDirection.z);

    const tgt = new Vector3();
    cc.getTarget(tgt);
    const camPos = tgt.clone().add(normal.clone().multiplyScalar(sketchCameraDistance()));

    this.ctx.flyTo(camPos, tgt, yDir);

    cc.getTarget(this.ctx.controls.target);
    this.ctx.gizmo.target = this.ctx.controls.target;

    this.ctx.setRotationLocked(viewerSettings.current.sketchLockCamera);
  }

  /** Undo {@link holdSketchCamera}: unlock rotation and restore the world up. */
  releaseSketchCamera(): void {
    this.ctx.setRotationLocked(false);
    this.ctx.setCameraUp(Object3D.DEFAULT_UP);
  }

  /**
   * Re-enable sketch editing after {@link suspendSketchEditing}. With
   * `immediate`, re-run the mode transition against the current scene now
   * (the cancel path); without, the next scene render performs it (the
   * applied path — a render of the new sketch is already on its way).
   */
  resumeSketchEditing(immediate: boolean): void {
    this.modeManager.sketchEnabled = true;
    this.sketchEditingSuspended = false;
    this.renderedWhileSuspended = false;
    this.sketchCameraHeld = false;
    if (immediate && this.sceneObjects) {
      // Replay the last render as it arrived: re-running a rollback as a full
      // render would let a rolled-back sketch grab the camera.
      this.updateView(this.sceneObjects, this.lastRenderIsRollback, this.lastRenderStop);
    }
  }

  updateView(sceneObjects: SceneObjectRender[], isRollback = false, rollbackStop?: number): void {
    if (this.shownKeys.size > 0 && sceneObjects !== this.sceneObjects) {
      this.shownKeys = carryShownKeys(this.shownKeys, this.sceneObjects, sceneObjects);
    }
    if (this.hiddenRowKeys.size > 0 && sceneObjects !== this.sceneObjects) {
      this.hiddenRowKeys = carryShownKeys(this.hiddenRowKeys, this.sceneObjects, sceneObjects);
    }
    if (this.hiddenImageKeys.size > 0 && sceneObjects !== this.sceneObjects) {
      this.hiddenImageKeys = carryShownKeys(this.hiddenImageKeys, this.sceneObjects, sceneObjects);
      this.referenceImage.setHidden(this.hiddenImageKeys);
    }
    this.sceneObjects = sceneObjects;
    this.lastRenderIsRollback = isRollback;
    this.lastRenderStop = rollbackStop;
    // Sketch editing suspended: this render draws the scene as a plain 3D one,
    // whatever it ends in. A resume that expected to hand its mode transition
    // to this render has to make it itself — see {@link missedSketchRender}.
    if (!isRollback && this.sketchEditingSuspended) {
      this.renderedWhileSuspended = true;
    }
    this.highlightedShapeId = null;
    this.highlightedSolidShapeIds = [];
    this.highlightedEntities = [];
    this.highlightedPlaneQuads = [];
    this.hoverState = null;
    // The marks drawn over the bodies go with the selection and the hover.
    // Taken off here, not left to the old tree being thrown away: an
    // assembly's instance groups are only set aside by this render, and
    // would come back with a mark nothing knows of still drawn in them.
    Viewer.discardOverlays(this.highlightOverlays);
    this.highlightOverlays = [];
    Viewer.discardOverlays(this.hoverOverlays);
    this.hoverOverlays = [];
    this.vertexPicking?.setSelected([]);
    this.vertexPicking?.setEmphasized(null);
    this.vertexPicking?.setHover(null);
    this.ctx.renderer.domElement.style.cursor = '';

    this.removeCompiledMesh();
    // Detach the assembly controller's group from the scene but keep its
    // instance state so a part → assembly → part round-trip preserves the
    // poses the user dragged. The controller's clear() is reserved for
    // genuine assembly teardown (handled inside updateAssemblyView when the
    // file changes — see clearAssemblyState).
    if (this.assemblyController) {
      const container = this.assemblyController.getContainer();
      if (container.parent) {
        container.parent.remove(container);
      }
      // Drop any per-instance hover-revealed connectors so they don't
      // resurface when the user re-enters assembly mode.
      this.assemblyController.setHoveredInstance(null);
      // A drag in flight (or an unconsumed drop flag) must not survive into
      // the part view — it would pin isDragGestureActive() true and swallow
      // the first click via consumeRecentDrag().
      this.assemblyController.cancelPointerGesture();
    }

    // This render opened a sketch — entered sketch mode, or switched it to
    // another sketch — rather than editing the one already open.
    let sketchOpened = false;
    if (!isRollback) {
      const activeObject = findActiveSketch(sceneObjects);

      // A disabled mode manager (suspendSketchEditing) makes
      // a trailing sketch render like any other scene — no camera lock, no
      // ghosting — so faces stay pickable in the free 3D view. A trailing
      // sketch that carries `.close()` never enters (findActiveSketch).
      if (activeObject?.object?.plane && this.modeManager.sketchEnabled) {
        const sketchKey = sketchIdentityKey(sceneObjects, activeObject);
        if (!this.modeManager.isSketchMode) {
          this.modeManager.enterSketchMode(activeObject.object.plane);
          sketchOpened = this.modeManager.isSketchMode;
        } else {
          this.modeManager.enforceSketchNormal(activeObject.object.plane);
          sketchOpened = sketchKey !== this.openSketchKey;
        }
        this.openSketchKey = sketchKey;
        this.activeSketchId = activeObject.id;
        this.settingsPanel.setProjectionLocked(true);
        this.settingsPanel.setSectionButtonVisible(false);
      } else if (this.sketchCameraHeld && activeObject?.object?.plane) {
        // A suspension holding the sketch view: draw as plain 3D, move nothing.
        this.activeSketchId = null;
      } else {
        this.sketchCameraHeld = false;
        this.activeSketchId = null;
        this.openSketchKey = null;
        this.modeManager.enterDefaultMode();
        this.settingsPanel.setProjectionLocked(false);
        this.settingsPanel.setSectionButtonVisible(true);
        this.lastFitBox = null;
      }
    } else {
      // A disabled mode manager (an edit session's pre-statement rollback)
      // keeps the rolled-back scene un-ghosted even when the stop lands on a
      // sketch — the session is there to pick geometry, not edit the sketch.
      this.activeSketchId = this.modeManager.sketchEnabled
        ? this.findRollbackActiveSketchId(sceneObjects, rollbackStop)
        : null;
    }

    const mesh = buildSceneMesh(sceneObjects, this.activeSketchId, this.ctx.camera, isRollback, this.shownIds(), this.hiddenIds());
    this.ctx.scene.add(mesh);
    this.syncReferenceImages(sceneObjects);
    this.applyShapeOverridesAndPrune(sceneObjects);
    this.applyConnectorVisibility();
    this.applyConnectorScales();

    if (this.activeSketchId) {
      this.applySketchModeGhosting();
    }

    // Section view: offer the toggles this scene's sketch owns, and apply the
    // clipping when in sketch mode.
    this.syncSectionViewVisible();
    if (this.modeManager.isSketchMode) {
      this.sectionViewControl?.setActive(viewerSettings.current.sectionView);
      if (viewerSettings.current.sectionView) {
        this.applySectionView();
      }
    }

    // Auto-fit on first render (or after a unit change), under an `auto`
    // framing policy (skip if the viewport barely changed), and when a sketch
    // opens — always then: the camera has just swung down a new plane, so the
    // last fit no longer describes what is on screen. Never as an open sketch
    // is edited: the camera stays where the user put it, and the fit-to-view
    // button re-frames on demand.
    const autoRefit = this.fitPolicy.refit === 'auto' && !this.cameraIsTheVisitors;
    if (autoRefit || !this.hasRendered || sketchOpened) {
      const parts = geometryPartsOf(mesh);
      const box = unionBox(parts);
      if (!box.isEmpty() && (sketchOpened || this.shouldAutoFit(box))) {
        this.frameScene(box, this.fitPolicy, true, parts);
        this.lastFitBox = box.clone();
        this.hasRendered = true;
      }
    }
    if (!this.hasRendered && this.modeManager.isSketchMode) {
      this.hasRendered = true;
    }

    this.notifySceneMesh();
    this.ctx.requestRender();
  }

  highlightInstance(instanceId: string): void {
    this.assemblyController?.highlightInstance(instanceId, themeColors.highlightColor.getHex());
  }

  highlightMate(mate: SerializedAssemblyMate): void {
    this.assemblyController?.highlightMate(mate, themeColors.highlightColor.getHex());
  }

  /** Highlight several mates at once — a relation's two coupled joints. */
  highlightMates(mates: SerializedAssemblyMate[]): void {
    this.assemblyController?.highlightMates(mates, themeColors.highlightColor.getHex());
  }

  clearInstanceHighlight(): void {
    this.assemblyController?.clearHighlight();
  }

  setInstanceVisibility(instanceId: string, visible: boolean): void {
    this.assemblyController?.setInstanceVisible(instanceId, visible);
    this.notifySceneMesh();
  }

  isInstanceVisible(instanceId: string): boolean {
    return this.assemblyController?.isInstanceVisible(instanceId) ?? true;
  }

  /** The parts panel's Transparency… slider: fade one instance live (display only). */
  previewInstanceTransparency(instanceId: string, transparency: number): void {
    this.assemblyController?.previewInstanceTransparency(instanceId, transparency);
  }

  /** The slider closed — see {@link AssemblyController.endInstanceTransparencyPreview}. */
  endInstanceTransparencyPreview(instanceId: string, untilRender: boolean): void {
    this.assemblyController?.endInstanceTransparencyPreview(instanceId, untilRender);
  }

  getInstanceTransparency(instanceId: string): number {
    return this.assemblyController?.getInstanceTransparency(instanceId) ?? 0;
  }

  setInstanceDragReleaseHandler(handler: InstanceDragReleaseHandler | null): void {
    this.pendingDragReleaseHandler = handler;
    this.assemblyController?.setDragReleaseHandler(handler);
  }

  setSolverUpdateHandler(handler: SolverUpdateHandler | null): void {
    this.pendingSolverUpdateHandler = handler;
    this.assemblyController?.setSolverUpdateHandler(handler);
  }

  setDragValueHandler(handler: DragValueHandler | null): void {
    this.pendingDragValueHandler = handler;
    this.assemblyController?.setDragValueHandler(handler);
  }

  /** Register a click interceptor (see the field doc); returns its remover. */
  addClickInterceptor(fn: () => boolean): () => void {
    this.clickInterceptors.add(fn);
    return () => {
      this.clickInterceptors.delete(fn);
    };
  }

  /** Register a hover suppressor (see the field doc); returns its remover. */
  addHoverSuppressor(fn: () => boolean): () => void {
    this.hoverSuppressors.add(fn);
    return () => {
      this.hoverSuppressors.delete(fn);
    };
  }

  /**
   * Install (or, with null, remove) the layer of pick targets a dialog draws
   * over the scene. Its targets are see-through, so they share the pointer
   * with the scene instead of suspending its picking: a target under the
   * pointer takes the hover and the click ahead of the face behind it — or
   * of nothing at all — while the finer scene picks (an edge, a vertex, a
   * sketch wire, an axis, a datum) keep theirs. Everywhere else the scene
   * picks as usual.
   */
  setPickOverlay(overlay: PickOverlay | null): void {
    if (this.pickOverlay === overlay) {
      return;
    }
    this.releasePickOverlayHover();
    this.pickOverlay = overlay;
  }

  /** The overlay, not the scene pick `result`, owns the pointer at this position. */
  private pickOverlayHolds(result: PickResult | null, clientX: number, clientY: number): boolean {
    return this.pickOverlay !== null && !outranksPickOverlay(result) && this.pickOverlay.contains(clientX, clientY);
  }

  /** Move the overlay's hover to the pointer; true when the overlay holds it. */
  private hoverPickOverlay(result: PickResult | null, clientX: number, clientY: number): boolean {
    if (!this.pickOverlayHolds(result, clientX, clientY)) {
      this.releasePickOverlayHover();
      return false;
    }
    // Nothing of the scene stays lit under a pointer the overlay holds.
    if (this.hoverState) {
      this.clearSceneHover();
    }
    this.pickOverlay!.hoverAt(clientX, clientY);
    this.pickOverlayHovered = true;
    this.ctx.renderer.domElement.style.cursor = 'pointer';
    return true;
  }

  private releasePickOverlayHover(): void {
    if (!this.pickOverlayHovered) {
      return;
    }
    this.pickOverlayHovered = false;
    this.pickOverlay?.clearHover();
    this.ctx.renderer.domElement.style.cursor = '';
  }

  private clickIntercepted(): boolean {
    let intercepted = false;
    for (const fn of this.clickInterceptors) {
      // Every interceptor sees the click: each consumes its own state.
      intercepted = fn() || intercepted;
    }
    return intercepted;
  }

  private hoverSuppressed(): boolean {
    for (const fn of this.hoverSuppressors) {
      if (fn()) {
        return true;
      }
    }
    return false;
  }

  /** Subscribe to geometry-tree changes (see `sceneMeshListeners`); returns the unsubscribe. */
  subscribeSceneMesh(fn: () => void): () => void {
    this.sceneMeshListeners.add(fn);
    return () => {
      this.sceneMeshListeners.delete(fn);
    };
  }

  private notifySceneMesh(): void {
    for (const fn of this.sceneMeshListeners) {
      fn();
    }
  }

  /** The geometry root a section view clips: the assembly container when mounted, else the compiled mesh. */
  get geometryRoot(): Object3D | null {
    return findGeometryRoot(this.ctx.scene, this.assemblyController?.getContainer() ?? null);
  }

  get isSketchMode(): boolean {
    return this.modeManager.isSketchMode;
  }

  /**
   * Sketch mode owns the pointer — the 3D hover/pick channels stand down —
   * unless a suspension is only holding its camera for a 3D pick.
   */
  private get sketchOwnsPointer(): boolean {
    return this.modeManager.isSketchMode && !this.sketchCameraHeld;
  }

  /**
   * The live assembly controller — created lazily on the first assembly
   * render and rebuilt never, but callers must still re-read it per use
   * rather than caching (it is null until then).
   */
  getAssemblyController(): AssemblyController | null {
    return this.assemblyController;
  }

  updateAssemblyView(sceneObjects: SceneObjectRender[], assembly: SerializedAssembly): void {
    // The render result contains every Part declared in the file, including
    // ones never passed to `insert(...)` (calling `getExtrusion('80x160', …)`
    // for its side-effect of registering the Part in the scene puts it in
    // the result). Drop those subtrees so a stray `rebuildSceneMesh()` (theme
    // change, region pick) can't materialize an un-inserted part at world
    // origin, and so the controller's part-template map / connector lookup
    // doesn't waste time on them.
    sceneObjects = filterToReferencedParts(sceneObjects, assembly.instances);
    if (this.shownKeys.size > 0) {
      this.shownKeys = carryShownKeys(this.shownKeys, this.sceneObjects ?? [], sceneObjects);
    }
    if (this.hiddenRowKeys.size > 0) {
      this.hiddenRowKeys = carryShownKeys(this.hiddenRowKeys, this.sceneObjects ?? [], sceneObjects);
    }
    this.sceneObjects = sceneObjects;
    // The render wipes the selection and the hover. The controller keeps the
    // groups of unchanged instances (S6b), so their marks are taken off here
    // — not left to the groups being thrown away.
    this.clearHighlightState({ render: false });
    this.removeHoverDecorations();
    this.hoverState = null;

    this.removeCompiledMesh();
    this.activeSketchId = null;
    this.referenceImage.sync([]);
    this.modeManager.enterDefaultMode();
    this.settingsPanel.setProjectionLocked(false);
    this.settingsPanel.setSectionButtonVisible(true);

    if (!this.assemblyController) {
      this.assemblyController = new AssemblyController(
        this.ctx.renderer,
        this.ctx.camera,
        () => this.ctx.requestRender(),
        (ndcX, ndcY) => this.ctx.createPickingRaycaster(ndcX, ndcY),
      );
      this.assemblyController.setDragReleaseHandler(this.pendingDragReleaseHandler);
      this.assemblyController.setSolverUpdateHandler(this.pendingSolverUpdateHandler);
      this.assemblyController.setDragValueHandler(this.pendingDragValueHandler);
      // When a claimed pointer turns into a drag (first move past the
      // threshold), eagerly clear any face/edge/instance highlight that was
      // set earlier (e.g. by a prior click or parts-panel row). Otherwise it
      // would visually "stick" through the drag and the user would see the
      // just-dropped part still highlighted. A click that never moves keeps
      // its selection — it is a pick.
      this.assemblyController.setDragClaimHandler(() => {
        // Cancel any hover RAF that was scheduled by a move fired
        // before the drag began — otherwise its callback runs mid-drag and
        // paints a face overlay on the part we're currently dragging.
        if (this.hoverRafId !== null) {
          cancelAnimationFrame(this.hoverRafId);
          this.hoverRafId = null;
        }
        this.clearHighlight();
        this.clearHover();
        this.assemblyController?.clearHighlight();
        if (this.selectionHandler) {
          this.selectionHandler(null, null, null, { additive: false });
        }
      });
    }
    const container = this.assemblyController.getContainer();
    if (!container.parent) {
      this.ctx.scene.add(container);
    }

    // Scene ids are new every render: hand the eye's rows over before the
    // update builds the instance groups from them.
    this.assemblyController.setRowDisplay(this.shownIds(), this.hiddenIds(), { rebuild: false });
    this.assemblyController.update(sceneObjects, assembly);

    if (!this.hasRendered || (this.fitPolicy.refit === 'auto' && !this.cameraIsTheVisitors)) {
      const parts = geometryPartsOf(this.assemblyController.getContainer());
      const box = unionBox(parts);
      if (!box.isEmpty() && this.shouldAutoFit(box)) {
        this.frameScene(box, this.fitPolicy, true, parts);
        this.lastFitBox = box.clone();
        this.hasRendered = true;
      }
    }

    this.notifySceneMesh();
    this.ctx.requestRender();
  }

  highlightShape(shapeId: string, instanceId: string | null = null): void {
    this.clearHighlight();
    this.applyShapeHighlight(shapeId, instanceId);
    this.highlightedShapeId = shapeId;
    this.highlightedInstanceId = instanceId;
    this.highlightedEntities = [];
    this.ctx.render();
  }

  /** Tint one whole shape (all faces of a body, or its edges) in place. */
  private applyShapeHighlight(shapeId: string, instanceId: string | null = null, tint: Color | null = null): void {
    const part = this.findShapeById(shapeId);
    if (!part) return;

    const scope = this.resolveScope(instanceId);
    if (!scope) return;
    const group = this.findMeshByShapeId(shapeId, scope);
    if (!group) return;

    const isFaceHighlight = part.shapeType === 'solid' || part.shapeType === 'surface' || part.shapeType === 'face';

    group.traverse((child) => {
      if (!(child as any).material) return;

      // A fat line is a mesh too: the body's edge lines, and an edge's mark
      // drawn over them, which keeps the colour it was given.
      const isEdge = (child as LineSegments).isLine || child.userData.isEdgeLine || child.userData.isEdgeOverlay;

      if (isFaceHighlight && child instanceof Mesh && !isEdge) {
        const mat = (child as any).material;
        child.userData.originalColor = mat.color.getHex();
        mat.color.set(tint ?? themeColors.highlightColor);
        if (mat.opacity < 1 || mat.transparent) {
          child.userData.originalOpacity = mat.opacity;
          child.userData.originalTransparent = mat.transparent;
          mat.opacity = 1;
          mat.transparent = false;
        }
      } else if (!isFaceHighlight && isEdge) {
        child.userData.originalColor = (child as any).material.color.getHex();
        (child as any).material.color.set(themeColors.highlightColor);
        child.userData.originalLineWidth = (child as any).material.linewidth;
        (child as any).material.linewidth = HIGHLIGHT_EDGE_LINE_WIDTH;
        if ((child as any).material.opacity < 1) {
          child.userData.originalOpacity = (child as any).material.opacity;
          (child as any).material.opacity = 1;
        }
      }
    });
  }

  /**
   * Enlarge part-view connector gizmos (a timeline row's "show me" — one
   * connector, or a copy row's whole family), replacing any previous
   * highlight. Mirrors the assembly controller's hover feedback: the
   * multiplier rides the gizmo's userData because its scale is re-derived
   * from the camera on every draw.
   */
  highlightConnector(connectorIds: readonly string[]): void {
    this.clearHighlight();
    this.highlightedConnectorIds = new Set(connectorIds);
    this.applyConnectorScales();
    this.applyConnectorVisibility();
    this.ctx.render();
  }

  /**
   * Arm or disarm connector picking in a part scene — the part dialogs'
   * form of the mate dialog's channel (the Copy dialog's connector targets
   * and axis). Armed, gizmos are screen-pickable ({@link pickConnectors})
   * and, with `reveal` (the default), every connector gizmo shows whatever
   * the Connectors toggle or a hidden host says, so the pick set is
   * complete — as mate picking reveals every connector in an assembly.
   * `reveal: false` picks only the gizmos already on screen (a dialog that
   * takes none, but explains why when one is clicked). Disarmed, both drop,
   * along with any hover enlargement.
   */
  setConnectorPicking(armed: boolean, opts: { reveal?: boolean } = {}): void {
    this.pickConnectors = armed;
    const reveal = armed && (opts.reveal ?? true);
    if (!armed) {
      this.setHoveredConnector(null);
      this.setPickedConnectors([]);
    }
    if (reveal !== this.revealAllConnectors) {
      this.revealAllConnectors = reveal;
      this.applyConnectorVisibility();
      this.ctx.requestRender();
    }
  }

  /**
   * The connectors filling an open part dialog's slots — the connector
   * sibling of the whole-solid selection highlight — drawn enlarged until
   * the dialog clears them. Scene ids: the dialog re-sends the set after
   * every render, whose connectors re-mint theirs. Not cleared by
   * {@link clearHighlight}; disarming connector picking drops them.
   */
  setPickedConnectors(connectorIds: readonly string[]): void {
    const next = new Set(connectorIds);
    if (next.size === this.pickedConnectorIds.size && [...next].every(id => this.pickedConnectorIds.has(id))) {
      return;
    }
    this.pickedConnectorIds = next;
    this.applyConnectorScales();
    this.applyConnectorVisibility();
    this.ctx.requestRender();
  }

  /**
   * Hover feedback on a connector gizmo while picking — the assembly
   * controller's in an assembly, the part view's own otherwise (`null`
   * clears). Held as an id, so a render that rebuilt the gizmos keeps it.
   * The viewport's own hover drives it; a "which connector?" menu row
   * previews its connector through it too.
   */
  setHoveredConnector(connectorId: string | null): void {
    const controller = this.assemblyController;
    if (controller?.getContainer().parent) {
      controller.setHighlightedConnector(connectorId);
      return;
    }
    if (this.hoveredConnectorId === connectorId) {
      return;
    }
    this.hoveredConnectorId = connectorId;
    this.applyConnectorScales();
    this.ctx.requestRender();
  }

  /**
   * Part-view connector gizmos follow the "Connectors" view toggle; a
   * timeline "show me" highlight always reveals its own gizmos so the row
   * still points at something, and an armed connector slot reveals them all
   * ({@link setConnectorPicking}). Assembly instances manage their own
   * connectors (AssemblyController.applyConnectorVisibility), so only the
   * compiled part mesh is walked here.
   */
  private applyConnectorVisibility(): void {
    const compiled = this.ctx.scene.getObjectByName('compiledMesh');
    if (!compiled) {
      return;
    }
    const show = viewerSettings.current.showConnectors;
    const hiddenShapeIds = this.shapeState.hiddenShapeIds();
    compiled.traverse((child) => {
      if (child.userData.isConnector !== true) {
        return;
      }
      // A connector goes with its body: hidden from the shapes panel, the
      // body takes its connectors along (a fillet after the connector still
      // maps to the rendered solid — the host ids are lineage-resolved).
      child.visible = this.revealAllConnectors
        || this.highlightedConnectorIds.has(child.userData.connectorId)
        || this.pickedConnectorIds.has(child.userData.connectorId)
        || (show && !connectorHostHidden(child.userData.hostShapeIds, hiddenShapeIds));
    });
  }

  /**
   * Sync every part-view gizmo's scale multiplier: a "show me" highlight and
   * a dialog's picks draw at {@link CONNECTOR_SHOW_SCALE}, the hovered pick
   * at the hover factor, the rest at 1.
   */
  private applyConnectorScales(): void {
    this.ctx.scene.traverse((child) => {
      if (child.userData.isConnector !== true) {
        return;
      }
      const gizmo = child.children[0];
      if (!gizmo) {
        return;
      }
      const id = child.userData.connectorId;
      gizmo.userData.highlight = this.highlightedConnectorIds.has(id) || this.pickedConnectorIds.has(id)
        ? CONNECTOR_SHOW_SCALE
        : id === this.hoveredConnectorId ? CONNECTOR_HOVER_SCALE : 1;
    });
  }

  /**
   * Show shapes that have no mesh in the scene — an `expose(…)` row's
   * published selection, which the exposure hides from the display — as a
   * highlight overlay built straight from their mesh data. Replaces any
   * previous highlight; cleared with the rest by clearHighlight.
   */
  highlightDetachedShapes(parts: SceneObjectPart[]): void {
    this.clearHighlight();
    const color = '#' + themeColors.highlightColor.getHexString();
    for (const part of parts) {
      let group: Group | undefined;
      switch (part.shapeType) {
        case 'face':
        case 'solid':
        case 'surface':
          group = new FaceMesh(part, { color });
          break;
        case 'edge':
        case 'wire':
          group = new EdgeMesh(part, { color, lineWidth: HIGHLIGHT_EDGE_LINE_WIDTH });
          break;
      }
      if (!group) {
        continue;
      }
      group.traverse((child) => {
        child.userData.isMetaShape = true;
        child.renderOrder = 1.5;
      });
      this.ctx.scene.add(group);
      this.detachedHighlightGroups.push(group);
    }
    this.ctx.render();
  }

  clearHighlight(): void {
    this.clearHighlightState();
    if (this.highlightRevealedKeys.size > 0) {
      this.highlightRevealedKeys = new Set();
      this.rebuildSceneMesh();
    }
  }

  /**
   * Drop every highlight; the rows a highlight revealed stay drawn (the
   * caller decides). Draws a frame without it unless `render` is false (a
   * scene update draws its own).
   */
  private clearHighlightState({ render = true }: { render?: boolean } = {}): void {
    if (!this.highlightedShapeId && this.highlightedEntities.length === 0
      && this.highlightedSketchWires.length === 0 && this.highlightOverlays.length === 0
      && this.highlightedSolidShapeIds.length === 0 && this.highlightedPlaneQuads.length === 0
      && this.highlightedConnectorIds.size === 0 && this.detachedHighlightGroups.length === 0) {
      return;
    }

    if (this.highlightedConnectorIds.size > 0) {
      this.highlightedConnectorIds = new Set();
      this.applyConnectorScales();
      this.applyConnectorVisibility();
    }
    for (const group of this.detachedHighlightGroups) {
      group.parent?.remove(group);
      group.traverse((child) => {
        const drawable = child as Mesh;
        drawable.geometry?.dispose();
        (drawable.material as Material | undefined)?.dispose();
      });
    }
    this.detachedHighlightGroups = [];

    this.ctx.scene.traverse((child) => {
      if (child.userData.originalColor !== undefined) {
        (child as any).material.color.setHex(child.userData.originalColor);
        delete child.userData.originalColor;
      }
      if (child.userData.originalOpacity !== undefined) {
        (child as any).material.opacity = child.userData.originalOpacity;
        delete child.userData.originalOpacity;
      }
      if (child.userData.originalTransparent !== undefined) {
        (child as any).material.transparent = child.userData.originalTransparent;
        delete child.userData.originalTransparent;
      }
      if (child.userData.originalLineWidth !== undefined) {
        (child as any).material.linewidth = child.userData.originalLineWidth;
        delete child.userData.originalLineWidth;
      }
    });

    Viewer.discardOverlays(this.highlightOverlays);
    this.highlightOverlays = [];

    this.highlightedShapeId = null;
    this.highlightedInstanceId = null;
    this.highlightedSolidShapeIds = [];
    this.highlightedEntities = [];
    this.highlightedSketchWires = [];
    this.highlightedPlaneQuads = [];
    this.vertexPicking?.setSelected([]);
    if (render) {
      this.ctx.render();
    }
  }

  /**
   * Highlight a set of faces/edges at once (e.g. a measure selection), plus
   * optionally whole sketch wires by shape id (a create dialog's selected
   * sketch inputs), whole solids by shape id (a copy dialog's selected
   * targets) and construction-plane quads by shape id (a plane dialog's
   * chosen plane bases). Replaces any previous highlight. In assembly scenes
   * `instanceId` scopes the face/edge highlights to that instance's group.
   */
  highlightEntities(
    entities: SelectedEntity[],
    sketchWireShapeIds: string[] = [],
    solidShapeIds: string[] = [],
    planeQuadShapeIds: string[] = [],
    instanceId: string | null = null,
    options: {
      /**
       * A colour in place of the theme's highlight for the faces and whole
       * solids — the Color dialog's live paint; edges and wires keep the
       * highlight colour, so a tinted pick still reads as selected.
       */
      tint?: string;
    } = {},
  ): void {
    this.clearHighlightState();
    const tint = options.tint ? new Color(options.tint) : null;
    // A consumed sketch's wire, axis line or plane quad has no mesh until
    // its row is drawn: reveal the rows these shapes belong to first, then
    // highlight.
    const reveal = this.keysOfHiddenShapes([...sketchWireShapeIds, ...planeQuadShapeIds]);

    if (reveal.size !== this.highlightRevealedKeys.size || [...reveal].some(k => !this.highlightRevealedKeys.has(k))) {
      this.highlightRevealedKeys = reveal;
      this.rebuildSceneMesh();
    }
    this.highlightedInstanceId = instanceId;
    for (const entity of entities) {
      // An entity's own instance wins over the call-wide one: a measure
      // selection spans instances, and a shared part's clones must not all
      // light up for one pick.
      const scopeId = entity.instanceId ?? instanceId;
      if (entity.sub.type === 'face') {
        this.applyFaceHighlight(entity.shapeId, entity.sub.index, scopeId, tint);
      } else if (entity.sub.type === 'edge') {
        this.applyEdgeHighlight(entity.shapeId, entity.sub.index, scopeId);
      }
    }
    for (const shapeId of sketchWireShapeIds) {
      this.applySketchWireHighlight(shapeId);
    }
    for (const shapeId of solidShapeIds) {
      this.applyShapeHighlight(shapeId, null, tint);
    }
    for (const shapeId of planeQuadShapeIds) {
      this.applyPlaneQuadHighlight(shapeId);
    }
    this.highlightedEntities = entities;
    this.vertexPicking?.setSelected(entities.map(entity => ({ ...entity, instanceId: entity.instanceId ?? instanceId })));
    this.highlightedSketchWires = sketchWireShapeIds;
    this.highlightedSolidShapeIds = solidShapeIds;
    this.highlightedPlaneQuads = planeQuadShapeIds;
    this.ctx.render();
  }

  /**
   * Highlight a construction-plane quad (the neutral-mode "sketch on this
   * plane" selection): highlight tint plus an opacity raise above the hover
   * level. Replaces any previous highlight; {@link clearHighlight} restores
   * it like every other selection tint.
   */
  highlightPlaneQuad(shapeId: string): void {
    this.clearHighlight();
    this.applyPlaneQuadHighlight(shapeId);
    this.highlightedPlaneQuads = [shapeId];
    this.ctx.render();
  }

  /** Tint one plane quad in place: highlight color plus an opacity raise. */
  private applyPlaneQuadHighlight(shapeId: string): void {
    const quad = this.findMeshByShapeId(shapeId);
    const mat = (quad as any)?.material;
    if (!quad || !mat) {
      return;
    }
    quad.userData.originalColor = mat.color.getHex();
    quad.userData.originalOpacity = mat.opacity;
    mat.color.set(themeColors.highlightColor);
    mat.opacity = 0.3;
  }

  highlightFace(shapeId: string, faceIndex: number, instanceId: string | null = null): void {
    this.highlightEntities([{ shapeId, sub: { type: 'face', index: faceIndex } }], [], [], [], instanceId);
  }

  highlightEdge(shapeId: string, edgeIndex: number, instanceId: string | null = null): void {
    this.highlightEntities([{ shapeId, sub: { type: 'edge', index: edgeIndex } }], [], [], [], instanceId);
  }

  private applyFaceHighlight(
    shapeId: string, faceIndex: number, instanceId: string | null = null, tint: Color | null = null,
  ): void {
    const scope = this.resolveScope(instanceId);
    if (!scope) {
      return;
    }
    for (const { mesh, positions } of EntityGeometry.faceTriangles(scope, shapeId, faceIndex)) {
      const overlayGeo = new BufferGeometry();
      overlayGeo.setAttribute('position', new BufferAttribute(positions, 3));

      const overlayMat = EntityGeometry.faceOverlayMaterial(tint ?? themeColors.highlightColor);
      overlayMat.clippingPlanes = this.overlayClipPlanes;

      const overlayMesh = new Mesh(overlayGeo, overlayMat);
      overlayMesh.renderOrder = 1.5;
      (mesh.parent ?? this.ctx.scene).add(overlayMesh);
      this.highlightOverlays.push(overlayMesh);
    }
  }

  private applyEdgeHighlight(shapeId: string, edgeIndex: number, instanceId: string | null = null): void {
    const scope = this.resolveScope(instanceId);
    if (!scope) {
      return;
    }
    for (const edge of EntityGeometry.edges(scope, shapeId, edgeIndex)) {
      // An edge of a body is a run of the body's line: drawn again over it.
      if (edge.segments) {
        this.highlightOverlays.push(this.addEdgeOverlay(edge as BodyEdge, HIGHLIGHT_EDGE_LINE_WIDTH));
        continue;
      }
      // A line that is the edge whole is restyled itself.
      const obj = edge.line;
      // Skip if already highlighted, so the saved original color isn't overwritten.
      if (obj.userData.originalColor !== undefined) {
        continue;
      }
      obj.userData.originalColor = (obj as any).material.color.getHex();
      (obj as any).material.color.set(themeColors.highlightColor);
      obj.userData.originalLineWidth = (obj as any).material.linewidth;
      (obj as any).material.linewidth = HIGHLIGHT_EDGE_LINE_WIDTH;
    }
  }

  /**
   * Draw an edge of a body's line again over it, in the highlight colour at
   * `lineWidth`, beside the line: in its group, so it is placed, ordered
   * after the faces, hidden and freed with it. The caller keeps it to take
   * it off again.
   */
  private addEdgeOverlay(edge: BodyEdge, lineWidth: number): Mesh {
    const overlay = BodyEdges.overlay(edge.line, edge.segments, { color: themeColors.highlightColor, lineWidth });
    overlay.material.clippingPlanes = this.overlayClipPlanes;
    // After the line it lies on, which is the first of its group.
    overlay.renderOrder = 1;
    (edge.line.parent ?? this.ctx.scene).add(overlay);
    return overlay;
  }

  /**
   * Tint every line of a sketch wire shape (a create dialog's selected sketch
   * input). The whole EdgeMesh group is addressed by its shapeId — sketch
   * wires have no per-edge sub-selection.
   */
  private applySketchWireHighlight(shapeId: string): void {
    const group = this.findMeshByShapeId(shapeId);
    if (!group) {
      return;
    }
    group.traverse((obj) => {
      if (!(obj as LineSegments).isLine && !obj.userData.isEdgeLine) {
        return;
      }
      // Skip if already highlighted, so the saved original color isn't overwritten.
      if (obj.userData.originalColor !== undefined) {
        return;
      }
      obj.userData.originalColor = (obj as any).material.color.getHex();
      (obj as any).material.color.set(themeColors.highlightColor);
      obj.userData.originalLineWidth = (obj as any).material.linewidth;
      (obj as any).material.linewidth = HIGHLIGHT_SKETCH_WIRE_LINE_WIDTH;
    });
  }

  // ---------------------------------------------------------------------------
  // Hover highlighting
  // ---------------------------------------------------------------------------

  /** A press landed on the canvas, any button: whatever was hovered is behind it. */
  private onCanvasPress(): void {
    this.isPointerDown = true;
    // A hover frame scheduled by the move before the press must not paint
    // under it.
    if (this.hoverRafId !== null) {
      cancelAnimationFrame(this.hoverRafId);
      this.hoverRafId = null;
    }
    // A new gesture: the user explicitly clicked on something, so any
    // post-drop hover suppression no longer applies.
    this.hoverSuppressForInstance = null;
    this.clearHover();
  }

  /** A mouse, or a pen above the glass, moved over the canvas with nothing pressed. */
  private onCanvasHover(at: GesturePoint): void {
    // A move with nothing pressed says the press is over, whether or not
    // its release was heard here.
    this.isPointerDown = false;
    if (this.sketchOwnsPointer) {
      return;
    }
    // A part drag that the pointer no longer holds a button for is still
    // settling: nothing paints under it.
    if (this.assemblyController?.isDragGestureActive()) {
      return;
    }
    if (this.hoverRafId !== null) {
      return;
    }
    this.hoverRafId = requestAnimationFrame(() => {
      this.hoverRafId = null;
      this.updateHover(at.clientX, at.clientY);
    });
  }

  private onCanvasHoverEnd(): void {
    this.clearHover();
    // Clear the hovered instance when the cursor leaves the canvas. While
    // a mate dialog is picking, updateHover reveals connectors
    // per-instance; without this, a connector left visible by the last
    // hit would linger until the cursor re-enters.
    this.assemblyController?.setHoveredInstance(null);
  }

  /**
   * A finger, or a pen that does not hover, rests on the canvas: light up
   * what its lift would pick, as a hover does for a mouse — or take that
   * off again (`null`: it lifted, slid away, or was answered with a menu).
   */
  private onCanvasPressHighlight(at: GesturePoint | null): void {
    if (!at) {
      this.clearHover();
      return;
    }
    if (this.sketchOwnsPointer) {
      return;
    }
    this.updateHover(at.clientX, at.clientY, true);
  }

  /**
   * Paint the hover of whatever is under (`clientX`, `clientY`).
   * `whilePressed`: the pointer is down and resting — a finger's stand-in
   * for a hover — so a press, and a part drag that has claimed it but not
   * yet moved, do not stand in the way.
   */
  private updateHover(clientX: number, clientY: number, whilePressed = false): void {
    if (!this.selectionHandler) {
      return;
    }
    // A hover RAF can be scheduled by a move that fired *before* a drag
    // began; the callback then runs mid-drag. Re-check authoritative state
    // here so a stale RAF can't paint a face overlay onto the part we're
    // currently dragging.
    if (!whilePressed && (this.isPointerDown || this.assemblyController?.isDragGestureActive())) {
      return;
    }
    // The pointer sits on a tool handle (gizmo) — part hover must not paint
    // underneath it.
    if (this.hoverSuppressed()) {
      if (this.hoverState || this.pickOverlayHovered) {
        this.clearHover();
      }
      return;
    }

    const result = this.pickAt(clientX, clientY);

    // Origin-plane hover: brighten the quad; anything else clears it.
    if (isPlanePick(result)) {
      if (this.hoverState) {
        this.clearHover();
      }
      if (this.standardPlanes.setHover(result.standardPlane)) {
        this.ctx.requestRender();
      }
      this.ctx.renderer.domElement.style.cursor = 'pointer';
      return;
    }
    if (this.standardPlanes.setHover(null)) {
      this.ctx.renderer.domElement.style.cursor = '';
      this.ctx.requestRender();
    }
    // World-axis hover: tint the line; anything else clears it.
    if (isAxisPick(result)) {
      if (this.hoverState) {
        this.clearHover();
      }
      if (this.standardAxes.setHover(result.standardAxis)) {
        this.ctx.requestRender();
      }
      this.ctx.renderer.domElement.style.cursor = 'pointer';
      return;
    }
    if (this.standardAxes.setHover(null)) {
      this.ctx.renderer.domElement.style.cursor = '';
      this.ctx.requestRender();
    }

    if (this.hoverPickOverlay(result, clientX, clientY)) {
      return;
    }

    // Track which instance the cursor is on. The controller reveals its
    // connectors only while a mate dialog has picking armed, and otherwise
    // just keeps the id current so an opening dialog reveals the part
    // already under the cursor. Done unconditionally — independent of the
    // face/edge hover dedup paths below — so connectors stay visible while
    // the user moves around within the same part (including over the
    // currently-selected face, which short-circuits the rest of this
    // method).
    this.assemblyController?.setHoveredInstance(result?.instanceId ?? null);

    // Per-instance post-drop suppression: if the user just released the
    // drag and their cursor is still on the dropped instance, don't paint
    // hover on it. As soon as they move to a different instance or off
    // any instance entirely, the suppression lifts.
    if (this.hoverSuppressForInstance) {
      if (result && (result.instanceId ?? null) === this.hoverSuppressForInstance) {
        if (this.hoverState) this.clearHover();
        return;
      }
      this.hoverSuppressForInstance = null;
    }

    // Same as current hover — skip. Include instance id so two instances of
    // the same part don't dedupe against each other.
    if (this.hoverState && result &&
        this.hoverState.shapeId === result.shapeId &&
        this.hoverState.sub?.type === result.sub?.type &&
        this.hoverState.sub?.index === result.sub?.index &&
        this.hoverState.instanceId === (result.instanceId ?? null)) {
      this.hoverMoveHandler?.(result.shapeId, result.sub, clientX, clientY, result.instanceId ?? null);
      return;
    }

    // Nothing hovered — clear and return.
    if (!result) {
      if (this.hoverState) {
        this.clearHover();
      }
      return;
    }

    // Don't hover-highlight a currently selected face/edge (same instance)
    // or a selected sketch wire (a dialog's picked seed or input sketch).
    const isSelected = (this.highlightedEntities.some((entity) =>
      entity.shapeId === result.shapeId &&
      entity.sub.type === result.sub?.type &&
      entity.sub.index === result.sub?.index) &&
      this.highlightedInstanceId === (result.instanceId ?? null))
      || (result.sub?.type === 'sketch' && this.highlightedSketchWires.includes(result.shapeId));
    if (isSelected) {
      if (this.hoverState) {
        this.clearHover();
      }
      const key = `${result.shapeId}:${result.sub?.type}:${result.sub?.index}`;
      if (key !== this.selectedHoverKey) {
        this.selectedHoverKey = key;
        this.selectedHoverHandler?.(result.shapeId, result.sub);
      }
      return;
    }
    this.selectedHoverKey = null;

    this.clearHover();
    this.hoverState = { shapeId: result.shapeId, sub: result.sub, instanceId: result.instanceId ?? null };
    this.ctx.renderer.domElement.style.cursor = 'pointer';

    if (result.sub?.type === 'face') {
      this.applyHoverFace(result.shapeId, result.sub.index, result.instanceId ?? null);
    } else if (result.sub?.type === 'edge') {
      this.applyHoverEdge(result.shapeId, result.sub.index, result.instanceId ?? null);
    } else if (result.sub?.type === 'vertex') {
      this.vertexPicking?.setHover({ shapeId: result.shapeId, sub: result.sub, instanceId: result.instanceId });
    } else if (result.sub?.type === 'sketch') {
      this.applyHoverSketchWire(result.shapeId);
    } else if (result.sub?.type === 'axis') {
      this.applyHoverAxis(result.shapeId);
    } else if (result.sub?.type === 'plane') {
      this.applyHoverPlaneQuad(result.shapeId);
    } else if (result.sub?.type === 'connector') {
      this.setHoveredConnector(result.shapeId);
    }
    this.hoverHandler?.(result.shapeId, result.sub, clientX, clientY, result.instanceId ?? null);
  }

  clearHover(): void {
    this.releasePickOverlayHover();
    this.clearSceneHover();
  }

  /** Drop the hover the scene's own shapes wear — the pick overlay keeps its own. */
  private clearSceneHover(): void {
    this.vertexPicking?.setHover(null);
    this.removeHoverDecorations();

    if (this.hoverState?.sub?.type === 'connector') {
      this.setHoveredConnector(null);
    }
    if (this.hoverState) {
      this.hoverHandler?.(null, null, 0, 0, null);
    }
    this.hoverState = null;
    this.standardPlanes.setHover(null);
    this.standardAxes.setHover(null);
    this.ctx.renderer.domElement.style.cursor = '';
    this.ctx.requestRender();
  }

  private applyHoverFace(shapeId: string, faceIndex: number, instanceId: string | null): void {
    const scope = this.resolveScope(instanceId);
    if (!scope) return;
    scope.traverse((obj) => {
      if (!(obj as Mesh).isMesh) {
        return;
      }
      const mapping: number[] | undefined = obj.userData.faceMapping;
      if (!mapping) {
        return;
      }

      let belongsToShape = false;
      let cur: Object3D | null = obj;
      while (cur) {
        if (cur.userData.shapeId === shapeId && !cur.userData.isMetaShape) {
          belongsToShape = true;
          break;
        }
        cur = cur.parent;
      }
      if (!belongsToShape) {
        return;
      }

      const mesh = obj as Mesh;
      const geo = mesh.geometry as BufferGeometry;
      const indexAttr = geo.index;
      if (!indexAttr) {
        return;
      }

      const indices = indexAttr.array;
      const positions = (geo.getAttribute('position').array) as Float32Array;
      const newPositions: number[] = [];

      for (let tri = 0; tri < mapping.length; tri++) {
        if (mapping[tri] === faceIndex) {
          const i0 = (indices[tri * 3] as number) * 3;
          const i1 = (indices[tri * 3 + 1] as number) * 3;
          const i2 = (indices[tri * 3 + 2] as number) * 3;
          newPositions.push(positions[i0], positions[i0 + 1], positions[i0 + 2]);
          newPositions.push(positions[i1], positions[i1 + 1], positions[i1 + 2]);
          newPositions.push(positions[i2], positions[i2 + 1], positions[i2 + 2]);
        }
      }

      if (newPositions.length === 0) {
        return;
      }

      const overlayGeo = new BufferGeometry();
      overlayGeo.setAttribute('position', new BufferAttribute(new Float32Array(newPositions), 3));

      const overlayMat = EntityGeometry.faceOverlayMaterial(themeColors.highlightColor);
      overlayMat.clippingPlanes = this.overlayClipPlanes;

      const overlayMesh = new Mesh(overlayGeo, overlayMat);
      overlayMesh.renderOrder = 1.5;
      (mesh.parent ?? this.ctx.scene).add(overlayMesh);
      this.hoverOverlays.push(overlayMesh);
    });

    this.ctx.requestRender();
  }

  /**
   * Tint the hovered edge. While a dialog takes curves (its sketch wires
   * armed), a click on an edge of a curve of its own takes that curve — the
   * whole wire the edge is drawn in: one loop of an intersection, a helix,
   * a composite — so hovering one edge of it lights all of it.
   */
  private applyHoverEdge(shapeId: string, edgeIndex: number, instanceId: string | null): void {
    const scope = this.resolveScope(instanceId);
    if (!scope) return;
    const hovered = EntityGeometry.edges(scope, shapeId, edgeIndex);
    const lit = this.pickSketchWires && hovered.some(edge => edge.line.userData.curveEdge)
      ? EntityGeometry.curveLines(scope, shapeId)
      : hovered;
    for (const edge of lit) {
      // An edge of a body is a run of the body's line: drawn again over it.
      if (edge.segments) {
        this.hoverOverlays.push(this.addEdgeOverlay(edge as BodyEdge, HOVER_EDGE_LINE_WIDTH));
        continue;
      }
      // A line that is the edge whole is restyled itself.
      const obj = edge.line;
      obj.userData.hoverOriginalColor = (obj as any).material.color.getHex();
      (obj as any).material.color.set(themeColors.highlightColor);
      obj.userData.hoverOriginalLineWidth = (obj as any).material.linewidth;
      (obj as any).material.linewidth = HOVER_EDGE_LINE_WIDTH;
    }

    this.ctx.requestRender();
  }

  /**
   * Brighten a hovered construction-plane quad (whole plane — planes have no
   * sub-selection): highlight tint plus an opacity bump, since the resting
   * quad is nearly transparent.
   */
  private applyHoverPlaneQuad(shapeId: string): void {
    const quad = this.findMeshByShapeId(shapeId);
    const mat = (quad as any)?.material;
    // A selection-highlighted quad (originalColor saved) keeps its stronger tint.
    if (!quad || !mat || quad.userData.hoverOriginalColor !== undefined
      || quad.userData.originalColor !== undefined) {
      return;
    }
    quad.userData.hoverOriginalColor = mat.color.getHex();
    quad.userData.hoverOriginalOpacity = mat.opacity;
    mat.color.set(themeColors.highlightColor);
    mat.opacity = 0.25;
    this.ctx.requestRender();
  }

  /** Tint a hovered axis line (whole line — axes have no sub-selection). */
  /**
   * Tint a hovered sketch wire (the shape under the cursor on the sketch-pick
   * channel: one sketched line, arc, circle, ellipse or spline) the way a
   * selected wire is tinted, so an armed dialog shows which edge a click
   * would take. `clearHover` restores the saved colour and width.
   */
  private applyHoverSketchWire(shapeId: string): void {
    const group = this.findMeshByShapeId(shapeId);
    if (!group) {
      return;
    }
    group.traverse((obj) => {
      if (!(obj as LineSegments).isLine && !obj.userData.isEdgeLine) {
        return;
      }
      // A selection-highlighted wire (originalColor saved) keeps its tint.
      if (obj.userData.hoverOriginalColor !== undefined || obj.userData.originalColor !== undefined) {
        return;
      }
      obj.userData.hoverOriginalColor = (obj as any).material.color.getHex();
      (obj as any).material.color.set(themeColors.highlightColor);
      obj.userData.hoverOriginalLineWidth = (obj as any).material.linewidth;
      (obj as any).material.linewidth = HOVER_SKETCH_WIRE_LINE_WIDTH;
    });
    this.ctx.requestRender();
  }

  private applyHoverAxis(shapeId: string): void {
    const group = this.findMeshByShapeId(shapeId);
    if (!group) {
      return;
    }
    group.traverse((obj) => {
      if (!obj.userData.isAxisLine || obj.userData.hoverOriginalColor !== undefined) {
        return;
      }
      obj.userData.hoverOriginalColor = (obj as any).material.color.getHex();
      (obj as any).material.color.set(themeColors.highlightColor);
    });
    this.ctx.requestRender();
  }

  showCentroid(pos: { x: number; y: number; z: number }): void {
    const radius = this.computeCentroidRadius();
    this.centroidIndicator.show(this.ctx.scene, pos, radius);
    this.ctx.requestRender();
  }

  clearCentroid(): void {
    this.centroidIndicator.clear(this.ctx.scene);
    this.ctx.requestRender();
  }

  dispose(): void {
    this.unwatchMeshes();
    this.assemblyController?.dispose();
    this.assemblyController = null;
    this.gestures?.dispose();
    this.penModeToggle.dispose();
    this.settingsPanel.dispose();
    this.vertexPicking?.dispose();
    this.referenceImage.dispose();
    this.ctx.dispose();
  }

  /**
   * Put the `image()` rows this render shows on screen — the sketch being
   * edited's in sketch mode, every on-screen sketch's otherwise. Outside
   * the compiled mesh, so ghosting and the section clip leave them alone.
   */
  private syncReferenceImages(sceneObjects: SceneObjectRender[]): void {
    this.referenceImage.sync(ReferenceImageController.sourcesOf(sceneObjects, this.activeSketchId, this.shownIds(), this.hiddenIds()));
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Compute an edge pick threshold in world units equivalent to ~8 screen pixels,
   * so edge selection scales correctly regardless of model size or zoom level.
   * It is the reach of the plain lines (axis lines) and the base of the edge
   * visibility tolerance; the fat model edges have their own, in pixels — see
   * {@link fatLineThresholdFor}.
   */
  private computeEdgePickThreshold(): number {
    const camera = this.ctx.camera;
    const rect = this.ctx.renderer.domElement.getBoundingClientRect();
    const canvasHeight = rect.height || 1;
    const EDGE_PICK_PIXELS = 8;

    let worldHeight: number;
    const cam = camera as any;
    if (cam.isOrthographicCamera) {
      worldHeight = (cam.top - cam.bottom) / (cam.zoom || 1);
    } else {
      const target = new Vector3();
      this.ctx.cameraControls.getTarget(target);
      const d = camera.position.distanceTo(target);
      const fovRad = (cam.fov * Math.PI) / 180;
      worldHeight = 2 * d * Math.tan(fovRad / 2);
    }

    return (worldHeight / canvasHeight) * EDGE_PICK_PIXELS;
  }

  /** Compute centroid sphere radius as ~1.5 % of the scene diagonal, with a fallback. */
  private computeCentroidRadius(): number {
    const box = this.sceneGeometryBounds();
    if (box) {
      return box.getSize(new Vector3()).length() * 0.015;
    }
    return worldFromMm(2);
  }

  /**
   * Fit the camera to all scene geometry (part mesh or assembly), excluding
   * meta shapes. `overrides` is for a one-off fit — the fit button and the
   * embed protocol's `fit` — and leaves the standing policy alone.
   */
  private fitViewToScene(overrides: Partial<FitPolicy> = {}, transition = true): void {
    this.reframeScene({ ...this.fitPolicy, ...overrides }, transition);
  }

  /**
   * Frame whatever is in the scene right now. One traversal for both the
   * pieces and the box around them, so the two can never describe different
   * moments of a scene that is still being built.
   */
  private reframeScene(policy: FitPolicy, transition: boolean): void {
    const parts = this.sceneGeometryParts();
    if (!parts) {
      return;
    }
    const box = unionBox(parts);
    if (box.isEmpty()) {
      return;
    }
    this.frameScene(box, policy, transition, parts);
    this.lastFitBox = box.clone();
  }

  private findShapeById(shapeId: string): SceneObjectPart | undefined {
    for (const obj of this.sceneObjects) {
      for (const part of obj.sceneShapes) {
        if (part.shapeId === shapeId) return part;
      }
      // A shown row's hidden shapes — only ever hit when the row is drawn.
      for (const part of obj.hiddenShapes ?? []) {

        if (part.shapeId === shapeId) return part;
      }
    }
    return undefined;
  }

  private findMeshByShapeId(shapeId: string, scope: Object3D = this.ctx.scene): Object3D | undefined {
    let result: Object3D | undefined;
    scope.traverse((child) => {
      if (child.userData.shapeId === shapeId) {
        result = child;
      }
    });
    return result;
  }

  /** During rollback the current "active" sketch is the rolled-back target's
   *  sketch ancestor (or the target itself if it is a sketch). Returns null
   *  when the target isn't inside a sketch. */
  private findRollbackActiveSketchId(objects: SceneObjectRender[], rollbackStop?: number): string | null {
    if (rollbackStop == null || rollbackStop < 0 || rollbackStop >= objects.length) {
      return null;
    }
    let current: SceneObjectRender | undefined = objects[rollbackStop];
    while (current) {
      if (current.type === 'sketch') {
        return current.id;
      }
      if (!current.parentId) {
        return null;
      }
      current = SceneIndex.of(objects).parent(current);
    }
    return null;
  }

  /** Check if a new bounding box is still fully visible within the last fitted (padded) sphere.
   *  Returns true when the new box's circumscribed sphere fits inside the old padded sphere,
   *  meaning we can safely skip re-fitting. */
  private isBoxContained(newBox: Box3): boolean {
    if (!this.lastFitBox) return false;

    const oldCenter = this.lastFitBox.getCenter(new Vector3());
    const oldPaddedRadius =
      this.lastFitBox.getSize(new Vector3()).length() / 2 * FIT_PADDING;
    if (oldPaddedRadius === 0) return false;

    const newCenter = newBox.getCenter(new Vector3());
    const newRadius = newBox.getSize(new Vector3()).length() / 2;

    // The new box is contained when its circumscribed sphere fits within
    // the padded sphere we last fitted to.
    return oldCenter.distanceTo(newCenter) + newRadius <= oldPaddedRadius;
  }

  /** Rebuild the scene mesh using the current scene objects (no mode transitions or auto-fit). */
  rebuildSceneMesh(): void {
    if (!this.sceneObjects) {
      return;
    }
    // In assembly mode, the AssemblyController is the source of truth for
    // geometry — its instance groups already render every referenced part
    // at the right pose with connectors hidden. Building a separate
    // `compiledMesh` here would draw each part again at world origin with
    // its connectors visible (they're not inside an instance group, so the
    // controller's `setConnectorsVisible(false)` never sees them) and the
    // stray mesh would only get cleared on the next assembly update — i.e.
    // the user has to edit the file before the rogue connectors disappear.
    if (this.assemblyController?.getContainer().parent) {
      return;
    }
    this.removeCompiledMesh();
    const mesh = buildSceneMesh(this.sceneObjects, this.activeSketchId, this.ctx.camera, this.lastRenderIsRollback, this.shownIds(), this.hiddenIds());
    this.ctx.scene.add(mesh);
    this.syncReferenceImages(this.sceneObjects);
    this.applyShapeOverridesAndPrune(this.sceneObjects);
    this.applyConnectorVisibility();
    this.applyConnectorScales();
    // The rebuilt materials are un-tinted — reapply the sketch-mode ghosting
    // (as updateView does) or a mid-sketch rebuild (a theme change, region
    // picking) silently drops the dimming until the next full render.
    if (this.activeSketchId) {
      this.applySketchModeGhosting();
    }
    if (this.modeManager.isSketchMode && viewerSettings.current.sectionView) {
      this.applySectionView();
    }
    this.notifySceneMesh();
    this.ctx.requestRender();
  }

  /** Hide or show a body (the shapes panel's eye); the state follows the body's lineage across renders. */
  setShapeVisibility(shapeId: string, visible: boolean): void {
    this.shapeState.setHidden(shapeId, !visible);
    for (const id of this.shapeState.shapeIdsSharing(shapeId)) {
      this.applyVisibilityForId(id, visible);
    }
    this.applyConnectorVisibility();
    this.notifySceneMesh();
    this.ctx.requestRender();
  }

  isShapeHidden(shapeId: string): boolean {
    return this.shapeState.isHidden(shapeId);
  }

  /** Whether the timeline eye shows this consumed row (by its source-location key). */
  isShown(key: string): boolean {
    return this.shownKeys.has(key);
  }

  /** The timeline eye: draw (or stop drawing) a consumed sketch, plane or axis. */
  setShown(key: string, shown: boolean): void {
    if (shown) {
      this.shownKeys.add(key);
    } else {
      this.shownKeys.delete(key);
    }
    this.rebuildRowDisplay();
  }

  /** Whether the timeline eye hid this sketch, plane or axis no feature used (by its source-location key). */
  isRowHidden(key: string): boolean {
    return this.hiddenRowKeys.has(key);
  }

  /** The timeline eye on a row that still draws: stop (or resume) drawing it. */
  setRowHidden(key: string, hidden: boolean): void {
    if (hidden) {
      this.hiddenRowKeys.add(key);
    } else {
      this.hiddenRowKeys.delete(key);
    }
    this.rebuildRowDisplay();
  }

  /**
   * Redraw after the eye changed a row. An assembly draws its parts through
   * the controller's instance groups (there is no compiled mesh to rebuild),
   * so the shown and hidden rows go to it.
   */
  private rebuildRowDisplay(): void {
    if (this.assemblyController?.getContainer().parent) {
      this.assemblyController.setRowDisplay(this.shownIds(), this.hiddenIds());
      return;
    }
    this.rebuildSceneMesh();
  }

  /** The scene ids of the rows the timeline eye hid in the current render. */
  private hiddenIds(): Set<string> {
    const ids = new Set<string>();
    if (this.hiddenRowKeys.size === 0) {
      return ids;
    }
    for (const obj of this.sceneObjects ?? []) {
      if (isHideableRow(obj) && this.hiddenRowKeys.has(sourceLocKey(obj.sourceLocation!))) {
        ids.add(obj.id);
      }
    }
    return ids;
  }

  /** Whether the timeline eye hides this `image()` row's picture (by its source-location key). */
  isImageHidden(key: string): boolean {
    return this.hiddenImageKeys.has(key);
  }

  /** The timeline eye on an `image()` row: stop (or resume) drawing its picture. */
  setImageHidden(key: string, hidden: boolean): void {
    if (hidden) {
      this.hiddenImageKeys.add(key);
    } else {
      this.hiddenImageKeys.delete(key);
    }
    this.referenceImage.setHidden(this.hiddenImageKeys);
  }

  /**
   * The consumed rows open dialogs reveal while they are their pick, as a
   * whole set — replaces the previous one; rebuilds only when it changed.
   */
  setRevealed(keys: readonly string[]): void {
    const next = new Set(keys);
    if (next.size === this.revealedKeys.size && [...next].every(k => this.revealedKeys.has(k))) {
      return;
    }
    this.revealedKeys = next;
    this.rebuildSceneMesh();
  }

  /** The scene ids of the shown and revealed consumed rows in the current render. */
  private shownIds(): Set<string> {
    const ids = new Set<string>();
    if (this.shownKeys.size === 0 && this.revealedKeys.size === 0 && this.highlightRevealedKeys.size === 0) {
      return ids;
    }
    for (const obj of this.sceneObjects ?? []) {
      if (!isShowableConsumedRow(obj)) {
        continue;
      }
      const key = sourceLocKey(obj.sourceLocation!);
      if (this.shownKeys.has(key) || this.revealedKeys.has(key) || this.highlightRevealedKeys.has(key)) {
        ids.add(obj.id);
      }
    }
    return ids;
  }

  /**
   * The source-location keys of the consumed rows these shape ids are hidden
   * shapes of: the plane or axis row itself, or the sketch whose entity row
   * carries the wire.
   */
  private keysOfHiddenShapes(shapeIds: string[]): Set<string> {
    const keys = new Set<string>();
    if (shapeIds.length === 0 || !this.sceneObjects) {
      return keys;
    }
    const wanted = new Set(shapeIds);
    const index = SceneIndex.of(this.sceneObjects);
    for (const obj of this.sceneObjects) {
      if (!obj.hiddenShapes?.some(part => part.shapeId !== undefined && wanted.has(part.shapeId))) {
        continue;
      }
      const row = obj.consumedBy !== undefined ? obj : index.parent(obj);
      if (row && isShowableConsumedRow(row)) {
        keys.add(sourceLocKey(row.sourceLocation!));
      }
    }
    return keys;
  }


  private applyVisibilityForId(shapeId: string, visible: boolean): void {
    this.ctx.scene.traverse((child) => {
      if (child.userData.shapeId === shapeId) {
        child.visible = visible;
      }
    });
  }

  setShapeTransparency(shapeId: string, opacity: number): void {
    this.shapeState.setOpacity(shapeId, opacity);
    for (const id of this.shapeState.shapeIdsSharing(shapeId)) {
      this.applyOpacityForId(id, opacity);
    }
    this.notifySceneMesh();
    this.ctx.requestRender();
  }

  getShapeTransparency(shapeId: string): number {
    return this.shapeState.opacityOf(shapeId);
  }

  resetAllTransparency(): void {
    if (!this.shapeState.hasOpacities()) {
      return;
    }
    for (const id of this.shapeState.clearOpacities()) {
      this.applyOpacityForId(id, 1);
    }
    this.ctx.requestRender();
  }

  private applyOpacityForId(shapeId: string, opacity: number): void {
    const roots: Object3D[] = [];
    this.ctx.scene.traverse((child) => {
      if (child.userData.shapeId === shapeId) {
        roots.push(child);
      }
    });
    for (const root of roots) {
      this.applyOpacityToSubtree(root, opacity);
    }
  }

  private applyOpacityToSubtree(root: Object3D, opacity: number): void {
    root.traverse((child) => {
      const mat = (child as any).material;
      if (!mat) {
        return;
      }
      const materials = Array.isArray(mat) ? mat : [mat];
      for (const m of materials) {
        m.transparent = opacity < 1;
        m.opacity = opacity;
        m.depthWrite = opacity >= 1;
        m.needsUpdate = true;
      }
    });
  }

  /**
   * Re-key the panel's hidden / transparency state against this render (a
   * body keeps its state through new shape ids, a split, a statement moved
   * along its line; what nothing answers to any more is dropped) and apply
   * it to the freshly built meshes.
   */
  private applyShapeOverridesAndPrune(sceneObjects: SceneObjectRender[]): void {
    this.shapeState.adopt(sceneObjects);
    const hiddenShapeIds = this.shapeState.hiddenShapeIds();
    const opacities = this.shapeState.opacityByShapeId();
    if (hiddenShapeIds.size === 0 && opacities.size === 0) {
      return;
    }
    this.ctx.scene.traverse((child) => {
      const sid = child.userData.shapeId;
      if (typeof sid !== 'string') {
        return;
      }
      if (hiddenShapeIds.has(sid)) {
        child.visible = false;
      }
      const opacity = opacities.get(sid);
      if (opacity !== undefined) {
        this.applyOpacityToSubtree(child, opacity);
      }
    });
  }

  // Fake transparency for sketch mode by tinting non-sketch materials toward
  // the scene background. Materials stay fully opaque, so the renderer skips
  // the transparency sort and overdraw blending that was crippling complex
  // scenes. Active sketch subtrees and selection overlays are left untouched.
  private applySketchModeGhosting(): void {
    const compiled = this.ctx.scene.getObjectByName('compiledMesh');
    if (!compiled) { return; }

    const bg = themeColors.backgroundColor;
    for (const child of compiled.children) {
      this.tintForGhosting(child, bg, false);
    }
  }

  private tintForGhosting(node: Object3D, bg: Color, insideBody: boolean): void {
    if (node.userData.isSketchRoot) { return; }
    if (node.renderOrder >= 999) { return; }
    const factor = insideBody && node.userData.isEdgeLine
      ? SKETCH_GHOST_EDGE_TINT_FACTOR
      : SKETCH_GHOST_TINT_FACTOR;
    insideBody = insideBody || !!node.userData.isSolid || !!node.userData.isSurface;

    const mat = (node as any).material;
    if (mat) {
      const materials = Array.isArray(mat) ? mat : [mat];
      for (const m of materials) {
        if (!m.color || !(m.color instanceof Color)) { continue; }
        if (!m.userData.ghostOriginalColor) {
          m.userData.ghostOriginalColor = m.color.clone();
        }
        m.color.copy(m.userData.ghostOriginalColor).lerp(bg, factor);
      }
    }

    for (const c of node.children) {
      this.tintForGhosting(c, bg, insideBody);
    }
  }

  private applySectionView(): void {
    const plane = this.modeManager.sectionPlane;
    if (!plane) { return; }

    const compiled = this.ctx.scene.getObjectByName('compiledMesh');
    if (!compiled) { return; }

    this.sectionClipper.apply(compiled, plane);

    this.ctx.requestRender();
  }

  private clearSectionView(): void {
    const compiled = this.ctx.scene.getObjectByName('compiledMesh');
    if (!compiled) { return; }

    this.sectionClipper.clear(compiled);

    this.ctx.requestRender();
  }

  /**
   * Take the hover's marks off the scene: the face overlays (parented in the
   * hovered object's group) and the edge tints.
   */
  private removeHoverDecorations(): void {
    Viewer.discardOverlays(this.hoverOverlays);
    this.hoverOverlays = [];

    this.ctx.scene.traverse((child) => {
      if (child.userData.hoverOriginalColor !== undefined) {
        (child as any).material.color.setHex(child.userData.hoverOriginalColor);
        delete child.userData.hoverOriginalColor;
      }
      if (child.userData.hoverOriginalLineWidth !== undefined) {
        (child as any).material.linewidth = child.userData.hoverOriginalLineWidth;
        delete child.userData.hoverOriginalLineWidth;
      }
      if (child.userData.hoverOriginalOpacity !== undefined) {
        (child as any).material.opacity = child.userData.hoverOriginalOpacity;
        delete child.userData.hoverOriginalOpacity;
      }
    });
  }

  /**
   * Take marks drawn over the bodies ({@link highlightOverlays},
   * {@link hoverOverlays}) off the scene, wherever they hang, and free what
   * they are made of.
   */
  private static discardOverlays(overlays: readonly Mesh[]): void {
    for (const overlay of overlays) {
      overlay.parent?.remove(overlay);
      overlay.geometry.dispose();
      (overlay.material as Material).dispose();
    }
  }

  /** Remove the previous compiled mesh tree and dispose its GPU resources. */
  private removeCompiledMesh(): void {
    const existing = this.ctx.scene.getObjectByName('compiledMesh');
    if (!existing) return;

    existing.traverse((child: Object3D & { geometry?: any; material?: any }) => {
      child.geometry?.dispose();
      if (Array.isArray(child.material)) {
        child.material.forEach(m => m.dispose());
      } else {
        child.material?.dispose();
      }
    });

    this.ctx.scene.remove(existing);
  }
}
