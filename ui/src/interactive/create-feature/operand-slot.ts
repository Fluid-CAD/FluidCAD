import { fetchSketchNames, gotoSource, type SelectionBoundaryRef, type SourceSlotRef } from '../../api';
import { curveClosure, edgeChains, entityEdgeLine, type EdgeLine } from '../../helpers/edge-chains';
import { sameEntity } from '../../helpers/entities';
import { holdsSurface, modelShapeIdsOf } from '../../helpers/scene-utils';
import type { SceneObjectRender, SubSelection } from '../../types';
import type { SelectedEntity } from '../../viewer';
import { expandDoubleClick } from '../pick-expansion';
import { PickSlot, type PickSlotChip } from '../pick-slot';
import { consumedLabel, consumerName } from './consumed-option';
import { consumedReveal } from './consumed-reveal';
import { NO_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';
import {
  collectWireSources, keepChip, labelWithSketchNames, resolveWireByShapeId, resolveWireRow, sketchWireShapeIds,
  sourceChip, wireEdgeLines, type SketchProfileOption,
} from './sketch-profiles';

/** What an operand slot collects: curves, or surfaces. */
export type OperandKind = 'curve' | 'surface';

/**
 * One pick of an operand slot, as Apply sends it: a whole object, written
 * as its variable, or an edge or a face of a body, written as a selector —
 * or, in an edit of an ordered list, one element of the statement's own
 * argument kept as written, by its place there (`sourceIndex`), with what
 * the engine resolved it to (`ref`, null until it answers) for the preview.
 */
export type OperandSlotPick =
  /** `sketch`: the sketch the row is drawn in, when the pick is one entity of a sketch on its own. */
  | { kind: 'object'; row: SceneObjectRender; sketch?: SceneObjectRender }
  | { kind: 'entity'; entity: SelectedEntity }
  | { kind: 'kept'; sourceIndex: number; ref: SourceSlotRef | null };

/**
 * What an operand slot holds for Apply: the edited statement's own argument,
 * kept as written, or the picks in pick order — with the whole objects and
 * the entities (for selector synthesis) each listed on their own. An ordered
 * list answers `keep` while it holds every element of the statement's
 * argument, kept, in the statement's order.
 */
export type OperandSlotPicks =
  | { keep: true }
  | { picks: OperandSlotPick[]; objects: SceneObjectRender[]; entities: SelectedEntity[] };

/** Everything an operand slot holds, for the viewport highlight. */
export type OperandSlotHighlight = {
  /** Picked edges and faces. */
  entities: SelectedEntity[];
  /** The wires of the sketches and curve objects held whole. */
  wireIds: string[];
  /** Every body and curve of the surface holders held whole. */
  shapeIds: string[];
};

/** A whole object the slot can take, by call site. */
type OperandOption = {
  label: string;
  filePath: string;
  line: number;
  column: number;
  /** The feature that hid it in this world; the slot reveals it while it holds it. */
  consumer?: string;
  /** False while a sketch has nothing drawn. */
  hasGeometry: boolean;
  /** Its row in this render: the sketch, the curve object, the first row holding the surface. */
  row: SceneObjectRender;
  /** One entity of a sketch on its own: the sketch it is drawn in. A whole object has none. */
  sketch?: OperandOption;
};

/** A pick the user made, or what a kept element stands for in the scene. */
type ScenePick =
  | { kind: 'object'; option: OperandOption }
  | { kind: 'entity'; entity: SelectedEntity };

/** What a click on a sub-shape stands for: a whole object, by the statement that made it, or the edge or face itself. */
type Clicked =
  | { kind: 'object'; row: SceneObjectRender; loc: { filePath: string; line: number } }
  /** One entity of a sketch on its own, while the row picks entities. */
  | { kind: 'entity-object'; option: OperandOption }
  | { kind: 'entity'; entity: SelectedEntity };

/** One pick a selection made before the dialog opened was read as, and the entities of it that named the pick. */
type SelectionPick = { pick: ScenePick; from: SelectedEntity[] };

/**
 * What {@link OperandSlotControl.takeSelection} made of a selection:
 * whether the slot holds any of it, and the entities it left for another
 * slot of its dialog — one open chain, with `leaveOpenChain`.
 */
export type SelectionTaken = { held: boolean; left: SelectedEntity[] };

/** What the slot holds, in order: a pick, or — an ordered list's edit — element `sourceIndex` of the statement's own argument, kept as written. */
type OperandPick = ScenePick | { kind: 'kept'; sourceIndex: number };

/** One element of the edited statement's own argument: its text, and what the engine resolved it to. */
type OperandKeep = { text: string; ref: SourceSlotRef | null };

/**
 * A dialog row that collects curve picks or surface picks. What a click
 * means is the same in every tool that takes one, so it is decided here:
 *
 * - a **curve** row takes an edge of a curve object (a helix, a curve tool's
 *   result, a loaded curve) or a sketch's wire as the whole object, an edge
 *   of a solid or a surface as that edge, and the timeline row of a sketch
 *   or a curve object as that object;
 * - a **surface** row takes a face of a surface as the whole object holding
 *   it, a face of a solid as that face, and the timeline row of an object
 *   holding a surface as that object.
 *
 * Standalone construction geometry is usually meant whole; geometry on a
 * solid, piece by piece. Which rows are curve objects and which hold a
 * surface is asked of what the scene rows hold (`isCurveObject`,
 * `holdsSurface`), so a tool that leaves one is taken without being listed.
 * A list grows the edges and faces it takes as themselves as the built-in
 * pick dialogs' selections do: a double-click takes a surface rim edge's
 * loop or any other pick's bucket ({@link takeDoubleClick}), and a
 * right-click group's members join it ({@link takeMembers}), as plain
 * picks.
 *
 * Whole objects are addressed by call site and re-found after each render
 * ({@link setScene}); picked edges and faces die with the render that minted
 * their ids. An edit opens on the statement's own argument as "Current: …"
 * chips ({@link seedKeep}), kept as written until a pick replaces them — a
 * list slot whose elements all resolved starts from them, so a pick adds to
 * what the statement has. A single slot emptied goes back to the
 * statement's own; a list the user emptied, kept chips included (each has
 * its ✕), stays empty.
 *
 * An **ordered** list is one whose picks are each a piece of their own, in
 * an order that matters (a composite curve's pieces: the order it is walked
 * in). Its edit opens on one chip per element of the statement's argument,
 * in the order written, each showing the element as written and kept that
 * way by its place ({@link OperandSlotPick} `kept`) until its ✕ — or a
 * click on what it resolved to — takes it out: a kept element is never
 * turned into a pick, so what the user wrote is written back as it was, and
 * an element that resolved to several edges stays one chip. New picks join
 * after the chips the list holds, and picking the one thing an element that
 * was taken out stands for puts that element back, as written, at the end —
 * which is how the pieces are reordered, or a new one put between two of
 * them. Emptied, it stays empty.
 *
 * A curve row that takes **sketch entities** (`sketchEntities`: the profile
 * of a surface) can be told to take one entity of a sketch on its own
 * ({@link setEntityPicking}): a click on a sketch's wire, or on an entity's
 * timeline row, is then that line, arc or spline, by its own statement —
 * written through the sketch's return value (`s.geometries.l1`) — where it
 * otherwise stands for the whole sketch. An entity picked takes the place
 * of its sketch held whole, and a sketch picked whole the place of its
 * entities: the sketch is narrowed to the entities, or widened back.
 *
 * The panel owns arming and the service routes clicks in and repaints from
 * {@link highlight}; this control calls no viewer.
 */
export class OperandSlotControl {
  /** The slot was clicked — the panel arms it as the pick target. */
  onArm?: () => void;
  /** A gesture in the slot changed what it holds (a chip's ✕). */
  onChange?: () => void;

  /** What the row collects: curves, or surfaces. */
  readonly kind: OperandKind;
  private readonly slot: PickSlot;
  private readonly label: string;
  private readonly prompt: string;
  private readonly multiple: boolean;
  /** An ordered list: an edit keeps the statement's elements one by one, by their place. */
  private readonly ordered: boolean;
  /** The row takes one entity of a sketch on its own while {@link entityPicking} is on. */
  private readonly sketchEntities: boolean;
  /** A click on a sketch's wire is the entity clicked, not the sketch. */
  private entityPicking = false;
  private scene: SceneObjectRender[] = [];
  private options: OperandOption[] = [];
  /** The entities of the sketches on offer, each by its own statement; none unless the row takes them. */
  private entityOptions: OperandOption[] = [];
  /** A curve row's options as the wire-source collector gave them, for the name lookup. */
  private wireSources: SketchProfileOption[] = [];
  private picked: OperandPick[] = [];
  /** Edit mode: the statement's own argument; null in create mode. */
  private keeps: OperandKeep[] | null = null;
  /** Edit mode: the slot still holds the statement's own argument, untouched. */
  private keeping = false;
  /** One consumed-reveal owner per chip position. */
  private readonly revealOwners: object[] = [];

  constructor(
    private readonly host: HTMLElement,
    opts: {
      kind: OperandKind; label: string; prompt: string; multiple: boolean;
      /** A list whose picks are each a piece of their own, in an order that matters; a list either way. */
      ordered?: boolean;
      /** A curve row that can take one entity of a sketch on its own (see {@link setEntityPicking}). */
      sketchEntities?: boolean;
    },
  ) {
    this.kind = opts.kind;
    this.label = opts.label;
    this.prompt = opts.prompt;
    this.ordered = opts.ordered === true;
    this.multiple = opts.multiple || this.ordered;
    this.sketchEntities = opts.sketchEntities === true && opts.kind === 'curve';
    this.slot = new PickSlot(host, { label: opts.label, multiple: this.multiple });
    this.slot.onArm = () => this.onArm?.();
    this.slot.onRemove = (index) => {
      this.removeAt(index);
      this.onChange?.();
    };
    this.render();
  }

  /** The viewer channels the row needs while armed: edges and sketch wires for curves, faces for surfaces. */
  channels(): PickChannels {
    return this.kind === 'curve'
      ? { ...NO_CHANNELS, pickFilter: 'edge', sketchWires: true }
      : { ...NO_CHANNELS, pickFilter: 'face' };
  }

  /** Mark the slot as the live pick target (the primary border). */
  setArmed(armed: boolean): void {
    this.slot.setArmed(armed);
  }

  /** Fresh create-mode arming: no keep, no pick, the prompt. */
  reset(): void {
    this.keeps = null;
    this.keeping = false;
    this.picked = [];
    this.entityPicking = false;
    this.render();
  }

  /**
   * Whether a click on a sketch's wire, or on an entity's timeline row, is
   * taken as that one entity (on) or as its whole sketch (off). Only a row
   * built with `sketchEntities` can be switched on.
   */
  setEntityPicking(on: boolean): void {
    this.entityPicking = on && this.sketchEntities;
  }

  /** A click on a sketch's wire is the entity clicked, not the sketch. */
  get picksEntities(): boolean {
    return this.entityPicking;
  }

  /** Whether the scene offers an entity of a sketch the row could take on its own. */
  get offersEntities(): boolean {
    return this.entityOptions.length > 0;
  }

  /**
   * Edit mode: the statement's own argument as "Current: …" chips, one per
   * element text, with what the engine resolved each to (`refs`, in the same
   * order) — what the kept chips light up, and what a list slot's first pick
   * starts from. An ordered list holds each element as a kept chip of its
   * own from the start.
   */
  seedKeep(texts: string[], refs: (SourceSlotRef | null | undefined)[] = []): void {
    this.keeps = texts.map((text, index) => ({ text, ref: refs[index] ?? null }));
    this.entityPicking = false;
    this.keeping = !this.ordered;
    this.picked = this.ordered ? texts.map((_, sourceIndex): OperandPick => ({ kind: 'kept', sourceIndex })) : [];
    this.render();
  }

  /**
   * Edit mode: what the engine resolved the statement's own argument to,
   * once it answers or in a scene that re-minted the ids — what the kept
   * chips light up and a list's first pick starts from. The row keeps
   * whatever it holds; with no edit seeded there is nothing to resolve.
   */
  setKeepRefs(refs: (SourceSlotRef | null | undefined)[]): void {
    if (this.keeps === null) {
      return;
    }
    this.keeps = this.keeps.map((keep, index) => ({ text: keep.text, ref: refs[index] ?? null }));
    this.render();
  }

  /**
   * A new scene: the whole objects on offer rebuild, picked objects re-find
   * theirs by call site (and drop when it is gone), and — when
   * `dropEntities` — picked edges and faces drop, since the render minted
   * new ids. Answers whether a pick the user made was dropped.
   */
  setScene(sceneObjects: SceneObjectRender[], opts: { dropEntities: boolean } = { dropEntities: true }): boolean {
    this.scene = sceneObjects;
    this.options = this.collectOptions();
    this.entityOptions = this.collectEntityOptions();
    const before = this.picked.length;
    this.picked = this.picked.flatMap((pick): OperandPick[] => {
      if (pick.kind === 'kept') {
        // The statement's own element: it stays whatever the scene shows of it.
        return [pick];
      }
      if (pick.kind === 'entity') {
        return opts.dropEntities ? [] : [pick];
      }
      const match = this.optionLike(pick.option);
      return match ? [{ kind: 'object', option: match }] : [];
    });
    this.settle(this.picked.length < before);
    this.render();
    void this.relabel();
    return this.picked.length < before;
  }

  /**
   * A viewport click: taken as a whole object or as an entity, by the
   * row's kind; `ignored` when the row takes no such thing (a face in a
   * curve row). Picking what the slot already holds takes it back off.
   */
  takeClick(shapeId: string, sub: SubSelection): PickOutcome {
    const clicked = this.clicked(shapeId, sub);
    if (!clicked) {
      return 'ignored';
    }
    if (clicked.kind === 'entity') {
      return this.take(clicked);
    }
    if (clicked.kind === 'entity-object') {
      return this.take({ kind: 'object', option: clicked.option });
    }
    const pick = this.objectPick(clicked.row, clicked.loc);
    return 'message' in pick ? pick : this.take(pick);
  }

  /**
   * The selection made before the dialog opened, taken as one gesture in
   * place of whatever the slot holds: each entity as a click on it would be
   * taken — an edge of a curve object as the whole object, an edge of a body
   * as itself — or none at all. Nothing is taken from a selection that holds
   * anything the row does not take (a face in a curve row, a vertex) or an
   * object it cannot use, or more than a single slot holds; nor, with
   * `loneEntity` false, a lone edge or
   * face taken as itself, which the dialog may mean for another slot of its
   * own (a revolve's axis); nor, with `sketches` false, a sketch's wire.
   *
   * With `leaveOpenChain`, for a dialog whose path slot takes what is open
   * (a sweep's), the selection is sorted by whether it closes, as the scene
   * draws it ({@link sortByClosure}): a curve object whose curves are all
   * loops and edges of bodies that close a loop are taken; one open chain —
   * a helix, an open curve, edges of bodies in one open run, a lone edge
   * among them — is left, for the path slot to take. More than one open
   * chain takes nothing.
   *
   * No events fire. Answers whether the slot holds any of the selection and
   * what it left, or null when nothing was taken.
   */
  takeSelection(
    entities: readonly SelectedEntity[],
    opts: { loneEntity?: boolean; sketches?: boolean; leaveOpenChain?: boolean } = {},
  ): SelectionTaken | null {
    const read = this.readSelection(entities, opts.sketches !== false);
    const sorted = read && (opts.leaveOpenChain ? this.sortByClosure(read) : { closed: read, open: [] });
    if (!sorted) {
      return null;
    }
    const picks = sorted.closed.map(item => item.pick);
    const fits = this.multiple || picks.length <= 1;
    const lone = picks.length === 1 && picks[0].kind === 'entity';
    if ((picks.length === 0 && sorted.open.length === 0) || !fits || (lone && opts.loneEntity === false)) {
      return null;
    }
    if (picks.length > 0) {
      this.keeping = false;
      this.picked = picks;
      this.render();
    }
    return { held: picks.length > 0, left: sorted.open.flatMap(item => item.from) };
  }

  /**
   * Whether a double-click or a right-click group on this pick grows the
   * slot: a list that takes the edge or the face as itself — an edge of a
   * solid or a surface in a curve row, a face of a solid in a surface row.
   * A pick that stands for a whole object is whole already.
   */
  expands(shapeId: string, sub: SubSelection): boolean {
    if (!this.multiple || !sub) {
      return false;
    }
    if (this.kind === 'curve') {
      return sub.type === 'edge' && !resolveWireByShapeId(shapeId, this.scene)?.sourceLocation;
    }
    return sub.type === 'face' && !this.surfaceHolder(shapeId)?.sourceLocation;
  }

  /**
   * A double-click, routed by the host like {@link takeClick} (its two
   * clicks have already toggled the pick): an edge or a face the slot takes
   * as itself expands — a surface's rim edge to its rim loop, any other to
   * its classified bucket ({@link expandDoubleClick}) — and the members join
   * the picks, so the seed ends up picked either way. `before` is an edit
   * session's boundary. A render that lands meanwhile drops the answer: its
   * ids are stale.
   */
  async takeDoubleClick(shapeId: string, sub: SubSelection, before?: SelectionBoundaryRef): Promise<PickOutcome> {
    if (!sub || (sub.type !== 'edge' && sub.type !== 'face') || !this.expands(shapeId, sub)) {
      return 'ignored';
    }
    const scene = this.scene;
    const result = await expandDoubleClick({ shapeId, sub }, before);
    if (this.scene !== scene) {
      return 'ignored';
    }
    return 'error' in result ? { message: result.error } : this.takeMembers(result.members);
  }

  /**
   * A right-click group's members, or a double-click's expansion: each the
   * slot takes as itself joins the picks as an edge or a face, and the ones
   * it holds stay — a list only; an operand writes no chains.
   */
  takeMembers(members: SelectedEntity[]): PickOutcome {
    const taken = members.filter(member => member.sub.type !== 'vertex' && this.expands(member.shapeId, member.sub));
    if (taken.length === 0) {
      return 'ignored';
    }
    this.startPicking();
    const fresh = taken.filter(member => !this.picked.some(pick => this.holds(pick, { kind: 'entity', entity: member })));
    for (const entity of fresh) {
      const pick: ScenePick = { kind: 'entity', entity };
      this.picked = [...this.picked, this.asHeld(pick)];
    }
    this.settle();
    this.render();
    return fresh.length > 0 ? 'taken' : 'ignored';
  }

  /**
   * A timeline row: taken when it is of the row's kind — a sketch (or one of
   * its entities) or a curve object for curves, an object holding a surface
   * for surfaces — and `ignored` otherwise.
   */
  takeRow(row: SceneObjectRender): PickOutcome {
    const entity = this.entityPicking ? this.entityOptionOf(row) : undefined;
    if (entity) {
      return this.take({ kind: 'object', option: entity });
    }
    const source = this.kind === 'curve'
      ? resolveWireRow(row, this.scene)
      : holdsSurface(row) ? row : undefined;
    if (!source?.sourceLocation) {
      return 'ignored';
    }
    const pick = this.objectPick(source, source.sourceLocation);
    return 'message' in pick ? pick : this.take(pick);
  }

  /**
   * Hold the whole object made at `loc` in place of whatever the slot holds:
   * a choice made elsewhere that this slot shows too (the sketch a dialog
   * carries from one of its profile slots to the other). No events fire.
   * Answers false, and changes nothing, when the scene offers no such
   * object here.
   */
  hold(loc: { filePath: string; line: number }): boolean {
    const option = this.optionAt(loc);
    if (!option) {
      return false;
    }
    this.keeping = false;
    this.picked = [{ kind: 'object', option }];
    this.render();
    return true;
  }

  /** What Apply sends: the statement's own argument kept, or the picks. */
  picks(): OperandSlotPicks {
    if (this.keeping || this.untouched()) {
      return { keep: true };
    }
    return {
      picks: this.picked.map((pick): OperandSlotPick => {
        if (pick.kind === 'kept') {
          return { kind: 'kept', sourceIndex: pick.sourceIndex, ref: this.keepAt(pick).ref };
        }
        if (pick.kind === 'entity') {
          return { kind: 'entity', entity: pick.entity };
        }
        const sketch = pick.option.sketch?.row;
        return sketch ? { kind: 'object', row: pick.option.row, sketch } : { kind: 'object', row: pick.option.row };
      }),
      objects: this.picked.flatMap(pick => pick.kind === 'object' ? [pick.option.row] : []),
      entities: this.picked.flatMap(pick => pick.kind === 'entity' ? [pick.entity] : []),
    };
  }

  /**
   * Everything the row holds, for the viewport highlight. A whole object
   * lights every body and curve it holds; kept elements light what the
   * engine resolved them to.
   */
  highlight(): OperandSlotHighlight {
    const lit: OperandSlotHighlight = { entities: [], wireIds: [], shapeIds: [] };
    const held = this.keeping
      ? (this.keeps ?? []).flatMap(keep => this.resolved(keep) ?? [])
      : this.picked.flatMap(pick => pick.kind === 'kept' ? this.resolved(this.keepAt(pick)) ?? [] : [pick]);
    for (const pick of held) {
      if (pick.kind === 'entity') {
        lit.entities.push(pick.entity);
      } else if (pick.option.sketch) {
        lit.wireIds.push(...OperandSlotControl.drawnShapeIds(pick.option.row));
      } else if (this.kind === 'curve') {
        lit.wireIds.push(...sketchWireShapeIds(pick.option, this.scene));
      } else {
        lit.shapeIds.push(...this.rowsAt(pick.option).flatMap(row => modelShapeIdsOf(row, this.scene)));
      }
    }
    return lit;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /**
   * What a click on a sub-shape stands for in this row, by its kind: in a
   * curve row an edge of a curve object or a sketch's wire stands for the
   * whole object, and an edge that has no statement to name is the edge; in
   * a surface row a face of a surface stands for the whole object holding
   * it, and a face of a solid is the face. Null for what the row does not
   * take.
   */
  private clicked(shapeId: string, sub: SubSelection): Clicked | null {
    if (!sub) {
      return null;
    }
    if (this.kind === 'curve') {
      if (sub.type !== 'edge' && sub.type !== 'sketch') {
        return null;
      }
      const entity = this.entityPicking ? this.entityOptionOfShape(shapeId) : undefined;
      if (entity) {
        return { kind: 'entity-object', option: entity };
      }
      const owner = resolveWireByShapeId(shapeId, this.scene);
      if (owner?.sourceLocation) {
        return { kind: 'object', row: owner, loc: owner.sourceLocation };
      }
      return sub.type === 'edge' ? { kind: 'entity', entity: { shapeId, sub } } : null;
    }
    if (sub.type !== 'face') {
      return null;
    }
    const holder = this.surfaceHolder(shapeId);
    if (holder?.sourceLocation) {
      return { kind: 'object', row: holder, loc: holder.sourceLocation };
    }
    return { kind: 'entity', entity: { shapeId, sub } };
  }

  /**
   * A selection as clicks on it would be taken, each pick once with the
   * entities that named it; null when one of them is nothing the row takes,
   * or an object it cannot use — a sketch's wire too, unless `sketches`.
   */
  private readSelection(entities: readonly SelectedEntity[], sketches: boolean): SelectionPick[] | null {
    const read: SelectionPick[] = [];
    for (const entity of entities) {
      const clicked = entity.sub.type === 'vertex' ? null : this.clicked(entity.shapeId, entity.sub);
      if (!clicked || (clicked.kind === 'object' && !sketches && clicked.row.type === 'sketch')) {
        return null;
      }
      const pick: ScenePick | { message: string } = clicked.kind === 'object'
        ? this.objectPick(clicked.row, clicked.loc)
        : clicked.kind === 'entity-object' ? { kind: 'object', option: clicked.option } : clicked;
      if ('message' in pick) {
        return null;
      }
      const known = read.find(item => OperandSlotControl.same(item.pick, pick));
      if (known) {
        known.from.push(entity);
      } else {
        read.push({ pick, from: [entity] });
      }
    }
    return read;
  }

  /**
   * A selection's picks sorted by whether each closes, as the scene draws
   * it: a whole object by all its curves — closed when every run of them is
   * a loop, open when they are one open run ({@link curveClosure}) — and
   * edges taken as themselves run by run, chained among each other
   * ({@link edgeChains}). Null when that cannot be told or the open part is
   * no single chain: an object of several runs not all loops, a fork, a line
   * the scene does not carry, more than one open run in all.
   */
  private sortByClosure(read: readonly SelectionPick[]): { closed: SelectionPick[]; open: SelectionPick[] } | null {
    const closed = new Set<SelectionPick>();
    const open: SelectionPick[][] = [];
    const loose: SelectionPick[] = [];
    const lines: (EdgeLine | null)[] = [];
    for (const item of read) {
      if (item.pick.kind === 'entity') {
        loose.push(item);
        lines.push(entityEdgeLine(item.pick.entity, this.scene));
        continue;
      }
      const curves = wireEdgeLines(item.pick.option, this.scene);
      const closure = curves && curveClosure(curves);
      if (!closure) {
        return null;
      }
      if (closure === 'closed') {
        closed.add(item);
      } else {
        open.push([item]);
      }
    }
    if (!lines.every((line): line is EdgeLine => line !== null)) {
      return null;
    }
    for (const chain of edgeChains(lines)) {
      if (chain.shape === 'forked') {
        return null;
      }
      const members = chain.members.map(index => loose[index]);
      if (chain.shape === 'closed') {
        members.forEach(member => closed.add(member));
      } else {
        open.push(members);
      }
    }
    return open.length <= 1 ? { closed: read.filter(item => closed.has(item)), open: open[0] ?? [] } : null;
  }

  /** A whole object as a pick, by the statement that made it — refused when the slot cannot name it. */
  private objectPick(row: SceneObjectRender, loc: { filePath: string; line: number }): ScenePick | { message: string } {
    const option = this.optionAt(loc);
    if (!option) {
      return { message: `${this.label}: that ${row.type === 'sketch' ? 'sketch' : this.kind} cannot be used — only ones still in the scene can be.` };
    }
    if (!option.hasGeometry) {
      return { message: `Nothing is drawn in "${option.label}" yet.` };
    }
    return { kind: 'object', option };
  }

  /**
   * Take one pick. A list toggles it; a single slot swaps it in, and
   * picking the same thing again undoes the pick.
   */
  private take(pick: ScenePick): PickOutcome {
    this.startPicking();
    const existing = this.picked.findIndex(other => this.holds(other, pick));
    if (existing >= 0) {
      this.picked.splice(existing, 1);
    } else if (this.multiple) {
      this.picked = [...this.picked.filter(held => !OperandSlotControl.supersedes(pick, held)), this.asHeld(pick)];
    } else {
      this.picked = [pick];
    }
    this.settle();
    this.render();
    return 'taken';
  }

  /**
   * The first pick of an edit leaves the statement's own argument. A list
   * slot whose elements all resolved starts from them, so the pick adds to
   * (or takes off) what the statement has; otherwise the pick replaces it.
   */
  private startPicking(): void {
    if (!this.keeping) {
      return;
    }
    this.keeping = false;
    const resolved = (this.keeps ?? []).map(keep => this.resolved(keep));
    this.picked = this.multiple && resolved.every(picks => picks !== null)
      ? resolved.flatMap(picks => picks ?? [])
      : [];
  }

  /**
   * A single slot emptied in an edit goes back to the statement's own
   * argument. A list the user emptied stays empty: what they cleared is
   * not filled in again behind them. With `dropped` — a render took the
   * picks, not the user — a list goes back to the statement's own too; an
   * ordered one never does.
   */
  private settle(dropped = false): void {
    const restores = dropped ? !this.ordered : !this.multiple;
    if (this.keeps !== null && this.picked.length === 0 && restores) {
      this.keeping = true;
    }
  }

  /** An ordered list's edit holds every element of the statement's argument, kept, in the statement's order: nothing to rewrite. */
  private untouched(): boolean {
    return this.ordered && this.keeps !== null && this.picked.length === this.keeps.length
      && this.picked.every((pick, index) => pick.kind === 'kept' && pick.sourceIndex === index);
  }

  /** The element of the statement's argument a kept chip stands for. */
  private keepAt(pick: { sourceIndex: number }): OperandKeep {
    return (this.keeps ?? [])[pick.sourceIndex];
  }

  /**
   * A new pick as the slot holds it: itself — or, in an ordered list's edit,
   * the element of the statement's argument that was taken out and stands
   * for exactly this one thing, put back as written.
   */
  private asHeld(pick: ScenePick): OperandPick {
    if (!this.ordered || this.keeps === null) {
      return pick;
    }
    const sourceIndex = this.keeps.findIndex((keep, index) => {
      if (this.picked.some(held => held.kind === 'kept' && held.sourceIndex === index)) {
        return false;
      }
      const own = this.resolved(keep);
      return own?.length === 1 && OperandSlotControl.same(own[0], pick);
    });
    return sourceIndex >= 0 ? { kind: 'kept', sourceIndex } : pick;
  }

  /**
   * Whether what the slot holds at `held` is the thing just picked: the same
   * object or entity, or a kept element that resolved to it — a click on
   * what the statement has takes that element off.
   */
  private holds(held: OperandPick, pick: ScenePick): boolean {
    if (held.kind === 'kept') {
      return (this.resolved(this.keepAt(held)) ?? []).some(own => OperandSlotControl.same(own, pick));
    }
    return OperandSlotControl.same(held, pick);
  }

  private removeAt(index: number): void {
    if (this.keeping) {
      // A list that keeps several elements of the statement lets one go: the
      // others stay as written, each a kept chip of its own from here on.
      if (!this.multiple || this.keeps === null) {
        return;
      }
      this.keeping = false;
      this.picked = this.keeps!.map((_, sourceIndex): OperandPick => ({ kind: 'kept', sourceIndex }));
    }
    this.picked.splice(index, 1);
    this.settle();
    this.render();
  }

  /**
   * What a kept element stands for in this scene, as picks: the statement
   * it names, the edges or faces its selection resolved to. Null when
   * nothing here can stand in for it (an expression, a statement the scene
   * does not offer).
   */
  private resolved(keep: OperandKeep): ScenePick[] | null {
    const ref = keep.ref;
    if (ref?.kind === 'sketch') {
      // A statement the row offers whole, else one entity of a sketch by its own statement.
      const option = this.optionAt(ref) ?? this.entityOptionAt(ref);
      return option ? [{ kind: 'object', option }] : null;
    }
    if (ref?.kind === 'entities' && ref.entities.length > 0) {
      const wanted = this.kind === 'curve' ? 'edge' : 'face';
      const picks: ScenePick[] = [];
      for (const entity of ref.entities) {
        if (entity.sub.type !== wanted) {
          return null;
        }
        picks.push({ kind: 'entity', entity: { shapeId: entity.shapeId, sub: entity.sub } });
      }
      return picks;
    }
    return null;
  }

  /** The object holding the surface a face is on, when it is a surface's face. */
  private surfaceHolder(shapeId: string): SceneObjectRender | undefined {
    return this.scene.find(obj => obj.sourceLocation && holdsSurface(obj)
      && modelShapeIdsOf(obj, this.scene, ['surface']).includes(shapeId));
  }

  private optionAt(loc: { filePath: string; line: number }): OperandOption | undefined {
    return this.options.find(option => option.filePath === loc.filePath && option.line === loc.line);
  }

  /** The entity of a sketch drawn at `loc`, when the row takes entities and the scene offers it. */
  private entityOptionAt(loc: { filePath: string; line: number }): OperandOption | undefined {
    return this.entityOptions.find(option => option.filePath === loc.filePath && option.line === loc.line);
  }

  /** This scene's option for what `held` is: the same statement, whole or as an entity. */
  private optionLike(held: OperandOption): OperandOption | undefined {
    return held.sketch ? this.entityOptionAt(held) : this.optionAt(held);
  }

  /** The entity option a timeline row stands for: the row of one entity of a sketch on offer. */
  private entityOptionOf(row: SceneObjectRender): OperandOption | undefined {
    return this.entityOptions.find(option => option.row.id === row.id);
  }

  /** The entity option whose row draws the shape clicked. */
  private entityOptionOfShape(shapeId: string): OperandOption | undefined {
    return this.entityOptions.find(option => OperandSlotControl.drawnShapeIds(option.row).includes(shapeId));
  }

  /**
   * The entities of the sketches on offer that draw a curve of their own,
   * each by its own statement: what a click takes while the row picks
   * entities. Construction geometry draws no curve a profile could use.
   */
  private collectEntityOptions(): OperandOption[] {
    if (!this.sketchEntities) {
      return [];
    }
    const options: OperandOption[] = [];
    for (const sketch of this.options) {
      if (sketch.row.type !== 'sketch') {
        continue;
      }
      for (const row of this.scene) {
        const loc = row.sourceLocation;
        if (row.parentId !== sketch.row.id || !loc || OperandSlotControl.drawnShapeIds(row).length === 0) {
          continue;
        }
        options.push({
          label: OperandSlotControl.entityLabel(row, sketch),
          filePath: loc.filePath,
          line: loc.line,
          column: loc.column,
          hasGeometry: true,
          row,
          sketch,
        });
      }
    }
    return options;
  }

  /** How a chip names one entity of a sketch: what it is, and the sketch it is drawn in. */
  private static entityLabel(row: SceneObjectRender, sketch: OperandOption): string {
    const kind = row.name || `${row.type.charAt(0).toUpperCase()}${row.type.slice(1)}`;
    return `${kind} · ${sketch.label}`;
  }

  /** Every row at a statement: a copy's clones carry its call site. */
  private rowsAt(loc: { filePath: string; line: number }): SceneObjectRender[] {
    return this.scene.filter(obj => obj.sourceLocation?.filePath === loc.filePath && obj.sourceLocation.line === loc.line);
  }

  /** The whole objects the slot can take in this scene, one per statement. */
  private collectOptions(): OperandOption[] {
    if (this.kind === 'curve') {
      this.wireSources = collectWireSources(this.scene);
      return this.wireOptions(this.wireSources);
    }
    const options = new Map<string, OperandOption>();
    for (const obj of this.scene) {
      const loc = obj.sourceLocation;
      if (!loc || !holdsSurface(obj)) {
        continue;
      }
      const key = `${loc.filePath}:${loc.line}`;
      if (options.has(key)) {
        continue;
      }
      const consumer = consumerName(obj, this.scene);
      options.set(key, {
        label: consumedLabel(obj.name || 'Surface', consumer),
        filePath: loc.filePath,
        line: loc.line,
        column: loc.column,
        consumer,
        hasGeometry: true,
        row: obj,
      });
    }
    return [...options.values()];
  }

  /** The wire sources as the slot's options, each with its row: the sketch, or the curve object. */
  private wireOptions(sources: SketchProfileOption[]): OperandOption[] {
    return sources.flatMap((source): OperandOption[] => {
      const rows = this.rowsAt(source);
      const row = rows.find(obj => obj.type === 'sketch') ?? rows.find(obj => resolveWireRow(obj, this.scene) === obj);
      return row ? [{
        label: source.label,
        filePath: source.filePath,
        line: source.line,
        column: source.column,
        consumer: source.consumer,
        hasGeometry: source.hasGeometry,
        row,
      }] : [];
    });
  }

  /**
   * Name the row's options after the variables their statements are bound
   * to; an unbound statement keeps its timeline name. The lookup is async:
   * its answer is dropped when the scene moved on meanwhile.
   */
  private async relabel(): Promise<void> {
    if (this.kind === 'surface') {
      await this.relabelSurfaces();
      return;
    }
    if (this.wireSources.length === 0) {
      return;
    }
    const sources = this.wireSources;
    const labeled = await labelWithSketchNames(sources);
    if (this.wireSources !== sources) {
      return;
    }
    this.options = this.wireOptions(labeled);
    this.entityOptions = this.collectEntityOptions();
    this.picked = this.picked.map((pick): OperandPick => {
      const match = pick.kind === 'object' ? this.optionLike(pick.option) : undefined;
      return match ? { kind: 'object', option: match } : pick;
    });
    this.render();
  }

  /**
   * A surface row's options under their variables' names: the statements
   * that hold a surface are of any callee (a load, a copy, a surface tool),
   * so each is asked for as `'any'`.
   */
  private async relabelSurfaces(): Promise<void> {
    const options = this.options;
    if (options.length === 0) {
      return;
    }
    const names = await fetchSketchNames(options.map(option => option.line), 'any');
    if (this.options !== options) {
      return;
    }
    this.options = options.map((option, index) => {
      const name = names[index];
      return name ? { ...option, label: consumedLabel(name, option.consumer) } : option;
    });
    this.picked = this.picked.map((pick): OperandPick => {
      const match = pick.kind === 'object' ? this.optionAt(pick.option) : undefined;
      return match ? { kind: 'object', option: match } : pick;
    });
    this.render();
  }

  private chipFor(pick: OperandPick): PickSlotChip {
    const badge = this.multiple ? undefined : '●';
    if (pick.kind === 'kept') {
      // The element as written; one that names a statement jumps to it.
      const { text, ref } = this.keepAt(pick);
      return ref?.kind === 'sketch'
        ? { label: text, removable: true, line: ref.line, onGoto: () => gotoSource({ filePath: ref.filePath, line: ref.line, column: ref.column }) }
        : { label: text, removable: true };
    }
    if (pick.kind === 'object') {
      return sourceChip(pick.option, { badge, removable: true });
    }
    return { label: pick.entity.sub.type === 'edge' ? 'Picked edge' : 'Picked face', badge, removable: true };
  }

  private render(): void {
    const chips = this.keeping
      ? (this.keeps ?? []).map((keep): PickSlotChip => this.multiple
        ? { label: `Current: ${keep.text}`, title: keep.text, removable: true }
        : keepChip(keep.text))
      : this.picked.map(pick => this.chipFor(pick));
    this.slot.setChips(chips);
    // A list keeps its prompt under the chips: it always takes one more.
    this.slot.setPrompt(this.multiple || chips.length === 0 ? this.prompt : null);
    this.renderReveal();
  }

  /** A consumed object held here is drawn for as long as the slot shows it. */
  private renderReveal(): void {
    const held = this.keeping ? [] : this.picked;
    const count = Math.max(held.length, this.revealOwners.length);
    for (let i = 0; i < count; i++) {
      const owner = this.revealOwners[i] ?? (this.revealOwners[i] = {});
      const option = this.consumedOption(held[i]);
      consumedReveal.set(owner, this.host, option
        ? { filePath: option.filePath, line: option.line, column: option.column }
        : null);
    }
  }

  /** The whole object a chip holds — a pick, or what a kept element names — when a feature hid it in this world. */
  private consumedOption(pick: OperandPick | undefined): OperandOption | null {
    const ref = pick?.kind === 'kept' ? this.keepAt(pick).ref : null;
    const option = pick?.kind === 'object' ? pick.option : ref?.kind === 'sketch' ? this.optionAt(ref) : undefined;
    return option?.consumer ? option : null;
  }

  private static same(a: ScenePick, b: ScenePick): boolean {
    if (a.kind === 'entity' && b.kind === 'entity') {
      return sameEntity(a.entity, b.entity);
    }
    return a.kind === 'object' && b.kind === 'object' && OperandSlotControl.sameOption(a.option, b.option);
  }

  /** The same statement, taken the same way: whole, or as one entity of its sketch. */
  private static sameOption(a: OperandOption, b: OperandOption): boolean {
    return a.filePath === b.filePath && a.line === b.line && (a.sketch === undefined) === (b.sketch === undefined);
  }

  /**
   * Whether a new pick takes the place of something held: an entity of a
   * sketch that of its sketch held whole, and a sketch that of its
   * entities held one by one.
   */
  private static supersedes(pick: ScenePick, held: OperandPick): boolean {
    if (pick.kind !== 'object' || held.kind !== 'object') {
      return false;
    }
    const sketchOf = (option: OperandOption) => option.sketch ?? null;
    const [mine, theirs] = [sketchOf(pick.option), sketchOf(held.option)];
    if (mine && !theirs) {
      return OperandSlotControl.sameOption(mine, held.option);
    }
    return !mine && theirs !== null && OperandSlotControl.sameOption(pick.option, theirs);
  }

  /** The ids of the shapes a row draws, hidden ones included, construction and meta shapes left out. */
  private static drawnShapeIds(row: SceneObjectRender): string[] {
    return [...(row.sceneShapes ?? []), ...(row.hiddenShapes ?? [])]
      .flatMap(shape => !shape.isMetaShape && !shape.isGuide && shape.shapeId ? [shape.shapeId] : []);
  }
}
