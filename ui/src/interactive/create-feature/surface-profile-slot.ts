import type { SelectionBoundaryRef, SourceSlotRef } from '../../api';
import type { SceneObjectRender, SourceLocation, SubSelection } from '../../types';
import type { SelectedEntity } from '../../viewer';
import { OperandSlotControl, type OperandSlotHighlight } from './operand-slot';
import type { ResultKind } from './panel-controls';
import type { PickChannels, PickOutcome } from './schema/schema-pickers';
import type { SketchSlotControl } from './sketch-slot';

/** What the profile slot of a surface asks for while it holds nothing. */
export const SURFACE_PROFILE_PROMPT = 'Pick a sketch, a curve, or edges of a body';

/** How the slot names a statement's profile that is written nowhere: the last sketch, taken implicitly. */
export const IMPLICIT_PROFILE = 'the last sketch';

/** What an edit dialog says when the code changed under it and the edges its slot had re-picked dropped with their ids. */
export const PICKED_EDGES_RESET = 'The code changed — the re-picked edges were reset.';

/**
 * What the profile slot of a surface holds: the edited statement's own
 * profile, kept as written — with what the engine resolved it to, once it
 * answers (`source`: the one argument's; null of a statement with several,
 * whose every argument {@link SurfaceProfileSlot.keptSources} answers) —
 * nothing, one sketch or curve object whole, edges of bodies, or several
 * of these together (`several`): more than one whole object, or whole
 * objects beside edges, in pick order.
 */
export type SurfaceProfileHeld =
  | { kind: 'keep'; source: SourceSlotRef | null }
  | { kind: 'empty' }
  /** `sketch`: the sketch `row` is drawn in, when it is one entity of a sketch picked on its own. */
  | { kind: 'object'; row: SceneObjectRender; sketch?: SceneObjectRender }
  | { kind: 'edges'; entities: SelectedEntity[] }
  | { kind: 'several'; picks: SurfaceProfilePick[]; objects: SceneObjectRender[]; entities: SelectedEntity[] };

/** One pick of a profile that holds several: a whole object, one entity of a sketch (`sketch` is the sketch it is drawn in), or an edge of a body. */
export type SurfaceProfilePick =
  | { kind: 'object'; row: SceneObjectRender; sketch?: SceneObjectRender }
  | { kind: 'entity'; entity: SelectedEntity }
  /** Edit mode: argument `sourceIndex` of the statement kept as written, others of it having been taken off; `ref` is what the engine resolved it to. */
  | { kind: 'kept'; sourceIndex: number; ref: SourceSlotRef | null };

/** What the link under the profile row reads while a click takes a whole sketch, and while it takes one of its edges. */
export const PICK_SKETCH_EDGES = 'Pick sketch edges';
export const PICK_SKETCH_EDGES_DONE = 'Done';
/** What the row says beside the link while a click takes one edge of a sketch. */
export const PICK_SKETCH_EDGES_HINT = 'Click edges of a sketch';

/**
 * The profile slot of a profile dialog (extrude, revolve, sweep) while it
 * makes a surface. A solid fills what its profile encloses, so its dialog
 * picks a sketch (the dialog's own {@link SketchSlotControl}, with its
 * regions and, for an extrude, a face). A surface sweeps the profile's
 * curves without filling them, so anything that holds curves will do: this
 * slot is a curve row ({@link OperandSlotControl}) that takes a sketch or a
 * curve object whole — by a click on its wire or on its timeline row — or
 * edges of a solid or a surface, which a double-click and the right-click
 * menu's groups grow as in every curve row. The statement takes as many
 * profiles as the slot holds, one argument each, and reads their curves as
 * one profile: a sketch, a curve drawn between two of its ends and edges
 * of a body stand in the slot together.
 *
 * A sketch need not be taken whole. The **Pick sketch edges** link under
 * the row — the surface's counterpart of a solid's Pick regions — makes a
 * click on a sketch's wire that one line, arc or spline, a chip of its own
 * that the statement names through the sketch (`s.geometries.l1`); an edge
 * picked of a sketch the slot holds whole takes the whole sketch's place.
 * **Done** makes a click the whole sketch again.
 *
 * It stands beside the sketch slot, and one of the two shows, by the result
 * kind ({@link showKind}). A sketch is a profile for both kinds, so the one
 * on show goes with the user from one kind to the other; what only one kind
 * takes — a face for a solid, a curve object or edges for a surface — stays
 * in its own slot, parked while the other shows, and comes back with its
 * kind. The slot on show is the profile that is sent.
 *
 * The panel owns arming, and the dialog's service routes the gestures in
 * ({@link SurfaceProfilePicker}); this control calls no viewer.
 */
export class SurfaceProfileSlot {
  /** The slot was clicked — the panel arms it as the pick target. */
  onArm?: () => void;
  /** A gesture in the slot changed what it holds (a chip's ✕). */
  onChange?: () => void;

  private readonly curves: OperandSlotControl;
  /** The row under the slot: the link that switches a click between a whole sketch and one of its edges. */
  private readonly edgeRow: HTMLElement;
  private readonly edgeHint: HTMLSpanElement;
  private readonly edgeLink: HTMLButtonElement;
  /** The kind whose slot is on show. */
  private shown: ResultKind = 'solid';
  /** Edit mode: what the engine resolved each of the statement's own profiles to; empty until it answers. */
  private keepSources: (SourceSlotRef | null)[] = [];
  /**
   * Edit mode: the scene before the statement has not come yet. Edges
   * picked until it does were picked on another scene, by ids it re-mints.
   */
  private awaitingScene = false;

  /**
   * `host` is the element the slot renders in, beside the sketch slot's;
   * `sketches` is the dialog's sketch slot, the profile of a solid.
   */
  constructor(
    private readonly host: HTMLElement,
    private readonly sketches: SketchSlotControl,
    opts: { label?: string } = {},
  ) {
    // The pick slot styles the element it mounts on; the visibility toggle needs a wrapper of its own.
    const mount = document.createElement('div');
    host.appendChild(mount);
    this.curves = new OperandSlotControl(mount, {
      kind: 'curve',
      label: opts.label ?? 'Profile',
      prompt: SURFACE_PROFILE_PROMPT,
      multiple: true,
      sketchEntities: true,
    });
    this.curves.onArm = () => this.onArm?.();
    this.curves.onChange = () => this.onChange?.();

    // Under the chips, as the region row stands under a solid's sketch.
    this.edgeRow = document.createElement('div');
    this.edgeRow.dataset.role = 'sketch-edges-row';
    this.edgeRow.className = 'flex items-center justify-end gap-2 text-[11px] leading-none mt-1 hidden';
    this.edgeHint = document.createElement('span');
    this.edgeHint.className = 'text-base-content/50';
    this.edgeHint.textContent = PICK_SKETCH_EDGES_HINT;
    this.edgeLink = document.createElement('button');
    this.edgeLink.type = 'button';
    this.edgeLink.dataset.role = 'sketch-edges-link';
    this.edgeLink.className = 'text-primary hover:underline';
    this.edgeLink.addEventListener('click', () => {
      this.setEdgePicking(!this.edgePicking);
      // The link is the slot's: the picks it asks for land here.
      this.onArm?.();
    });
    this.edgeRow.append(this.edgeHint, this.edgeLink);
    host.appendChild(this.edgeRow);
    this.paint();
  }

  /** Whether a click on a sketch's wire takes that one edge of the sketch, not the sketch whole. */
  get edgePicking(): boolean {
    return this.curves.picksEntities;
  }

  /** Switch a click on a sketch's wire between one edge of the sketch (on) and the sketch whole (off). */
  setEdgePicking(on: boolean): void {
    this.curves.setEntityPicking(on);
    this.paint();
  }

  /** The viewer channels the slot needs while it holds the viewport: edges, and sketch wires. */
  channels(): PickChannels {
    return this.curves.channels();
  }

  /** Mark the slot as the live pick target (the primary border). */
  setArmed(armed: boolean): void {
    this.curves.setArmed(armed);
  }

  /** Create mode: nothing held, and the slot of `kind` on show. */
  reset(kind: ResultKind): void {
    this.keepSources = [];
    this.awaitingScene = false;
    // Resets the edge picking with the picks.
    this.curves.reset();
    this.shown = kind;
    this.paint();
  }

  /**
   * Create mode, over the selection the user made before opening the tool
   * (the scene must be set first, {@link setScene}): when it is the profile
   * of a surface — curve objects, each by any of its edges, and edges of
   * bodies, alone or together — this slot holds it and shows; otherwise
   * nothing is held and the sketch slot shows, as {@link reset} for a solid
   * leaves them. A sketch is left to the sketch slot, and so is anything
   * beside the curves (a face, a vertex). With `loneEdge` false a single
   * edge of a body is not taken either: the dialog may mean it for a slot
   * of its own (a revolve's axis). With `leaveOpenChain` only what closes is
   * taken, and the one open chain the selection may hold is left for the
   * dialog's path slot ({@link OperandSlotControl.takeSelection}); the slot
   * shows if it took anything. Answers the kind on show and what was left.
   */
  open(
    selection: readonly SelectedEntity[],
    opts: { loneEdge?: boolean; leaveOpenChain?: boolean } = {},
  ): { kind: ResultKind; left: SelectedEntity[] } {
    this.reset('solid');
    const taken = this.curves.takeSelection(selection, {
      loneEntity: opts.loneEdge, sketches: false, leaveOpenChain: opts.leaveOpenChain,
    });
    if (taken?.held) {
      this.shown = 'surface';
      this.paint();
    }
    return { kind: this.shown, left: taken?.left ?? [] };
  }

  /**
   * Edit mode: the statement's own profile as its "Current: …" chips — one
   * per argument as written, or the last sketch when it names none — kept
   * until a pick replaces them, and the slot of `kind` on show. The sketch
   * slot is seeded with the same argument by its dialog.
   */
  seedKeep(profile: readonly string[] | string | null, kind: ResultKind): void {
    const texts = typeof profile === 'string' ? [profile] : profile ?? [];
    this.keepSources = [];
    this.awaitingScene = true;
    this.curves.seedKeep(texts.length > 0 ? [...texts] : [IMPLICIT_PROFILE]);
    this.shown = kind;
    this.paint();
  }

  /**
   * Edit mode: what the engine resolved each of the statement's own
   * profiles to, in the order written — a sketch or a curve by its
   * statement, a selection as its edges. The kept chips light them and the
   * first pick starts from them, adding to what the statement has when
   * every one resolved.
   */
  setKeepSources(sources: readonly (SourceSlotRef | null)[]): void {
    this.keepSources = [...sources];
    this.curves.setKeepRefs(this.keepSources);
  }

  /** {@link setKeepSources} for a statement with one profile, or none resolved yet (null). */
  setKeepSource(source: SourceSlotRef | null): void {
    this.setKeepSources(source ? [source] : []);
  }

  /**
   * Show the slot of `kind`. On a change of kind the sketch on show goes
   * along: into this slot unless it holds a curve object or edges, into the
   * sketch slot unless that one holds a face.
   */
  showKind(kind: ResultKind): void {
    if (kind !== this.shown) {
      this.shown = kind;
      this.carrySketch();
    }
    this.paint();
  }

  /**
   * A new scene: the objects on offer rebuild, a held object re-finds its
   * statement, and — with `dropEntities` — picked edges drop, since the
   * render minted new ids. The first scene of an edit (the scene before the
   * statement) drops them too: they were picked on the scene the dialog
   * opened over. Answers whether a pick the user made was dropped.
   */
  setScene(sceneObjects: SceneObjectRender[], opts: { dropEntities: boolean }): boolean {
    const dropEntities = opts.dropEntities || this.awaitingScene;
    this.awaitingScene = false;
    const dropped = this.curves.setScene(sceneObjects, { dropEntities });
    this.paint();
    return dropped;
  }

  /** A viewport click: a sketch's wire or a curve object's edge as the whole object, an edge of a body as itself. */
  takeClick(shapeId: string, sub: SubSelection): PickOutcome {
    return this.curves.takeClick(shapeId, sub);
  }

  /** A timeline row: a sketch's (or one of its entities') or a curve object's, whole. */
  takeRow(row: SceneObjectRender): PickOutcome {
    return this.curves.takeRow(row);
  }

  /** Whether a double-click or a right-click group on this pick grows the slot: an edge of a body does. */
  expands(shapeId: string, sub: SubSelection): boolean {
    return this.curves.expands(shapeId, sub);
  }

  /** A double-click on an edge of a body: its rim loop or its bucket joins the edges. */
  takeDoubleClick(shapeId: string, sub: SubSelection, before?: SelectionBoundaryRef): Promise<PickOutcome> {
    return this.curves.takeDoubleClick(shapeId, sub, before);
  }

  /** A right-click group's members: the edges of a body among them join the slot. */
  takeMembers(members: SelectedEntity[]): PickOutcome {
    return this.curves.takeMembers(members);
  }

  /** What the slot holds. */
  held(): SurfaceProfileHeld {
    const picks = this.curves.picks();
    if ('keep' in picks) {
      return { kind: 'keep', source: this.keepSources.length === 1 ? this.keepSources[0] : null };
    }
    const { objects, entities } = picks;
    const several: SurfaceProfilePick[] = picks.picks;
    if (objects.length === 0 && !several.some(pick => pick.kind === 'kept')) {
      return entities.length > 0 ? { kind: 'edges', entities } : { kind: 'empty' };
    }
    if (several.length === 1 && several[0].kind === 'object') {
      const [{ row, sketch }] = several;
      return sketch ? { kind: 'object', row, sketch } : { kind: 'object', row };
    }
    return { kind: 'several', picks: several, objects, entities };
  }

  /** Edit mode: what the engine resolved each of the statement's own profiles to, in the order written; none until it answers. */
  keptSources(): readonly (SourceSlotRef | null)[] {
    return this.keepSources;
  }

  /** What the slot holds, for the viewport highlight: nothing while the sketch slot shows. */
  highlight(): OperandSlotHighlight {
    return this.shown === 'surface' ? this.curves.highlight() : { entities: [], wireIds: [], shapeIds: [] };
  }

  /**
   * The statements the slot holds, in pick order: each whole object's, and
   * the sketch of an edge of a sketch picked on its own — what another slot
   * of the dialog may not name as well (a sweep's path). Arguments kept as
   * written are not among them.
   */
  statements(): SourceLocation[] {
    return this.heldObjects().flatMap(row => row.sourceLocation ? [row.sourceLocation] : []);
  }

  /** The sketch on show moves to the slot that just took its place, unless that one holds what only its kind takes. */
  private carrySketch(): void {
    if (this.shown === 'surface') {
      const sketch = this.sketches.selectedOption();
      if (sketch && !this.holdsCurves()) {
        this.curves.hold(sketch);
      }
      return;
    }
    // A solid takes one sketch: the first the slot holds that the sketch slot
    // offers — whole, or through one of its edges. A curve object is no
    // profile of a solid, and the sketch slot keeps what it holds.
    const loc = this.statements().find(at => this.offersSketch(at));
    if (loc && this.sketches.profileSelection()?.kind !== 'face') {
      this.sketches.selectByLocation(loc.filePath, loc.line);
    }
  }

  /** The slot holds what only a surface takes: edges of a body, a whole object the sketch slot does not offer, or more than one profile. */
  private holdsCurves(): boolean {
    const held = this.held();
    if (held.kind === 'edges' || held.kind === 'several') {
      return true;
    }
    if (held.kind === 'object' && held.sketch) {
      // One edge of a sketch is a surface's alone.
      return true;
    }
    const loc = held.kind === 'object' ? held.row.sourceLocation : undefined;
    return loc !== undefined && !this.offersSketch(loc);
  }

  /** The whole objects the slot holds, in pick order; an edge of a sketch picked on its own counts as its sketch. */
  private heldObjects(): SceneObjectRender[] {
    const held = this.held();
    if (held.kind === 'object') {
      return [held.sketch ?? held.row];
    }
    return held.kind === 'several'
      ? held.picks.flatMap(pick => pick.kind === 'object' ? [pick.sketch ?? pick.row] : [])
      : [];
  }

  /** Whether the dialog's sketch slot offers the statement at `loc`. */
  private offersSketch(loc: { filePath: string; line: number }): boolean {
    return this.sketches.options.some(option => option.filePath === loc.filePath && option.line === loc.line);
  }

  /** One slot on show: the sketch slot for a solid, this one for a surface. */
  private paint(): void {
    const surface = this.shown === 'surface';
    if (!surface && this.edgePicking) {
      // A solid picks regions of its sketch, not edges.
      this.curves.setEntityPicking(false);
    }
    this.host.classList.toggle('hidden', !surface);
    this.sketches.setVisible(!surface);
    const picking = this.edgePicking;
    // The link shows while the scene has a sketch with edges to pick, and while picking is on, to end it.
    this.edgeRow.classList.toggle('hidden', !picking && !this.curves.offersEntities);
    this.edgeHint.classList.toggle('hidden', !picking);
    this.edgeLink.textContent = picking ? PICK_SKETCH_EDGES_DONE : PICK_SKETCH_EDGES;
    this.edgeLink.title = picking
      ? 'Stop picking edges: a click takes the whole sketch again'
      : 'Take single lines, arcs and splines of a sketch instead of the whole sketch';
  }
}
