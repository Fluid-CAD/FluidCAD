import { gotoSource, type EdgesRef, type SelectionBoundaryRef, type SourceSlotRef } from '../../api';
import { curveClosure, edgeChains, entityEdgeLine, type EdgeLine } from '../../helpers/edge-chains';
import type { SceneObjectRender, SubSelection } from '../../types';
import type { SelectedEntity } from '../../viewer';
import { expandDoubleClick } from '../pick-expansion';
import { PickSlot, type PickSlotChip } from '../pick-slot';
import { consumedReveal } from './consumed-reveal';
import {
  curveEdgesRef, OperandOptions, pickSource, type OperandHighlight, type OperandKind, type OperandOption, type ScenePick,
} from './operand-options';
import { NO_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';
import { keepChip, sourceChip } from './sketch-profiles';

export type { OperandKind } from './operand-options';

/**
 * One pick of an operand slot, as Apply sends it: a whole object, written
 * as its variable, or an edge or a face of a body, written as a selector —
 * a vertex, where the row takes them, as the point it names; one curve of
 * a curve object that holds several, its edges as one pick ({@link EdgesRef},
 * written through the object: `ic.edges(1, 2)`) —
 * or, in an edit of an ordered list, one element of the statement's own
 * argument kept as written, by its place there (`sourceIndex`), with what
 * the engine resolved it to (`ref`, null until it answers) for the preview.
 */
export type OperandSlotPick =
  /** `sketch`: the sketch the row is drawn in, when the pick is one entity of a sketch on its own. */
  | { kind: 'object'; row: SceneObjectRender; sketch?: SceneObjectRender }
  | { kind: 'entity'; entity: SelectedEntity }
  | EdgesRef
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
export type OperandSlotHighlight = OperandHighlight;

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
 * The chip of a statement that names none of a `lastSelection` row's
 * operands: its feature takes the `select(…)` written before it.
 */
/** What a timeline row a row takes nothing from is told, after the row's name. */
const ROW_REFUSAL = {
  curve: 'holds no curve — pick a sketch\'s or a curve\'s row, or edges in the viewport.',
  surface: 'holds no surface — pick a surface\'s row, or faces in the viewport.',
  faces: 'is not a face — pick faces in the viewport.',
} as const;

/** How a chip names an edge, a face or a vertex picked as itself. */
export const ENTITY_CHIP = { edge: 'Picked edge', face: 'Picked face', vertex: 'Picked vertex' } as const;

/**
 * A pick's chip, removable: a statement by its label — one curve of a curve
 * object as `Curve 2 · ic` — with its line, which jumps to it; an edge, a
 * face or a vertex as what it is.
 */
export function pickChip(pick: ScenePick, opts: { badge?: string } = {}): PickSlotChip {
  return pick.kind === 'entity'
    ? { label: ENTITY_CHIP[pick.entity.sub.type], badge: opts.badge, removable: true }
    : sourceChip(pickSource(pick), { badge: opts.badge, removable: true });
}

const LAST_SELECTION_CHIP: PickSlotChip = {
  label: 'Current: last selection',
  title: 'Not written in the statement: it takes the selection made before it',
  removable: true,
};

/**
 * A dialog row that collects curve picks or surface picks. What a click
 * means is the same in every tool that takes one, so it is decided here:
 *
 * - a **curve** row takes an edge of a curve object (a helix, a curve tool's
 *   result, a loaded curve) as the whole object while it holds one curve,
 *   and as the curve the edge lies on where it holds several — one chip,
 *   `Curve 2 · ic`, whose double-click takes the whole object; a sketch's
 *   wire as the whole sketch, an edge of a solid or a surface as that edge,
 *   and the timeline row of a sketch or a curve object as that object;
 * - a **surface** row takes a face as that face, of a solid or of a
 *   surface — the statement itself where the face is the whole of it — and
 *   the timeline row of an object holding a surface as that object.
 *
 * Two rows take something else beside: a curve row of **guides**
 * (`vertices`) takes a vertex as the point it lies at, and a row of **faces
 * only** (`facesOnly`: the faces a fill is continuous with) takes every
 * face as that face, a surface's too, and no timeline row.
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
 * its ✕), stays empty. A row whose statement may name none of its operands
 * (`lastSelection`: the feature then takes the `select(…)` before it) opens
 * an edit of one on a "Current: last selection" chip, kept the same way —
 * lit as the selection, and the start a pick adds to.
 *
 * An **ordered** list is one whose picks are each a piece of their own, kept
 * one by one — in an order that matters (a composite curve's pieces: the
 * order it is walked in), or not (a thicken's surfaces). Its edit opens on one chip per element of the statement's argument,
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
 * A row of **sketch edges** (`sketchEdges`: a fill's boundary and guides)
 * always picks that way: a click on a sketch's wire is the one entity drawn
 * there, never the sketch, and a double-click on it takes the chain or the
 * closed loop it is drawn in ({@link takeDoubleClick}). The sketch's own
 * timeline row is still the whole sketch: a pick that says so.
 *
 * A part and its whole take each other's place: a curve picked takes that
 * of its object held whole, the object picked whole that of its curves
 * held one by one — as an entity of a sketch and its sketch do.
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
  private readonly prompt: string;
  private readonly multiple: boolean;
  /** An ordered list: an edit keeps the statement's elements one by one, by their place. */
  private readonly ordered: boolean;
  /** A statement may name none of the row's operands: its feature takes the selection before it. */
  private readonly lastSelection: boolean;
  /** The row takes one entity of a sketch on its own while {@link entityPicking} is on. */
  private readonly sketchEntities: boolean;
  /** The row picks entities of sketches always, whatever {@link setEntityPicking} is told. */
  private readonly alwaysEntities: boolean;
  /** Edit mode: a kept element that resolves to one pick reads as that pick's chip. */
  private readonly keptAsPicks: boolean;
  /** A click on a sketch's wire is the entity clicked, not the sketch — while the row does not always pick so. */
  private entityToggle = false;
  /** The whole objects the scene offers, and what a click stands for among them. */
  private readonly catalogue: OperandOptions;
  private picked: OperandPick[] = [];
  /** Edit mode: the statement's own argument; null in create mode. */
  private keeps: OperandKeep[] | null = null;
  /** Edit mode: the slot still holds the statement's own argument, untouched. */
  private keeping = false;
  /** Edit mode: the statement names none of the row's operands, and the one keep is the selection before it. */
  private keepsSelection = false;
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
      /** A statement may name none of the row's operands, its feature taking the `select(…)` before it. */
      lastSelection?: boolean;
      /** A curve row that takes a vertex too, as the point it lies at. */
      vertices?: boolean;
      /** A surface row that takes every face as that face, and no surface whole. */
      facesOnly?: boolean;
      /** A curve row where a click on a sketch's wire is always the one entity drawn there, never the sketch. */
      sketchEdges?: boolean;
      /** Edit mode: a kept element that resolves to one pick reads as that pick's chip. */
      keptAsPicks?: boolean;
    },
  ) {
    this.keptAsPicks = opts.keptAsPicks === true;
    this.kind = opts.kind;
    this.prompt = opts.prompt;
    this.ordered = opts.ordered === true;
    this.lastSelection = opts.lastSelection === true;
    this.multiple = opts.multiple || this.ordered;
    this.alwaysEntities = opts.sketchEdges === true && opts.kind === 'curve';
    this.sketchEntities = (opts.sketchEntities === true && opts.kind === 'curve') || this.alwaysEntities;
    this.catalogue = new OperandOptions(opts.kind, {
      label: opts.label, sketchEntities: this.sketchEntities, vertices: opts.vertices, facesOnly: opts.facesOnly,
    });
    this.slot = new PickSlot(host, { label: opts.label, multiple: this.multiple });
    this.slot.onArm = () => this.onArm?.();
    this.slot.onRemove = (index) => {
      this.removeAt(index);
      this.onChange?.();
    };
    this.render();
  }

  /** The viewer channels the row needs while armed: edges and sketch wires for curves — vertex dots too, where it takes them —, faces for surfaces. */
  channels(): PickChannels {
    return this.kind === 'curve'
      ? { ...NO_CHANNELS, pickFilter: 'edge', sketchWires: true, vertices: this.catalogue.takesVertices }
      : { ...NO_CHANNELS, pickFilter: 'face' };
  }

  /** What a timeline row the row takes nothing from is told, after the row's name. */
  get rowRefusal(): string {
    return ROW_REFUSAL[this.catalogue.takesFacesOnly ? 'faces' : this.kind];
  }

  /** Whether the row takes a sub-shape of this type as itself. */
  takes(type: 'edge' | 'face' | 'vertex'): boolean {
    return this.catalogue.takes(type);
  }

  /** Mark the slot as the live pick target (the primary border). */
  setArmed(armed: boolean): void {
    this.slot.setArmed(armed);
  }

  /** Fresh create-mode arming: no keep, no pick, the prompt. */
  reset(): void {
    this.keeps = null;
    this.keeping = false;
    this.keepsSelection = false;
    this.picked = [];
    this.entityToggle = false;
    this.render();
  }

  /** A click on a sketch's wire is the entity clicked, not the sketch. */
  private get entityPicking(): boolean {
    return this.alwaysEntities || this.entityToggle;
  }

  /**
   * Whether a click on a sketch's wire, or on an entity's timeline row, is
   * taken as that one entity (on) or as its whole sketch (off). Only a row
   * built with `sketchEntities` can be switched on.
   */
  setEntityPicking(on: boolean): void {
    this.entityToggle = on && this.sketchEntities;
  }

  /** A click on a sketch's wire is the entity clicked, not the sketch. */
  get picksEntities(): boolean {
    return this.entityPicking;
  }

  /** Whether the scene offers an entity of a sketch the row could take on its own. */
  get offersEntities(): boolean {
    return this.catalogue.offersEntities;
  }

  /**
   * Edit mode: the statement's own argument as "Current: …" chips, one per
   * element text, with what the engine resolved each to (`refs`, in the same
   * order) — what the kept chips light up, and what a list slot's first pick
   * starts from. An ordered list holds each element as a kept chip of its
   * own from the start. A `lastSelection` row over a statement of no texts
   * keeps the selection before it, as one chip (`refs[0]` what it resolved
   * to) a pick starts from.
   */
  seedKeep(texts: string[], refs: (SourceSlotRef | null | undefined)[] = []): void {
    this.keepsSelection = this.lastSelection && texts.length === 0;
    this.keeps = this.keepsSelection
      ? [{ text: '', ref: refs[0] ?? null }]
      : texts.map((text, index) => ({ text, ref: refs[index] ?? null }));
    this.entityToggle = false;
    this.keeping = !this.byPlace;
    this.picked = this.byPlace ? texts.map((_, sourceIndex): OperandPick => ({ kind: 'kept', sourceIndex })) : [];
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
    this.catalogue.setScene(sceneObjects);
    const before = this.picked.length;
    this.picked = this.picked.flatMap((pick): OperandPick[] => {
      if (pick.kind === 'kept') {
        // The statement's own element: it stays whatever the scene shows of it.
        return [pick];
      }
      if (pick.kind === 'entity' && opts.dropEntities) {
        return [];
      }
      const match = this.catalogue.pickLike(pick);
      return match ? [match] : [];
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
    const pick = this.catalogue.pickOfClick(shapeId, sub, this.entityPicking);
    if (!pick) {
      return 'ignored';
    }
    return 'message' in pick ? pick : this.take(pick);
  }

  /**
   * The selection made before the dialog opened, taken as one gesture in
   * place of whatever the slot holds: each entity as a click on it would be
   * taken — an edge of a curve object as the whole object, or as the curve
   * it lies on where the object holds several, an edge of a body as itself
   * — or none at all. Nothing is taken from a selection that holds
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
    return this.multiple && this.catalogue.takesAsItself(shapeId, sub);
  }

  /**
   * A double-click, routed by the host like {@link takeClick} (its two
   * clicks have already toggled the pick): an edge or a face the slot takes
   * as itself expands — a surface's rim edge to its rim loop, any other to
   * its classified bucket ({@link expandDoubleClick}) — and the members join
   * the picks, so the seed ends up picked either way. `before` is an edit
   * session's boundary. A render that lands meanwhile drops the answer: its
   * ids are stale. An entity of a sketch, where the row picks them, takes
   * the chain or the closed loop it is drawn in the same way, read off the
   * scene; one curve of a curve object grows to the whole object, in the
   * place of its curves held.
   */
  async takeDoubleClick(shapeId: string, sub: SubSelection, before?: SelectionBoundaryRef): Promise<PickOutcome> {
    const whole = this.catalogue.wholeOfDoubleClick(shapeId, sub);
    if (whole) {
      return this.grow(whole);
    }
    const entity = this.multiple && this.entityPicking ? this.catalogue.pickOfClick(shapeId, sub, true) : null;
    if (entity && !('message' in entity) && entity.kind === 'object' && entity.option.sketch) {
      return this.takeChain(entity.option);
    }
    if (!sub || (sub.type !== 'edge' && sub.type !== 'face') || !this.expands(shapeId, sub)) {
      return 'ignored';
    }
    const scene = this.catalogue.sceneObjects;
    const result = await expandDoubleClick({ shapeId, sub }, before);
    if (this.catalogue.sceneObjects !== scene) {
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

  /** The entities of a sketch that run on from `option` join the picks, the ones the slot holds staying where they are. */
  private takeChain(option: OperandOption): PickOutcome {
    return this.grow(this.catalogue.entityChain(option).map((member): ScenePick => ({ kind: 'object', option: member })));
  }

  /** What a double-click grows to joins the picks — each the slot does not hold yet, in the place of the picks it supersedes. */
  private grow(picks: ScenePick | ScenePick[]): PickOutcome {
    this.startPicking();
    const fresh = [picks].flat().filter(pick => !this.picked.some(held => this.holds(held, pick)));
    for (const pick of fresh) {
      this.add(pick);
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
    const pick = this.catalogue.pickOfRow(row, this.entityPicking);
    if (!pick) {
      return 'ignored';
    }
    return 'message' in pick ? pick : this.take(pick);
  }

  /** Whether the row would take a timeline row ({@link takeRow}), asked without taking it. */
  offers(row: SceneObjectRender): boolean {
    const pick = this.catalogue.pickOfRow(row, this.entityPicking);
    return pick !== null && !('message' in pick);
  }

  /**
   * Hold the whole object made at `loc` in place of whatever the slot holds:
   * a choice made elsewhere that this slot shows too (the sketch a dialog
   * carries from one of its profile slots to the other). No events fire.
   * Answers false, and changes nothing, when the scene offers no such
   * object here.
   */
  hold(loc: { filePath: string; line: number }): boolean {
    const option = this.catalogue.optionAt(loc);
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
        if (pick.kind === 'curve') {
          return curveEdgesRef(pick);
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
      this.catalogue.light(pick, lit);
    }
    return lit;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /**
   * A selection as clicks on it would be taken, each pick once with the
   * entities that named it; null when one of them is nothing the row takes,
   * or an object it cannot use — a sketch's wire too, unless `sketches`.
   */
  private readSelection(entities: readonly SelectedEntity[], sketches: boolean): SelectionPick[] | null {
    const read: SelectionPick[] = [];
    for (const entity of entities) {
      const pick = entity.sub.type === 'vertex' ? null : this.catalogue.pickOfClick(entity.shapeId, entity.sub, this.entityPicking);
      if (!pick || 'message' in pick || (pick.kind === 'object' && !sketches && pick.option.row.type === 'sketch')) {
        return null;
      }
      const known = read.find(item => OperandOptions.same(item.pick, pick));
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
   * it: a whole object by all its curves, one curve of one by its own edges
   * — closed when every run of them is a loop, open when they are one open
   * run ({@link curveClosure}) — and edges taken as themselves run by run,
   * chained among each other ({@link edgeChains}). Null when that cannot be
   * told or the open part is no single chain: an object of several runs not
   * all loops, a fork, a line the scene does not carry, more than one open
   * run in all.
   */
  private sortByClosure(read: readonly SelectionPick[]): { closed: SelectionPick[]; open: SelectionPick[] } | null {
    const closed = new Set<SelectionPick>();
    const open: SelectionPick[][] = [];
    const loose: SelectionPick[] = [];
    const lines: (EdgeLine | null)[] = [];
    for (const item of read) {
      if (item.pick.kind === 'entity') {
        loose.push(item);
        lines.push(entityEdgeLine(item.pick.entity, this.catalogue.sceneObjects));
        continue;
      }
      const curves = this.catalogue.linesOf(item.pick);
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

  /**
   * Take one pick. A list toggles it; a single slot swaps it in, and
   * picking the same thing again undoes the pick.
   */
  private take(pick: ScenePick): PickOutcome {
    this.startPicking();
    const existing = this.picked.findIndex(other => this.holds(other, pick));
    if (existing >= 0) {
      this.picked.splice(existing, 1);
    } else {
      this.add(pick);
    }
    this.settle();
    this.render();
    return 'taken';
  }

  /**
   * Put a pick the slot does not hold among its picks: a list's at the
   * end, in the place of what it supersedes (a curve that of its object
   * held whole, an object that of its curves); a single slot's in the place
   * of what it held.
   */
  private add(pick: ScenePick): void {
    this.picked = this.multiple
      ? [...this.picked.filter(held => held.kind === 'kept' || !OperandOptions.supersedes(pick, held)), this.asHeld(pick)]
      : [pick];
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
   * ordered one that keeps the statement's elements by their place never
   * does.
   */
  private settle(dropped = false): void {
    const restores = dropped ? !this.byPlace : !this.multiple;
    if (this.keeps !== null && this.picked.length === 0 && restores) {
      this.keeping = true;
    }
  }

  /**
   * An edit keeps the statement's elements one by one, by their place: an
   * ordered list over a statement that names them.
   */
  private get byPlace(): boolean {
    return this.ordered && this.keeps !== null && !this.keepsSelection;
  }

  /** An ordered list's edit holds every element of the statement's argument, kept, in the statement's order: nothing to rewrite. */
  private untouched(): boolean {
    return this.byPlace && this.picked.length === this.keeps!.length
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
    if (!this.byPlace) {
      return pick;
    }
    const sourceIndex = this.keeps!.findIndex((keep, index) => {
      if (this.picked.some(held => held.kind === 'kept' && held.sourceIndex === index)) {
        return false;
      }
      const own = this.resolved(keep);
      return own?.length === 1 && OperandOptions.same(own[0], pick);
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
      return (this.resolved(this.keepAt(held)) ?? []).some(own => OperandOptions.same(own, pick));
    }
    return OperandOptions.same(held, pick);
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

  /** What a kept element stands for in this scene, as picks; null when nothing here can stand in for it. */
  private resolved(keep: OperandKeep): ScenePick[] | null {
    return this.catalogue.resolve(keep.ref);
  }

  /** Name the row's options after their variables; the picks re-find theirs, and the chips repaint. */
  private async relabel(): Promise<void> {
    if (!await this.catalogue.relabel()) {
      return;
    }
    this.picked = this.picked.map(pick => pick.kind === 'kept' ? pick : this.catalogue.pickLike(pick) ?? pick);
    this.render();
  }

  private chipFor(pick: OperandPick): PickSlotChip {
    const badge = this.multiple ? undefined : '●';
    if (pick.kind === 'kept') {
      // The element as written; one that names a statement jumps to it.
      const keep = this.keepAt(pick);
      const { text, ref } = keep;
      return this.keptChip(keep, ref?.kind === 'sketch'
        ? { label: text, removable: true, line: ref.line, onGoto: () => gotoSource({ filePath: ref.filePath, line: ref.line, column: ref.column }) }
        : { label: text, removable: true });
    }
    return pickChip(pick, { badge });
  }

  /**
   * A kept element's chip: on a row whose kept elements read as picks, the
   * chip of the one pick it resolves to — as a create labels it — with the
   * element as written for its tooltip; else `written`.
   */
  private keptChip(keep: OperandKeep, written: PickSlotChip): PickSlotChip {
    const own = this.keptAsPicks ? this.resolved(keep) : null;
    return own?.length === 1 ? { ...pickChip(own[0]), title: keep.text } : written;
  }

  private render(): void {
    const chips = this.keeping
      ? (this.keeps ?? []).map((keep): PickSlotChip => this.keepsSelection ? LAST_SELECTION_CHIP
        : this.multiple ? this.keptChip(keep, { label: `Current: ${keep.text}`, title: keep.text, removable: true })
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

  /** The whole object a chip holds — a pick, one curve of it, or what a kept element names — when a feature hid it in this world. */
  private consumedOption(pick: OperandPick | undefined): OperandOption | null {
    const ref = pick?.kind === 'kept' ? this.keepAt(pick).ref : null;
    const option = pick?.kind === 'object' || pick?.kind === 'curve' ? pick.option
      : ref?.kind === 'sketch' ? this.catalogue.optionAt(ref) : undefined;
    return option?.consumer ? option : null;
  }
}
