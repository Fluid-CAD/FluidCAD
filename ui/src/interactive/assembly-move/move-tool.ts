import { Matrix4, type Mesh, type Object3D, Quaternion, type Raycaster, Vector2, Vector3 } from 'three';
import type { SerializedAssembly, SerializedAssemblyInstance } from '../../types';
import type { SelectedEntity } from '../../viewer';
import type { SceneContext } from '../../scene/scene-context';
import type { AssemblyController } from '../../scene/assembly-controller';
import { AssemblyPoseWrites } from '../../scene/assembly-pose-writes';
import { viewerSettings } from '../../scene/viewer-settings';
import { sceneUnit } from '../../units/scene-unit';
import { worldFromMm } from '../../units/scene-scale';
import { isEditableTarget } from '../../editable-target';
import { isReplayedPress, isSecondaryTouch, replayPress } from '../../input/drag-session';
import { pointerKindOf, type PointerKind } from '../../input/pointer-kind';
import { previewScene } from '../generated/preview-scene';
import { pickInstanceId } from '../pick-candidates';
import { hitIsClipped } from '../pick-visibility';
import { VertexPicking, type VertexEntity, type VertexInstanceFilter } from '../vertex-picking';
import { TouchChips } from '../touch-chips';
import { MoveGuides, type MoveGuideState } from './move-guides';
import {
  axisLetter,
  closestPointOnAxisToRay,
  echoedTexts,
  moveReadoutText,
  type AxisTexts,
  type MoveAxis,
  type MoveSnap,
  pointOnViewPlane,
  projectOntoAxis,
  touchedAxes,
} from './move-math';

/**
 * A press that moves no further than this (CSS px) is a click: the viewer's
 * own click rule, so a click here is a click everywhere else too.
 */
const CLICK_TOLERANCE_PX = 8;

const AXIS_KEYS: Record<string, MoveAxis> = { x: 0, y: 1, z: 2 };

/** The axis chips, in key order — each the on-screen twin of its letter key. */
const AXIS_CHIPS: readonly { id: string; axis: MoveAxis }[] = [
  { id: 'x', axis: 0 },
  { id: 'y', axis: 1 },
  { id: 'z', axis: 2 },
];

/**
 * Where the chip row sits: centered on the scene, one row above the readout
 * pill that carries the tool's prompt (`bottom-6`, `max-lg:bottom-[68px]`,
 * see ui/drag-readout.ts) and over it in the stack. `tight:` (styles.css)
 * raises it as `max-lg:` does, with the pill.
 */
const CHIPS_CLASS = 'left-1/2 -translate-x-1/2 bottom-[72px] max-lg:bottom-[116px] tight:bottom-[116px] z-[111]';

/** How long a landed write holds its claim waiting for its render, ms. */
const SETTLE_TIMEOUT_MS = 4000;

/** The vertex channel the tool reads — a {@link VertexPicking}; a stand-in in tests. */
export interface MoveVertexChannel {
  setActive(active: boolean): void;
  setInstanceFilter(filter: VertexInstanceFilter | null): void;
  setHover(entity: SelectedEntity | null): void;
  pick(clientX: number, clientY: number, radiusPx?: number): VertexEntity | null;
}

/** Where the tool's prompt and live values go — the assembly rail's drag readout. */
export interface MoveReadout {
  showText(label: string, value: string): void;
  flashError(message: string): void;
  hide(): void;
}

/** The guides the tool draws — {@link MoveGuides}; a stand-in in tests. */
export interface MoveGuideSink {
  show(state: MoveGuideState): void;
  hide(): void;
}

/** What the tool reads of the assembly on screen. */
export type MoveAssembly = Pick<SerializedAssembly, 'instances' | 'mates' | 'occurrences' | 'connectors'>;

const NO_ASSEMBLY: MoveAssembly = { instances: [], mates: [] };

const PREVIEW_REFUSAL = 'A preview is on screen — close it to move parts.';

type PoseWrite = (
  sourceLocation: { filePath: string; line: number },
  position: [number, number, number],
  rotateXYZ: null,
  options: {
    translateExprs?: [string | null, string | null, string | null];
    /** The instance's or the occurrence's id: the row the write comes from (G8). */
    row?: string;
  },
) => Promise<{ success: boolean; reason?: string }>;

export type AssemblyMoveBindings = {
  viewer: {
    readonly sceneContext: Pick<SceneContext, 'scene' | 'camera' | 'renderer' | 'requestRender' | 'createPickingRaycaster'>;
    getAssemblyController(): AssemblyController | null;
    addClickInterceptor(fn: () => boolean): () => void;
    addHoverSuppressor(fn: () => boolean): () => void;
  };
  /** The assembly on screen: its instances, the sub-assemblies they hang off, its joints and connectors. */
  assembly(): MoveAssembly | null;
  /** Rewrite an `insert()`'s `.translate()` — `/api/instance-pose`, the gizmo's endpoint. */
  applyInstancePose: PoseWrite;
  /** An `insert()`'s `.translate()` argument texts; null when not readable. */
  getPoseExpressions(sourceLocation: { filePath: string; line: number }): Promise<{ translate: AxisTexts | null } | null>;
  readout(): MoveReadout | null;
  /** The file on screen: the tool closes when the scene becomes another file's. */
  currentFile(): string | null;
  /** The tool took the viewport: other dialogs close, the gizmo detaches, the selection clears. */
  onEnter?(): void;
  /** The toolbar button follows. */
  onActiveChange?(active: boolean): void;
  vertexChannel?: MoveVertexChannel;
  guides?: MoveGuideSink;
  /** Defers the pointer work to the next frame; tests run it at once. */
  requestFrame?(callback: () => void): void;
};

/**
 * What a pick moves: a part this file inserts, or a sub-assembly it inserts —
 * the top one the picked part sits in — with every part under it.
 */
type Mover = {
  kind: 'instance' | 'occurrence';
  /** The instance's id, or the occurrence's: the row the write names. */
  id: string;
  name: string;
  /** The instances that move: the part itself, or every part under the sub-assembly. */
  members: string[];
  /** The `insert()` the write rewrites. */
  sourceLocation: { filePath: string; line: number };
  /**
   * The place its `.translate()` gives now, in the assembly's space, as the
   * last render read it: the part's position, or the sub-assembly frame's.
   * A coordinate keeps its source text only where the write leaves it here.
   */
  statement: Vector3;
};

type Resolution = { mover: Mover; refusal: null } | { mover: null; refusal: string };

/** Something picked up by one of its vertices and following the cursor. */
type Moving = {
  mover: Mover;
  /** The member whose vertex was picked: the claim's lead, whose pose the drop reads. */
  lead: string;
  /** The mover's members, out of the vertex pick and the face hits while it moves. */
  ignored: ReadonlySet<string>;
  /** The lead group's pose at pick-up — what Escape and a refused write put back. */
  startPosition: Vector3;
  startQuaternion: Quaternion;
  /** World → the groups' parent space, where `.translate()` lives. */
  toParent: Matrix4;
  /** The picked vertex at pick-up, world: where it showed when clicked. */
  startPoint: Vector3;
  /**
   * A sub-assembly's offset from the place its statement gives to where it
   * showed at pick-up (a hand drag, never written), parent space: it rides
   * along every step and goes into the write. Zero for a part, whose hand
   * drags are written.
   */
  carried: Vector3;
  /**
   * A sub-assembly's parts as they showed before pick-up — what putting it
   * down again gives back — and the lead's pose in the records then, which
   * {@link carried} reads against. Null for a part.
   */
  shown: {
    poses: Map<string, { position: Vector3; quaternion: Quaternion }>;
    leadRecord: { position: Vector3; quaternion: Quaternion };
  } | null;
  /** Where the picked vertex is now, world. */
  current: Vector3;
  snap: MoveSnap;
  /** An axis-locked snap's vertex, off the axis. */
  alignedWith: Vector3 | null;
  axis: MoveAxis | null;
  /** Moved at least once since pick-up: the readout shows the offset, not the prompt. */
  moved: boolean;
  /**
   * The press that picked the part up, while it is held: its release drops
   * the part where it is — unless it never went past a click, which leaves
   * the part following the cursor until the next click.
   */
  heldPointer: { id: number; kind: PointerKind; downX: number; downY: number } | null;
  /** The `.translate()` texts, read at pick-up for the commit's echo. */
  exprs: Promise<{ translate: AxisTexts | null } | null>;
};

/**
 * Where a put-back leaves a sub-assembly's parts: as they showed before
 * pick-up (the user called it off), or where the latest render places them
 * (a render took the move away).
 */
type PutBack = 'shown' | 'rendered';

type Phase =
  | { kind: 'off' }
  | { kind: 'pick' }
  | { kind: 'move'; moving: Moving }
  /** The write is in flight; input waits for its verdict. */
  | { kind: 'commit' };

/**
 * The assembly's Move tool: place a part by snapping one of its vertices onto
 * another part's — the SketchUp move. Click a vertex of the part to move
 * (or press on it and drag), then click where that vertex goes (or release
 * there). Nothing is mated: the part's `insert()` gets the new
 * `.translate()`, through the same endpoint the transform gizmo writes with.
 *
 * Only what has its place in a `.translate()` can move:
 * - a part the open file inserts ({@link AssemblyPoseWrites}), not grounded,
 *   with no joint;
 * - a sub-assembly the open file inserts, picked by any vertex of any part
 *   under it: all of them move together and its `insert()` gets the new
 *   `.translate()`. Not grounded, not a replica, and no joint ties a part
 *   of it to anything outside it — the joints within it hold as they are.
 * Only their vertices are offered at pick-up; hovering anything else says
 * why it stays put.
 *
 * While a part follows the cursor its picked vertex lands on, in order:
 * - the nearest visible vertex of any other part within the snap radius
 *   (the moved part is out of the pick and hides nothing);
 * - the face of another part under the cursor;
 * - the plane through the pick-up point square to the view, as a drag does.
 * X, Y or Z locks the move to that world axis through the pick-up point (the
 * same key again unlocks): a vertex snap then lines the point up with that
 * vertex along the axis. Escape puts the part back; Escape again, or the
 * button, leaves the tool.
 *
 * The part moves live through the controller's external drag — the claim
 * the gizmo takes; a sub-assembly through its rigid group drag — so a render
 * mid-move keeps it under the cursor, and the claim is held until the write
 * settles so a refusal can put it back.
 */
export class AssemblyMoveTool {
  private phase: Phase = { kind: 'off' };
  private channel: MoveVertexChannel | null = null;
  private guides: MoveGuideSink | null = null;
  /** The file the tool was opened on. */
  private file: string | null = null;
  /** The press of a click in progress that started off any vertex (pick) or while following (move). */
  private press: { id: number; kind: PointerKind; x: number; y: number } | null = null;
  /** The last pointer position over the canvas, for re-running a frame after a key. */
  private lastPointer: { x: number; y: number } | null = null;
  private frameRequested = false;
  private cursorSet = false;
  /** Set while a landed write waits for its render ({@link awaitRender}). */
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * The on-screen twins of the keys a move takes — X, Y, Z and Escape — for
   * a finger or a pen; built at the first {@link enter}. See
   * {@link TouchChips} for when they show.
   */
  private chips: TouchChips | null = null;

  constructor(private readonly bindings: AssemblyMoveBindings) {
    // Every viewport click is the tool's while it is open: no face pick,
    // no measure selection, no gizmo attach.
    bindings.viewer.addClickInterceptor(() => this.phase.kind !== 'off');
    bindings.viewer.addHoverSuppressor(() => this.phase.kind !== 'off');
    // Capture on the document: ahead of the dialogs' and the gizmo's own
    // Escape handlers.
    document.addEventListener('keydown', this.handleKeyDown, true);
  }

  get isActive(): boolean {
    return this.phase.kind !== 'off';
  }

  /** A part is following the cursor. */
  get isMoving(): boolean {
    return this.phase.kind === 'move';
  }

  /** The toolbar button and the M key. */
  toggle(): void {
    if (this.isActive) {
      this.exit();
    } else {
      this.enter();
    }
  }

  enter(): void {
    if (this.isActive) {
      return;
    }
    const controller = this.controller();
    // The assembly is on screen when its container is in the scene.
    if (!controller || !controller.getContainer().parent) {
      return;
    }
    if (previewScene.active) {
      this.bindings.readout()?.flashError(PREVIEW_REFUSAL);
      return;
    }
    // A part drag in flight owns the assembly.
    if (controller.isDragGestureActive()) {
      return;
    }
    this.file = this.bindings.currentFile();
    this.bindings.onEnter?.();
    this.phase = { kind: 'pick' };
    controller.setPointerDragSuspended(true);
    this.channel ??= this.bindings.vertexChannel ?? new VertexPicking(this.ctx);
    this.guides ??= this.bindings.guides ?? new MoveGuides(this.ctx);
    this.chips ??= this.buildChips();
    this.channel.setActive(true);
    this.addPointerListeners();
    this.refreshPick();
    this.bindings.onActiveChange?.(true);
  }

  exit(): void {
    if (!this.isActive) {
      return;
    }
    if (this.phase.kind === 'move') {
      this.putBack(this.phase.moving);
    }
    if (this.settleTimer !== null) {
      // A landed write waiting for its render: the render re-syncs the poses.
      this.clearSettleTimer();
      this.controller()?.endExternalDrag();
    }
    // A write still out settles on its own: it holds the controller's claim
    // until the server answers, whatever the tool does meanwhile.
    this.phase = { kind: 'off' };
    this.press = null;
    this.removePointerListeners();
    this.channel?.setHover(null);
    this.channel?.setInstanceFilter(null);
    this.channel?.setActive(false);
    this.guides?.hide();
    this.setCursor(null);
    this.syncChips();
    this.controller()?.setPointerDragSuspended(false);
    this.bindings.readout()?.hide();
    this.bindings.onActiveChange?.(false);
  }

  /**
   * Every render: the tool closes on a part scene, another file or a preview;
   * otherwise the offered vertices follow the parts' new state, and what is
   * being moved goes back when a render took it away, held it (a joint added
   * in source) or changed it under the move (a sub-assembly's parts or frame).
   */
  handleSceneRendered(sceneKind: 'part' | 'assembly'): void {
    if (!this.isActive) {
      return;
    }
    if (sceneKind !== 'assembly' || previewScene.active || this.bindings.currentFile() !== this.file) {
      this.exit();
      return;
    }
    this.controller()?.setPointerDragSuspended(true);
    if (this.phase.kind === 'commit' && this.settleTimer !== null) {
      // The render the write caused: it drew the parts where they were
      // dropped (the claim kept them), and the records now read the new place.
      this.settled();
      return;
    }
    if (this.phase.kind === 'pick') {
      this.refreshPick();
      return;
    }
    if (this.phase.kind === 'move') {
      const moving = this.phase.moving;
      const refusal = this.recheck(moving);
      if (refusal !== null) {
        this.cancelMove('rendered');
        this.bindings.readout()?.flashError(refusal);
        return;
      }
      // The groups may be new: re-key the channel on them.
      this.channel?.setInstanceFilter({ ignored: moving.ignored });
    }
  }

  // ---------------------------------------------------------------------------
  // What may move
  // ---------------------------------------------------------------------------

  private records(): MoveAssembly {
    return this.bindings.assembly() ?? NO_ASSEMBLY;
  }

  /** Why picking the instance up moves nothing, or null when it moves something. */
  private refusal(instanceId: string): string | null {
    return this.resolve(instanceId).refusal;
  }

  /**
   * What picking the instance up moves: the part itself when the open file
   * inserts it, else the top sub-assembly it sits in — or why neither can.
   */
  private resolve(instanceId: string): Resolution {
    const inst = this.records().instances.find(i => i.instanceId === instanceId);
    if (!inst) {
      return { mover: null, refusal: 'That part is no longer in the assembly.' };
    }
    // An occurrence path's first step is the sub-assembly this file inserts.
    return inst.owner ? this.resolveOccurrence(inst.owner.split('/')[0]) : this.resolveInstance(inst);
  }

  /**
   * A part the open file inserts moves when its place is its `.translate()`:
   * the shared write rule, and nothing holding it (grounded, or any joint
   * the solver runs).
   */
  private resolveInstance(inst: SerializedAssemblyInstance): Resolution {
    const controller = this.controller();
    const id = inst.instanceId;
    if (!controller?.hasInstance(id)) {
      return { mover: null, refusal: 'That part is no longer in the assembly.' };
    }
    const hasMate = (other: string) => this.hasMate(other);
    const held = inst.grounded || hasMate(id) || controller.isInstanceMated(id) || controller.isInstanceLocked(id);
    if (!AssemblyPoseWrites.writable(inst, hasMate) || held) {
      return { mover: null, refusal: AssemblyMoveTool.refusalText(inst, previewScene.active) };
    }
    return {
      mover: {
        kind: 'instance',
        id,
        name: AssemblyMoveTool.nameOf(inst),
        members: [id],
        sourceLocation: { filePath: inst.sourceLocation.filePath, line: inst.sourceLocation.line },
        statement: new Vector3(inst.position.x, inst.position.y, inst.position.z),
      },
      refusal: null,
    };
  }

  /**
   * A sub-assembly the open file inserts moves as one: every part under it,
   * by its `insert()`'s `.translate()`. Its place must be that statement's —
   * not a replica's row — and nothing may hold it there: it is not grounded,
   * and no joint ties a part of it to a part, or an assembly connector,
   * outside it.
   */
  private resolveOccurrence(occurrenceId: string): Resolution {
    const records = this.records();
    const occ = records.occurrences?.find(o => o.occurrenceId === occurrenceId);
    const gone: Resolution = { mover: null, refusal: 'That sub-assembly is no longer in the assembly.' };
    if (!occ) {
      return gone;
    }
    const name = occ.name || occ.assemblyName || 'This sub-assembly';
    const refuse = (refusal: string): Resolution => ({ mover: null, refusal });
    if (previewScene.active) {
      return refuse(PREVIEW_REFUSAL);
    }
    if (occ.parentPath) {
      // Unreachable through resolve(), which climbs to the top: a nested
      // occurrence's insert() is its parent's file's.
      return refuse(`${name} belongs to another sub-assembly — Move places what this file inserts.`);
    }
    if (occ.replica) {
      return refuse(`${name} is a replica — its place comes from its replicate() row.`);
    }
    if (!occ.sourceLocation) {
      return refuse(`${name} has no insert() to write its place to.`);
    }
    const members = records.instances.filter(i => AssemblyMoveTool.inScope(i.owner, occurrenceId));
    const controller = this.controller();
    if (members.length === 0 || !controller || members.some(m => !controller.hasInstance(m.instanceId))) {
      return gone;
    }
    if (occ.grounded || members.some(m => m.grounded)) {
      return refuse(`${name} is grounded — unground it to move it.`);
    }
    const memberIds = members.map(m => m.instanceId);
    if (AssemblyMoveTool.heldFromOutside(new Set(memberIds), occurrenceId, records)) {
      return refuse(`${name} is jointed to the rest of the assembly — Move places sub-assemblies that are not.`);
    }
    return {
      mover: {
        kind: 'occurrence',
        id: occurrenceId,
        name,
        members: memberIds,
        sourceLocation: { filePath: occ.sourceLocation.filePath, line: occ.sourceLocation.line },
        statement: new Vector3(occ.position.x, occ.position.y, occ.position.z),
      },
      refusal: null,
    };
  }

  /** Whether an owner path is the occurrence or lies under it. */
  private static inScope(owner: string | undefined, occurrenceId: string): boolean {
    return owner !== undefined && (owner === occurrenceId || owner.startsWith(`${occurrenceId}/`));
  }

  /**
   * Whether a joint ties one of a sub-assembly's parts to something outside
   * it: another part, or an assembly connector the sub-assembly doesn't
   * declare. A joint with both sides inside moves along unchanged.
   */
  private static heldFromOutside(members: ReadonlySet<string>, occurrenceId: string, records: MoveAssembly): boolean {
    const frameOwner = new Map((records.connectors ?? []).map(c => [c.connectorId, c.owner]));
    for (const mate of records.mates) {
      const inside: boolean[] = [];
      for (const side of [mate.connectorA, mate.connectorB, mate.geometryA, mate.geometryB]) {
        if (side) {
          inside.push(members.has(side.instanceId));
        }
      }
      for (const frame of [mate.frameA, mate.frameB]) {
        if (frame) {
          inside.push(AssemblyMoveTool.inScope(frameOwner.get(frame.connectorId), occurrenceId));
        }
      }
      if (inside.includes(true) && inside.includes(false)) {
        return true;
      }
    }
    return false;
  }

  /** Whether a joint of the assembly on screen takes the instance as a side. */
  private hasMate(instanceId: string): boolean {
    return this.records().mates.some(m =>
      (m.connectorA?.instanceId ?? m.geometryA?.instanceId) === instanceId
      || (m.connectorB?.instanceId ?? m.geometryB?.instanceId) === instanceId);
  }

  /**
   * Why what is being moved can't be dropped any more, or null when it still
   * can — then the move adopts the fresh record (its statement's line may
   * have shifted). A sub-assembly whose parts or frame a render changed
   * under the move goes back: the offset no longer reads against its place.
   */
  private recheck(moving: Moving): string | null {
    const current = moving.mover;
    const fresh = current.kind === 'instance' ? this.resolveById(current.id) : this.resolveOccurrence(current.id);
    if (fresh.refusal !== null) {
      return fresh.refusal;
    }
    const next = fresh.mover;
    if (current.kind === 'occurrence') {
      const sameParts = next.members.length === current.members.length && next.members.every(id => moving.ignored.has(id));
      const sameFrame = next.statement.distanceTo(current.statement) <= worldFromMm(1e-6);
      if (!sameParts || !sameFrame || !this.leadRecordHolds(moving)) {
        return `${current.name} changed while it was moving — pick it up again.`;
      }
    }
    const moved = next.sourceLocation.filePath !== current.sourceLocation.filePath
      || next.sourceLocation.line !== current.sourceLocation.line;
    moving.mover = next;
    if (moved) {
      moving.exprs = this.readExprs(next);
    }
    return null;
  }

  /**
   * Whether the picked part still sits where the records had it at pick-up:
   * the offset carried and the one written are read against that place, so
   * a render that rearranged the sub-assembly's insides voids them.
   */
  private leadRecordHolds(moving: Moving): boolean {
    const record = moving.shown?.leadRecord;
    if (!record) {
      return true;
    }
    const inst = this.records().instances.find(i => i.instanceId === moving.lead);
    if (!inst) {
      return false;
    }
    const { position: p, quaternion: q } = inst;
    return record.position.distanceTo(new Vector3(p.x, p.y, p.z)) <= worldFromMm(1e-6)
      && record.quaternion.angleTo(new Quaternion(q.x, q.y, q.z, q.w)) <= 1e-9;
  }

  /** {@link resolveInstance} by id, for a part already known to be the open file's. */
  private resolveById(instanceId: string): Resolution {
    const inst = this.records().instances.find(i => i.instanceId === instanceId);
    return inst ? this.resolveInstance(inst) : { mover: null, refusal: 'That part is no longer in the assembly.' };
  }

  private readExprs(mover: Mover): Promise<{ translate: AxisTexts | null } | null> {
    return this.bindings.getPoseExpressions(mover.sourceLocation).catch(() => null);
  }

  /** The words for a part {@link resolveInstance} keeps in place, most specific first. */
  static refusalText(inst: SerializedAssemblyInstance, previewing: boolean): string {
    const name = AssemblyMoveTool.nameOf(inst);
    if (previewing) {
      return PREVIEW_REFUSAL;
    }
    if (inst.owner) {
      return `${name} belongs to a sub-assembly — Move places the parts and sub-assemblies this file inserts.`;
    }
    if (inst.replica) {
      return `${name} is a replica — its place comes from its replicate() row.`;
    }
    if (inst.generatedBy) {
      return `${name} is made by a generator and can't be moved by hand.`;
    }
    if (!inst.sourceLocation) {
      return `${name} has no insert() to write its place to.`;
    }
    if (inst.grounded) {
      return `${name} is grounded — unground it to move it.`;
    }
    return `${name} is held by its joints — Move places parts that have none.`;
  }

  private static nameOf(inst: SerializedAssemblyInstance): string {
    return inst.name || inst.partName || 'This part';
  }

  /** The instances a pick-up can take: every member of everything that can move. */
  private movableIds(): Set<string> {
    const ids = new Set<string>();
    const occurrences = new Map<string, Resolution>();
    for (const inst of this.records().instances) {
      if (ids.has(inst.instanceId)) {
        continue;
      }
      let resolution: Resolution;
      if (inst.owner) {
        const top = inst.owner.split('/')[0];
        resolution = occurrences.get(top) ?? this.resolveOccurrence(top);
        occurrences.set(top, resolution);
      } else {
        resolution = this.resolveInstance(inst);
      }
      for (const id of resolution.mover?.members ?? []) {
        ids.add(id);
      }
    }
    return ids;
  }

  // ---------------------------------------------------------------------------
  // Pick-up
  // ---------------------------------------------------------------------------

  /** Offer the vertices of what can move and show the prompt. */
  private refreshPick(): void {
    const movable = this.movableIds();
    this.channel?.setInstanceFilter({ candidates: movable });
    this.channel?.setHover(null);
    this.guides?.hide();
    this.setCursor(null);
    this.syncChips();
    this.prompt(movable.size === 0
      ? 'Nothing can move: Move places parts and sub-assemblies that are not grounded and have no joints holding them.'
      : 'Click a vertex of the part to move.');
  }

  private prompt(value: string): void {
    this.bindings.readout()?.showText('Move', value);
  }

  /** The vertex under the cursor at pick-up, the part it belongs to, and what picking it up moves. */
  private sourceAt(clientX: number, clientY: number): { vertex: VertexEntity; instanceId: string; mover: Mover } | null {
    const vertex = this.channel?.pick(clientX, clientY) ?? null;
    if (!vertex) {
      return null;
    }
    // Coincident vertices of two parts merge into one dot: pick up the one
    // whose face is under the cursor when it is among them.
    const owners = [vertex.instanceId, ...(vertex.sub.alternates ?? []).map(a => a.instanceId)]
      .filter((id): id is string => typeof id === 'string');
    const movable: { instanceId: string; mover: Mover }[] = [];
    for (const instanceId of owners) {
      const { mover } = this.resolve(instanceId);
      if (mover) {
        movable.push({ instanceId, mover });
      }
    }
    if (movable.length === 0) {
      return null;
    }
    const under = movable.length > 1 ? this.faceHitAt(clientX, clientY, null)?.instanceId : undefined;
    const picked = movable.find(m => m.instanceId === under) ?? movable[0];
    return { vertex, ...picked };
  }

  private updatePickHover(clientX: number, clientY: number): void {
    const source = this.sourceAt(clientX, clientY);
    this.channel?.setHover(source?.vertex ?? null);
    if (source) {
      this.setCursor('pointer');
      this.prompt(`Click to move ${source.mover.name} from this vertex.`);
      return;
    }
    this.setCursor(null);
    const under = this.faceHitAt(clientX, clientY, null)?.instanceId;
    if (under === undefined) {
      this.prompt('Click a vertex of the part to move.');
      return;
    }
    const { mover, refusal } = this.resolve(under);
    this.prompt(mover ? `Click one of ${mover.name}'s vertices to move it from there.` : refusal);
  }

  /**
   * Pick the mover up by the vertex: claim it — the part, solver in the
   * loop; a sub-assembly's parts, rigidly, led by the picked one — and start
   * following the cursor.
   *
   * A sub-assembly dragged by hand shows off the place its statement gives:
   * such drags are never written, and its `.translate()` places it whole.
   * It is re-formed at that place and carried back by the offset that keeps
   * the picked vertex where it was clicked, in one step (nothing draws in
   * between): dragged as one piece, nothing on screen changes; a part pulled
   * out of it brings the rest back around the picked vertex. What then shows
   * moving is what the write renders.
   */
  private beginMove(
    source: { vertex: VertexEntity; instanceId: string; mover: Mover },
    held: Moving['heldPointer'],
  ): boolean {
    const controller = this.controller();
    const { mover, instanceId: lead } = source;
    const leadGroup = controller?.getInstanceGroup(lead);
    if (!controller || !leadGroup) {
      return false;
    }
    const { x, y, z } = source.vertex.sub.position;
    const startPoint = new Vector3(x, y, z);
    const toParent = new Matrix4();
    if (leadGroup.parent) {
      leadGroup.parent.updateMatrixWorld();
      toParent.copy(leadGroup.parent.matrixWorld).invert();
    }
    const carried = new Vector3();
    let shown: Moving['shown'] = null;
    if (mover.kind === 'occurrence') {
      shown = this.shownBefore(mover, lead);
      if (!shown) {
        return false;
      }
      leadGroup.updateMatrixWorld(true);
      const before = leadGroup.matrixWorld.clone().invert();
      if (!controller.restoreRenderedPoses(mover.members)) {
        return false;
      }
      leadGroup.updateMatrixWorld(true);
      // The picked vertex where the statement puts it, then the offset back.
      const rest = startPoint.clone().applyMatrix4(before).applyMatrix4(leadGroup.matrixWorld);
      carried.copy(startPoint).applyMatrix4(toParent).sub(rest.applyMatrix4(toParent));
    }
    const claimed = mover.kind === 'instance'
      ? controller.beginExternalDrag(lead)
      : controller.beginExternalGroupDrag([lead, ...mover.members.filter(id => id !== lead)]);
    if (!claimed) {
      if (shown) {
        controller.placeInstances(shown.poses);
      }
      return false;
    }
    const rested = controller.getInstancePose(lead);
    if (!rested || (mover.kind === 'occurrence' && !controller.updateExternalGroupTranslate(carried))) {
      // A part left the scene under the pick: let go, and give back what showed.
      if (rested) {
        controller.cancelExternalDrag(rested);
      } else {
        controller.endExternalDrag();
      }
      if (shown) {
        controller.placeInstances(new Map([...shown.poses].filter(([id]) => controller.getInstanceGroup(id))));
      }
      return false;
    }
    const pose = controller.getInstancePose(lead)!;
    const moving: Moving = {
      mover,
      lead,
      ignored: new Set(mover.members),
      startPosition: pose.position,
      startQuaternion: pose.quaternion,
      toParent,
      startPoint,
      carried,
      shown,
      current: startPoint.clone(),
      snap: 'free',
      alignedWith: null,
      axis: null,
      moved: false,
      heldPointer: held,
      exprs: this.readExprs(mover),
    };
    this.phase = { kind: 'move', moving };
    // What moves leaves the pick: it neither offers its vertices nor hides
    // the ones it is carried over.
    this.channel?.setInstanceFilter({ ignored: moving.ignored });
    this.channel?.setHover(null);
    this.setCursor('crosshair');
    this.showMoving(moving);
    return true;
  }

  /**
   * A sub-assembly's parts as they show now, and the picked part's place in
   * the records — what {@link Moving.shown} keeps. Null when a part is not
   * on screen or not in the records.
   */
  private shownBefore(mover: Mover, lead: string): Moving['shown'] {
    const controller = this.controller();
    const inst = this.records().instances.find(i => i.instanceId === lead);
    if (!controller || !inst) {
      return null;
    }
    const poses = new Map<string, { position: Vector3; quaternion: Quaternion }>();
    for (const id of mover.members) {
      const pose = controller.getInstancePose(id);
      if (!pose) {
        return null;
      }
      poses.set(id, pose);
    }
    const { position: p, quaternion: q } = inst;
    return {
      poses,
      leadRecord: { position: new Vector3(p.x, p.y, p.z), quaternion: new Quaternion(q.x, q.y, q.z, q.w) },
    };
  }

  // ---------------------------------------------------------------------------
  // Following the cursor
  // ---------------------------------------------------------------------------

  /** Where the picked vertex lands for the cursor at (clientX, clientY), or null to stay put. */
  private landing(moving: Moving, clientX: number, clientY: number): {
    point: Vector3; snap: MoveSnap; alignedWith: Vector3 | null; vertex: VertexEntity | null;
  } | null {
    const vertex = this.channel?.pick(clientX, clientY, viewerSettings.current.snapRadiusPx) ?? null;
    const snapped = vertex ? new Vector3(vertex.sub.position.x, vertex.sub.position.y, vertex.sub.position.z) : null;
    if (moving.axis !== null) {
      if (snapped) {
        const point = projectOntoAxis(snapped, moving.startPoint, moving.axis);
        const off = snapped.distanceTo(point) > worldFromMm(1e-6);
        return { point, snap: off ? 'aligned' : 'vertex', alignedWith: off ? snapped : null, vertex };
      }
      const point = closestPointOnAxisToRay(moving.startPoint, moving.axis, this.raycasterAt(clientX, clientY).ray);
      return point ? { point, snap: 'free', alignedWith: null, vertex: null } : null;
    }
    if (snapped) {
      return { point: snapped, snap: 'vertex', alignedWith: null, vertex };
    }
    const face = this.faceHitAt(clientX, clientY, moving.ignored);
    if (face) {
      return { point: face.point, snap: 'face', alignedWith: null, vertex: null };
    }
    const viewDirection = this.ctx.camera.getWorldDirection(new Vector3());
    const point = pointOnViewPlane(this.raycasterAt(clientX, clientY).ray, moving.startPoint, viewDirection);
    return point ? { point, snap: 'free', alignedWith: null, vertex: null } : null;
  }

  /** The lead group's position that puts the picked vertex at `point`. */
  private static targetPosition(moving: Moving, point: Vector3): Vector3 {
    return moving.startPosition.clone().add(AssemblyMoveTool.parentDelta(moving, point));
  }

  /** The sentence for a mover a render took away mid-move. */
  private static goneText(mover: Mover): string {
    return mover.kind === 'instance'
      ? 'That part is no longer in the assembly.'
      : 'That sub-assembly is no longer in the assembly.';
  }

  /** The `.translate()` change that carries the picked vertex to `point`. */
  private static parentDelta(moving: Moving, point: Vector3): Vector3 {
    const to = point.clone().applyMatrix4(moving.toParent);
    const from = moving.startPoint.clone().applyMatrix4(moving.toParent);
    return to.sub(from);
  }

  private updateMove(clientX: number, clientY: number): void {
    if (this.phase.kind !== 'move') {
      return;
    }
    const moving = this.phase.moving;
    const landing = this.landing(moving, clientX, clientY);
    this.channel?.setHover(landing?.vertex ?? null);
    if (!landing) {
      return;
    }
    const controller = this.controller();
    const followed = !controller ? false : moving.mover.kind === 'instance'
      ? controller.updateExternalDragTranslate(AssemblyMoveTool.targetPosition(moving, landing.point)) !== null
      : controller.updateExternalGroupTranslate(moving.carried.clone().add(AssemblyMoveTool.parentDelta(moving, landing.point)));
    if (!followed) {
      // What moves left the scene mid-move (a render pruned it).
      this.cancelMove('rendered');
      this.bindings.readout()?.flashError(AssemblyMoveTool.goneText(moving.mover));
      return;
    }
    moving.current = landing.point;
    moving.snap = landing.snap;
    moving.alignedWith = landing.alignedWith;
    moving.moved = true;
    this.showMoving(moving);
  }

  private showMoving(moving: Moving): void {
    this.syncChips();
    this.guides?.show({
      current: moving.current,
      axis: moving.axis,
      alignedWith: moving.alignedWith,
      snapped: moving.snap === 'vertex',
    });
    const name = moving.mover.name;
    const label = moving.axis === null ? `Move ${name}` : `Move ${name} along ${axisLetter(moving.axis)}`;
    const value = moving.moved
      ? moveReadoutText(AssemblyMoveTool.parentDelta(moving, moving.current), sceneUnit.current, moving.snap)
      : 'Click where this vertex goes · X, Y, Z lock an axis · Esc cancels';
    this.bindings.readout()?.showText(label, value);
  }

  private toggleAxis(axis: MoveAxis): void {
    if (this.phase.kind !== 'move') {
      return;
    }
    const moving = this.phase.moving;
    moving.axis = moving.axis === axis ? null : axis;
    this.syncChips();
    if (this.lastPointer) {
      this.updateMove(this.lastPointer.x, this.lastPointer.y);
    } else {
      this.showMoving(moving);
    }
  }

  /** Put what moves back where it was picked up and wait for the next pick. */
  private cancelMove(to: PutBack = 'shown'): void {
    if (this.phase.kind !== 'move') {
      return;
    }
    this.putBack(this.phase.moving, to);
    this.phase = { kind: 'pick' };
    this.press = null;
    this.refreshPick();
  }

  private putBack(moving: Moving, to: PutBack = 'shown'): void {
    if (moving.heldPointer) {
      this.releaseCapture(moving.heldPointer.id);
    }
    this.release(moving, to);
  }

  /**
   * Give up the claim and put what moved back ({@link PutBack}): a part
   * where it was picked up; a sub-assembly's parts as they showed before
   * pick-up, or where the latest render places them.
   */
  private release(moving: Moving, to: PutBack): void {
    const controller = this.controller();
    if (!controller) {
      return;
    }
    controller.cancelExternalDrag({ position: moving.startPosition, quaternion: moving.startQuaternion });
    if (!moving.shown) {
      return;
    }
    if (to === 'rendered') {
      controller.restoreRenderedPoses([...moving.ignored].filter(id => controller.getInstanceGroup(id)));
    } else {
      controller.placeInstances(new Map([...moving.shown.poses].filter(([id]) => controller.getInstanceGroup(id))));
    }
  }

  // ---------------------------------------------------------------------------
  // Dropping
  // ---------------------------------------------------------------------------

  /**
   * Drop what moves where it is: write its `insert()`'s new `.translate()` —
   * the part's position, or the sub-assembly frame's moved by the same
   * offset — echoing the source text of every coordinate the move left
   * alone. The controller's claim is held until the write settles: the
   * render it causes keeps the dropped pose, and a refusal puts it back.
   */
  private commit(): void {
    if (this.phase.kind !== 'move') {
      return;
    }
    const moving = this.phase.moving;
    if (moving.heldPointer) {
      this.releaseCapture(moving.heldPointer.id);
    }
    this.phase = { kind: 'commit' };
    this.press = null;
    this.syncChips();
    this.channel?.setHover(null);
    this.guides?.hide();
    const controller = this.controller();
    const pose = controller?.getInstancePose(moving.lead) ?? null;
    if (!controller || !pose) {
      this.release(moving, 'rendered');
      this.afterCommit(AssemblyMoveTool.goneText(moving.mover));
      return;
    }
    const delta = AssemblyMoveTool.parentDelta(moving, moving.current);
    const tolerance = worldFromMm(1e-6);
    if (delta.length() <= tolerance) {
      // Dropped where it was picked up: nothing to write, nothing changed.
      this.release(moving, 'shown');
      this.afterCommit(null);
      return;
    }
    // The solver moves a free part exactly onto its target; a part it held
    // short has a joint the records didn't show — writing where it stopped
    // would not be the snap.
    if (pose.position.distanceTo(moving.startPosition.clone().add(delta)) > worldFromMm(1e-4)) {
      this.release(moving, 'shown');
      this.afterCommit(`${moving.mover.name} is held in place — Move places parts that have no joints.`);
      return;
    }
    const refusal = this.recheck(moving);
    if (refusal !== null) {
      this.release(moving, 'rendered');
      this.afterCommit(refusal);
      return;
    }
    const mover = moving.mover;
    // A part moves from where it shows: a hand drag's write may still be on
    // its way. A sub-assembly's frame moves from its statement by the offset
    // carried at pick-up and the move's own.
    const target = mover.kind === 'occurrence'
      ? mover.statement.clone().add(moving.carried).add(delta)
      : moving.startPosition.clone().add(delta);
    // A coordinate keeps its text only where the write leaves the value that
    // text gives: one the move left alone, on a part that shows where its
    // statement puts it.
    const touched = touchedAxes(target.clone().sub(mover.statement), tolerance);
    this.prompt(`Placing ${mover.name}…`);
    void moving.exprs
      .then(exprs => this.bindings.applyInstancePose(
        mover.sourceLocation,
        [target.x, target.y, target.z],
        null,
        { translateExprs: echoedTexts(exprs?.translate, touched), row: mover.id },
      ))
      .catch(() => ({ success: false, reason: "couldn't reach the FluidCAD server" }))
      .then((result) => {
        if (result.success) {
          this.awaitRender();
        } else {
          this.release(moving, 'shown');
          this.afterCommit(result.reason ?? "couldn't write the new position");
        }
      });
  }

  /**
   * The write landed: hold the claim until the render it causes arrives, so
   * what moved stays put meanwhile and the next pick reads the new place —
   * a pick before it would start from the old one. A write that renders
   * nothing (it changed no text) lets go after {@link SETTLE_TIMEOUT_MS}.
   */
  private awaitRender(): void {
    if (this.phase.kind !== 'commit') {
      // The tool closed while the write was out: nothing waits for it.
      this.controller()?.endExternalDrag();
      return;
    }
    this.clearSettleTimer();
    this.settleTimer = setTimeout(() => this.settled(), SETTLE_TIMEOUT_MS);
  }

  /** The drop shows (or never will): release the claim and wait for the next pick. */
  private settled(): void {
    this.clearSettleTimer();
    this.controller()?.endExternalDrag();
    this.afterCommit(null);
  }

  private clearSettleTimer(): void {
    if (this.settleTimer !== null) {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
    }
  }

  /** The drop settled: flash its refusal, and wait for the next pick while the tool is open. */
  private afterCommit(error: string | null): void {
    if (error !== null) {
      this.bindings.readout()?.flashError(error);
    }
    if (this.phase.kind !== 'commit') {
      return;
    }
    this.phase = { kind: 'pick' };
    this.refreshPick();
  }

  // ---------------------------------------------------------------------------
  // Pointer and keys
  // ---------------------------------------------------------------------------

  private addPointerListeners(): void {
    const canvas = this.ctx.renderer.domElement;
    // Capture: ahead of camera-controls, so a press that picks a part up
    // never starts an orbit.
    canvas.addEventListener('pointerdown', this.handlePointerDown, true);
    canvas.addEventListener('pointermove', this.handlePointerMove, true);
    canvas.addEventListener('pointerup', this.handlePointerUp, true);
    canvas.addEventListener('pointercancel', this.handlePointerCancel, true);
    canvas.addEventListener('pointerleave', this.handlePointerLeave);
  }

  private removePointerListeners(): void {
    const canvas = this.ctx.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.handlePointerDown, true);
    canvas.removeEventListener('pointermove', this.handlePointerMove, true);
    canvas.removeEventListener('pointerup', this.handlePointerUp, true);
    canvas.removeEventListener('pointercancel', this.handlePointerCancel, true);
    canvas.removeEventListener('pointerleave', this.handlePointerLeave);
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) {
      return;
    }
    // Sent again to hand a finger on to the camera, a finger's while fingers
    // only navigate (pen mode), the second finger of a pinch: the camera's,
    // whatever it lands on. It picks nothing up, and its lift is no click —
    // it drops nothing either.
    if (isReplayedPress(e)) {
      return;
    }
    if (isSecondaryTouch(e)) {
      this.meetSecondFinger();
      return;
    }
    this.lastPointer = { x: e.clientX, y: e.clientY };
    const kind = pointerKindOf(e);
    if (this.phase.kind === 'pick') {
      const source = this.sourceAt(e.clientX, e.clientY);
      if (source && this.beginMove(source, { id: e.pointerId, kind, downX: e.clientX, downY: e.clientY })) {
        // The press is the tool's: no orbit, and the drag follows it out of the canvas.
        e.stopImmediatePropagation();
        this.capture(e.pointerId);
        return;
      }
      // Off any vertex the press stays the camera's; a click explains.
      this.press = { id: e.pointerId, kind, x: e.clientX, y: e.clientY };
      return;
    }
    if (this.phase.kind === 'move' && !this.phase.moving.heldPointer) {
      // Following: a click drops, a drag orbits the camera.
      this.press = { id: e.pointerId, kind, x: e.clientX, y: e.clientY };
    }
  };

  /**
   * A second finger has landed. Two fingers are the camera's, or a tap of
   * both: the first one's press is no click any more, and a part it has just
   * picked up goes back, the finger handed on to the camera as any other
   * drag's is. A pen's press, with the hand beside it, stays the pen's.
   */
  private meetSecondFinger(): void {
    if (this.press?.kind === 'touch') {
      this.press = null;
    }
    const held = this.phase.kind === 'move' ? this.phase.moving.heldPointer : null;
    if (held?.kind !== 'touch') {
      return;
    }
    // Where the finger is now: the camera measures the pinch from here.
    const at = this.lastPointer ?? { x: held.downX, y: held.downY };
    this.cancelMove();
    replayPress(this.ctx.renderer.domElement, { pointerId: held.id, pointerType: 'touch', clientX: at.x, clientY: at.y });
  }

  private handlePointerMove = (e: PointerEvent): void => {
    this.lastPointer = { x: e.clientX, y: e.clientY };
    if (this.phase.kind === 'move' && this.phase.moving.heldPointer?.id === e.pointerId) {
      e.stopImmediatePropagation();
    }
    // A press orbiting the camera at pick-up moves no hover.
    if (this.phase.kind === 'pick' && e.buttons !== 0) {
      return;
    }
    this.scheduleFrame();
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.button !== 0) {
      return;
    }
    this.lastPointer = { x: e.clientX, y: e.clientY };
    if (this.phase.kind === 'move') {
      const moving = this.phase.moving;
      const held = moving.heldPointer;
      if (held && held.id === e.pointerId) {
        e.stopImmediatePropagation();
        this.releaseCapture(held.id);
        moving.heldPointer = null;
        if (Math.hypot(e.clientX - held.downX, e.clientY - held.downY) > CLICK_TOLERANCE_PX) {
          // A drag: drop where it was released.
          this.updateMove(e.clientX, e.clientY);
          this.commit();
        }
        // A click picked it up: it follows the cursor until the next click.
        return;
      }
      const press = this.takePress(e);
      if (press) {
        this.updateMove(e.clientX, e.clientY);
        this.commit();
      }
      return;
    }
    if (this.phase.kind === 'pick') {
      const press = this.takePress(e);
      if (!press) {
        return;
      }
      const under = this.faceHitAt(e.clientX, e.clientY, null)?.instanceId;
      const refusal = under !== undefined ? this.refusal(under) : null;
      if (refusal !== null) {
        this.bindings.readout()?.flashError(refusal);
      }
    }
  };

  /** The click in progress ending with `e`, or null when it was a drag (an orbit) or no press of ours. */
  private takePress(e: PointerEvent): { x: number; y: number } | null {
    const press = this.press;
    this.press = null;
    if (!press || press.id !== e.pointerId) {
      return null;
    }
    return Math.hypot(e.clientX - press.x, e.clientY - press.y) <= CLICK_TOLERANCE_PX ? press : null;
  }

  private handlePointerCancel = (e: PointerEvent): void => {
    if (this.phase.kind === 'move' && this.phase.moving.heldPointer?.id === e.pointerId) {
      this.cancelMove();
    }
    if (this.press?.id === e.pointerId) {
      this.press = null;
    }
  };

  private handlePointerLeave = (): void => {
    if (this.phase.kind === 'pick') {
      this.channel?.setHover(null);
      this.setCursor(null);
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (!this.isActive || isEditableTarget(e.target)) {
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.escape();
      return;
    }
    if (this.phase.kind !== 'move' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) {
      return;
    }
    const axis = AXIS_KEYS[e.key.toLowerCase()];
    if (axis !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      this.toggleAxis(axis);
    }
  };

  /** Escape, and the Cancel chip that stands in for it: put the part back; with none held, leave the tool. */
  private escape(): void {
    if (this.phase.kind === 'move') {
      this.cancelMove();
    } else if (this.phase.kind === 'pick') {
      this.exit();
    }
  }

  // ---------------------------------------------------------------------------
  // On-screen keys
  // ---------------------------------------------------------------------------

  /**
   * The chip row, in the scene's own container (the canvas's parent); none
   * where the canvas stands alone. Each chip runs the code its key runs:
   * {@link toggleAxis}, {@link escape}.
   */
  private buildChips(): TouchChips | null {
    const container = this.ctx.renderer.domElement.parentElement;
    if (!container) {
      return null;
    }
    return new TouchChips(container, [
      ...AXIS_CHIPS.map(({ id, axis }) => ({
        id,
        label: axisLetter(axis),
        ariaLabel: `Lock the move to the ${axisLetter(axis)} axis (${axisLetter(axis)} key)`,
        toggle: true,
        onPress: () => this.toggleAxis(axis),
      })),
      {
        id: 'cancel',
        label: 'Cancel',
        ariaLabel: 'Put the part back (Escape)',
        onPress: () => this.escape(),
      },
    ], { label: 'Move', className: CHIPS_CLASS });
  }

  /**
   * The chips are up while something is picked up — the only time X, Y and
   * Z do anything — with the locked axis' chip lit. At pick-up the toolbar's
   * Move button is the visible way out, as Escape is the keyed one.
   */
  private syncChips(): void {
    const chips = this.chips;
    if (!chips) {
      return;
    }
    const moving = this.phase.kind === 'move' ? this.phase.moving : null;
    for (const { id, axis } of AXIS_CHIPS) {
      chips.setPressed(id, moving?.axis === axis);
    }
    chips.setNeeded(moving !== null);
  }

  /** Coalesce pointer moves into one update per frame. */
  private scheduleFrame(): void {
    if (this.frameRequested) {
      return;
    }
    this.frameRequested = true;
    const run = () => {
      this.frameRequested = false;
      const pointer = this.lastPointer;
      if (!pointer) {
        return;
      }
      if (this.phase.kind === 'pick') {
        this.updatePickHover(pointer.x, pointer.y);
      } else if (this.phase.kind === 'move') {
        this.updateMove(pointer.x, pointer.y);
      }
    };
    if (this.bindings.requestFrame) {
      this.bindings.requestFrame(run);
    } else {
      requestAnimationFrame(run);
    }
  }

  // ---------------------------------------------------------------------------
  // Scene helpers
  // ---------------------------------------------------------------------------

  private get ctx() {
    return this.bindings.viewer.sceneContext;
  }

  private controller(): AssemblyController | null {
    return this.bindings.viewer.getAssemblyController();
  }

  private raycasterAt(clientX: number, clientY: number): Raycaster {
    const rect = this.ctx.renderer.domElement.getBoundingClientRect();
    const ndc = new Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -(((clientY - rect.top) / rect.height) * 2 - 1),
    );
    return this.ctx.createPickingRaycaster(ndc.x, ndc.y);
  }

  /**
   * The nearest face of a shown part under the cursor — none of `ignored`'s,
   * and not on the half a section view cuts away — with its instance.
   */
  private faceHitAt(
    clientX: number,
    clientY: number,
    ignored: ReadonlySet<string> | null,
  ): { point: Vector3; instanceId: string } | null {
    const container = this.controller()?.getContainer();
    if (!container) {
      return null;
    }
    // traverseVisible: three's raycaster ignores `visible`, so a hidden part
    // would otherwise still be hit.
    const faces: Object3D[] = [];
    container.traverseVisible((obj) => {
      if ((obj as Mesh).isMesh && obj.userData.faceMapping) {
        const id = pickInstanceId(obj);
        if (id !== null && !ignored?.has(id)) {
          faces.push(obj);
        }
      }
    });
    if (faces.length === 0) {
      return null;
    }
    for (const hit of this.raycasterAt(clientX, clientY).intersectObjects(faces, false)) {
      const instanceId = pickInstanceId(hit.object);
      if (instanceId !== null && !hitIsClipped(hit)) {
        return { point: hit.point.clone(), instanceId };
      }
    }
    return null;
  }

  private setCursor(cursor: string | null): void {
    if (cursor === null && !this.cursorSet) {
      return;
    }
    this.ctx.renderer.domElement.style.cursor = cursor ?? '';
    this.cursorSet = cursor !== null;
  }

  private capture(pointerId: number): void {
    try {
      this.ctx.renderer.domElement.setPointerCapture(pointerId);
    } catch {
      // A synthetic or already-ended pointer can't be captured; the drag still works over the canvas.
    }
  }

  private releaseCapture(pointerId: number): void {
    try {
      this.ctx.renderer.domElement.releasePointerCapture(pointerId);
    } catch {
      // Never captured.
    }
  }
}
