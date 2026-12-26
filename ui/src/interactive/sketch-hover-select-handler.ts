import {
  CircleGeometry,
  Color,
  DoubleSide,
  Group,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  RingGeometry,
  Vector3,
} from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineResolutionRegistry } from '../meshes/shape-meshes/line-resolution';
import { SceneContext } from '../scene/scene-context';
import { PlaneData, SceneObjectRender, SourceLocation } from '../types';
import { SceneIndex } from '../helpers/scene-index';
import { projectToSketch, pixelToSketchThreshold, localToWorld } from './sketch-plane-utils';
import { EdgeEntry, CenterEntry, buildEdgeIndex, buildCenterIndex, pointToSegmentDist } from './sketch-edge-utils';
import { themeColors } from '../scene/theme-colors';
import { applyConstantPixelSize } from '../meshes/screen-scale';
import { worldFromMm } from '../units/scene-scale';
import { BadgeHitTarget } from '../meshes/containers/solved-constraint-meshes';
import { insideGlyphBox } from '../meshes/containers/glyph-box';
import {
  SolvedSketchModel,
  buildSolvedSketchModel,
  datumHitTest,
  entityPickAddress,
  solvedHitTest,
} from '../sketch-solver-client';
import type {
  AnchorOwner, SketchDatumName, SolvedDatumHit, SolvedEntityKind, SolvedEntityView,
} from '../sketch-solver-client';
import { pickRadiusPxFor } from '../scene/viewer-settings';
import {
  doubleTapMs, doubleTapSlopPx, exceedsTapSlop, pointerKindOf, scaledPickRadiusPx, tapTogglesSelection,
  type PointerKind,
} from '../input/pointer-kind';
import { kindLandsBlind } from '../input/blind-pointer';
import { DragSession, isSecondaryTouch } from '../input/drag-session';
import { ClaimedPress } from './drag-move-handler/claimed-press';
import type { ToolId } from './sketch-tool';

/**
 * What a click tool shows on the hovered edge: the point where a cut would
 * land (the Split tool — a vertex dot, ringed when it locked onto a snap
 * mark) or the stretch of the edge that would go (the Trim tool — a
 * polyline in the removal colour).
 */
export type HoverPreview =
  | { kind: 'point'; at: [number, number]; snapped: boolean }
  | { kind: 'segment'; points: [number, number][] };

/** Entity hover radius, screen px — the `pickRadiusPx` preference, read live
 * and widened for the pointer in use (a pen, a finger). */
const highlightThresholdPx = (): number => pickRadiusPxFor();
/** Grab radius for solved entity vertices. Deliberately equal to the edge
 * threshold: a click that can see both must prefer the vertex, or a
 * near-endpoint pick silently records the edge instead (a line's endpoint
 * is ON the line, so the edge is always in range there too). */
const vertexPickPx = (): number => pickRadiusPxFor();

/**
 * What a plain click does to the selection:
 *  - `replace` — classic sketch editing: the pick replaces the selection, a
 *    click on empty space clears it (Ctrl/Cmd toggles);
 *  - `toggle` — the 3D create dialogs' pick contract: every click toggles
 *    membership and a click on empty space keeps the picks, for dialogs
 *    whose pick list is the dialog's own state (the 2D copy);
 *  - `toggle-or-clear` — a finger's or a pen's tap, which has no Ctrl to
 *    hold: every pick toggles membership, and the tap on empty space is what
 *    clears.
 */
export type SketchClickPolicy = 'replace' | 'toggle' | 'toggle-or-clear';

/**
 * What a plain click on the sketch does to the selection, by what is armed
 * and by who clicked.
 *
 * The copy, mirror and fillet dialogs' picks accumulate like the 3D
 * dialogs': every click toggles a target in or out and an empty-space
 * click keeps the list — a multi-pick dialog's set must not vanish
 * under a stray click (a fillet routinely wants several edges). The
 * armed two-pick dimension tool accumulates the same way (its second
 * plain click must not replace the first pick). The remaining
 * single-value ops keep the classic replace-and-clear rails, whoever clicks.
 *
 * With nothing armed the selection feeds the constraint bar, and ten of its
 * constraints want two picks or more. A mouse adds the second with Ctrl/Cmd;
 * a finger and a pen have no key to hold, so their taps toggle, and their
 * tap on empty space clears.
 */
export function sketchClickPolicy(
  activeTool: ToolId | null,
  dimensionArmed: boolean,
  kind: PointerKind,
): SketchClickPolicy {
  if (activeTool === 'copy' || activeTool === 'mirror' || activeTool === 'fillet' || dimensionArmed) {
    return 'toggle';
  }
  return activeTool === null && tapTogglesSelection(kind) ? 'toggle-or-clear' : 'replace';
}

/** An ordered pick the solved constraint toolbar consumes: a whole entity
 * (edge click) or one of its named points (vertex click). */
export type SolvedPick = {
  entityId: number;
  kind: SolvedEntityKind;
  /** Point pick: 'start'/'end'/'center', or null for a point entity's own
   * point. Undefined = the whole entity (edge pick). */
  role?: 'start' | 'end' | 'center' | null;
  sourceLocation?: SourceLocation;
  /** Edge picks: where on the sketch plane the click landed (the "touch").
   * Circle/arc dimensions read the side of the circumference from it —
   * near-side touch reads min, far-side max. Valid for the render the pick
   * was made in; consumers use it at pick time only. */
  at?: [number, number];
  /** Edge picks: the picked shape's id — the join back to the selection's
   * shape ids (the op dialogs keep their target lists by shape id). */
  shapeId?: string;
  /** Datum picks: the implicit origin/axes (reserved negative entityIds, no
   * source statement — emission addresses them by this name instead). */
  datum?: SketchDatumName;
  /** Fixed reference picks (P6): a project()/intersect() output. Emission
   * addresses the producer statement plus `.ref(i)` (refIndex null = the
   * terse single-entity form). */
  reference?: { refIndex: number | null; producer: 'project' | 'intersect' };
  /** Copy-duplicate picks: a 2D copy()'s solver-backed duplicate. Emission
   * addresses the copy statement plus the duplicate's instance() slot —
   * `sourceLocation` is the copy() line. Not fixed, unlike references. */
  copyInstance?: { slot: number };
  /** Mirror-image picks: a 2D mirror()'s solver-backed image. Emission
   * addresses the mirror statement (`sourceLocation` is the mirror() line)
   * plus the mirrored statement as a nested pick — `source` carries that
   * statement's own address (entity, copy instance, another mirror's
   * image) and no role. */
  mirrorInstance?: { source: SolvedPick };
  /** Anchor-point picks (P8): a text anchor, a bezier control point or a
   * spline fit point. Emission addresses the owning statement and renders
   * `.anchor()` / `.point(i)`. */
  anchor?: { owner: AnchorOwner; pointIndex: number };
};

type SelectedVertexPick = {
  entityId: number;
  role: 'start' | 'end' | 'center' | null;
  overlay: Group;
};

type HoveredVertex = {
  key: string;
  entityId: number;
  role: 'start' | 'end' | 'center' | null;
  at: [number, number];
};
/** Geometry radius in mm (paired with the pixel radius below — the
 * constant-pixel scaler only needs it in the document's magnitude). */
const CENTER_OVERLAY_RADIUS_MM = 2.0;
const CENTER_OVERLAY_PX_RADIUS = 6;
/** The snapped hover marker's ring: outer radius in px, inner as a fraction of it. */
const SNAP_MARKER_PX_RADIUS = 11;
const SNAP_MARKER_RING_INNER = 0.8;
/** The segment preview's line width (px) — heavier than the edge it sits on. */
const SEGMENT_PREVIEW_WIDTH = 3;
/** Extra slack around a constraint badge's box before a hover counts, for a
 * mouse; a pen and a finger get it widened like every other pick radius. */
const BADGE_HIT_SLACK_PX = 3;

/**
 * Whether a pointer of `kind` shows what it would pick only by touching: a
 * finger, and a pen that has never been seen above the glass. A mouse and a
 * pen that hovers have lit their target on the way to it.
 */
const picksByContact = kindLandsBlind;

/** A click as the selection reads it: where, and whether Ctrl/Cmd makes it additive. */
type SketchClick = { clientX: number; clientY: number; ctrlKey: boolean; metaKey: boolean };

/** A finger (or a pen that does not hover) on the canvas, from its press to its lift. */
type Contact = {
  pointerId: number;
  kind: PointerKind;
  /** Where it landed, client px. */
  x: number;
  y: number;
  /** It left its tap slop at some point: its lift is no tap. */
  moved: boolean;
  /** Someone else answers this contact's lift (see `contactAnsweredElsewhere`). */
  answeredElsewhere: boolean;
  /** Stops listening for the release that ends it. */
  unwatch: () => void;
};

export class SketchHoverSelectHandler {
  /** Fired after any click mutates the selected set (operations read it). */
  onSelectionChange?: () => void;

  /** Fired when a solved-sketch constraint badge/dimension is clicked —
   * selecting the constraint statement (timeline flash, passive goto-source
   * that never pops the in-page editor open). */
  onConstraintPick?: (pick: {
    objId?: string;
    sourceLocation?: SourceLocation;
    /** Where the click landed, client px. */
    clientX: number;
    clientY: number;
  }) => void;

  /** Fired when a badge/dimension glyph is double-clicked — the dimensional
   * constraints open their value input from here (P4). */
  onConstraintDoubleClick?: (pick: {
    objId?: string;
    sourceLocation?: SourceLocation;
    clientX: number;
    clientY: number;
  }) => void;

  private ctx: SceneContext;
  private plane: PlaneData;
  private canvas: HTMLCanvasElement;
  private edges: EdgeEntry[] = [];
  private centers: CenterEntry[] = [];
  private hoveredShapeId: string | null = null;
  private hoveredCenterOverlay: Group | null = null;
  private hoveredCenterPoint: [number, number] | null = null;
  private selectedShapeIds = new Set<string>();
  /** Read model of the active solved sketch — vertex picking (P4). */
  private solvedModel: SolvedSketchModel | null = null;
  /** Selected solved-entity vertices, keyed `entityId:role`, each with its
   * own overlay ring. Vertex identity is stable across renders (unlike
   * shapeIds), so these survive re-renders and only re-anchor. */
  private selectedVertexPicks = new Map<string, SelectedVertexPick>();
  /** Every pick in click order — `e:<shapeId>` and `v:<vertexKey>` — the
   * constraint toolbar's ordered two-pick currency. */
  private pickSequence: string[] = [];
  private hoveredVertex: HoveredVertex | null = null;
  private hoveredVertexOverlay: Group | null = null;
  /** Hovered datum (origin/axes) — lowest hover priority, solved sketches
   * with datums only. Origin hover wears a vertex-style ring; axis hover
   * tints the scene-mode axis line. */
  private hoveredDatum: SolvedDatumHit | null = null;
  private hoveredDatumOverlay: Group | null = null;
  /** Selected datum picks, keyed by datum name — `d:<name>` in the pick
   * sequence. Origin selection keeps a ring overlay; axis selection keeps
   * the line tinted. */
  private selectedDatums = new Map<SketchDatumName, { overlay: Group | null }>();
  /** Solved-sketch constraint glyph pick targets (from the SketchMesh). */
  private badgeTargets: BadgeHitTarget[] = [];
  /** The SketchMesh they are from; null for a sketch that has none. */
  private badgeOwner: Object3D | null = null;
  /** entityId → the entity statement's edge shapeIds (badge hover tint). */
  private entityShapeIds = new Map<number, string[]>();
  /** Sketch-space click point per selected edge pick (see SolvedPick.at). */
  private edgePickAt = new Map<string, [number, number]>();
  /**
   * Optional preview on the hovered edge for a click tool: given the hovered
   * solved entity, the cursor's sketch position and the solved model, what
   * to draw ({@link HoverPreview}), or null for nothing.
   */
  hoverPreview?: (entity: SolvedEntityView, point2d: [number, number], model: SolvedSketchModel) => HoverPreview | null;
  private hoverPreviewOverlay: Group | null = null;
  private hoverPreviewKey: string | null = null;
  /** The hovered shape whose tint a segment preview stands in for, if any. */
  private hoverTintSuppressedFor: string | null = null;
  private hoveredBadge: BadgeHitTarget | null = null;
  /** Constraint statements tinted while a vertex pick stands for them (the
   * coincident ring behind a selected junction) — by render objId. */
  private pinnedBadgeIds = new Set<string>();
  private hoveredBadgeShapeIds: string[] = [];
  /** The active sketch's id — the key for finding its SketchMesh (whose
   * read model is the one mutated in place during live drags). */
  private sketchId = '';
  private isExternalResizing: () => boolean;
  private clickPolicy?: (kind: PointerKind) => SketchClickPolicy;

  /**
   * Whether the lift of a finger now on the canvas is answered by someone
   * else, asked at its press: an armed click tool (Trim, Split) holds a
   * finger's press itself and cuts where it lifts. The handler then shows
   * the hover under that finger for as long as it is down — the tool reads
   * its pick and draws its preview from it — and makes no selection click
   * of its own when it lifts, or the cut would be made twice.
   */
  contactAnsweredElsewhere?: () => boolean;

  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundPointerCancel: (e: PointerEvent) => void;
  private boundDoubleClick: (e: MouseEvent) => void;
  /**
   * Where the last press landed, any pointer, any button. Never cleared: a
   * mouse's release is measured against the last press the canvas saw, as
   * its `mouseup` was against the last `mousedown`.
   */
  private downX = 0;
  private downY = 0;
  private downAt = 0;
  /** The finger on the canvas whose press set the hover, until it lifts. */
  private contact: Contact | null = null;
  /** The last tap of a finger or a pen, for the second one to make a double tap with. */
  private lastTap: { x: number; y: number; at: number; kind: PointerKind } | null = null;
  /** The clock taps are timed by, ms. */
  private now: () => number = () => performance.now();

  constructor(
    ctx: SceneContext,
    plane: PlaneData,
    isExternalResizing: () => boolean,
    /**
     * Per-click selection policy — see {@link SketchClickPolicy} — asked with
     * the kind of pointer that clicked. `replace` when omitted.
     */
    clickPolicy?: (kind: PointerKind) => SketchClickPolicy,
  ) {
    this.ctx = ctx;
    this.plane = plane;
    this.canvas = ctx.renderer.domElement;
    this.isExternalResizing = isExternalResizing;
    this.clickPolicy = clickPolicy;

    this.boundPointerMove = this.handlePointerMove.bind(this);
    this.boundPointerDown = this.handlePointerDown.bind(this);
    this.boundPointerUp = this.handlePointerUp.bind(this);
    this.boundPointerCancel = this.handlePointerCancel.bind(this);
    this.boundDoubleClick = this.handleDoubleClick.bind(this);
  }

  /**
   * Picking is read from pointer events, for a mouse, a pen and a finger
   * alike. It used to be read from the mouse events a browser derives from
   * them, and a pick was whatever the last `mousemove` had hovered: a finger
   * has no move before its tap, so its pick rested on the one `mousemove`
   * the browser sends inside a clean tap, and a slow or sliding tap picked
   * nothing.
   *
   * - A pointer that hovers (a mouse, a pen above the glass) lights what it
   *   is over, and its click takes what is lit: nothing changed for it.
   * - A finger, and a pen that does not hover, are hit-tested where they
   *   PRESS: what the lift would pick lights up under the finger, and the
   *   lift takes it.
   * - A mouse's double click is the browser's `dblclick`; a finger's and a
   *   pen's double tap is recognised from its two taps (an iPad sends no
   *   `dblclick` for a pen).
   *
   * Must be called BEFORE the sketch drags are activated: they claim a press
   * on geometry or on a label in the capture phase and stop it there, and
   * this listener has to have heard the press first. The release is read on
   * the canvas, in the bubble phase: the canvas holds the pointer's capture
   * when a drag claimed the press, and a finger's implicitly. A listener on
   * the window that stops a release (a dimension being dropped by that very
   * click) therefore keeps it from the selection, as it kept the `mouseup`.
   */
  activate(): void {
    this.canvas.addEventListener('pointerdown', this.boundPointerDown, { capture: true });
    this.canvas.addEventListener('pointermove', this.boundPointerMove);
    this.canvas.addEventListener('pointerup', this.boundPointerUp);
    this.canvas.addEventListener('pointercancel', this.boundPointerCancel);
    this.canvas.addEventListener('dblclick', this.boundDoubleClick);
  }

  deactivate(): void {
    this.canvas.removeEventListener('pointerdown', this.boundPointerDown, { capture: true });
    this.canvas.removeEventListener('pointermove', this.boundPointerMove);
    this.canvas.removeEventListener('pointerup', this.boundPointerUp);
    this.canvas.removeEventListener('pointercancel', this.boundPointerCancel);
    this.canvas.removeEventListener('dblclick', this.boundDoubleClick);
    this.endContact();
    this.lastTap = null;
    this.clearHover();
    this.clearBadgeHover();
    this.clearVertexHover();
    this.clearDatumHover();
    this.clearSelection();
    this.removeCenterOverlay();
  }

  updatePlane(plane: PlaneData): void {
    this.plane = plane;
  }

  updateSceneData(sceneObjects: SceneObjectRender[], sketchId: string): void {
    this.sketchId = sketchId;
    // Guides are hover/selectable here — the Guide toggle converts a selected
    // construction statement back to real geometry (they still don't snap,
    // drag-resize, or grow vertex dots).
    this.edges = buildEdgeIndex(sceneObjects, sketchId, this.plane, { includeGuides: true });
    this.centers = buildCenterIndex(sceneObjects, sketchId, this.plane);
    // The mesh tree was rebuilt with this scene — re-collect the solved
    // sketch's badge pick targets and the entity→shape join for hover tints.
    this.clearBadgeHover();
    this.badgeTargets = this.collectBadgeTargets(sketchId);
    this.applyPinnedTint();
    this.entityShapeIds = new Map();
    for (const obj of sceneObjects) {
      if (obj.parentId !== sketchId) {
        continue;
      }
      const shapes = (obj.sceneShapes ?? []).filter(shape => shape.shapeId && !shape.isMetaShape);
      if (typeof obj.object?.entityId === 'number') {
        const ids = shapes.map(shape => shape.shapeId as string);
        if (ids.length) {
          this.entityShapeIds.set(obj.object.entityId, ids);
        }
        continue;
      }
      // Reference producers (P6) join each emitted edge to its fixed entity
      // by edgeIndex into the emission-ordered non-meta shapes. Copy
      // duplicates join by shapeIndex into the RAW sceneShapes array —
      // skips and the original make ordinal position unreliable, so the
      // kernel records the rendered index explicitly.
      if (Array.isArray(obj.object?.entities)) {
        for (const record of obj.object.entities as { entityId: number; edgeIndex?: number; shapeIndex?: number }[]) {
          const shape = record.shapeIndex !== undefined
            ? obj.sceneShapes?.[record.shapeIndex]
            : record.edgeIndex !== undefined ? shapes[record.edgeIndex] : undefined;
          if (shape?.shapeId && !shape.isMetaShape) {
            this.entityShapeIds.set(record.entityId, [shape.shapeId as string]);
          }
        }
      }
    }
    const validIds = new Set(this.edges.map(e => e.shapeId));
    for (const c of this.centers) {
      validIds.add(c.shapeId);
    }
    if (this.hoveredShapeId && !validIds.has(this.hoveredShapeId)) {
      this.clearHover();
    }
    for (const id of this.selectedShapeIds) {
      if (!validIds.has(id)) {
        this.removeSelectionHighlight(id);
        this.selectedShapeIds.delete(id);
        this.dropFromSequence(`e:${id}`);
      }
    }

    // The solved read model for vertex picking. Vertex identity (entityId +
    // role) is stable across renders, so selected vertices survive — they
    // just re-anchor to the fresh solve's positions (or drop if the entity
    // is gone).
    const sketchObj = SceneIndex.of(sceneObjects).byId(sketchId) ?? null;
    this.solvedModel = sketchObj ? buildSolvedSketchModel(sketchObj, sceneObjects) : null;
    this.clearVertexHover();
    this.clearDatumHover();
    if (!this.solvedModel?.hasDatums) {
      for (const datum of [...this.selectedDatums.keys()]) {
        this.deselectDatum(datum);
      }
    } else {
      // Axis lines are rebuilt on sketch-mode transitions — re-apply the
      // selection tint so a selected axis stays lit.
      for (const datum of this.selectedDatums.keys()) {
        if (datum !== 'origin') {
          this.tintAxis(datum, true);
        }
      }
    }
    for (const [key, pick] of this.selectedVertexPicks) {
      const at = this.vertexPosition(pick.entityId, pick.role);
      if (!at) {
        this.disposeVertexOverlay(pick.overlay);
        this.selectedVertexPicks.delete(key);
        this.dropFromSequence(`v:${key}`);
        continue;
      }
      pick.overlay.position.copy(localToWorld(at, this.plane));
    }
  }

  /** Sketch-local position of a solved entity's named point, if it exists. */
  private vertexPosition(entityId: number, role: 'start' | 'end' | 'center' | null): [number, number] | null {
    const e = this.solvedModel?.entities.get(entityId);
    if (!e) {
      return null;
    }
    if (role === null) {
      return e.point ?? null;
    }
    return e[role] ?? null;
  }

  /**
   * The read model that tracks a live drag: the SketchMesh mutates its own
   * model instance in place per drag frame (updateSolvedGeometry), while
   * `this.solvedModel` is a payload-time copy that never sees mid-drag
   * state. Falls back to the copy when the mesh is gone.
   */
  private liveSolvedModel(): SolvedSketchModel | null {
    let live: SolvedSketchModel | null = null;
    this.ctx.scene.traverse((obj: Object3D) => {
      if (obj.userData.isSketchRoot && obj.userData.sketchObjectId === this.sketchId) {
        live = (obj as unknown as { solved?: SolvedSketchModel | null }).solved ?? null;
      }
    });
    return live ?? this.solvedModel;
  }

  /** Mid-drag: move the selected picks' rings onto the live model's current
   * positions, so a selected vertex being dragged keeps its ring instead of
   * leaving it stranded at the grab position. */
  private reanchorVertexPicks(): void {
    if (this.selectedVertexPicks.size === 0) {
      return;
    }
    const model = this.liveSolvedModel();
    if (!model) {
      return;
    }
    for (const pick of this.selectedVertexPicks.values()) {
      const e = model.entities.get(pick.entityId);
      const at = !e ? null : pick.role === null ? e.point ?? null : e[pick.role] ?? null;
      if (at) {
        pick.overlay.position.copy(localToWorld(at, this.plane));
      }
    }
  }

  private dropFromSequence(key: string): void {
    const index = this.pickSequence.indexOf(key);
    if (index >= 0) {
      this.pickSequence.splice(index, 1);
    }
  }

  /**
   * The current picks in click order, resolved to solver entities: edge
   * picks map to their owning entity (guides and non-entity edges are
   * skipped), vertex picks carry their point role. The solved constraint
   * toolbar consumes this (P4).
   */
  getSolvedPicks(): SolvedPick[] {
    const model = this.solvedModel;
    if (!model) {
      return [];
    }
    const shapeToEntity = new Map<string, number>();
    for (const [entityId, shapeIds] of this.entityShapeIds) {
      for (const shapeId of shapeIds) {
        shapeToEntity.set(shapeId, entityId);
      }
    }
    const picks: SolvedPick[] = [];
    for (const key of this.pickSequence) {
      if (key.startsWith('d:')) {
        const datum = key.slice(2) as SketchDatumName;
        if (this.selectedDatums.has(datum) && model.hasDatums) {
          picks.push(SketchHoverSelectHandler.datumPick(datum));
        }
        continue;
      }
      if (key.startsWith('v:')) {
        const pick = this.selectedVertexPicks.get(key.slice(2));
        const e = pick ? model.entities.get(pick.entityId) : undefined;
        if (pick && e) {
          picks.push(SketchHoverSelectHandler.vertexPick(model, e, pick.role));
        }
      } else {
        const shapeId = key.slice(2);
        const entityId = shapeToEntity.get(shapeId);
        const e = entityId !== undefined ? model.entities.get(entityId) : undefined;
        if (e) {
          picks.push(SketchHoverSelectHandler.edgePick(model, e, shapeId, this.edgePickAt.get(shapeId)));
        }
      }
    }
    return picks;
  }

  /**
   * The pick a click would add right now — the vertex, datum or edge the
   * cursor is hovering — or null over empty space, a constraint glyph, or
   * an edge no solver entity owns. The same hover the click itself reads,
   * so a caller deciding what the next click means (the dimension being
   * placed: extend it, or drop it here?) sees exactly what that click picks.
   * An edge pick carries no touch point: nothing was touched yet.
   */
  hoverPick(): SolvedPick | null {
    const model = this.solvedModel;
    if (!model || this.hoveredBadge) {
      return null;
    }
    if (this.hoveredVertex) {
      const e = model.entities.get(this.hoveredVertex.entityId);
      return e ? SketchHoverSelectHandler.vertexPick(model, e, this.hoveredVertex.role) : null;
    }
    if (this.hoveredDatum) {
      return model.hasDatums ? SketchHoverSelectHandler.datumPick(this.hoveredDatum.datum) : null;
    }
    if (this.hoveredShapeId) {
      const e = this.entityOfShape(this.hoveredShapeId);
      return e ? SketchHoverSelectHandler.edgePick(model, e, this.hoveredShapeId) : null;
    }
    return null;
  }

  /** An implicit datum (origin / axis) as a pick — reserved negative ids. */
  private static datumPick(datum: SketchDatumName): SolvedPick {
    return {
      entityId: datum === 'origin' ? -1 : datum === 'x-axis' ? -2 : -3,
      kind: datum === 'origin' ? 'point' : 'line',
      datum,
    };
  }

  /** One of an entity's named points (or a point entity's own) as a pick. */
  private static vertexPick(
    model: SolvedSketchModel,
    e: SolvedEntityView,
    role: 'start' | 'end' | 'center' | null,
  ): SolvedPick {
    return {
      entityId: e.entityId,
      kind: e.kind,
      role,
      sourceLocation: e.obj.sourceLocation,
      ...entityPickAddress(model, e),
    };
  }

  /** A whole entity, picked by one of its edges, as a pick. */
  private static edgePick(
    model: SolvedSketchModel,
    e: SolvedEntityView,
    shapeId: string,
    at?: [number, number],
  ): SolvedPick {
    return {
      entityId: e.entityId,
      kind: e.kind,
      sourceLocation: e.obj.sourceLocation,
      shapeId,
      ...(at ? { at } : {}),
      // An anchor statement's edges (text glyphs) resolve to its anchor
      // POINT — the only solver entity it has, so an edge click means
      // "constrain its position" (P8).
      ...entityPickAddress(model, e),
    };
  }

  get selectedIds(): ReadonlySet<string> {
    return this.selectedShapeIds;
  }

  // ---------------------------------------------------------------- pointer

  private handlePointerDown(e: PointerEvent): void {
    // Not a press that picks: one handed on to the camera (a finger in pen
    // mode, a finger let go to a pinch), a pointer beside a press a sketch
    // drag already holds, or the second finger of a pinch — which also means
    // the first finger's tap is no tap.
    if (ClaimedPress.isSpokenFor(e, this.canvas)) {
      if (isSecondaryTouch(e)) {
        this.endContact();
      }
      return;
    }
    const kind = pointerKindOf(e);
    this.downX = e.clientX;
    this.downY = e.clientY;
    this.downAt = this.now();
    this.endContact();
    if (!picksByContact(kind) || e.button !== 0 || this.isExternalResizing()) {
      return;
    }
    // A finger has not hovered: what it would pick is found where it lands,
    // and lit there, so the target shows before the lift commits to it.
    const contact: Contact = {
      pointerId: e.pointerId,
      kind,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      answeredElsewhere: this.contactAnsweredElsewhere?.() ?? false,
      unwatch: () => {},
    };
    this.contact = contact;
    contact.unwatch = this.watchRelease(contact);
    this.hoverAt(e.clientX, e.clientY);
  }

  /**
   * End `contact` once its release has gone through the page, wherever it
   * was heard. The canvas makes the click from it and ends the contact
   * itself; a release stopped on its way there (a dimension dropped by that
   * tap) never arrives, and what the press lit would stay lit. Heard on the
   * window in the capture phase, and acted on only after the event is done:
   * whoever reads the hover from the same release still finds it.
   */
  private watchRelease(contact: Contact): () => void {
    const page: EventTarget = this.canvas.ownerDocument.defaultView ?? this.canvas;
    const released = (event: Event): void => {
      if ((event as PointerEvent).pointerId !== contact.pointerId) {
        return;
      }
      setTimeout(() => {
        if (this.contact === contact) {
          this.endContact();
        }
      }, 0);
    };
    page.addEventListener('pointerup', released, true);
    page.addEventListener('pointercancel', released, true);
    return () => {
      page.removeEventListener('pointerup', released, true);
      page.removeEventListener('pointercancel', released, true);
    };
  }

  /** The finger is gone (or its press was taken away): what it lit goes dark. */
  private endContact(): void {
    const contact = this.contact;
    if (!contact) {
      return;
    }
    this.contact = null;
    contact.unwatch();
    this.clearPointerHover();
  }

  /** Take every hover mark off: nothing is under a pointer any more. */
  private clearPointerHover(): void {
    this.clearHover();
    this.clearBadgeHover();
    this.clearVertexHover();
    this.clearDatumHover();
    if (this.hoveredCenterOverlay) {
      this.removeCenterOverlay();
      this.ctx.requestRender();
    }
    this.canvas.style.cursor = '';
  }

  private handlePointerMove(e: PointerEvent): void {
    const contact = this.contact?.pointerId === e.pointerId ? this.contact : null;
    if (contact && !contact.moved && exceedsTapSlop(e.clientX - contact.x, e.clientY - contact.y, contact.kind)) {
      contact.moved = true;
    }
    if (this.isExternalResizing()) {
      // A drag owns the cursor: hover feedback (edge tint, vertex ring)
      // must not linger at the grab position while the geometry moves away
      // from under it. Heard for every pointer: a finger's drag moves the
      // geometry as a mouse's does.
      if (this.hoveredShapeId) {
        this.clearHover();
      }
      this.clearVertexHover();
      this.reanchorVertexPicks();
      return;
    }

    if (picksByContact(pointerKindOf(e))) {
      if (!contact) {
        return;
      }
      // Past its slop, a finger nobody holds is turning the view: it is not
      // pointing at the sketch any more. One that is held (a click tool
      // sliding its cut along an edge) goes on showing what it is over.
      if (contact.moved && !DragSession.holding(e.pointerId)) {
        this.clearPointerHover();
        return;
      }
    }
    this.hoverAt(e.clientX, e.clientY);
  }

  /**
   * Find what is under (`clientX`, `clientY`) and light it: the hover of a
   * pointer that hovers, the hit test of a finger's press. What it leaves
   * lit is what the click takes.
   */
  private hoverAt(clientX: number, clientY: number): void {
    const e = { clientX, clientY };
    const badge = this.findBadgeAt(e.clientX, e.clientY);
    if (badge) {
      // Badges draw over the geometry — while one is hovered it owns the
      // cursor and no edge hover competes. The edge hover goes BEFORE the
      // badge tints the entities it references: an edge lit by both would
      // otherwise have its hover bookkeeping reset over the highlight.
      if (this.hoveredShapeId) {
        this.clearHover();
      }
    }
    if (badge !== this.hoveredBadge) {
      this.clearBadgeHover();
      if (badge) {
        this.applyBadgeHover(badge);
      }
    }
    if (badge) {
      this.canvas.style.cursor = 'pointer';
      return;
    }

    const point2d = projectToSketch(this.ctx, this.plane, e.clientX, e.clientY);
    if (!point2d) {
      if (this.hoveredShapeId) {
        this.clearHover();
      }
      this.clearVertexHover();
      this.clearDatumHover();
      return;
    }

    // Solved entity vertices beat edge hover: a line endpoint is pickable on
    // top of its own edge (constraint targets are usually points).
    if (this.solvedModel) {
      const vertexHit = solvedHitTest(
        this.solvedModel, point2d, pixelToSketchThreshold(this.ctx, vertexPickPx()), 0,
      );
      if (vertexHit && vertexHit.type === 'vertex') {
        const key = `${vertexHit.entityId}:${vertexHit.role ?? 'point'}`;
        if (this.hoveredVertex?.key !== key) {
          this.clearVertexHover();
          this.hoveredVertex = {
            key,
            entityId: vertexHit.entityId,
            role: vertexHit.role,
            at: vertexHit.at,
          };
          this.hoveredVertexOverlay = this.buildVertexOverlay(vertexHit.at, 0.9);
          this.ctx.requestRender();
        }
        if (this.hoveredShapeId) {
          this.clearHover();
        }
        this.clearDatumHover();
        this.canvas.style.cursor = 'pointer';
        return;
      }
      this.clearVertexHover();

      // The origin datum: vertex-like, but loses to real vertices (above) —
      // a coincident endpoint at (0,0) stays the pick.
      const originHit = datumHitTest(
        this.solvedModel, point2d, pixelToSketchThreshold(this.ctx, vertexPickPx()), 0,
      );
      if (originHit) {
        this.applyDatumHover(originHit);
        if (this.hoveredShapeId) {
          this.clearHover();
        }
        this.canvas.style.cursor = 'pointer';
        return;
      }
    }

    const threshold = pixelToSketchThreshold(this.ctx, highlightThresholdPx());
    const hit = this.findNearestEdge(point2d, threshold);

    // Datum axes: the lowest hover priority — real geometry near an axis
    // always wins (it is pickable elsewhere; the axis is infinite).
    if (!hit && this.solvedModel) {
      const axisHit = datumHitTest(this.solvedModel, point2d, 0, threshold);
      if (axisHit) {
        this.applyDatumHover(axisHit);
        if (this.hoveredShapeId) {
          this.clearHover();
        }
        this.canvas.style.cursor = 'pointer';
        return;
      }
    }
    this.clearDatumHover();

    const nearest = hit?.shapeId ?? null;

    if (nearest !== this.hoveredShapeId) {
      if (this.hoveredShapeId) {
        this.removeHoverHighlight(this.hoveredShapeId);
      }
      this.removeCenterOverlay();
      if (nearest) {
        this.applyHoverHighlight(nearest);
        this.canvas.style.cursor = 'pointer';
      } else {
        this.canvas.style.cursor = '';
      }
      this.hoveredShapeId = nearest;
      this.hoverTintSuppressedFor = null;
      this.ctx.requestRender();
    }

    this.updateHoverPreview(nearest !== null && !hit?.isCenter ? nearest : null, point2d);

    if (hit?.isCenter && hit.centerPoint) {
      const samePoint = this.hoveredCenterPoint
        && this.hoveredCenterPoint[0] === hit.centerPoint[0]
        && this.hoveredCenterPoint[1] === hit.centerPoint[1];
      if (!samePoint) {
        this.removeCenterOverlay();
        this.addCenterOverlay(hit.centerPoint);
        this.hoveredCenterPoint = hit.centerPoint;
        this.ctx.requestRender();
      }
    } else if (this.hoveredCenterOverlay) {
      this.removeCenterOverlay();
      this.ctx.requestRender();
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    const kind = pointerKindOf(e);
    const contact = this.contact;
    if (contact && contact.pointerId === e.pointerId) {
      // A finger's lift. A tap takes what its press lit; a lift after a
      // slide, one a drag was made of, and one that is somebody else's to
      // answer take nothing. Either way the light goes with the finger.
      const tap = !contact.moved
        && !contact.answeredElsewhere
        && !this.isExternalResizing()
        && !exceedsTapSlop(e.clientX - contact.x, e.clientY - contact.y, contact.kind);
      if (tap) {
        this.clickAt(e, contact.kind);
      }
      this.endContact();
      if (tap) {
        this.noteTap(contact.x, contact.y, contact.kind);
      }
      return;
    }
    if (picksByContact(kind)) {
      // The lift of a finger whose press was never this handler's.
      return;
    }

    if (this.isExternalResizing()) {
      return;
    }
    if (exceedsTapSlop(e.clientX - this.downX, e.clientY - this.downY, kind)) {
      return;
    }
    this.clickAt(e, kind);
    if (kind !== 'mouse') {
      // A pen that hovers clicks as a mouse does, and double taps as a pen.
      this.noteTap(this.downX, this.downY, kind);
    }
  }

  private handlePointerCancel(e: PointerEvent): void {
    // The browser took the pointer away: nothing was tapped.
    if (this.contact?.pointerId === e.pointerId) {
      this.endContact();
    }
  }

  /**
   * A tap of a finger or a pen was made at (`x`, `y`), where it pressed. The
   * second one, soon enough and near enough, is a double tap — reported
   * after both taps have been taken as clicks, as a `dblclick` follows its
   * two clicks.
   */
  private noteTap(x: number, y: number, kind: PointerKind): void {
    const first = this.lastTap;
    if (
      first
      && first.kind === kind
      && this.downAt - first.at <= doubleTapMs(kind)
      && Math.hypot(x - first.x, y - first.y) <= doubleTapSlopPx(kind)
    ) {
      // A third tap starts over.
      this.lastTap = null;
      this.doubleClickAt(x, y);
      return;
    }
    this.lastTap = { x, y, at: this.now(), kind };
  }

  /** Take what is lit, by the policy of the pointer that clicked. */
  private clickAt(e: SketchClick, kind: PointerKind): void {
    const policy = this.clickPolicy?.(kind) ?? 'replace';
    // A pick joins the selection instead of replacing it...
    const isMulti = e.ctrlKey || e.metaKey || policy !== 'replace';
    // ...and a click on empty space keeps it — unless that click is a tap's
    // way of clearing.
    const emptyKeeps = e.ctrlKey || e.metaKey || policy === 'toggle';

    if (this.hoveredBadge) {
      // A constraint pick replaces the geometry selection the way an edge
      // pick does (Ctrl/Cmd and the toggle policy keep it). The selection
      // change goes out first so the toolbar drops its old delete target
      // before it notes the picked constraint.
      if (!isMulti && this.hasSelection()) {
        this.clearSelection();
        this.ctx.requestRender();
        this.onSelectionChange?.();
      }
      this.onConstraintPick?.({
        objId: this.hoveredBadge.objId,
        sourceLocation: this.hoveredBadge.sourceLocation,
        clientX: e.clientX,
        clientY: e.clientY,
      });
      return;
    }

    if (this.hoveredVertex) {
      const key = this.hoveredVertex.key;
      const existing = this.selectedVertexPicks.get(key);
      if (existing) {
        this.disposeVertexOverlay(existing.overlay);
        this.selectedVertexPicks.delete(key);
        this.dropFromSequence(`v:${key}`);
      } else {
        if (!isMulti) {
          this.clearSelection();
        }
        this.selectedVertexPicks.set(key, {
          entityId: this.hoveredVertex.entityId,
          role: this.hoveredVertex.role,
          overlay: this.buildVertexOverlay(this.hoveredVertex.at, 1),
        });
        this.pickSequence.push(`v:${key}`);
      }
      this.ctx.requestRender();
      this.onSelectionChange?.();
      return;
    }

    if (this.hoveredDatum) {
      const datum = this.hoveredDatum.datum;
      if (this.selectedDatums.has(datum)) {
        this.deselectDatum(datum);
      } else {
        if (!isMulti) {
          this.clearSelection();
        }
        this.selectDatum(this.hoveredDatum);
      }
      this.ctx.requestRender();
      this.onSelectionChange?.();
      return;
    }

    if (!this.hoveredShapeId) {
      if (!emptyKeeps) {
        this.clearSelection();
        this.ctx.requestRender();
        this.onSelectionChange?.();
      }
      return;
    }

    const touch = projectToSketch(this.ctx, this.plane, e.clientX, e.clientY);
    if (isMulti) {
      if (this.selectedShapeIds.has(this.hoveredShapeId)) {
        this.removeSelectionHighlight(this.hoveredShapeId);
        this.selectedShapeIds.delete(this.hoveredShapeId);
        this.edgePickAt.delete(this.hoveredShapeId);
        this.dropFromSequence(`e:${this.hoveredShapeId}`);
        this.applyHoverHighlight(this.hoveredShapeId);
      } else {
        this.selectedShapeIds.add(this.hoveredShapeId);
        if (touch) {
          this.edgePickAt.set(this.hoveredShapeId, touch);
        }
        this.pickSequence.push(`e:${this.hoveredShapeId}`);
        this.applySelectionHighlight(this.hoveredShapeId);
      }
    } else {
      this.clearSelection();
      this.selectedShapeIds.add(this.hoveredShapeId);
      if (touch) {
        this.edgePickAt.set(this.hoveredShapeId, touch);
      }
      this.pickSequence.push(`e:${this.hoveredShapeId}`);
      this.applySelectionHighlight(this.hoveredShapeId);
    }

    this.ctx.requestRender();
    this.onSelectionChange?.();
  }

  private findNearestEdge(point: [number, number], threshold: number): { shapeId: string; isCenter: boolean; centerPoint?: [number, number] } | null {
    let minDist = Infinity;
    let bestId: string | null = null;
    let isCenter = false;
    let centerPoint: [number, number] | null = null;

    for (const entry of this.edges) {
      for (const seg of entry.segments) {
        const d = pointToSegmentDist(point[0], point[1], seg.ax, seg.ay, seg.bx, seg.by);
        if (d < minDist) {
          minDist = d;
          bestId = entry.shapeId;
          isCenter = false;
          centerPoint = null;
        }
      }
    }

    for (const entry of this.centers) {
      const dx = entry.point2d[0] - point[0];
      const dy = entry.point2d[1] - point[1];
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < minDist) {
        minDist = d;
        bestId = entry.shapeId;
        isCenter = true;
        centerPoint = entry.point2d;
      }
    }

    if (minDist > threshold || !bestId) {
      return null;
    }
    return centerPoint
      ? { shapeId: bestId, isCenter, centerPoint }
      : { shapeId: bestId, isCenter };
  }

  /**
   * The line's color wherever the material keeps it: plain line materials
   * expose `.color`, the guide dash-dot ShaderMaterial carries it as the
   * `color` uniform. Returns the live Color object, so mutating it recolors
   * the line in place.
   */
  private static lineColor(line: LineSegments): Color | null {
    const mat = (line as any).material;
    if (!mat) {
      return null;
    }
    if (mat.color instanceof Color) {
      return mat.color;
    }
    const uniform = mat.uniforms?.color?.value;
    return uniform instanceof Color ? uniform : null;
  }

  private applyHoverHighlight(shapeId: string): void {
    if (this.selectedShapeIds.has(shapeId)) {
      return;
    }
    this.traverseShapeEdges(shapeId, (line) => {
      const color = SketchHoverSelectHandler.lineColor(line);
      // A line already carrying a saved colour (selected, or hover-lit by
      // another route — the edge hover and a badge hover both reach here)
      // keeps it: saving again would record the highlight as the colour to
      // restore, and the line would stay lit for good.
      if (!color || line.userData.selectOriginalColor !== undefined
        || line.userData.hoverOriginalColor !== undefined) {
        return;
      }
      line.userData.hoverOriginalColor = color.getHex();
      color.set(themeColors.highlightColor);
    });
  }

  private removeHoverHighlight(shapeId: string): void {
    this.traverseShapeEdges(shapeId, (line) => {
      const color = SketchHoverSelectHandler.lineColor(line);
      if (color && line.userData.hoverOriginalColor !== undefined) {
        color.setHex(line.userData.hoverOriginalColor);
        delete line.userData.hoverOriginalColor;
      }
    });
  }

  private applySelectionHighlight(shapeId: string): void {
    this.traverseShapeEdges(shapeId, (line) => {
      const color = SketchHoverSelectHandler.lineColor(line);
      if (!color) {
        return;
      }
      if (line.userData.hoverOriginalColor !== undefined) {
        line.userData.selectOriginalColor = line.userData.hoverOriginalColor;
        delete line.userData.hoverOriginalColor;
      } else {
        line.userData.selectOriginalColor = color.getHex();
      }
      color.set(themeColors.highlightColor);
    });
  }

  private removeSelectionHighlight(shapeId: string): void {
    this.traverseShapeEdges(shapeId, (line) => {
      const color = SketchHoverSelectHandler.lineColor(line);
      if (color && line.userData.selectOriginalColor !== undefined) {
        color.setHex(line.userData.selectOriginalColor);
        delete line.userData.selectOriginalColor;
      }
    });
  }

  private clearHover(): void {
    this.clearHoverPreview();
    this.hoverTintSuppressedFor = null;
    if (this.hoveredShapeId) {
      this.removeHoverHighlight(this.hoveredShapeId);
      this.hoveredShapeId = null;
      this.canvas.style.cursor = '';
      this.removeCenterOverlay();
      this.ctx.requestRender();
    }
  }

  /** Re-place the hover preview for the edge under the cursor (see {@link hoverPreview}). */
  private updateHoverPreview(shapeId: string | null, point2d: [number, number]): void {
    const entity = shapeId !== null ? this.entityOfShape(shapeId) : undefined;
    const preview = entity && this.solvedModel && this.hoverPreview
      ? this.hoverPreview(entity, point2d, this.solvedModel)
      : null;
    // A snapped marker sits still while the cursor roams its reach, and a
    // segment while the cursor roams its stretch: rebuilding either every
    // move is wasted work.
    const key = preview && entity ? SketchHoverSelectHandler.previewKey(entity, preview) : null;
    if (key === this.hoverPreviewKey) {
      return;
    }
    this.syncHoverTint(shapeId, preview?.kind === 'segment');
    this.clearHoverPreview();
    if (preview) {
      this.hoverPreviewOverlay = preview.kind === 'segment'
        ? this.buildSegmentOverlay(preview.points)
        : preview.snapped
          ? this.buildSnapMarkerOverlay(preview.at)
          : this.buildVertexOverlay(preview.at, 0.9);
      this.hoverPreviewKey = key;
      this.ctx.requestRender();
    }
  }

  /**
   * A segment preview stands in for the hover tint: the entity keeps its own
   * colour and only the stretch that would go turns red — a tinted entity
   * under a red stretch reads as two colours fighting. The tint comes back
   * the moment the preview is something else.
   */
  private syncHoverTint(shapeId: string | null, segmentShown: boolean): void {
    if (segmentShown && shapeId !== null) {
      if (this.hoverTintSuppressedFor !== shapeId) {
        this.removeHoverHighlight(shapeId);
        this.hoverTintSuppressedFor = shapeId;
      }
      return;
    }
    if (this.hoverTintSuppressedFor !== null) {
      if (this.hoverTintSuppressedFor === this.hoveredShapeId) {
        this.applyHoverHighlight(this.hoverTintSuppressedFor);
      }
      this.hoverTintSuppressedFor = null;
    }
  }

  /** What a preview draws, as a string — equal keys need no rebuild. */
  private static previewKey(entity: SolvedEntityView, preview: HoverPreview): string {
    if (preview.kind === 'point') {
      return `p:${preview.at[0]},${preview.at[1]}:${preview.snapped}`;
    }
    const first = preview.points[0];
    const last = preview.points[preview.points.length - 1];
    return `s:${entity.entityId}:${preview.points.length}:${first[0]},${first[1]}:${last[0]},${last[1]}`;
  }

  private clearHoverPreview(): void {
    if (this.hoverPreviewOverlay) {
      this.disposeVertexOverlay(this.hoverPreviewOverlay);
      this.hoverPreviewOverlay = null;
      this.hoverPreviewKey = null;
      this.ctx.requestRender();
    }
  }

  /** The solved entity a picked shape belongs to, if any. */
  private entityOfShape(shapeId: string): SolvedEntityView | undefined {
    for (const [entityId, shapeIds] of this.entityShapeIds) {
      if (shapeIds.includes(shapeId)) {
        return this.solvedModel?.entities.get(entityId);
      }
    }
    return undefined;
  }

  private hasSelection(): boolean {
    return this.selectedShapeIds.size > 0 || this.selectedVertexPicks.size > 0 || this.selectedDatums.size > 0;
  }

  private clearSelection(): void {
    for (const id of this.selectedShapeIds) {
      this.removeSelectionHighlight(id);
    }
    this.selectedShapeIds.clear();
    this.edgePickAt.clear();
    for (const pick of this.selectedVertexPicks.values()) {
      this.disposeVertexOverlay(pick.overlay);
    }
    this.selectedVertexPicks.clear();
    for (const [datum, sel] of this.selectedDatums) {
      if (sel.overlay) {
        this.disposeVertexOverlay(sel.overlay);
      }
      if (datum !== 'origin') {
        this.tintAxis(datum, false);
      }
    }
    this.selectedDatums.clear();
    this.pickSequence = [];
  }

  // -- datum (origin/axes) hover & selection --------------------------------

  private selectDatum(hit: SolvedDatumHit): void {
    const overlay = hit.datum === 'origin' ? this.buildVertexOverlay([0, 0], 1) : null;
    if (hit.datum !== 'origin') {
      this.tintAxis(hit.datum, true);
    }
    this.selectedDatums.set(hit.datum, { overlay });
    this.pickSequence.push(`d:${hit.datum}`);
  }

  private deselectDatum(datum: SketchDatumName): void {
    const sel = this.selectedDatums.get(datum);
    if (!sel) {
      return;
    }
    if (sel.overlay) {
      this.disposeVertexOverlay(sel.overlay);
    }
    if (datum !== 'origin') {
      // Keep the tint while still hovered — the move handler restores it.
      this.tintAxis(datum, this.hoveredDatum?.datum === datum);
    }
    this.selectedDatums.delete(datum);
    this.dropFromSequence(`d:${datum}`);
  }

  private applyDatumHover(hit: SolvedDatumHit): void {
    if (this.hoveredDatum?.datum === hit.datum) {
      return;
    }
    this.clearDatumHover();
    this.hoveredDatum = hit;
    if (hit.datum === 'origin') {
      if (!this.selectedDatums.has('origin')) {
        this.hoveredDatumOverlay = this.buildVertexOverlay([0, 0], 0.9);
      }
    } else {
      this.tintAxis(hit.datum, true);
    }
    this.ctx.requestRender();
  }

  private clearDatumHover(): void {
    if (!this.hoveredDatum) {
      return;
    }
    const datum = this.hoveredDatum.datum;
    if (this.hoveredDatumOverlay) {
      this.disposeVertexOverlay(this.hoveredDatumOverlay);
      this.hoveredDatumOverlay = null;
    }
    if (datum !== 'origin' && !this.selectedDatums.has(datum)) {
      this.tintAxis(datum, false);
    }
    this.hoveredDatum = null;
    this.ctx.requestRender();
  }

  /** Tint a scene-mode datum axis line (hover/selection feedback). The line
   * is scene furniture rebuilt on sketch-mode transitions, so the original
   * color/opacity ride its userData rather than handler state. */
  private tintAxis(datum: SketchDatumName, on: boolean): void {
    this.ctx.scene.traverse((obj: Object3D) => {
      if (!obj.userData.isSketchDatumAxis || obj.userData.datum !== datum) {
        return;
      }
      const material = (obj as LineSegments).material as { color?: Color; opacity?: number };
      if (!(material.color instanceof Color)) {
        return;
      }
      if (on) {
        if (obj.userData.datumBaseColor === undefined) {
          obj.userData.datumBaseColor = material.color.getHex();
          obj.userData.datumBaseOpacity = material.opacity;
        }
        material.color.set(themeColors.highlightColor);
        material.opacity = 1;
      } else if (obj.userData.datumBaseColor !== undefined) {
        material.color.setHex(obj.userData.datumBaseColor);
        material.opacity = obj.userData.datumBaseOpacity;
        delete obj.userData.datumBaseColor;
        delete obj.userData.datumBaseOpacity;
      }
    });
  }

  /** Screen-constant ring at a solved vertex: hover feedback and the
   * selected-pick marker (opacity tells them apart). */
  private buildVertexOverlay(point2d: [number, number], opacity: number): Group {
    const pos = localToWorld(point2d, this.plane);
    const normal = this.plane.normal;
    const radius = worldFromMm(CENTER_OVERLAY_RADIUS_MM);
    const geo = new CircleGeometry(radius, 16);
    const mat = new MeshBasicMaterial({
      color: themeColors.highlightColor,
      side: DoubleSide,
      depthTest: false,
      transparent: true,
      opacity,
    });
    const dot = new Mesh(geo, mat);
    dot.renderOrder = 6;
    const group = new Group();
    group.renderOrder = 6;
    group.userData.isMetaShape = true;
    group.add(dot);
    group.position.copy(pos);
    group.lookAt(pos.clone().add(new Vector3(normal.x, normal.y, normal.z)));
    // The group's own position anchors the scaling, so re-anchoring a
    // surviving pick after a re-render keeps its size honest.
    applyConstantPixelSize(dot, group, group.position, CENTER_OVERLAY_PX_RADIUS, radius);
    this.ctx.scene.add(group);
    return group;
  }

  /**
   * The hover marker locked onto a snap mark (a line's or arc's midpoint,
   * a circle's quarter mark): the vertex dot inside a thin ring, both
   * screen-constant, so a snapped cut point reads differently from one
   * sliding freely along the edge.
   */
  private buildSnapMarkerOverlay(point2d: [number, number]): Group {
    const group = this.buildVertexOverlay(point2d, 1);
    const dot = group.children[0] as Mesh;
    const radius = worldFromMm(CENTER_OVERLAY_RADIUS_MM);
    const scale = SNAP_MARKER_PX_RADIUS / CENTER_OVERLAY_PX_RADIUS;
    const ring = new Mesh(
      new RingGeometry(radius * scale * SNAP_MARKER_RING_INNER, radius * scale, 32),
      new MeshBasicMaterial({
        color: themeColors.highlightColor,
        side: DoubleSide,
        depthTest: false,
        transparent: true,
        opacity: 1,
      }),
    );
    ring.renderOrder = dot.renderOrder;
    group.add(ring);
    return group;
  }

  /**
   * The stretch of an edge a click would remove (the Trim tool): a heavier
   * polyline over the edge in the removal colour, screen-constant width
   * like the edges themselves.
   */
  private buildSegmentOverlay(points: [number, number][]): Group {
    const positions: number[] = [];
    for (const p of points) {
      const world = localToWorld(p, this.plane);
      positions.push(world.x, world.y, world.z);
    }
    const geometry = new LineGeometry();
    geometry.setPositions(positions);
    // Transparent (at full opacity) so it renders in the same pass as the
    // sketch edges, after them by render order — an opaque line would draw
    // first and the edge would paint over it.
    const material = new LineMaterial({
      color: themeColors.ghostRemoveEdgeColor.getHex(),
      linewidth: SEGMENT_PREVIEW_WIDTH,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      depthTest: false,
    });
    LineResolutionRegistry.register(material);
    const line = new Line2(geometry, material);
    line.renderOrder = 6;
    const group = new Group();
    group.renderOrder = 6;
    group.userData.isMetaShape = true;
    group.add(line);
    this.ctx.scene.add(group);
    return group;
  }

  /** Tear down an overlay group built here (a vertex dot, a snap ring, a segment line). */
  private disposeVertexOverlay(group: Group): void {
    this.ctx.scene.remove(group);
    for (const child of group.children) {
      const mesh = child as Mesh;
      mesh.geometry.dispose();
      (mesh.material as MeshBasicMaterial).dispose();
    }
  }

  private clearVertexHover(): void {
    if (this.hoveredVertexOverlay) {
      this.disposeVertexOverlay(this.hoveredVertexOverlay);
      this.hoveredVertexOverlay = null;
      this.ctx.requestRender();
    }
    this.hoveredVertex = null;
  }

  /**
   * Select a single shape programmatically (the constraint mini-toolbar
   * re-selects the converted segment after its re-render, whose ids are all
   * new). Fires the change hook like a click would.
   */
  selectShape(shapeId: string): void {
    this.clearSelection();
    this.selectedShapeIds.add(shapeId);
    this.pickSequence.push(`e:${shapeId}`);
    this.applySelectionHighlight(shapeId);
    this.ctx.requestRender();
    this.onSelectionChange?.();
  }

  /**
   * Replace the selection with `shapeIds` on behalf of a dialog (the offset
   * edit seeding the statement's own targets). Ids the current scene doesn't
   * know are skipped. Fires the change hook once, like a click would.
   */
  selectShapes(shapeIds: string[]): void {
    this.clearSelection();
    const known = new Set(this.edges.map(e => e.shapeId));
    for (const shapeId of shapeIds) {
      if (known.has(shapeId) && !this.selectedShapeIds.has(shapeId)) {
        this.selectedShapeIds.add(shapeId);
        this.pickSequence.push(`e:${shapeId}`);
        this.applySelectionHighlight(shapeId);
      }
    }
    this.ctx.requestRender();
    this.onSelectionChange?.();
  }

  /**
   * Drop a single pick on behalf of a dialog (an op dialog's chip ✕). Fires
   * the change hook like a viewport ctrl-click on the shape would.
   */
  deselectShape(shapeId: string): void {
    if (!this.selectedShapeIds.has(shapeId)) {
      return;
    }
    this.removeSelectionHighlight(shapeId);
    this.selectedShapeIds.delete(shapeId);
    this.dropFromSequence(`e:${shapeId}`);
    this.ctx.requestRender();
    this.onSelectionChange?.();
  }

  /**
   * Drop a vertex or datum pick on behalf of a dialog (the rotate dialog
   * keeps exactly one center pick, so a newer one evicts the last). Fires
   * the change hook like a viewport click on the pick would. Edge picks go
   * through {@link deselectShape}.
   */
  deselectSolvedPick(pick: {
    entityId: number;
    role?: 'start' | 'end' | 'center' | null;
    datum?: SketchDatumName;
  }): void {
    if (pick.datum !== undefined) {
      if (!this.selectedDatums.has(pick.datum)) {
        return;
      }
      this.deselectDatum(pick.datum);
      this.ctx.requestRender();
      this.onSelectionChange?.();
      return;
    }
    if (pick.role === undefined) {
      return;
    }
    const key = `${pick.entityId}:${pick.role ?? 'point'}`;
    const existing = this.selectedVertexPicks.get(key);
    if (!existing) {
      return;
    }
    this.disposeVertexOverlay(existing.overlay);
    this.selectedVertexPicks.delete(key);
    this.dropFromSequence(`v:${key}`);
    this.ctx.requestRender();
    this.onSelectionChange?.();
  }

  /**
   * Drop the current selection on behalf of a dialog (the subtract dialog
   * clears between its base and tool slots). Fires the change hook so the
   * dialog preview stays in sync.
   */
  resetSelection(): void {
    this.clearSelection();
    this.ctx.requestRender();
    this.onSelectionChange?.();
  }

  /** The active sketch's badge pick targets, stashed on its SketchMesh. */
  private collectBadgeTargets(sketchId: string): BadgeHitTarget[] {
    this.badgeOwner = null;
    this.ctx.scene.traverse((obj: Object3D) => {
      if (obj.userData.isSketchRoot && obj.userData.sketchObjectId === sketchId
        && Array.isArray(obj.userData.solvedBadgeTargets)) {
        this.badgeOwner = obj;
      }
    });
    return SketchHoverSelectHandler.targetsOf(this.badgeOwner);
  }

  private static targetsOf(owner: Object3D | null): BadgeHitTarget[] {
    return (owner?.userData.solvedBadgeTargets as BadgeHitTarget[] | undefined) ?? [];
  }

  /**
   * The drawn label of the dimension `objId`, or null while it has none. Asked
   * of the mesh itself, not of the targets held here: a live drag of the
   * geometry makes new ones at every frame. And of the mesh in the scene: a
   * change of theme, say, draws the sketch anew without a render.
   */
  dimensionLabel(objId: string): BadgeHitTarget | null {
    let root = this.badgeOwner;
    while (root?.parent) {
      root = root.parent;
    }
    if (root !== this.ctx.scene) {
      this.refreshBadgeTargets();
    }
    return SketchHoverSelectHandler.targetsOf(this.badgeOwner).find(target => target.objId === objId) ?? null;
  }

  /** Screen position of a badge's center: its anchor projected, plus the
   * screen-pixel offset the layout pass parked it at. Hidden glyphs (rows
   * that collapsed into a `+N` pill) report no position at all — the pill
   * itself is read-only and never a pick target. */
  private badgeScreenCenter(target: BadgeHitTarget): { x: number; y: number } | null {
    if (!target.placement.visible) {
      return null;
    }
    const camera = this.ctx.camera;
    const rect = this.canvas.getBoundingClientRect();
    const projected = target.anchorWorld.clone().project(camera);
    if (projected.z > 1) {
      return null;
    }
    return {
      x: rect.left + ((projected.x + 1) / 2) * rect.width + target.placement.dx,
      y: rect.top + ((1 - projected.y) / 2) * rect.height + target.placement.dy,
    };
  }

  /** Offset badges take pick priority over geometry — the solved drag
   * handler consults this before claiming a pointerdown (P4). */
  hasBadgeAt(clientX: number, clientY: number): boolean {
    return this.findBadgeAt(clientX, clientY) !== null;
  }

  /** The badge or dimension label under the cursor — the same pick the
   * hover, the click and the double-click make, for the label drag to
   * grab. */
  glyphAt(clientX: number, clientY: number): BadgeHitTarget | null {
    return this.findBadgeAt(clientX, clientY);
  }

  /**
   * The active sketch's annotations were rebuilt outside a render (a live
   * label drag, a preview put back): its mesh now carries NEW pick targets,
   * and the ones held here point at disposed materials and placements the
   * layout no longer drives. Re-read them, dropping the hover on a target
   * that no longer exists; pinned statements take their tint back.
   */
  refreshBadgeTargets(): void {
    this.clearBadgeHover();
    this.badgeTargets = this.collectBadgeTargets(this.sketchId);
    this.applyPinnedTint();
  }

  /**
   * The browser's double click, for a mouse. A finger's and a pen's double
   * tap is recognised from its taps ({@link noteTap}) and must not be
   * answered twice where the browser reports it as well.
   */
  private handleDoubleClick(e: MouseEvent): void {
    if (pointerKindOf(e) !== 'mouse') {
      return;
    }
    this.doubleClickAt(e.clientX, e.clientY);
  }

  private doubleClickAt(clientX: number, clientY: number): void {
    if (this.isExternalResizing()) {
      return;
    }
    const badge = this.findBadgeAt(clientX, clientY);
    if (badge) {
      this.onConstraintDoubleClick?.({
        objId: badge.objId,
        sourceLocation: badge.sourceLocation,
        clientX,
        clientY,
      });
    }
  }

  /**
   * A point target — a solved entity vertex, or the origin datum — under the
   * cursor, at the hover pass's own threshold. Whatever vetoes a glyph here
   * is exactly what the pick then lands on.
   */
  private hasPointTargetAt(clientX: number, clientY: number): boolean {
    if (!this.solvedModel) {
      return false;
    }
    const point2d = projectToSketch(this.ctx, this.plane, clientX, clientY);
    if (!point2d) {
      return false;
    }
    const threshold = pixelToSketchThreshold(this.ctx, vertexPickPx());
    if (solvedHitTest(this.solvedModel, point2d, threshold, 0)?.type === 'vertex') {
      return true;
    }
    return datumHitTest(this.solvedModel, point2d, threshold, 0) !== null;
  }

  private findBadgeAt(clientX: number, clientY: number): BadgeHitTarget | null {
    // A point target under the cursor keeps its own pick. Dimension labels are
    // big boxes that legitimately lie over the geometry they measure — a
    // diameter's value rides the chord, one gap off the circle's CENTER —
    // while a vertex is a 12 px disc with nowhere else to be grabbed. The
    // label stays pickable everywhere else in its box, and hover, click,
    // double-click and the drag handler's veto all agree because all four ask
    // this one question.
    if (this.hasPointTargetAt(clientX, clientY)) {
      return null;
    }
    let best: BadgeHitTarget | null = null;
    let bestDist = Infinity;
    for (const target of this.badgeTargets) {
      // On-geometry glyphs (coincident dots sit permanently ON the shared
      // vertex) are annotations, not pick targets — hover/click/drag on that
      // spot belongs to the vertex; the statement is picked from the
      // timeline's constraint group instead (P4).
      if (target.onGeometry) {
        continue;
      }
      const centerPos = this.badgeScreenCenter(target);
      if (!centerPos) {
        continue;
      }
      const dx = clientX - centerPos.x;
      const dy = clientY - centerPos.y;
      // Tested in the glyph's OWN frame: an aligned label lies along its
      // dimension line, so a screen-axis box would claim corners the label
      // never covers — twice its area at 45°, all of it over the circle it
      // is dimensioning.
      if (!insideGlyphBox(dx, dy, target, scaledPickRadiusPx(BADGE_HIT_SLACK_PX))) {
        continue;
      }
      const d = dx * dx + dy * dy;
      if (d < bestDist) {
        bestDist = d;
        best = target;
      }
    }
    return best;
  }

  private applyBadgeHover(target: BadgeHitTarget): void {
    this.hoveredBadge = target;
    for (const material of target.materials) {
      material.color.set(themeColors.highlightColor);
    }
    // Light up the entities the constraint references.
    this.hoveredBadgeShapeIds = [];
    for (const entityId of target.refEntityIds) {
      for (const shapeId of this.entityShapeIds.get(entityId) ?? []) {
        this.hoveredBadgeShapeIds.push(shapeId);
        this.applyHoverHighlight(shapeId);
      }
    }
    this.ctx.requestRender();
  }

  /**
   * Tint the glyphs of these constraint statements as if hovered, for as
   * long as they stay pinned. The solved constraint toolbar pins the
   * coincident ring(s) a vertex pick stands for, so the Delete target is
   * visible even though the ring itself is never a pick target (P4).
   */
  setPinnedBadges(objIds: string[]): void {
    const next = new Set(objIds);
    for (const target of this.badgeTargets) {
      if (target.objId !== undefined && this.pinnedBadgeIds.has(target.objId) && !next.has(target.objId)
        && target !== this.hoveredBadge) {
        for (const material of target.materials) {
          material.color.copy(target.baseColor);
        }
      }
    }
    this.pinnedBadgeIds = next;
    this.applyPinnedTint();
    this.ctx.requestRender();
  }

  private applyPinnedTint(): void {
    if (this.pinnedBadgeIds.size === 0) {
      return;
    }
    for (const target of this.badgeTargets) {
      if (target.objId !== undefined && this.pinnedBadgeIds.has(target.objId)) {
        for (const material of target.materials) {
          material.color.set(themeColors.highlightColor);
        }
      }
    }
  }

  private clearBadgeHover(): void {
    if (!this.hoveredBadge) {
      return;
    }
    const pinned = this.hoveredBadge.objId !== undefined && this.pinnedBadgeIds.has(this.hoveredBadge.objId);
    for (const material of this.hoveredBadge.materials) {
      if (pinned) {
        material.color.set(themeColors.highlightColor);
      } else {
        material.color.copy(this.hoveredBadge.baseColor);
      }
    }
    for (const shapeId of this.hoveredBadgeShapeIds) {
      this.removeHoverHighlight(shapeId);
    }
    this.hoveredBadgeShapeIds = [];
    this.hoveredBadge = null;
    if (!this.hoveredShapeId) {
      this.canvas.style.cursor = '';
    }
    this.ctx.requestRender();
  }

  private traverseShapeEdges(shapeId: string, fn: (line: LineSegments) => void): void {
    this.ctx.scene.traverse((obj: Object3D) => {
      if (obj.userData.isMetaShape && !obj.userData.isGuideShape) {
        return;
      }
      if (((obj as LineSegments).isLine || obj.userData.isEdgeLine) && this.findShapeId(obj) === shapeId) {
        fn(obj as LineSegments);
      }
    });
  }

  private findShapeId(obj: Object3D): string | null {
    let cur: Object3D | null = obj;
    while (cur) {
      // Guide groups carry isMetaShape (they share the dash-dot meta
      // rendering) but are selectable — their shapeId counts.
      if (cur.userData.shapeId && (!cur.userData.isMetaShape || cur.userData.isGuideShape)) {
        return cur.userData.shapeId as string;
      }
      cur = cur.parent;
    }
    return null;
  }

  private addCenterOverlay(point2d: [number, number]): void {
    this.removeCenterOverlay();

    const pos = localToWorld(point2d, this.plane);
    const normal = this.plane.normal;
    const planeNormal = new Vector3(normal.x, normal.y, normal.z);

    const radius = worldFromMm(CENTER_OVERLAY_RADIUS_MM);
    const geo = new CircleGeometry(radius, 16);
    const mat = new MeshBasicMaterial({
      color: themeColors.highlightColor,
      side: DoubleSide,
      depthTest: false,
      transparent: true,
      opacity: 0.9,
    });
    const dot = new Mesh(geo, mat);
    dot.renderOrder = 6;

    const group = new Group();
    group.renderOrder = 6;
    group.userData.isCenterOverlay = true;
    group.add(dot);
    group.position.copy(pos);
    group.lookAt(pos.clone().add(planeNormal));

    applyConstantPixelSize(dot, group, pos, CENTER_OVERLAY_PX_RADIUS, radius);

    this.ctx.scene.add(group);
    this.hoveredCenterOverlay = group;
  }

  private removeCenterOverlay(): void {
    if (this.hoveredCenterOverlay) {
      this.ctx.scene.remove(this.hoveredCenterOverlay);
      const dot = this.hoveredCenterOverlay.children[0] as Mesh;
      dot.geometry.dispose();
      (dot.material as MeshBasicMaterial).dispose();
      this.hoveredCenterOverlay = null;
      this.hoveredCenterPoint = null;
    }
  }

}
