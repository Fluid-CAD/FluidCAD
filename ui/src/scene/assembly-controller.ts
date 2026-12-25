import { Box3, Camera, Group, Material, Object3D, Plane, Quaternion, Raycaster, Vector2, Vector3, WebGLRenderer } from 'three';
import { MeshCache, meshCache } from './mesh-cache';
import { InstanceContent } from './instance-content';
import { ConnectorAddress, ConnectorCopiesData, ConnectorData, SceneObjectRender, SerializedAssembly, SerializedAssemblyConnector, SerializedAssemblyInstance, SerializedAssemblyMate, connectorLabel } from '../types';
import { buildObjectMesh } from '../meshes/mesh-factory';
import { SceneIndex } from '../helpers/scene-index';
import { buildConnectorGizmo } from '../meshes/containers/connector-mesh';
import { onThemeChange } from './theme-colors';
import { viewerSettings } from './viewer-settings';
import { buildGhostClone, type ProvisionalReplicaSpec } from './provisional-replicas';
import {
  CONNECTOR_HOVER_SCALE,
  CONNECTOR_PICK_RADIUS_PX,
  ConnectorGizmoPicker,
  type ConnectorGizmoTarget,
  type ConnectorPickCandidate,
} from './connector-gizmo-picker';
import {
  AssemblySolverModel,
  Quaternion as SolverQuaternion,
  Solver,
  Vector3 as SolverVector3,
  WORLD_BODY_ID,
  bodyFreedom,
  buildMateGraph,
  emptySolverOutput,
  isAcceptableDragFrame,
  isInstanceFullyLocked,
  mateReadoutValue,
} from '../../../lib/assembly-solver/index.js';
import { PartMateGeometryReader } from './part-mate-geometry';
import { DragSession, exceedsGrabSlop, isReplayedPress, isSecondaryTouch, replayPress, type DragEnd } from '../input/drag-session';
import { onPointerHoverChange, pointerCanHover } from '../input/pointer-hover';
import { pointerKindOf } from '../input/pointer-kind';
import type { BodyFreedom, BodyState, ConnectorState, ContactState, MateReadout, MateRecord, RelationRecord, SolverInput, SolverOutput, TreeEdge } from '../../../lib/assembly-solver/index.js';

/**
 * Gizmo opacity while the mate dialog's connector picker is armed: every
 * connector shows translucent so the full pickable set is visible at a
 * glance; the hovered and already-picked ones render fully opaque.
 */
const MATE_PICKING_GIZMO_OPACITY = 0.4;

/** A picked frame's gizmo: as strong as the connector tool's locked preview. */
const PROVISIONAL_CONNECTOR_OPACITY = 0.85;

/** A frame a mate dialog picked on an instance where no connector stands, in the part's own space. */
export type ProvisionalConnector = {
  instanceId: string;
  /** The dialog's id for it — what its provisional mate names the side by. */
  connectorId: string;
  frame: { origin: Vec3Like; xDirection: Vec3Like; yDirection: Vec3Like; normal: Vec3Like };
};

type Vec3Like = { x: number; y: number; z: number };

type InstanceState = {
  data: SerializedAssemblyInstance;
  group: Group;
  connectors: ConnectorState[];
  /** Classified exposures of the instance's part — tangent-mate geometry. */
  contacts: ContactState[];
  /** What the group draws, as built (null: not nameable — rebuilt on any render that re-mints the part). */
  content: InstanceContent | null;
};

/** How the last {@link AssemblyController.update} treated the instances (measuring, tests). */
export type InstanceUpdateStats = { kept: number; rebuilt: number; removed: number };

export type InstanceDragReleaseHandler = (
  instanceId: string,
  position: { x: number; y: number; z: number },
) => void;

/**
 * Fired once per gesture, when a claimed pointer first moves past the drag
 * threshold — not on pointerdown, so a click that never moves keeps the
 * viewer's selection (it is a face/edge pick, possibly ctrl-adding to a
 * measurement).
 */
export type InstanceDragClaimHandler = () => void;

export type SolverUpdateHandler = (output: SolverOutput) => void;

/** One connector an instance carries — see {@link AssemblyController.listInstanceConnectors}. */
export type InstanceConnectorEntry = {
  connectorId: string;
  name: string;
  /** A copy's pattern slot (`name.instance(slot)`); absent on a declared connector. */
  slot?: number;
  /** A copy's seed — the declared connector it copies. */
  seedId?: string;
};

/**
 * A connector and the copies a `copy()` statement made of it, as scene ids
 * with their pattern slots, in slot order — the seed at the original's slot.
 */
export type ConnectorFamilyView = {
  seedId: string;
  originalSlot: number;
  members: { connectorId: string; slot: number }[];
};

export type DragValueHandler = (readout: MateReadout | null) => void;

/**
 * The slider/revolute tree edge incident to the dragged instance, resolved
 * once at drag-start (mate topology is fixed for the gesture). Holds the
 * driver/follower ids + their body-local connector frames so the live value
 * can be recomputed from the solved poses each frame.
 */
type ReadoutEdge = {
  mate: MateRecord;
  driverId: string;
  driverConn: ConnectorState;
  followerId: string;
  followerConn: ConnectorState;
};

/**
 * A pointer's claim on a part: from the press that landed on it to the
 * release that drops it (or the cancel that puts it back).
 */
type PointerDragState = {
  instanceId: string;
  /**
   * The press that claimed the gesture, and the one pointer it belongs to:
   * the session hears that pointer's moves, release and cancel and nobody
   * else's (a second finger or a resting palm is another pointer on the
   * same canvas), holds its capture, and knows whether the press has
   * become a drag.
   */
  session: DragSession;
  /**
   * Where every instance stood when the press became a drag — the solver
   * moves the dragged part's followers with it — for a gesture that is
   * cancelled, not dropped, to put back. Null until then.
   */
  startPoses: Map<string, { position: Vector3; quaternion: Quaternion }> | null;
  plane: Plane;
  /** Vector from grab-point world position to body origin, captured at
   *  drag-start. Free-body translation uses this to convert cursor world
   *  → body origin target each frame. */
  grabOffset: Vector3;
  /** Grab point in the body's *local* frame (at drag-start). Combined
   *  with the body's live pose this gives the grab point's current world
   *  position, which is what mate-aware drag handlers need to compute
   *  the rotation that makes the grab point track the cursor. */
  grabLocal: Vector3;
  /** Last solved cursor position, in client coords. Pointer events
   *  often arrive faster than the cursor visibly moves (high-rate
   *  mice + browser smoothing); skipping a solve when (clientX,
   *  clientY) is identical to the previous one drops a meaningful
   *  fraction of redundant work without introducing latency, since
   *  the result would be identical. */
  lastSolvedClientX: number;
  lastSolvedClientY: number;
  /** The slider/revolute joint being manipulated, resolved at drag-start;
   *  null when the dragged body isn't on one (no live value shown). */
  readoutEdge: ReadoutEdge | null;
};

export class AssemblyController {
  private container = new Group();
  private instances = new Map<string, InstanceState>();
  private lastUpdateStats: InstanceUpdateStats = { kept: 0, rebuilt: 0, removed: 0 };
  private partTemplates = new Map<string, SceneObjectRender>();
  private allObjects: SceneObjectRender[] = [];
  /** The timeline eye's rows in the current render — see {@link setRowDisplay}. */
  private shownRowIds: ReadonlySet<string> = new Set();
  private hiddenRowIds: ReadonlySet<string> = new Set();
  /**
   * The render's assembly as the solver takes it — bodies, mates and
   * relations built by the model the engine solves with too, so the viewer
   * and every server-side reader place the parts with the same input.
   */
  private model = AssemblySolverModel.empty();
  /** The committed `mate()` records ({@link model}'s). */
  private mates: MateRecord[] = [];
  /** The committed `relation()` records, as the solver couples them. */
  private relations: RelationRecord[] = [];
  private dragReleaseHandler: InstanceDragReleaseHandler | null = null;
  private dragClaimHandler: InstanceDragClaimHandler | null = null;
  private solverUpdateHandler: SolverUpdateHandler | null = null;
  private dragValueHandler: DragValueHandler | null = null;
  private solver = new Solver();
  /**
   * Instance the cursor is on. Connectors are hidden by default in assembly
   * mode; hover reveals the ones on this instance only while a mate dialog
   * has picking armed ({@link matePicking}) — with no dialog open hover
   * shows nothing, and the id is just kept current so arming reveals the
   * part already under the cursor. Tracking the id (not a Group ref) keeps
   * it valid across diff updates that may replace the underlying group.
   */
  private hoveredInstanceId: string | null = null;
  /**
   * Connectors that should stay visible regardless of hover state — set
   * by {@link highlightMate} so the two connectors participating in the
   * selected joint remain visible after the cursor leaves their instances.
   * Cleared by {@link clearHighlight}.
   */
  private mateRevealedConnectors = new Set<Object3D>();
  /**
   * Connectors currently filling the mate dialog's slots, keyed per
   * (instance, connector) pair ({@link pickedSlotKey}) — connector ids are
   * part-scoped and shared by every instance of the part, so a bare-id set
   * would light the connector up on all of the part's siblings. Picked
   * slots render opaque while picking (the rest stay translucent) and stay
   * pinned visible in hover-reveal mode. Scene ids, refreshed by the
   * service on every render re-resolve.
   */
  private matePickedSlotKeys = new Set<string>();
  /**
   * A mate dialog's connector slot is armed: connectors are screen-pickable
   * ({@link pickConnectorAt}) and pointerdown never claims a drag — a click
   * means "pick", not "move". Set via {@link setMatePicking}.
   */
  private matePicking = false;
  /**
   * A viewport tool owns the pointer (the Move tool): pointerdown never
   * claims a part drag, so the tool's own pick and the camera get every
   * press. Set via {@link setPointerDragSuspended}.
   */
  private pointerDragSuspended = false;
  /**
   * How armed picking reveals gizmos: `true` (create mode) shows every
   * connector; `false` (edit mode) reveals on hover, plus the slot-filling
   * connectors pinned so the mate's current endpoints stay in view.
   * Meaningful only while {@link matePicking}.
   */
  private matePickingRevealAll = true;
  /**
   * The hover reveal's stand-in for a pointer that cannot hover (a finger, a
   * pen that has not been seen above the glass): while such a pointer is in
   * use, every connector shows, as in create mode — there is no other way
   * to see what a tap could pick. Asked for by the dialogs whose connectors
   * ARE pick targets (the mate dialog's edit mode); where the reveal is only
   * a hint it stays a hover's. Meaningful only while {@link matePicking}
   * without {@link matePickingRevealAll}.
   */
  private matePickingRevealAllWithoutHover = false;
  /**
   * Connector hovered while {@link matePicking} — its gizmo renders enlarged
   * (see {@link applyConnectorHighlight}). Tracked as an id so it survives
   * diff updates that replace the underlying meshes.
   */
  private highlightedConnectorId: string | null = null;
  /**
   * Set on pointerup for the gesture that just ended (or `null` once
   * consumed / between gestures). Read via {@link consumeRecentDrag}: if
   * non-null, the viewer's mouseup-as-click handler suppresses the
   * face-selection click and uses the instance id to suppress hover on the
   * just-dropped part until the cursor leaves it. `moved` distinguishes a
   * real drag from a plain click on the part — every pointerdown on a
   * draggable instance is claimed here (so no face pick ever fires for
   * one), and a no-move claim is the viewer's only signal that the user
   * *clicked* the part (it becomes an instance selection → transform
   * gizmo). Eagerly cleared at the start of the next pointerdown so it can
   * never leak across gestures if a mouseup is missed.
   */
  private postDragSuppress: { instanceId: string; moved: boolean } | null = null;
  /** Screen-space connector picking, shared with the part scene's dialogs. */
  private readonly gizmoPicker: ConnectorGizmoPicker;

  /**
   * A programmatic drag claimed by the transform gizmo: the driver feeds
   * axis-constrained targets through the same solver loop the pointer drag
   * uses. Mutually exclusive with {@link dragState}; participates in the
   * same isDragging / update()-skip guards so a mid-drag render doesn't
   * snap the manipulated part back.
   */
  /**
   * A programmatic drag's claim: the gizmo's or the Move tool's on one
   * instance, or the Move tool's rigid translation of a sub-assembly's
   * instances ({@link beginExternalGroupDrag}), whose `members` hold each
   * one's pose at the claim.
   */
  private externalDrag: {
    instanceId: string;
    members?: Map<string, { position: Vector3; quaternion: Quaternion }>;
  } | null = null;

  /**
   * The mate dialog's live preview: a not-yet-committed mate solved alongside
   * the real ones so the parts pull together while the dialog is still open.
   * Never persisted; cleared (with poses restored from the serialized data)
   * when the dialog closes or its picks change.
   */
  private provisionalMate: MateRecord | null = null;
  /**
   * The relation dialog's live preview: a not-yet-committed relation solved
   * alongside the real ones, so dragging either gear turns the other while
   * the dialog is open. Same contract as {@link provisionalMate}: a record
   * sharing a committed id replaces it (the edit dialog), a fresh id appends.
   */
  private provisionalRelation: RelationRecord | null = null;

  /**
   * The replicate dialog's live preview: ghost clones of the seed's bodies,
   * one set per complete row, solved alongside the real ones through the
   * row's re-targeted mates so each candidate replica lands on its targets
   * while the dialog is still open. Ghosts live in {@link provisionalGroup}
   * — never in `instances`, so they are neither pickable nor draggable —
   * and are disposed on the next render (the service re-sends the spec
   * after re-resolving its picks). `committed` keeps the ghosts on screen
   * but out of the solve once Apply has written the statement.
   */
  private provisionalReplicas: {
    rows: { mates: MateRecord[] }[];
    ghosts: Map<string, { source: InstanceState; group: Group }>;
    committed: boolean;
  } | null = null;
  private provisionalGroup = new Group();

  /**
   * Frames a mate dialog picked on instances where no connector stands —
   * the face centre or edge point Apply will put a connector on. Each rides
   * its instance like one of the part's own: the solve reads it as a
   * connector of that body (so the candidate mate previews before any
   * statement is written), and its gizmo is drawn where the instance is.
   * Set via {@link setProvisionalConnectors}.
   */
  private provisionalConnectors: ProvisionalConnector[] = [];
  /** One holder per provisional connector, posed as its instance — see {@link syncProvisionalConnectors}. */
  private provisionalConnectorGroup = new Group();

  private dragState: PointerDragState | null = null;

  /**
   * The assembly's own connectors (`connector('name', [x, y, z])` at
   * assembly level) — connector-style gizmos at their built frames that
   * mate dialogs pick as a side. They live outside the instance map: they
   * are the assembly's frames, not instances. Rebuilt on every update from
   * the payload's `connectors`, keyed by scene id.
   */
  private worldGroup = new Group();
  private worldConnectors = new Map<string, { data: SerializedAssemblyConnector; group: Group }>();
  /**
   * Labels the user hid from the rail — `bay`, or `bay.instance(2)` for a
   * copy (labels survive the per-render id re-mint; a copy shares its
   * seed's name, so a name alone would hide the whole family).
   */
  private hiddenWorldConnectorLabels = new Set<string>();
  /** World connectors a joints-panel mate selection keeps visible. */
  private worldPinned = new Set<string>();

  /**
   * The parts panel's Transparency… slider: instance id → the transparency
   * shown instead of the statement's, so dragging the slider fades the part
   * live and a render landing mid-drag keeps the slider's value. `held`
   * while the popover is open; a released preview whose value was written
   * to the source stays up until the next render brings it, so closing the
   * popover never flashes the old value.
   */
  private transparencyPreview = new Map<string, { value: number; held: boolean }>();

  /**
   * The previous render's {@link poseInputsKey}. A render whose key matches
   * changed nothing a solve reads — only display state such as
   * `.transparent()` or `.name()` — so every instance keeps the pose it has
   * on screen rather than re-syncing to its statement pose.
   */
  private lastPoseInputsKey: string | null = null;

  /**
   * What the constructor signed the controller up for outside itself: the
   * mesh cache, the theme, the view settings, the pointer in use. Each is a
   * module that outlives a viewer and holds its listeners strongly, so
   * {@link dispose} has to take every one of them back.
   */
  private readonly unsubscribers: (() => void)[] = [];

  constructor(
    private renderer: WebGLRenderer,
    private camera: Camera,
    private requestRender: () => void,
    private createPickingRaycaster: (ndcX: number, ndcY: number) => Raycaster,
  ) {
    this.gizmoPicker = new ConnectorGizmoPicker(() => this.camera, renderer.domElement);
    this.container.name = 'assemblyContainer';
    // The instances draw from the page's mesh cache — every instance of a
    // template the same geometry (P6) — and stay alive while a part file is
    // on screen (the container detached): the cache frees nothing they use.
    // The viewer keeps one controller per session.
    this.unsubscribers.push(meshCache.watch(this.container));
    this.worldGroup.name = 'assemblyWorldConnectors';
    this.container.add(this.worldGroup);
    this.provisionalGroup.name = 'assemblyProvisionalReplicas';
    this.container.add(this.provisionalGroup);
    this.provisionalConnectorGroup.name = 'assemblyProvisionalConnectors';
    this.provisionalConnectorGroup.userData.isMetaShape = true;
    this.container.add(this.provisionalConnectorGroup);
    this.attachPointerHandlers();
    // Face/edge colors are baked into materials at build time and the
    // viewer's theme-change rebuild deliberately skips assembly mode, so
    // the controller re-meshes its own instance groups. Subscribed for the
    // controller's whole life — the viewer keeps one instance per session.
    this.unsubscribers.push(onThemeChange(() => this.rebuildInstanceMeshes()));
    // The "Connectors" view toggle covers the assembly's own connectors
    // too; the viewer's subscriber only walks the compiled part mesh.
    this.unsubscribers.push(viewerSettings.subscribe(() => {
      this.applyWorldConnectorVisibility();
      this.requestRender();
    }));
    // The hover reveal follows the pointer in use: a dialog armed under a
    // mouse and then worked with a finger shows every connector from the
    // first touch, and goes back to revealing on hover when the mouse moves.
    this.unsubscribers.push(onPointerHoverChange(() => {
      if (!this.matePicking || this.matePickingRevealAll || !this.matePickingRevealAllWithoutHover) {
        return;
      }
      for (const state of this.instances.values()) {
        this.applyConnectorVisibility(state);
      }
      this.requestRender();
    }));
  }

  /**
   * The viewer is going away: let go of everything that would keep the
   * controller, and through it the renderer, the camera and every instance
   * group, reachable from the page. The theme, the view settings, the
   * pointer trackers and the mesh cache are modules that live as long as the
   * page does; a viewer embedded in someone else's page is created and
   * disposed many times over in that life. A gesture still held is given up
   * first, since its session listens on the window. Not for reuse afterwards.
   */
  dispose(): void {
    this.cancelPointerGesture();
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown, true);
    for (const unsubscribe of this.unsubscribers.splice(0)) {
      unsubscribe();
    }
  }

  /**
   * Re-mesh every instance with the current theme colors. Live pose is
   * copied from the old group (the solver may have moved it off the
   * serialized position), along with per-instance visibility; connector
   * reveal/highlight state is re-asserted the same way {@link update} does
   * after a rebuild. Runs even while the container is detached (a part
   * file on screen) so switching back to the assembly shows fresh colors.
   */
  private rebuildInstanceMeshes(): void {
    if (this.instances.size === 0) {
      return;
    }
    for (const state of this.instances.values()) {
      const group = this.buildInstanceGroup(state.data);
      if (!group) {
        continue;
      }
      group.position.copy(state.group.position);
      group.quaternion.copy(state.group.quaternion);
      group.visible = state.group.visible;
      this.container.remove(state.group);
      this.disposeGroup(state.group);
      state.group = group;
      this.container.add(group);
      this.applyConnectorVisibility(state);
    }
    this.applyConnectorHighlight();
    this.requestRender();
  }

  getContainer(): Group {
    return this.container;
  }

  /**
   * The timeline eye's rows, by scene id: consumed sketches, planes and axes
   * to draw anyway, and unconsumed ones to leave out. Every instance of the
   * part re-meshes with them; `rebuild: false` only records them, for the
   * {@link update} about to run with the render they belong to.
   */
  setRowDisplay(shownIds: ReadonlySet<string>, hiddenIds: ReadonlySet<string>, options: { rebuild?: boolean } = {}): void {
    const same = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every(id => b.has(id));
    const changed = !same(shownIds, this.shownRowIds) || !same(hiddenIds, this.hiddenRowIds);
    this.shownRowIds = new Set(shownIds);
    this.hiddenRowIds = new Set(hiddenIds);
    if (changed && options.rebuild !== false) {
      this.rebuildInstanceMeshes();
    }
  }

  /** How the last {@link update} treated the instances: kept (its group drew the part already), rebuilt, removed. */
  getLastUpdateStats(): InstanceUpdateStats {
    return { ...this.lastUpdateStats };
  }

  /**
   * Drop the instance highlight's tint from a group a render keeps: the
   * render wipes the selection, as a rebuilt group would show it.
   */
  private static restoreTint(group: Object3D): void {
    group.traverse((child) => {
      if (child.userData.assemblyOriginalColor !== undefined) {
        const mat = (child as any).material;
        if (mat?.color) {
          mat.color.setHex(child.userData.assemblyOriginalColor);
        }
        delete child.userData.assemblyOriginalColor;
      }
    });
  }

  /**
   * Diff incoming assembly data against current state. The source is the
   * source of truth for poses (phase 03b: drag-release writes `.translate(...)` back
   * into the file), so existing instances are re-synced from the new
   * `inst.position` / `inst.quaternion`. The currently dragged instance is
   * skipped to avoid snapping it back mid-drag — the next render after
   * pointerup will catch up. Removed instances are pruned.
   *
   * A render that changed none of the solve's inputs ({@link poseInputsKey})
   * re-syncs nothing: every instance keeps its on-screen pose. A mated part
   * dragged by hand is live-only (its statement keeps the warm-start pose),
   * so re-syncing on, say, a `.transparent()` edit would snap it back.
   */
  update(sceneObjects: SceneObjectRender[], assembly: SerializedAssembly): void {
    this.allObjects = sceneObjects;
    this.partTemplates.clear();
    for (const obj of sceneObjects) {
      if (obj.type === 'part' && obj.id) {
        this.partTemplates.set(obj.id, obj);
      }
    }
    this.model = new AssemblySolverModel({
      instances: assembly.instances,
      mates: assembly.mates,
      relations: assembly.relations,
      connectors: assembly.connectors,
      partGeometry: partId => PartMateGeometryReader.of(sceneObjects, partId),
    });
    this.mates = this.model.mates;
    this.relations = this.model.relations;
    this.rebuildWorldConnectors(assembly.connectors ?? []);
    // Ghost clones were built from the previous render's meshes; the
    // replicate dialog re-sends its spec once its picks re-resolve.
    this.disposeProvisionalReplicas();

    const poseInputsKey = this.poseInputsKey(assembly);
    const keepLivePoses = poseInputsKey === this.lastPoseInputsKey;
    this.lastPoseInputsKey = poseInputsKey;
    for (const [id, preview] of this.transparencyPreview) {
      if (!preview.held) {
        this.transparencyPreview.delete(id);
      }
    }

    const stats: InstanceUpdateStats = { kept: 0, rebuilt: 0, removed: 0 };
    // A part's content, once per part (instances of a template share it) —
    // what keeps an unchanged instance's group across a render that
    // re-minted every id (S6b). Off with the mesh cache's switch.
    const reuse = MeshCache.enabled();
    const contents = new Map<string, InstanceContent | null>();
    const contentOf = (partId: string): InstanceContent | null => {
      if (!reuse) {
        return null;
      }
      if (!contents.has(partId)) {
        contents.set(partId, InstanceContent.of(partId, this.allObjects));
      }
      return contents.get(partId)!;
    };

    const incomingIds = new Set(assembly.instances.map(i => i.instanceId));
    for (const [id, state] of this.instances) {
      if (!incomingIds.has(id)) {
        stats.removed++;
        this.container.remove(state.group);
        this.disposeGroup(state.group);
        this.instances.delete(id);
        this.transparencyPreview.delete(id);
        if (this.hoveredInstanceId === id) {
          this.hoveredInstanceId = null;
        }
      }
    }

    for (const inst of assembly.instances) {
      const { connectors, contacts } = this.model.geometryOfPart(inst.partId);
      const existing = this.instances.get(inst.instanceId);
      // SceneCompare flips `fromCache` to false on any object it had to
      // rebuild — including when a parameter change shifts a partName (and
      // its whole subtree) into fresh ids. The pose-only fast path below
      // would keep showing the previous mesh, so check the part's subtree
      // and force a rebuild if anything in it was re-built this render.
      const subtreeFresh = this.partSubtreeWasRebuilt(inst.partId);
      const isDragging = this.dragState?.instanceId === inst.instanceId
        || this.isExternallyDragged(inst.instanceId);
      // partId-changed guard: instance ids are counter-based, so commenting
      // out an earlier insert() shifts a later instance onto an id whose
      // existing group was built from a different part. Without this check
      // the fast path below would just patch pose/data and leave the wrong
      // mesh on screen.
      const partChanged = existing !== undefined && existing.data.partId !== inst.partId;
      // Read before the group is replaced: part ids re-mint every assembly
      // render (AssemblyCompare inherits no identity), so the rebuild below
      // is the usual path, not the exception — and `partChanged` with it.
      // An id that really moved onto another part changes the key instead.
      const livePose = existing && (isDragging || keepLivePoses)
        ? { position: existing.group.position.clone(), quaternion: existing.group.quaternion.clone() }
        : null;
      // The same ids and nothing rebuilt — or, ids re-minted, the very same
      // content (rows and mesh keys): the group already draws this part.
      const content = contentOf(inst.partId);
      const sameIds = existing !== undefined && !partChanged && (!subtreeFresh || isDragging);
      const sameContent = existing !== undefined && content !== null && content.equals(existing.content);
      if (existing && (sameIds || sameContent)) {
        if (!sameIds && existing.content && content) {
          content.restamp(existing.group, existing.content);
        }
        // Kept mid-drag over a rebuilt part, the group draws what it drew:
        // no content, so the render after the drag rebuilds it.
        existing.content = sameContent || !subtreeFresh ? content : null;
        AssemblyController.restoreTint(existing.group);
        stats.kept++;
        existing.data = inst;
        existing.connectors = connectors;
        existing.contacts = contacts;
        existing.group.userData.grounded = inst.grounded;
        existing.group.userData.draggable = !inst.grounded;
        if (!livePose) {
          existing.group.position.set(inst.position.x, inst.position.y, inst.position.z);
          existing.group.quaternion.set(
            inst.quaternion.x, inst.quaternion.y, inst.quaternion.z, inst.quaternion.w,
          );
        }
        this.applyTransparency(existing);
        continue;
      }
      // The eye toggle is view state the payload doesn't carry; a rebuilt
      // group must not show a part the parts panel lists as hidden.
      const visible = existing?.group.visible ?? true;
      if (existing) {
        this.container.remove(existing.group);
        this.disposeGroup(existing.group);
        this.instances.delete(inst.instanceId);
      }
      const group = this.buildInstanceGroup(inst);
      if (!group) continue;
      stats.rebuilt++;
      if (livePose) {
        group.position.copy(livePose.position);
        group.quaternion.copy(livePose.quaternion);
      }
      group.visible = visible;
      this.instances.set(inst.instanceId, { data: inst, group, connectors, contacts, content });
      this.container.add(group);
    }
    this.lastUpdateStats = stats;

    // Rebuilt groups start with their connectors hidden and unhighlighted;
    // re-assert the reveal/highlight state so a render mid-pick doesn't
    // blank the gizmos the user is aiming at.
    for (const state of this.instances.values()) {
      this.applyConnectorVisibility(state);
    }
    this.applyConnectorHighlight();

    // Kick a no-drag solve so the DOF readout reflects the current state.
    this.runSolverRefresh();
  }

  clear(): void {
    for (const state of this.instances.values()) {
      this.container.remove(state.group);
      this.disposeGroup(state.group);
    }
    this.instances.clear();
    this.partTemplates.clear();
    this.allObjects = [];
    this.model = AssemblySolverModel.empty();
    this.mates = [];
    this.relations = [];
    this.transparencyPreview.clear();
    this.lastPoseInputsKey = null;
    this.hoveredInstanceId = null;
    this.externalDrag = null;
    this.provisionalMate = null;
    this.provisionalRelation = null;
    this.setProvisionalConnectors([]);
    this.disposeProvisionalReplicas();
    this.worldPinned.clear();
    this.rebuildWorldConnectors([]);
  }

  /**
   * Track the instance the cursor is on and — only while a mate dialog has
   * picking armed — reveal its connectors, hiding any previously-revealed
   * set. With no dialog open the id is still recorded (so arming reveals
   * the part already under the cursor) but connectors stay hidden (see
   * {@link buildInstanceGroup}). The viewer's hover handler drives this
   * method based on pick results. Pass `null` to clear.
   */
  setHoveredInstance(instanceId: string | null): void {
    if (this.hoveredInstanceId === instanceId) return;
    const prevId = this.hoveredInstanceId;
    this.hoveredInstanceId = instanceId;
    if (!this.matePicking) {
      return;
    }
    if (prevId) {
      const prev = this.instances.get(prevId);
      if (prev) this.applyConnectorVisibility(prev);
    }
    if (instanceId) {
      const next = this.instances.get(instanceId);
      if (next) this.applyConnectorVisibility(next);
    }
    this.requestRender();
  }

  /**
   * Walk an instance group's connectors and set visibility from the union
   * of the reveal sources, all but the last gated on an armed mate dialog:
   * reveal-all (create mode shows every gizmo), hover (edit mode reveals
   * the instance under the cursor) — or, for a pointer that cannot hover,
   * every instance in its place ({@link matePickingRevealAllWithoutHover})
   * — slot pinning (the connectors filling the dialog's slots), and —
   * dialog or not — pinning by a joints-panel mate selection. With no
   * dialog open plain hover reveals nothing.
   * Single source of truth so hover transitions don't accidentally hide
   * pinned connectors and pin clearing doesn't hide hovered ones.
   */
  private applyConnectorVisibility(state: InstanceState): void {
    const isHovered = this.hoveredInstanceId === state.data.instanceId;
    const revealAll = this.matePickingRevealAll
      || (this.matePickingRevealAllWithoutHover && !pointerCanHover());
    state.group.traverse((child) => {
      if (!child.userData?.isConnector) return;
      child.visible = (this.matePicking && (
        revealAll
        || isHovered
        || this.isPickedSlot(state.data.instanceId, child)
      ))
        || this.mateRevealedConnectors.has(child);
      this.applyConnectorOpacity(child, state.data.instanceId);
    });
  }

  /** Whether this connector mesh fills a mate-dialog slot ON this instance. */
  private isPickedSlot(instanceId: string, child: Object3D): boolean {
    const connectorId = child.userData?.connectorId;
    return typeof connectorId === 'string'
      && this.matePickedSlotKeys.has(pickedSlotKey(instanceId, connectorId));
  }

  /**
   * Sync one connector root's gizmo opacity to the picking state: while the
   * mate dialog is picking, everything renders translucent except the
   * hovered and slot-filling connectors; outside picking the gizmos are
   * fully opaque (hover-reveal and pinned mates show the normal triad).
   */
  private applyConnectorOpacity(root: Object3D, instanceId: string): void {
    const emphasized = root.userData?.connectorId === this.highlightedConnectorId
      || this.isPickedSlot(instanceId, root);
    const opacity = !this.matePicking || emphasized ? 1 : MATE_PICKING_GIZMO_OPACITY;
    root.traverse((o) => {
      const mat = (o as { material?: { opacity?: number } }).material;
      if (mat && typeof mat.opacity === 'number') {
        mat.opacity = opacity;
      }
    });
  }

  /** Rebuild the world-connector gizmos from the payload (ids re-mint per render). */
  private rebuildWorldConnectors(connectors: SerializedAssemblyConnector[]): void {
    for (const { group } of this.worldConnectors.values()) {
      this.worldGroup.remove(group);
      this.disposeGroup(group);
    }
    this.worldConnectors.clear();
    for (const data of connectors) {
      const group = new Group();
      group.name = `assemblyConnector:${AssemblyController.worldConnectorLabel(data)}`;
      group.userData.isMetaShape = true;
      group.userData.isConnector = true;
      group.userData.connectorId = data.connectorId;
      group.userData.connectorName = data.name;
      group.add(buildConnectorGizmo({
        origin: data.origin,
        xDirection: data.xDirection,
        yDirection: data.yDirection,
        normal: data.normal,
      }, this.camera));
      this.worldGroup.add(group);
      this.worldConnectors.set(data.connectorId, { data, group });
    }
    this.applyWorldConnectorVisibility();
  }

  /**
   * World connectors are the user's own features, so they show by default
   * — hidden by the rail's eye toggle or the "Connectors" view toggle. A
   * mate dialog's picking and a joints-panel mate selection reveal a hidden
   * one again (the pick set must be complete; a pinned joint's fixed end
   * must be visible).
   */
  private applyWorldConnectorVisibility(): void {
    const show = viewerSettings.current.showConnectors;
    for (const [id, { data, group }] of this.worldConnectors) {
      group.visible = (show && !this.hiddenWorldConnectorLabels.has(AssemblyController.worldConnectorLabel(data)))
        || this.matePicking
        || this.worldPinned.has(id);
      this.applyConnectorOpacity(group, WORLD_BODY_ID);
    }
  }

  /** How code names an assembly connector: `bay`, or `bay.instance(2)` for a copy. */
  private static worldConnectorLabel(data: SerializedAssemblyConnector): string {
    return connectorLabel(data.name, data.copy?.slot);
  }

  /** The rail's eye toggle for one assembly connector, by label (`bay`, `bay.instance(2)`). */
  setWorldConnectorHidden(label: string, hidden: boolean): void {
    if (hidden) {
      this.hiddenWorldConnectorLabels.add(label);
    } else {
      this.hiddenWorldConnectorLabels.delete(label);
    }
    this.applyWorldConnectorVisibility();
    this.requestRender();
  }

  isWorldConnectorHidden(label: string): boolean {
    return this.hiddenWorldConnectorLabels.has(label);
  }

  /**
   * The current render's scene id of an assembly connector by its address —
   * its name, and a copy's slot — or null.
   */
  findWorldConnectorId(name: string, slot?: number): string | null {
    for (const [id, { data }] of this.worldConnectors) {
      if (data.name === name && data.copy?.slot === slot) {
        return id;
      }
    }
    return null;
  }

  /** The named assembly connector's gizmo group (tests and the rail's hover). */
  getWorldConnectorGroup(connectorId: string): Group | null {
    return this.worldConnectors.get(connectorId)?.group ?? null;
  }

  /**
   * True if any SceneObjectRender in `partId`'s subtree has `fromCache: false`
   * — i.e. the lib-side SceneCompare had to rebuild it this render. The
   * partTemplate itself is included in the walk so a partName change (which
   * breaks compare at the part) also counts.
   */
  private partSubtreeWasRebuilt(partId: string): boolean {
    return SceneIndex.of(this.allObjects).subtreeRebuilt(partId);
  }

  /**
   * Everything a solve reads, spelled so two renders of the same model
   * compare equal: each instance's statement pose, grounding, owner and part
   * — its connector frames and exposures by value, since scene ids re-mint
   * every render — the mates with their connector sides resolved to those
   * frames, the relations, and the assembly's own connector frames.
   * Display-only state (names, transparency, source lines) stays out.
   */
  private poseInputsKey(assembly: SerializedAssembly): string {
    const frames = new Map<string, number[]>();
    const instances = assembly.instances.map((inst) => {
      const geometry = this.model.geometryOfPart(inst.partId);
      const connectors = geometry.connectors.map((c) => {
        const frame = [c.localOrigin, c.localXDirection, c.localNormal].flatMap(v => [v.x, v.y, v.z]);
        frames.set(c.connectorId, frame);
        return frame;
      });
      return [
        inst.instanceId, inst.owner ?? '', inst.partName, inst.grounded,
        inst.position, inst.quaternion, connectors, geometry.contacts,
      ];
    });
    const world = (assembly.connectors ?? []).map((c) => {
      const frame = [c.origin, c.xDirection, c.yDirection, c.normal].flatMap(v => [v.x, v.y, v.z]);
      frames.set(c.connectorId, frame);
      return frame;
    });
    const frameOf = (connectorId: string | undefined) =>
      connectorId === undefined ? null : frames.get(connectorId) ?? connectorId;
    const mates = assembly.mates.map(m => [
      m.mateId, m.type, m.options ?? null,
      m.connectorA?.instanceId ?? null, frameOf(m.connectorA?.connectorId),
      m.connectorB?.instanceId ?? null, frameOf(m.connectorB?.connectorId),
      m.geometryA ?? null, m.geometryB ?? null,
      frameOf(m.frameA?.connectorId), frameOf(m.frameB?.connectorId),
    ]);
    const relations = (assembly.relations ?? []).map(r => [r.relationId, r.type, r.mateA, r.mateB, r.ratio, r.reverse]);
    return JSON.stringify([instances, world, mates, relations]);
  }

  /** The bodies a solve runs against now — see {@link solveInput}. */
  private collectBodies(): BodyState[] {
    return this.solveInput().bodies;
  }

  /**
   * What a solve runs against now: every instance at the pose it has on
   * screen, in the render's record order (the order the engine's own solve
   * reads them in), then the replicate preview's ghosts, the mates and
   * relations with any dialog's candidate among them — and the world body
   * whenever one of those mates, committed or provisional, takes an
   * assembly connector as a side.
   */
  private solveInput(): SolverInput {
    return this.model.input({
      poseOf: instanceId => this.instances.get(instanceId)?.group ?? null,
      extraConnectors: this.provisionalConnectorStates(),
      extraBodies: this.replicaGhostBodies(),
      mates: this.solverMates(),
      relations: this.solverRelations(),
    });
  }

  /** The dialog's picked frames as the solve takes them, by instance — see {@link provisionalConnectors}. */
  private provisionalConnectorStates(): Map<string, ConnectorState[]> | undefined {
    if (this.provisionalConnectors.length === 0) {
      return undefined;
    }
    const byInstance = new Map<string, ConnectorState[]>();
    for (const picked of this.provisionalConnectors) {
      const state = AssemblySolverModel.connectorState({
        connectorId: picked.connectorId,
        origin: picked.frame.origin,
        xDirection: picked.frame.xDirection,
        normal: picked.frame.normal,
      });
      const list = byInstance.get(picked.instanceId);
      if (list) {
        list.push(state);
      } else {
        byInstance.set(picked.instanceId, [state]);
      }
    }
    return byInstance;
  }

  /**
   * Replica ghosts are bodies of their own while the replicate dialog
   * previews: the seed's connectors and exposures (shared per part), posed
   * wherever the last solve put the ghost.
   */
  private replicaGhostBodies(): BodyState[] {
    const replicas = this.provisionalReplicas;
    if (!replicas || replicas.committed) {
      return [];
    }
    const bodies: BodyState[] = [];
    for (const [provisionalId, ghost] of replicas.ghosts) {
      bodies.push({
        instanceId: provisionalId,
        position: new SolverVector3().copy(ghost.group.position),
        quaternion: new SolverQuaternion().copy(ghost.group.quaternion),
        grounded: false,
        connectors: ghost.source.connectors,
        contacts: ghost.source.contacts,
      });
    }
    return bodies;
  }

  /**
   * Set of instance ids that are immovable in the current assembly: a body
   * is "locked" iff its tree-path to its component seed is entirely
   * fastened mates AND the seed is grounded. A grounded body trivially
   * qualifies (it is its own seed). Drags that target one of these must
   * bubble to camera navigation instead of being claimed — same behavior
   * grounded already had, extended to bodies whose constraints leave them
   * with zero DOFs. Built fresh per pointerdown so it reflects any mate /
   * grounded changes since the last gesture.
   */
  private computeLockedInstanceIds(): Set<string> {
    const bodies = this.collectBodies();
    const graph = buildMateGraph(bodies, this.mates);
    const locked = new Set<string>();
    for (const body of bodies) {
      if (isInstanceFullyLocked(body.instanceId, graph)) {
        locked.add(body.instanceId);
      }
    }
    return locked;
  }

  private buildSolverInput(
    draggedInstanceId?: string,
    draggedTargetOrigin?: Vector3,
  ): SolverInput {
    return {
      ...this.solveInput(),
      draggedInstanceId,
      draggedTargetOrigin: draggedTargetOrigin && new SolverVector3().copy(draggedTargetOrigin),
    };
  }

  /**
   * The relation set a solve runs against: the committed records plus the
   * provisional one, which REPLACES the committed relation sharing its id
   * (the edit dialog's preview) or appends (a create preview's id is never
   * minted by a render).
   */
  private solverRelations(): RelationRecord[] {
    const provisional = this.provisionalRelation;
    return provisional
      ? [...this.relations.filter(r => r.relationId !== provisional.relationId), provisional]
      : this.relations;
  }

  /**
   * The mate set a solve runs against: the committed records plus the
   * provisional one — which REPLACES the committed mate sharing its id.
   * That collision is the edit dialog's preview (solve my candidate instead
   * of the statement it rewrites); create previews use an id no render ever
   * mints, so they append.
   */
  private solverMates(): MateRecord[] {
    const provisional = this.provisionalMate;
    let mates = provisional
      ? [...this.mates.filter(m => m.mateId !== provisional.mateId), provisional]
      : this.mates;
    // Replica previews append their rows' mates (ids never collide with
    // scene ids) — the seed's mates stay untouched.
    const replicas = this.provisionalReplicas;
    if (replicas && !replicas.committed) {
      mates = [...mates, ...replicas.rows.flatMap(r => r.mates)];
    }
    return mates;
  }

  private applySolverOutput(out: SolverOutput): void {
    // 'inconsistent' poses apply too: the solver already produced the
    // least-bad configuration for a closure gap, and freezing the scene
    // at the last-good frame would make unreachable-drag feedback feel
    // wedged. The DOF pill + joints-panel dots carry the failure signal.
    if (out.result !== 'okay' && out.result !== 'inconsistent') return;
    for (const solved of out.bodies) {
      const state = this.instances.get(solved.instanceId);
      if (state) {
        state.group.position.copy(solved.position);
        state.group.quaternion.copy(solved.quaternion);
        continue;
      }
      const ghost = this.provisionalReplicas?.ghosts.get(solved.instanceId);
      if (ghost) {
        ghost.group.position.copy(solved.position);
        ghost.group.quaternion.copy(solved.quaternion);
      }
    }
    this.syncProvisionalConnectors();
  }

  /**
   * Resolve the slider/revolute joint the user is about to manipulate, so a
   * live value can be shown while dragging. Uses the same `buildMateGraph`
   * (seeded on the dragged instance) the solver uses, so driver/follower —
   * and thus the value's sign — match the warm-start and the limit clamp.
   * Prefers the edge whose follower IS the dragged body (its joint to its
   * driver); falls back to one where it drives a follower.
   */
  private findReadoutEdge(draggedInstanceId: string): ReadoutEdge | null {
    const graph = buildMateGraph(this.collectBodies(), this.mates, draggedInstanceId);
    let fallback: ReadoutEdge | null = null;
    for (const comp of graph.components) {
      for (const edge of comp.treeEdges) {
        if (edge.mate.type !== 'slider' && edge.mate.type !== 'revolute') continue;
        const isChild = edge.child.instanceId === draggedInstanceId;
        const isParent = edge.parent.instanceId === draggedInstanceId;
        if (!isChild && !isParent) continue;
        const re: ReadoutEdge = {
          mate: edge.mate,
          driverId: edge.parent.instanceId,
          driverConn: edge.parentConn,
          followerId: edge.child.instanceId,
          followerConn: edge.childConn,
        };
        if (isChild) return re;
        fallback ??= re;
      }
    }
    return fallback;
  }

  /**
   * Compute the active joint's live value from the solved poses and push it
   * to the readout handler. No-op when there's no joint or the solve failed
   * (keeps the last shown value rather than flickering the pill off).
   */
  private emitDragValue(out: SolverOutput): void {
    if (!this.dragValueHandler || !this.dragState) return;
    const edge = this.dragState.readoutEdge;
    // Track 'inconsistent' too — its poses are applied (see
    // applySolverOutput), so the readout must follow them.
    if (!edge || (out.result !== 'okay' && out.result !== 'inconsistent')) return;
    const byId = new Map(out.bodies.map(b => [b.instanceId, b]));
    const d = byId.get(edge.driverId);
    const f = byId.get(edge.followerId);
    if (!d || !f) return;
    const driver: BodyState = {
      instanceId: edge.driverId, position: d.position, quaternion: d.quaternion,
      grounded: false, connectors: [],
    };
    const follower: BodyState = {
      instanceId: edge.followerId, position: f.position, quaternion: f.quaternion,
      grounded: false, connectors: [],
    };
    this.dragValueHandler(
      mateReadoutValue(edge.mate, driver, edge.driverConn, follower, edge.followerConn),
    );
  }

  private runSolverRefresh(): void {
    if (this.instances.size === 0) {
      this.solverUpdateHandler?.(emptySolverOutput());
      return;
    }
    try {
      const input = this.buildSolverInput();
      const out = this.solver.solve(input);
      this.applySolverOutput(out);
      this.requestRender();
      this.solverUpdateHandler?.(out);
    } catch (err) {
      console.error('Solver refresh failed:', err);
    }
  }

  /**
   * Re-run a plain (no drag, no driver) solve at the current poses and
   * publish it. The Animate bar calls this when playback pauses so the
   * DOF readout — which reports the driven joint as held while a sweep
   * runs — goes back to the assembly's real count.
   */
  refreshSolve(): void {
    if (this.dragState || this.externalDrag) return;
    this.runSolverRefresh();
  }

  setSolverUpdateHandler(handler: SolverUpdateHandler | null): void {
    this.solverUpdateHandler = handler;
    // Replay the latest state so a freshly-attached panel sees the current
    // DOF without waiting for the next render or drag.
    if (handler && this.instances.size > 0) {
      this.runSolverRefresh();
    }
  }

  private buildInstanceGroup(inst: SerializedAssemblyInstance): Group | null {
    const partTemplate = this.partTemplates.get(inst.partId);
    if (!partTemplate) {
      return null;
    }
    const group = new Group();
    group.name = `instance:${inst.instanceId}`;
    group.userData.instanceId = inst.instanceId;
    group.userData.grounded = inst.grounded;
    group.userData.draggable = !inst.grounded;
    group.position.set(inst.position.x, inst.position.y, inst.position.z);
    group.quaternion.set(inst.quaternion.x, inst.quaternion.y, inst.quaternion.z, inst.quaternion.w);

    const partMesh = buildObjectMesh(partTemplate, this.allObjects, null, this.camera, undefined, false, this.shownRowIds, this.hiddenRowIds);
    group.add(partMesh);
    setConnectorsVisible(group, false);
    applyInstanceOpacity(group, 1 - this.transparencyOf(inst));
    return group;
  }

  /** What the instance shows: the slider's preview, else its statement's `.transparent()`. */
  private transparencyOf(inst: SerializedAssemblyInstance): number {
    return this.transparencyPreview.get(inst.instanceId)?.value ?? inst.transparency ?? 0;
  }

  private applyTransparency(state: InstanceState): void {
    applyInstanceOpacity(state.group, 1 - this.transparencyOf(state.data));
  }

  /**
   * Show `transparency` (0–1) on one instance while the parts panel's
   * slider moves. Display only: nothing re-solves and no part moves.
   */
  previewInstanceTransparency(instanceId: string, transparency: number): void {
    const value = Number.isFinite(transparency) ? Math.min(1, Math.max(0, transparency)) : 0;
    this.transparencyPreview.set(instanceId, { value, held: true });
    this.reapplyTransparency(instanceId);
  }

  /**
   * The slider closed. `untilRender`: its value was written to the source,
   * so keep showing it until the next render brings the statement's own;
   * otherwise (nothing written, or the write was refused) the statement's
   * `.transparent()` shows again at once.
   */
  endInstanceTransparencyPreview(instanceId: string, untilRender: boolean): void {
    const preview = this.transparencyPreview.get(instanceId);
    if (!preview) {
      return;
    }
    if (untilRender) {
      preview.held = false;
      return;
    }
    this.transparencyPreview.delete(instanceId);
    this.reapplyTransparency(instanceId);
  }

  private reapplyTransparency(instanceId: string): void {
    const state = this.instances.get(instanceId);
    if (state) {
      this.applyTransparency(state);
      this.requestRender();
    }
  }

  /** The transparency the instance shows right now (preview included); 0 when unknown. */
  getInstanceTransparency(instanceId: string): number {
    const state = this.instances.get(instanceId);
    return state ? this.transparencyOf(state.data) : 0;
  }

  /**
   * Free what a group the controller drops drew with — a rebuilt or removed
   * instance's, a replaced world connector's: its materials and its
   * geometry. Each such group is built afresh, so its geometry is its own,
   * except the solids' the mesh cache shares across instances and renders:
   * their `dispose()` is a no-op, and the cache frees them on eviction.
   */
  private disposeGroup(group: Object3D): void {
    group.traverse(child => {
      (child as { geometry?: { dispose?: () => void } }).geometry?.dispose?.();
    });
    AssemblyController.disposeMaterials(group);
  }

  /**
   * Free a group's materials only — a replica ghost's: it draws with its
   * seed's geometry (`buildGhostClone`), which the seed's group frees.
   */
  private static disposeMaterials(group: Object3D): void {
    group.traverse(child => {
      const mat = (child as any).material;
      if (mat) {
        if (Array.isArray(mat)) {
          for (const m of mat) m.dispose?.();
        } else {
          mat.dispose?.();
        }
      }
    });
  }

  private attachPointerHandlers(): void {
    const dom = this.renderer.domElement;
    // Capture-phase so we run before camera-controls can begin its drag,
    // letting us stopImmediatePropagation() when we claim the event. The
    // rest of a claimed gesture — its moves, its release, its cancel — is
    // heard by the press's own DragSession, for its pointer alone.
    dom.addEventListener('pointerdown', this.handlePointerDown, true);
  }

  private handlePointerDown = (e: PointerEvent) => {
    // A press sent again to hand a finger on to the camera (see
    // handleSecondPointer): nobody's to claim, and no new gesture.
    if (isReplayedPress(e)) return;
    // Fresh gesture: any leftover suppress-click flag from a missed mouseup
    // must not leak into this one. (Belt-and-suspenders; consumeRecentDrag
    // normally clears it.)
    this.postDragSuppress = null;
    const held = this.dragState;
    if (held) {
      if (held.session.pointerId !== e.pointerId) {
        this.handleSecondPointer(held, e);
        return;
      }
      // The same pointer pressing again: its release never arrived. The
      // stale claim goes, and this press is judged afresh.
      this.abortPointerDrag(false);
    }
    if (e.button !== 0) return;
    // A finger landing while another is already down is the second finger of
    // a pinch or a two-finger pan, whatever it lands on: the camera's, never
    // a grab. (Without this a pinch whose second finger came down on a part
    // dragged the part instead.)
    if (isSecondaryTouch(e)) return;
    // Dormant while the container is out of the scene (a part file is being
    // viewed — the viewer detaches the container but keeps this controller
    // and its instance groups alive for pose round-tripping). Without this,
    // the raycast below hits the stale invisible instance meshes and claims
    // clicks meant for the part's faces/edges.
    if (!this.container.parent) return;
    // A gizmo drag owns the assembly for the duration — a second pointer
    // (multi-touch) must not start a competing part drag mid-solve.
    if (this.externalDrag) return;
    // A mate dialog is picking connectors — clicks mean "pick", never "move",
    // so the gesture must bubble to the viewer's click path (and camera nav)
    // instead of being claimed as a drag.
    if (this.matePicking) return;
    // A viewport tool picks with the press (the Move tool's point picks).
    if (this.pointerDragSuspended) return;
    const ndc = this.toNDC(e);
    const raycaster = this.createPickingRaycaster(ndc.x, ndc.y);
    // Compute the locked set once: both the precise pick and the
    // bounding-box fallback skip locked bodies so the ray falls through to
    // a draggable part behind. Locked = grounded OR fastened-only chain to
    // a grounded seed — same notion the solver uses to zero-drag locked
    // bodies. When nothing draggable is along the ray the hit is null and
    // the gesture bubbles so camera nav handles it.
    const lockedIds = this.computeLockedInstanceIds();
    const hit = this.raycastInstances(raycaster, lockedIds);
    if (!hit) return;

    const state = this.instances.get(hit.instanceId);
    if (!state) return;

    const planeNormal = new Vector3();
    this.camera.getWorldDirection(planeNormal);
    planeNormal.negate();
    const plane = new Plane().setFromNormalAndCoplanarPoint(planeNormal, hit.worldPoint);
    const grabOffset = state.group.position.clone().sub(hit.worldPoint);
    // Body-local grab: invert the body pose to express the hit point in
    // the body's frame. Stays valid as the body moves/rotates.
    const grabLocal = hit.worldPoint.clone()
      .sub(state.group.position)
      .applyQuaternion(state.group.quaternion.clone().invert());

    this.dragState = {
      instanceId: hit.instanceId,
      // The press is a drag once it leaves the grab slop of its pointer
      // (4 px under a mouse, as ever; the whole tap slop under a finger or a
      // pen, which do not hold still through a tap). Captured at the press:
      // the claim needs the release wherever it happens.
      session: DragSession.begin(e, {
        element: this.renderer.domElement,
        capture: 'press',
        isDrag: exceedsGrabSlop,
        onDragStart: () => this.beginPointerDrag(),
        onMove: (move) => this.movePointerDrag(move),
        onEnd: (end, last) => this.endPointerDrag(end, last),
      }),
      startPoses: null,
      plane,
      grabOffset,
      grabLocal,
      lastSolvedClientX: Number.NaN,
      lastSolvedClientY: Number.NaN,
      readoutEdge: this.findReadoutEdge(hit.instanceId),
    };
    // Block camera-controls and any other pointerdown listeners on the canvas.
    // We deliberately do NOT call preventDefault. The viewer no longer reads
    // the compatibility mouse events that follow a press (it reads the
    // pointer events themselves, input/viewer-gestures.ts), but cancelling
    // the press also cancels what a press does by default: it takes the
    // focus off a field that is being typed in, which a click on a part has
    // always done.
    e.stopImmediatePropagation();
  };

  /**
   * Another pointer pressed the canvas while one holds a part (the press
   * still pending, or the drag in flight).
   *
   * A second FINGER beside a finger is a camera gesture: two fingers pinch
   * and pan. The part goes back where it was and both fingers go to the
   * camera — the first by a replayed press, since the claim stopped the
   * camera from ever learning it was down, and the second by being let
   * through. Sent from here, the replay reaches the camera before the second
   * press does, so it counts the fingers in the order they landed.
   *
   * Any other pair keeps the drag with its pointer and gives the newcomer
   * nothing: the palm under a pen that is dragging a part must neither take
   * the part nor turn the view under it.
   */
  private handleSecondPointer(held: PointerDragState, e: PointerEvent): void {
    if (held.session.kind !== 'touch' || pointerKindOf(e) !== 'touch') {
      e.stopImmediatePropagation();
      return;
    }
    const first = {
      pointerId: held.session.pointerId,
      pointerType: 'touch',
      // Where the finger is now, not where it pressed: the camera measures
      // the pinch from here.
      clientX: Number.isNaN(held.lastSolvedClientX) ? held.session.downX : held.lastSolvedClientX,
      clientY: Number.isNaN(held.lastSolvedClientY) ? held.session.downY : held.lastSolvedClientY,
    };
    this.abortPointerDrag(true);
    replayPress(this.renderer.domElement, first);
  }

  /** The press left its slop: the gesture is a drag from here on. */
  private beginPointerDrag(): void {
    const drag = this.dragState;
    if (!drag) return;
    drag.startPoses = new Map();
    for (const [id, state] of this.instances) {
      drag.startPoses.set(id, {
        position: state.group.position.clone(),
        quaternion: state.group.quaternion.clone(),
      });
    }
    // The gesture is now a drag, not a click: only here does the claim
    // clear the viewer's selection — a click that never moves is a face
    // /edge pick (it may be ctrl-adding to a measurement) and must keep
    // what was selected before it.
    this.dragClaimHandler?.();
  }

  private movePointerDrag(e: PointerEvent): void {
    if (!this.dragState) return;
    // Skip the solve when the cursor hasn't moved since the last sample.
    // High-rate mice + browser smoothing produce a non-trivial number of
    // pointermove events at the same (clientX, clientY); the result of
    // a re-solve would be identical, so skipping costs nothing visually.
    if (
      e.clientX === this.dragState.lastSolvedClientX
      && e.clientY === this.dragState.lastSolvedClientY
    ) {
      e.stopImmediatePropagation();
      return;
    }
    this.dragState.lastSolvedClientX = e.clientX;
    this.dragState.lastSolvedClientY = e.clientY;

    const state = this.instances.get(this.dragState.instanceId);
    if (!state) return;

    const ndc = this.toNDC(e);
    const raycaster = this.createPickingRaycaster(ndc.x, ndc.y);
    const intersection = new Vector3();
    if (!raycaster.ray.intersectPlane(this.dragState.plane, intersection)) {
      return;
    }
    // Convert cursor world point → body origin target using the grab
    // offset captured at drag-start. `grabOffset = origin_start - grab_start`
    // is constant across the gesture, so we just add it to the cursor
    // intersection. Re-deriving the offset from the live origin every
    // frame would drift each move (the body has already moved by the prior
    // frame's solve).
    const targetOrigin = intersection.clone().add(this.dragState.grabOffset);

    // Free-body / position path: pass `targetOrigin` so a body with no
    // mates translates to the cursor (offset by grab). Mate-aware path:
    // also pass the cursor world point and body-local grab so JS-side
    // mate handlers (e.g. revolute) can compute the rotation that makes
    // the *grab point* — not the body origin — track the cursor.
    // Body-origin tracking gives the wrong sign whenever the grab is on
    // the opposite side of the pivot from the body origin; the grab-point
    // formulation never does.
    const debugPerf = (globalThis as any).__solverPerf === true;
    if (debugPerf && !(globalThis as any).__solverPerfArmed) {
      (globalThis as any).__solverPerfArmed = true;
      console.warn('[solverPerf] ARMED — drag, then summary prints every 20 events');
    }
    const tBuild0 = debugPerf ? performance.now() : 0;
    const input: SolverInput = {
      ...this.buildSolverInput(this.dragState.instanceId, targetOrigin),
      draggedCursorWorld: new SolverVector3().copy(intersection),
      draggedGrabLocal: new SolverVector3().copy(this.dragState.grabLocal),
    };
    const tBuild1 = debugPerf ? performance.now() : 0;
    const out = this.solver.solve(input);
    const tSolve1 = debugPerf ? performance.now() : 0;
    if (isAcceptableDragFrame(out)) {
      this.applySolverOutput(out);
    } else {
      // Solver rejected the drag — keep last good pose and let the user
      // drag back into a valid configuration. The update handler reports
      // the status so the joints panel can flash the failing mate.
    }
    this.solverUpdateHandler?.(out);
    this.emitDragValue(out);
    if (debugPerf) {
      const tDone = performance.now();
      const buf = (globalThis as any).__solverPerfBuf ??= [];
      buf.push({ build: +(tBuild1 - tBuild0).toFixed(3), solve: +(tSolve1 - tBuild1).toFixed(3), apply: +(tDone - tSolve1).toFixed(3) });
      if (buf.length >= 20) {
        const avg = (k: 'build' | 'solve' | 'apply') => +(buf.reduce((s: number, x: any) => s + x[k], 0) / buf.length).toFixed(3);
        console.warn(`[solverPerf] last ${buf.length} events: build=${avg('build')}ms solve=${avg('solve')}ms apply=${avg('apply')}ms`);
        buf.length = 0;
      }
    }
    this.requestRender();
    e.stopImmediatePropagation();
  }

  /**
   * The gesture's pointer is gone. Lifted (`up`), the part is dropped where
   * it is. Taken away — `cancel`: a palm the browser rejected, a system
   * gesture; `lostcapture`: the capture went elsewhere — nothing was
   * dropped, and the part goes back where the drag found it.
   */
  private endPointerDrag(end: DragEnd, e: PointerEvent): void {
    const released = this.dragState;
    if (!released) return;
    if (end !== 'up') {
      this.abortPointerDrag(true);
      // No click follows a cancelled pointer: nothing to suppress.
      this.postDragSuppress = null;
      e.stopImmediatePropagation();
      return;
    }
    this.dragState = null;
    const moved = released.session.dragged;
    // The gesture started with a drag claim; suppress the corresponding
    // click regardless of whether the cursor moved enough to cross the
    // drag threshold. Storing the instance id (rather than a bare bool)
    // lets the viewer also suppress hover on this specific part until the
    // cursor leaves it — and `moved` lets it tell a plain click (instance
    // selection) apart from a finished drag.
    this.postDragSuppress = { instanceId: released.instanceId, moved };
    if (moved && this.dragReleaseHandler) {
      const state = this.instances.get(released.instanceId);
      if (state) {
        const p = state.group.position;
        this.dragReleaseHandler(released.instanceId, { x: p.x, y: p.y, z: p.z });
      }
    }
    this.dragValueHandler?.(null);
    e.stopImmediatePropagation();
  }

  /**
   * End the pointer gesture without a drop: the claim, its capture and its
   * listeners go, and no release handler fires. With `revert`, every
   * instance goes back where it stood when the press became a drag and the
   * solve runs again from there, so the joints panel reads the restored
   * state — the same put-back {@link cancelExternalDrag} gives the gizmo.
   */
  private abortPointerDrag(revert: boolean): void {
    const drag = this.dragState;
    if (!drag) return;
    drag.session.release();
    this.dragState = null;
    if (revert && drag.startPoses) {
      for (const [id, pose] of drag.startPoses) {
        const group = this.instances.get(id)?.group;
        group?.position.copy(pose.position);
        group?.quaternion.copy(pose.quaternion);
      }
      this.runSolverRefresh();
    }
    this.dragValueHandler?.(null);
  }

  /**
   * Abort any pointer gesture and drop the not-yet-consumed drop flag.
   * Called by the viewer when a render switches the scene away from this
   * assembly (a part file's updateView): a drag in flight must not leave
   * {@link isDragGestureActive} stuck true (which would kill hover), and a
   * stale {@link postDragSuppress} must not swallow the first click in the
   * part view. No release handler fires — the gesture is cancelled, not
   * dropped — and the parts stay where the drag left them: what takes the
   * gesture away here (a scene switch, a dialog arming, a tool) is not the
   * user calling the move off.
   */
  cancelPointerGesture(): void {
    this.abortPointerDrag(false);
    this.postDragSuppress = null;
  }

  /**
   * Suspend (or restore) pointer drags of parts: while suspended a press on
   * a part is never claimed, and a gesture already claimed is cancelled —
   * the tool taking the pointer mid-gesture must not leave a claim behind.
   * Programmatic drags ({@link beginExternalDrag}) are unaffected.
   */
  setPointerDragSuspended(suspended: boolean): void {
    if (this.pointerDragSuspended === suspended) {
      return;
    }
    this.pointerDragSuspended = suspended;
    if (suspended) {
      this.cancelPointerGesture();
    }
  }

  isPointerDragSuspended(): boolean {
    return this.pointerDragSuspended;
  }

  setDragReleaseHandler(handler: InstanceDragReleaseHandler | null): void {
    this.dragReleaseHandler = handler;
  }

  setDragClaimHandler(handler: InstanceDragClaimHandler | null): void {
    this.dragClaimHandler = handler;
  }

  setDragValueHandler(handler: DragValueHandler | null): void {
    this.dragValueHandler = handler;
  }

  private toNDC(e: PointerEvent): Vector2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return new Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -(((e.clientY - rect.top) / rect.height) * 2 - 1),
    );
  }

  private raycastInstances(
    raycaster: Raycaster,
    lockedIds: Set<string>,
  ): { instanceId: string; worldPoint: Vector3 } | null {
    const hits = raycaster.intersectObject(this.container, true);
    for (const hit of hits) {
      let cur: Object3D | null = hit.object;
      while (cur) {
        const id = cur.userData?.instanceId;
        if (typeof id === 'string') {
          // three's Raycaster tests only `layers`, never `visible`, so a
          // hidden instance still yields precise mesh hits. Skip it — and
          // skip locked (grounded / fastened-to-ground) instances, which
          // can never be dragged — so the ray reaches whatever draggable
          // part sits behind.
          if (lockedIds.has(id) || this.instances.get(id)?.group.visible === false) {
            break;
          }
          return { instanceId: id, worldPoint: hit.point.clone() };
        }
        cur = cur.parent;
      }
    }
    // Bounding-box fallback: a click that just misses a thin part's silhouette
    // (or nips an edge between facets) won't produce a precise mesh hit, but
    // the user clearly meant to grab the part. Without this, the click falls
    // through to the viewer's selection handler and leaves a stray face
    // highlight on drop. Locked instances (grounded or fastened-chained to
    // ground) are skipped so a near-by immovable doesn't poach the drag from
    // the actually-draggable instance behind it — and so a near-miss on a
    // locked part bubbles to camera navigation instead of being absorbed.
    const box = new Box3();
    const target = new Vector3();
    let best: { instanceId: string; worldPoint: Vector3; dist: number } | null = null;
    for (const [id, state] of this.instances) {
      if (lockedIds.has(id)) continue;
      if (!state.group.visible) {
        continue;
      }
      box.setFromObject(state.group);
      if (box.isEmpty()) continue;
      if (!raycaster.ray.intersectBox(box, target)) continue;
      const dist = raycaster.ray.origin.distanceTo(target);
      if (!best || dist < best.dist) {
        best = { instanceId: id, worldPoint: target.clone(), dist };
      }
    }
    return best ? { instanceId: best.instanceId, worldPoint: best.worldPoint } : null;
  }

  /**
   * True only while the user is actively dragging a part with the cursor
   * past the movement threshold — or the gizmo is driving an external drag.
   * Used by callers that care specifically about active motion (e.g.
   * {@link AssemblyController.update} skipping pose sync for the in-flight
   * instance).
   */
  isDragging(): boolean {
    return this.dragState?.session.dragged === true || this.externalDrag !== null;
  }

  /**
   * True from the moment a drag is claimed (pointerdown on a non-grounded
   * instance) until the controller releases it (pointerup). The viewer's
   * hover handler must consult this — `mousedown`-derived flags can miss
   * gestures when the browser suppresses compatibility mouse events, but
   * pointer events always fire. While true, hover overlays must not be
   * applied.
   */
  isDragGestureActive(): boolean {
    return this.dragState !== null || this.externalDrag !== null;
  }

  /**
   * If the most recent gesture claimed a pointer on a non-grounded
   * instance, returns that gesture (instance id + whether the cursor
   * actually moved) and clears the flag; otherwise `null`. The viewer's
   * mouseup-as-click handler calls this to suppress the face-selection
   * click, drive per-instance hover suppression on the just-dropped part,
   * and — when the gesture never moved — treat the click as an instance
   * selection instead. Self-clears on read.
   */
  consumeRecentDrag(): { instanceId: string; moved: boolean } | null {
    const gesture = this.postDragSuppress;
    this.postDragSuppress = null;
    return gesture;
  }

  // -------------------------------------------------------------------------
  // Mate-dialog connector picking: while a connector slot is armed every
  // gizmo is revealed and clicks resolve by screen distance to the gizmo
  // origins (they render depth-test-off on top, so screen-space nearest
  // matches what the user sees — same approach as the connector tool's
  // anchor float).
  // -------------------------------------------------------------------------

  /**
   * Arm or disarm connector picking. Arming makes {@link handlePointerDown}
   * bail so clicks bubble to the viewer's pick path, and reveals gizmos per
   * `revealAll`: every connector for a create dialog, hover-reveal (plus the
   * pinned slot connectors) for an edit. `revealAllWithoutHover` is for the
   * hover-reveal dialogs whose connectors are pick targets: while the
   * pointer in use cannot hover — a finger, a pen never seen above the
   * glass — they show every connector instead, since nothing else could
   * show a tap what it may pick. Disarming hides every connector
   * again — hover reveals nothing while no mate dialog is open — and drops
   * any hover highlight. Any in-flight drag gesture is cancelled — the
   * dialog opened mid-gesture must not leave a claim active.
   */
  setMatePicking(armed: boolean, revealAll = true, revealAllWithoutHover = false): void {
    if (
      this.matePicking === armed
      && (!armed || (
        this.matePickingRevealAll === revealAll
        && this.matePickingRevealAllWithoutHover === revealAllWithoutHover
      ))
    ) {
      return;
    }
    this.matePicking = armed;
    this.matePickingRevealAll = revealAll;
    this.matePickingRevealAllWithoutHover = revealAllWithoutHover;
    if (armed) {
      this.cancelPointerGesture();
    } else {
      this.highlightedConnectorId = null;
      this.matePickedSlotKeys.clear();
      this.applyConnectorHighlight();
    }
    for (const state of this.instances.values()) {
      this.applyConnectorVisibility(state);
    }
    this.applyWorldConnectorVisibility();
    this.requestRender();
  }

  /**
   * The connectors filling the mate dialog's slots — each pinned on ITS
   * instance only (connector ids are part-scoped, see
   * {@link matePickedSlotKeys}). The service re-sends the set on every slot
   * change and render re-resolve (scene ids are re-minted per render).
   */
  setMatePickedConnectors(slots: Iterable<{ instanceId: string; connectorId: string }>): void {
    this.matePickedSlotKeys = new Set(
      [...slots].map(s => pickedSlotKey(s.instanceId, s.connectorId)),
    );
    for (const state of this.instances.values()) {
      this.applyConnectorVisibility(state);
    }
    this.applyWorldConnectorVisibility();
    this.requestRender();
  }

  isMatePicking(): boolean {
    return this.matePicking;
  }

  /**
   * The visible connector gizmo nearest the cursor within `maxPx` screen
   * pixels, or null. Ties and near-ties are listed by
   * {@link pickConnectorCandidatesAt}; this returns the first of them.
   */
  pickConnectorAt(
    clientX: number,
    clientY: number,
    maxPx = CONNECTOR_PICK_RADIUS_PX,
  ): { instanceId: string; connectorId: string } | null {
    const [best] = this.pickConnectorCandidatesAt(clientX, clientY, maxPx);
    return best ? { instanceId: best.instanceId, connectorId: best.connectorId } : null;
  }

  /**
   * Every visible connector gizmo whose origin projects within `maxPx` of
   * the cursor, nearest first, cut down to the ones ambiguous with the
   * nearest — the set a click must choose among ({@link
   * ConnectorGizmoPicker.candidatesAt}). Instance connectors are
   * screen-picked by their gizmo origin (the ConnectorMesh group sits at the
   * part-frame origin; the gizmo child inside it carries the frame's actual
   * origin); the assembly's own connectors compete on the same terms,
   * resolving to the world body.
   */
  pickConnectorCandidatesAt(
    clientX: number,
    clientY: number,
    maxPx = CONNECTOR_PICK_RADIUS_PX,
  ): ConnectorPickCandidate<string>[] {
    const targets: ConnectorGizmoTarget<string>[] = [];
    for (const [instanceId, state] of this.instances) {
      // A hidden instance renders nothing, so its connectors must not be
      // screen-pickable — the per-child `visible` check below can't see the
      // ancestor group's flag.
      if (!state.group.visible) {
        continue;
      }
      state.group.traverse((child) => {
        if (!child.userData?.isConnector || !child.visible) return;
        const connectorId = child.userData.connectorId;
        if (typeof connectorId !== 'string') return;
        targets.push({ instanceId, connectorId, anchor: child.children[0] ?? child });
      });
    }
    for (const [connectorId, { group }] of this.worldConnectors) {
      if (!group.visible) continue;
      targets.push({ instanceId: WORLD_BODY_ID, connectorId, anchor: group.children[0] ?? group });
    }
    return this.gizmoPicker.candidatesAt(targets, clientX, clientY, maxPx);
  }

  /**
   * Enlarge one connector's gizmo as hover feedback while picking (`null`
   * clears). Persisted as an id and re-asserted after diff updates.
   */
  setHighlightedConnector(connectorId: string | null): void {
    if (this.highlightedConnectorId === connectorId) return;
    this.highlightedConnectorId = connectorId;
    this.applyConnectorHighlight();
    this.requestRender();
  }

  /**
   * Sync every gizmo's scale multiplier to {@link highlightedConnectorId}.
   * The multiplier rides userData because the gizmo re-derives its scale
   * from the camera on every draw (see buildConnectorGizmo) — a one-shot
   * scale write here would be overwritten by the next frame.
   */
  private applyConnectorHighlight(): void {
    for (const state of this.instances.values()) {
      state.group.traverse((child) => {
        if (!child.userData?.isConnector) return;
        this.applyConnectorOpacity(child, state.data.instanceId);
        const gizmo = child.children[0];
        if (!gizmo) return;
        gizmo.userData.highlight = child.userData.connectorId === this.highlightedConnectorId
          ? CONNECTOR_HOVER_SCALE
          : 1;
      });
    }
    for (const [connectorId, { group }] of this.worldConnectors) {
      this.applyConnectorOpacity(group, WORLD_BODY_ID);
      const inner = group.children[0];
      if (inner) {
        inner.userData.highlight = connectorId === this.highlightedConnectorId
          ? CONNECTOR_HOVER_SCALE
          : 1;
      }
    }
  }

  /**
   * The frames the mate dialog picked where no connector stands (see
   * {@link provisionalConnectors}), replacing the ones set before; an empty
   * list clears them. Each `connectorId` is the dialog's own and must not be
   * a scene connector's: a provisional mate names its side by it. Setting
   * them solves nothing — the dialog sets its provisional mate next.
   */
  setProvisionalConnectors(connectors: readonly ProvisionalConnector[]): void {
    if (connectors.length === 0 && this.provisionalConnectors.length === 0) {
      return;
    }
    for (const holder of [...this.provisionalConnectorGroup.children]) {
      this.provisionalConnectorGroup.remove(holder);
      this.disposeGroup(holder);
    }
    this.provisionalConnectors = connectors.map(c => ({ ...c }));
    for (const picked of this.provisionalConnectors) {
      const holder = new Group();
      holder.name = `assemblyProvisionalConnector:${picked.connectorId}`;
      holder.userData.isMetaShape = true;
      holder.userData.provisionalInstanceId = picked.instanceId;
      holder.renderOrder = 3;
      holder.add(buildConnectorGizmo(picked.frame, this.camera, { opacity: PROVISIONAL_CONNECTOR_OPACITY }));
      this.provisionalConnectorGroup.add(holder);
    }
    this.syncProvisionalConnectors();
    this.requestRender();
  }

  /**
   * Stand each provisional connector's holder where its instance is now.
   * Called wherever instance poses change while a dialog previews: a solve
   * applied, the preview cleared, a render taken in.
   */
  private syncProvisionalConnectors(): void {
    for (const holder of this.provisionalConnectorGroup.children) {
      const group = this.instances.get(holder.userData.provisionalInstanceId)?.group;
      holder.visible = group !== undefined && group.visible;
      if (group) {
        holder.position.copy(group.position);
        holder.quaternion.copy(group.quaternion);
        holder.scale.copy(group.scale);
      }
    }
  }

  /**
   * Solve a not-yet-committed mate live (the dialog's preview), or clear it.
   * A record sharing a committed mate's id replaces that mate in the solve
   * (see {@link solverMates}) — how the edit dialog previews its candidate
   * without the original fighting it. Clearing restores every instance to
   * its serialized source-of-truth pose before re-solving, so cancelling
   * the dialog snaps the preview motion back instead of leaving the parts
   * wherever the provisional solve put them.
   */
  setProvisionalMate(record: MateRecord | null): void {
    const clearing = record === null && this.provisionalMate !== null;
    if (record === null && this.provisionalMate === null) return;
    this.provisionalMate = record;
    if (clearing) {
      for (const state of this.instances.values()) {
        const d = state.data;
        state.group.position.set(d.position.x, d.position.y, d.position.z);
        state.group.quaternion.set(d.quaternion.x, d.quaternion.y, d.quaternion.z, d.quaternion.w);
      }
      this.syncProvisionalConnectors();
    }
    this.runSolverRefresh();
  }

  /**
   * The provisional mate was committed to the source: forget the record but
   * keep the preview's solved poses on screen — no serialized-pose restore,
   * no re-solve. The committed statement's render re-solves with the real
   * mate to the same configuration, so the parts hold the preview pose
   * instead of flashing back through their unmated positions while that
   * render is in flight.
   */
  commitProvisionalMate(): void {
    this.provisionalMate = null;
  }

  /**
   * Solve a not-yet-committed relation live (the relation dialog's preview),
   * or clear it. Relations are incremental couplings — they never move a
   * part on their own — so clearing one needs no pose restore: the parts
   * simply stop following each other.
   */
  setProvisionalRelation(record: RelationRecord | null): void {
    if (record === null && this.provisionalRelation === null) return;
    this.provisionalRelation = record;
    this.runSolverRefresh();
  }

  /** The provisional relation was committed: forget it, keep the poses (the render brings the real one). */
  commitProvisionalRelation(): void {
    this.provisionalRelation = null;
  }

  /**
   * Solve the replicate dialog's candidate rows live (or clear them). Each
   * row's clones start at the seed's serialized pose — its mates pull the
   * ghost onto the row's targets — and render lightened and translucent
   * (never hidden). Clearing restores every instance to its serialized
   * pose before re-solving, exactly as {@link setProvisionalMate} does, so
   * cancelling the dialog snaps any preview motion back.
   */
  setProvisionalReplicas(spec: ProvisionalReplicaSpec | null): void {
    if (spec === null && this.provisionalReplicas === null) {
      return;
    }
    this.disposeProvisionalReplicas();
    if (spec === null) {
      for (const state of this.instances.values()) {
        const d = state.data;
        state.group.position.set(d.position.x, d.position.y, d.position.z);
        state.group.quaternion.set(d.quaternion.x, d.quaternion.y, d.quaternion.z, d.quaternion.w);
      }
      this.runSolverRefresh();
      return;
    }
    const ghosts = new Map<string, { source: InstanceState; group: Group }>();
    for (const row of spec.rows) {
      for (const clone of row.clones) {
        const source = this.instances.get(clone.sourceInstanceId);
        if (!source) {
          continue;
        }
        const group = buildGhostClone(source.group);
        const d = source.data;
        group.position.set(d.position.x, d.position.y, d.position.z);
        group.quaternion.set(d.quaternion.x, d.quaternion.y, d.quaternion.z, d.quaternion.w);
        this.provisionalGroup.add(group);
        ghosts.set(clone.provisionalId, { source, group });
      }
    }
    this.provisionalReplicas = {
      rows: spec.rows.map(r => ({ mates: r.mates })),
      ghosts,
      committed: false,
    };
    this.runSolverRefresh();
  }

  /**
   * The replicate statement was written: keep the ghosts where the preview
   * solved them (the committed render replaces them with real instances at
   * the same poses) but drop them from the solve, so nothing double-solves
   * while that render is in flight.
   */
  commitProvisionalReplicas(): void {
    if (this.provisionalReplicas) {
      this.provisionalReplicas.committed = true;
    }
  }

  /** Whether a replica preview is on screen (solving or committed). */
  hasProvisionalReplicas(): boolean {
    return this.provisionalReplicas !== null;
  }

  private disposeProvisionalReplicas(): void {
    const replicas = this.provisionalReplicas;
    if (!replicas) {
      return;
    }
    for (const ghost of replicas.ghosts.values()) {
      this.provisionalGroup.remove(ghost.group);
      // Ghosts share the seed's geometry: only their materials are theirs.
      AssemblyController.disposeMaterials(ghost.group);
    }
    this.provisionalReplicas = null;
  }

  /**
   * The connectors one instance carries (its part's and their copies,
   * shared by every instance of the part), with their registered names — and
   * a copy's slot and seed — the replicate dialog's "Suggest copies"
   * candidates.
   */
  listInstanceConnectors(instanceId: string): InstanceConnectorEntry[] {
    const state = this.instances.get(instanceId);
    if (!state) {
      return [];
    }
    const index = SceneIndex.of(this.allObjects);
    const out: InstanceConnectorEntry[] = [];
    for (const connector of state.connectors) {
      const address = this.getConnectorRef(connector.connectorId);
      if (!address) {
        continue;
      }
      const copy = (index.byId(connector.connectorId)?.object as ConnectorData | undefined)?.copy;
      out.push({
        connectorId: connector.connectorId,
        name: address.name,
        ...(copy ? { slot: copy.slot, seedId: copy.seedId } : {}),
      });
    }
    return out;
  }

  /**
   * How code addresses the connector: its registered name
   * (`connector('name', …)`), plus the slot for a copy
   * (`name.instance(slot)`) — null when unknown.
   */
  getConnectorRef(connectorId: string): ConnectorAddress | null {
    const obj = SceneIndex.of(this.allObjects).byId(connectorId);
    if (obj?.type !== 'connector') {
      return null;
    }
    const data = obj.object as ConnectorData | undefined;
    // A copy's row is named by its label; its data always carries the name.
    const name = data?.name ?? (data?.copy ? null : obj.name) ?? null;
    if (!name) {
      return null;
    }
    return data?.copy ? { name, slot: data.copy.slot } : { name };
  }

  /**
   * The family a connector belongs to — the connector a `copy()` statement
   * copies and the copies it made — as scene ids with their pattern slots,
   * in slot order (the seed at the original's slot). Null for a connector
   * nothing copies.
   */
  getConnectorFamily(connectorId: string): ConnectorFamilyView | null {
    const index = SceneIndex.of(this.allObjects);
    const row = index.byId(connectorId);
    if (row?.type !== 'connector') {
      return null;
    }
    const seedId = (row.object as ConnectorData | undefined)?.copy?.seedId ?? connectorId;
    const seed = index.byId(seedId);
    // The copies hang off the copy() statement naming the seed — inside the
    // part for a part connector, at the file's top level for an assembly's.
    const statementRow = index.copyStatementOf(seedId);
    const copies = index.children(statementRow?.id).filter(
      obj => obj.type === 'connector' && (obj.object as ConnectorData | undefined)?.copy?.seedId === seedId,
    );
    if (!seed || copies.length === 0) {
      return null;
    }
    const statement = statementRow?.object as { connectorCopies?: ConnectorCopiesData } | undefined;
    const originalSlot = statement?.connectorCopies?.originalSlot ?? 0;
    const members = [
      { connectorId: seedId, slot: originalSlot },
      ...copies.map(obj => ({ connectorId: obj.id, slot: (obj.object as ConnectorData).copy!.slot })),
    ].sort((a, b) => a.slot - b.slot);
    return { seedId, originalSlot, members };
  }

  /**
   * Where the connector's `connector()` statement lives — its part file and
   * line, for the pen-button property editor. A copy has no statement of its
   * own: its seed's is the one to edit, and every copy follows. Null when the
   * render carried no source location for it.
   */
  getConnectorSourceLocation(connectorId: string): { filePath: string; line: number } | null {
    const index = SceneIndex.of(this.allObjects);
    const row = index.byId(connectorId);
    const seedId = (row?.object as ConnectorData | undefined)?.copy?.seedId;
    const obj = seedId ? index.byId(seedId) : row;
    if (obj?.type !== 'connector' || !obj.sourceLocation) {
      return null;
    }
    return { filePath: obj.sourceLocation.filePath, line: obj.sourceLocation.line };
  }

  /**
   * The current render's scene id for a connector on an instance, by its
   * source address — the name, and a copy's slot — how a mate dialog's pick
   * re-finds itself after a render re-mints every id. The original's slot
   * names the connector itself. Null when the instance or the address is
   * gone.
   */
  findConnectorId(instanceId: string, connectorName: string, slot?: number): string | null {
    const partId = this.instances.get(instanceId)?.data.partId;
    if (!partId) {
      return null;
    }
    for (const obj of SceneIndex.of(this.allObjects).connectorsOf(partId)) {
      const address = obj.id ? this.getConnectorRef(obj.id) : null;
      if (address?.name === connectorName && address.slot === slot) {
        return obj.id;
      }
    }
    if (slot !== undefined) {
      const seedId = this.findConnectorId(instanceId, connectorName);
      if (seedId && this.getConnectorFamily(seedId)?.originalSlot === slot) {
        return seedId;
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // External (gizmo-driven) drags: the transform gizmo computes constrained
  // targets and routes them through the same solver loop the pointer drag
  // uses, so mated bodies behave identically under both.
  // -------------------------------------------------------------------------

  /**
   * Whether the instance is immovable (grounded, or fastened-only chain to
   * a grounded seed — the same set pointer drags refuse). Unknown ids read
   * as locked.
   */
  isInstanceLocked(instanceId: string): boolean {
    if (!this.instances.has(instanceId)) {
      return true;
    }
    return this.computeLockedInstanceIds().has(instanceId);
  }

  /**
   * Whether a committed mate the solver runs takes the instance as a side —
   * read off the solver's own records, so it agrees with what holds the
   * part on screen.
   */
  isInstanceMated(instanceId: string): boolean {
    return this.mates.some(m => m.connectorA?.instanceId === instanceId
      || m.connectorB?.instanceId === instanceId
      || m.geometryA?.instanceId === instanceId
      || m.geometryB?.instanceId === instanceId);
  }

  /**
   * How the instance may move relative to ground — the transform gizmo
   * shows only the handles this leaves usable (a part revolute-mated to
   * the origin keeps its hinge ring and loses the translate handles).
   * Read off the committed mates, like {@link isInstanceLocked}; unknown
   * ids read as immobile.
   */
  getInstanceFreedom(instanceId: string): BodyFreedom {
    if (!this.instances.has(instanceId)) {
      return { translates: false, rotates: [false, false, false] };
    }
    return bodyFreedom(instanceId, buildMateGraph(this.collectBodies(), this.mates));
  }

  /**
   * Claim a programmatic drag on the instance. Refused (false) when the
   * instance is unknown or locked, or any drag — pointer or external — is
   * already active.
   */
  beginExternalDrag(instanceId: string): boolean {
    if (this.dragState || this.externalDrag) {
      return false;
    }
    if (this.isInstanceLocked(instanceId)) {
      return false;
    }
    this.externalDrag = { instanceId };
    return true;
  }

  /**
   * Claim a rigid translation of several instances at once: an inserted
   * sub-assembly moved by its `insert()`. The frame they hang off moves, so
   * every one of them moves by the same offset and the joints between them
   * hold as they are; no solve runs, the caller having made sure nothing
   * outside the set holds any of them. The first id leads:
   * {@link endExternalDrag} reads its pose. Refused (false) when the list
   * is empty, an id is unknown or grounded, or any drag is already active.
   */
  beginExternalGroupDrag(instanceIds: readonly string[]): boolean {
    if (this.dragState || this.externalDrag || instanceIds.length === 0) {
      return false;
    }
    const members = new Map<string, { position: Vector3; quaternion: Quaternion }>();
    for (const id of instanceIds) {
      const state = this.instances.get(id);
      if (!state || state.data.grounded) {
        return false;
      }
      members.set(id, { position: state.group.position.clone(), quaternion: state.group.quaternion.clone() });
    }
    this.externalDrag = { instanceId: instanceIds[0], members };
    return true;
  }

  /**
   * Move every instance of the group drag by `offset` from where the claim
   * found it (the container's space). False when no group drag is active
   * or one of its instances left the scene (the caller should cancel).
   */
  updateExternalGroupTranslate(offset: Vector3): boolean {
    const members = this.externalDrag?.members;
    if (!members) {
      return false;
    }
    for (const id of members.keys()) {
      if (!this.instances.has(id)) {
        return false;
      }
    }
    for (const [id, start] of members) {
      this.instances.get(id)!.group.position.copy(start.position).add(offset);
    }
    this.requestRender();
    return true;
  }

  /** Every instance on screen, by id, in the order the render listed them; none for a part. */
  getInstanceIds(): string[] {
    return [...this.instances.keys()];
  }

  /**
   * Put the instances back where the last render placed them — the poses
   * their statements give — and re-solve, as the next render that changes a
   * pose will: a part dragged by hand and never written (one in a
   * sub-assembly, or held by a joint) snaps back then. The Move tool does it
   * before it picks a sub-assembly up, so what it shows moving is what its
   * write will render. False when an id is unknown or a drag is active.
   */
  restoreRenderedPoses(instanceIds: readonly string[]): boolean {
    const poses = new Map<string, { position: Vector3; quaternion: Quaternion }>();
    for (const id of instanceIds) {
      const state = this.instances.get(id);
      if (!state) {
        return false;
      }
      const { position: p, quaternion: q } = state.data;
      poses.set(id, { position: new Vector3(p.x, p.y, p.z), quaternion: new Quaternion(q.x, q.y, q.z, q.w) });
    }
    return this.placeInstances(poses);
  }

  /**
   * Put the instances at the given on-screen poses and re-solve: the Move
   * tool gives back what a hand drag had shown (live, never written) when
   * a sub-assembly it picked up is put down again. False, placing nothing,
   * when an id is unknown or a drag is active.
   */
  placeInstances(poses: ReadonlyMap<string, { position: Vector3; quaternion: Quaternion }>): boolean {
    if (this.dragState || this.externalDrag) {
      return false;
    }
    for (const id of poses.keys()) {
      if (!this.instances.has(id)) {
        return false;
      }
    }
    for (const [id, pose] of poses) {
      const group = this.instances.get(id)!.group;
      group.position.copy(pose.position);
      group.quaternion.copy(pose.quaternion);
    }
    this.runSolverRefresh();
    return true;
  }

  /** Whether the external drag's claim covers the instance. */
  private isExternallyDragged(instanceId: string): boolean {
    const drag = this.externalDrag;
    return drag !== null && (drag.instanceId === instanceId || drag.members?.has(instanceId) === true);
  }

  /**
   * Solver-in-the-loop translation toward `targetOrigin` (world). The grab
   * point is the body origin itself (`draggedGrabLocal` zero), so free
   * bodies land exactly on the target and mate-aware handlers steer the
   * origin toward it. Null when no external drag is active or the instance
   * disappeared mid-drag (caller should cancel).
   */
  updateExternalDragTranslate(targetOrigin: Vector3): SolverOutput | null {
    const drag = this.externalDrag;
    if (!drag || drag.members || !this.instances.has(drag.instanceId)) {
      return null;
    }
    const input: SolverInput = {
      ...this.buildSolverInput(drag.instanceId, targetOrigin),
      draggedCursorWorld: new SolverVector3().copy(targetOrigin),
      draggedGrabLocal: new SolverVector3(),
    };
    const out = this.solver.solve(input);
    if (isAcceptableDragFrame(out)) {
      this.applySolverOutput(out);
    }
    this.solverUpdateHandler?.(out);
    this.requestRender();
    return out;
  }

  /**
   * Solver-in-the-loop rotation: write the quaternion onto the live group
   * (position untouched — the gizmo pivots at the body origin), then
   * re-solve seeded at this body so followers re-derive from it and the
   * warm start projects the new orientation onto the mate manifold. Free
   * bodies pass through unchanged.
   */
  updateExternalDragRotate(quaternion: Quaternion): SolverOutput | null {
    const drag = this.externalDrag;
    if (!drag || drag.members) {
      return null;
    }
    const state = this.instances.get(drag.instanceId);
    if (!state) {
      return null;
    }
    state.group.quaternion.copy(quaternion);
    const out = this.solver.solve(this.buildSolverInput(drag.instanceId));
    if (isAcceptableDragFrame(out)) {
      this.applySolverOutput(out);
    }
    this.solverUpdateHandler?.(out);
    this.requestRender();
    return out;
  }

  // -------------------------------------------------------------------------
  // Mate animation: drive a 1-DOF mate (revolute angle / slider travel) to
  // an explicit value. Used by the Animate bar; shares the gizmo-rotate
  // path's solve-seeded-at-the-moved-body so chained followers re-derive
  // and closed loops relax exactly as they do under a pointer drag.
  // -------------------------------------------------------------------------

  /**
   * The spanning-forest tree edge carrying `mateId`, built the way a
   * no-drag solve builds it (grounded roots). Null when the mate is
   * unknown, a closure edge (a loop's redundant mate can't be driven —
   * the tree edges own the loop's configuration), or not slider/revolute.
   */
  private findDriveEdge(mateId: string): TreeEdge | null {
    const graph = buildMateGraph(this.collectBodies(), this.solverMates());
    for (const comp of graph.components) {
      for (const edge of comp.treeEdges) {
        if (edge.mate.mateId !== mateId) continue;
        if (edge.mate.type !== 'slider' && edge.mate.type !== 'revolute') return null;
        return edge;
      }
    }
    return null;
  }

  /**
   * Whether the mate can be animated, plus its current authored-space
   * value. Null when it can't (see {@link findDriveEdge}).
   */
  getMateDriveState(mateId: string): MateReadout | null {
    const edge = this.findDriveEdge(mateId);
    if (!edge) return null;
    return mateReadoutValue(edge.mate, edge.parent, edge.parentConn, edge.child, edge.childConn);
  }

  /**
   * Solve with the mate held at `value` (degrees / mm, the readout's
   * space) as a kinematic driver: the follower is posed there and the
   * loop relaxation solves closures/contacts AROUND it (see
   * SolverInput.drivenJoint). `.limits()` still clamp — an out-of-range
   * value pins at the bound. Returns the solver output, or null when the
   * mate can't be driven or a pointer / gizmo drag owns the assembly.
   */
  driveMateValue(mateId: string, value: number): SolverOutput | null {
    if (this.dragState || this.externalDrag) return null;
    if (!this.findDriveEdge(mateId)) return null;
    const out = this.solver.solve({
      ...this.buildSolverInput(),
      drivenJoint: { mateId, value },
    });
    this.applySolverOutput(out);
    this.solverUpdateHandler?.(out);
    this.requestRender();
    return out;
  }

  /** Read the final pose off the live group and release the claim. */
  endExternalDrag(): { position: Vector3; quaternion: Quaternion } | null {
    const drag = this.externalDrag;
    this.externalDrag = null;
    if (!drag) {
      return null;
    }
    const state = this.instances.get(drag.instanceId);
    if (!state) {
      return null;
    }
    return {
      position: state.group.position.clone(),
      quaternion: state.group.quaternion.clone(),
    };
  }

  /**
   * Abandon the external drag and restore the pose the gesture started
   * from (the caller holds it — typically the serialized payload values),
   * then re-solve so followers settle back too. A group drag puts every
   * other instance back where its claim found it.
   */
  cancelExternalDrag(pose: { position: Vector3; quaternion: Quaternion }): void {
    const drag = this.externalDrag;
    this.externalDrag = null;
    if (!drag) {
      return;
    }
    for (const [id, start] of drag.members ?? []) {
      const member = this.instances.get(id);
      member?.group.position.copy(start.position);
      member?.group.quaternion.copy(start.quaternion);
    }
    const state = this.instances.get(drag.instanceId);
    if (state) {
      state.group.position.copy(pose.position);
      state.group.quaternion.copy(pose.quaternion);
    }
    this.runSolverRefresh();
  }

  /** The instance's current on-screen pose, or null when it isn't rendered. */
  getInstancePose(instanceId: string): { position: Vector3; quaternion: Quaternion } | null {
    const state = this.instances.get(instanceId);
    if (!state) {
      return null;
    }
    return {
      position: state.group.position.clone(),
      quaternion: state.group.quaternion.clone(),
    };
  }

  setInstanceVisible(instanceId: string, visible: boolean): void {
    const state = this.instances.get(instanceId);
    if (!state) return;
    state.group.visible = visible;
    this.requestRender();
  }

  isInstanceVisible(instanceId: string): boolean {
    const state = this.instances.get(instanceId);
    return state ? state.group.visible : true;
  }

  /**
   * Tint an instance's faces with the highlight color. Stores the original
   * color on the material so {@link clearHighlight} can restore it. Pairs
   * with the parts panel's "click row to highlight" interaction.
   */
  highlightInstance(instanceId: string, color: number): void {
    this.clearHighlight();
    const state = this.instances.get(instanceId);
    if (!state) return;
    this.tintInstance(state, color);
    this.requestRender();
  }

  /**
   * Highlight both instances participating in a mate and pin the two
   * connectors involved so they remain visible. Pairs with the joints
   * panel's row-click interaction.
   */
  highlightMate(mate: SerializedAssemblyMate, color: number): void {
    this.clearHighlight();
    this.applyMateHighlight(mate, color);
    this.requestRender();
  }

  /**
   * Highlight several mates at once — a relation's two coupled joints —
   * each exactly as {@link highlightMate} would alone.
   */
  highlightMates(mates: SerializedAssemblyMate[], color: number): void {
    this.clearHighlight();
    for (const mate of mates) {
      this.applyMateHighlight(mate, color);
    }
    this.requestRender();
  }

  private applyMateHighlight(mate: SerializedAssemblyMate, color: number): void {
    // Tangent mates carry geometry sides — tint the instances, no
    // connector gizmos to pin.
    const aId = mate.connectorA?.instanceId ?? mate.geometryA?.instanceId;
    const bId = mate.connectorB?.instanceId ?? mate.geometryB?.instanceId;
    const a = aId !== undefined ? this.instances.get(aId) : undefined;
    const b = bId !== undefined ? this.instances.get(bId) : undefined;
    if (a) {
      this.tintInstance(a, color);
      if (mate.connectorA) this.pinConnectorOnInstance(a, mate.connectorA.connectorId);
    }
    if (b) {
      this.tintInstance(b, color);
      if (mate.connectorB) this.pinConnectorOnInstance(b, mate.connectorB.connectorId);
    }
    // An assembly-connector side pins that gizmo so the joint's fixed end
    // stays visible too.
    for (const frame of [mate.frameA, mate.frameB]) {
      if (frame) {
        this.worldPinned.add(frame.connectorId);
      }
    }
    if (mate.frameA || mate.frameB) {
      this.applyWorldConnectorVisibility();
    }
  }

  /**
   * The classified exposure one instance publishes under `exposeName` —
   * the tangent edit dialog's chip seeding and the provisional record's
   * inline contact data both read from here.
   */
  getContactState(instanceId: string, exposeName: string): ContactState | null {
    const state = this.instances.get(instanceId);
    return state?.contacts.find(c => c.exposeName === exposeName) ?? null;
  }

  private tintInstance(state: InstanceState, color: number): void {
    // Walk manually so we can prune the connector subtrees — their
    // X/Y/Z axis materials must keep their original red/green/blue.
    const walk = (obj: Object3D) => {
      if (obj.userData?.isConnector) return;
      const mat = (obj as any).material;
      if (mat && mat.color) {
        if (obj.userData.assemblyOriginalColor === undefined) {
          obj.userData.assemblyOriginalColor = mat.color.getHex();
        }
        mat.color.setHex(color);
      }
      for (const child of obj.children) walk(child);
    };
    walk(state.group);
  }

  private pinConnectorOnInstance(state: InstanceState, connectorId: string): void {
    state.group.traverse((child) => {
      if (child.userData?.isConnector && child.userData?.connectorId === connectorId) {
        this.mateRevealedConnectors.add(child);
      }
    });
    this.applyConnectorVisibility(state);
  }

  clearHighlight(): void {
    AssemblyController.restoreTint(this.container);
    if (this.mateRevealedConnectors.size > 0) {
      this.mateRevealedConnectors.clear();
      for (const state of this.instances.values()) {
        this.applyConnectorVisibility(state);
      }
    }
    if (this.worldPinned.size > 0) {
      this.worldPinned.clear();
      this.applyWorldConnectorVisibility();
    }
    this.requestRender();
  }

  hasInstance(instanceId: string): boolean {
    return this.instances.has(instanceId);
  }

  /**
   * Returns the live Three.js group that backs an instance, or null if the
   * id is unknown. Callers should not cache the returned reference across
   * renders — diff updates may replace the group.
   */
  getInstanceGroup(instanceId: string): Group | null {
    return this.instances.get(instanceId)?.group ?? null;
  }
}

// Avoid unused import flagged by tsc
void Quaternion;

function setConnectorsVisible(root: Object3D, visible: boolean): void {
  root.traverse((child) => {
    if (child.userData?.isConnector) {
      child.visible = visible;
    }
  });
}

type OpacityBase = { opacity: number; transparent: boolean; depthWrite: boolean };

/**
 * Fade an instance's faces and edges to `opacity` of their own resting
 * opacity. Connector gizmos are skipped — the mate picker drives their
 * opacity. Materials are built per instance group, so other instances of
 * the same part are untouched.
 *
 * The resting state is recorded on the material the first time (at group
 * build), so opacity 1 restores it exactly. A node the viewer's selection
 * highlight holds opaque keeps its highlight: the value it restores on
 * clear is updated instead.
 */
function applyInstanceOpacity(root: Object3D, opacity: number): void {
  const walk = (obj: Object3D): void => {
    if (obj.userData?.isConnector) {
      return;
    }
    const material = (obj as { material?: Material | Material[] }).material;
    for (const m of material ? (Array.isArray(material) ? material : [material]) : []) {
      const base: OpacityBase = m.userData.instanceOpacityBase
        ??= { opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite };
      const faded = opacity < 1;
      const next = { opacity: base.opacity * opacity, transparent: base.transparent || faded };
      m.depthWrite = faded ? false : base.depthWrite;
      if (obj.userData.originalOpacity !== undefined) {
        obj.userData.originalOpacity = next.opacity;
        if (obj.userData.originalTransparent !== undefined) {
          obj.userData.originalTransparent = next.transparent;
        }
        continue;
      }
      if (m.transparent !== next.transparent) {
        m.needsUpdate = true;
      }
      m.opacity = next.opacity;
      m.transparent = next.transparent;
    }
    for (const child of obj.children) {
      walk(child);
    }
  };
  walk(root);
}

/**
 * The composite key a mate-dialog slot pins its connector under: connector
 * ids are part-scoped (every instance of the part shares them), so pinning
 * needs the instance too. NUL never appears in scene ids.
 */
function pickedSlotKey(instanceId: string, connectorId: string): string {
  return `${instanceId}\0${connectorId}`;
}
