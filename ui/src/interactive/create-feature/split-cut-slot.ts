import type {
  GhostOperandRef, OperandInputRef, SketchSourceRef, SourceSlotRef, SplitCutKind, SplitCutRef, SplitEditCutRef,
  SplitGhostCut, SplitMode,
} from '../../api';
import type { SceneObjectRender, SubSelection } from '../../types';
import type { SelectedEntity } from '../../viewer';
import { consumedReveal } from './consumed-reveal';
import type { ArmableControl } from './operand-row-panel';
import { curveEdgesRef, ENTITY_TYPES, OperandOptions, type OperandHighlight, type OperandKind, type ScenePick } from './operand-options';
import { PickChips } from './pick-chips';
import {
  collectPlaneOptions, planeOptionForLocation, planeOptionForShape, planeQuadShapeIds,
  standardPlaneFromText, type PlaneOption,
} from './plane-bases';
import { PlaneSlotControl, type PlaneSelection, type StandardPlane } from './plane-slot';
import type { PickOutcome } from './schema/schema-pickers';
import { resolveSketchRow } from './sketch-profiles';

/** What the Cut row asks for while it holds nothing, in each tab: what cuts a solid, and what divides faces. */
export const CUT_PROMPT: Record<SplitMode, string> = {
  solid: 'Pick a plane, a flat face or a sketch line',
  face: 'Pick a plane, a sketch line, a surface or a curve',
};

/** What an Apply with the Cut row empty is told, in each tab. */
export const EMPTY_CUT: Record<SplitMode, string> = {
  solid: 'Pick the cut: a plane, a flat face or a sketch line.',
  face: 'Pick the cut: a plane, a sketch line, a surface or a curve.',
};

/** What a surface or a curve offered as the cut of solids is told. */
const PARTS_NO_SOLID = 'parts no solid — divide faces with it in the Face tab.';

/** What a click on a `plane()` the dialog cannot name is told. */
const PLANE_UNAVAILABLE = 'That plane cannot be referenced — only plane() features can cut.';

/** A sketched edge picked as the cut's seed: its statement and its sketch's, by call site. */
type SeedEdge = {
  shapeId: string;
  line: SketchSourceRef;
  sketch: SketchSourceRef;
  label: string;
};

/**
 * The catalogues the Cut row reads a click with: faces and surfaces, edges
 * and curves — and, for the cut of solids, faces alone.
 */
type CutCatalogue = OperandKind | 'faces';

/** One pick of a surface or a curve cut, and the catalogue that read it. */
type CutPick = { pick: ScenePick; catalogue: CutCatalogue };

/** The edited statement's own cut: its text, and — once the engine answers — what it resolved to and was built as. */
type KeptCut = { text: string; ref: SourceSlotRef | null; kind: SplitCutKind | null };

/** What the Cut row lights in the viewport: picked faces and edges, wires, bodies whole, a `plane()`'s quad. */
export type CutHighlight = OperandHighlight & { planeQuadIds: string[] };

/** An edit's cut: what the request carries (nothing while the statement's own is kept), and whether it names faces or edges. */
export type CutEdit = { value: SplitEditCutRef; picksGeometry: boolean };

/** The cut is held back from the requests: the message saying why. */
type Blocked = { error: string };

/**
 * The Cut row of the Split dialog: what the statement cuts its targets
 * with, one of four kinds, each a pick of its own. What the dialog's tab
 * cuts decides which ({@link setMode}): solids are cut by a plane or a
 * sketch line alone — a face clicked is that face, flat ones standing for
 * their plane — and faces by any of the four.
 *
 * - **A plane**: an origin plane (its quad, shown while the row is armed), a
 *   `plane()` (its quad or its timeline row) — the infinite plane through
 *   it. Faces of a solid that all lie flat on one plane are that plane too:
 *   the engine reads them so.
 * - **A sketch line**: a line, an arc, a circle, an ellipse or a spline of a
 *   sketch, by its wire or its timeline row — the sheet it sweeps out of its
 *   sketch, a line's plane.
 * - **A surface**: its timeline row takes it whole; a click on a face takes
 *   that face — of a solid or of a surface, the surface's statement where
 *   the face is all of it — and further faces of the same body join it.
 * - **A curve** lying on the surface it cuts: a click on a curve takes it
 *   whole (a projected curve), as its timeline row does — or, on a curve
 *   object of several curves (an intersection's loops), the one curve
 *   clicked, its timeline row still taking it whole; a click on an edge of
 *   a solid or a surface takes that edge, and further edges of the same
 *   body join it.
 *
 * What a click on a face or an edge stands for is the shared operand
 * catalogues' to say ({@link OperandOptions}), the rule every surface and
 * curve row follows. A split names one cut, so a pick of another kind —
 * another object, faces after edges, a face of another body — takes the
 * place of what the row held, and a click on what it holds takes it back
 * off. An edit opens on the statement's own cut (an origin-plane literal
 * as that plane), its chip reading as a pick of the same cut would, kept
 * as written until a pick replaces it; its ✕ goes back to it.
 *
 * The control holds the row's state over its {@link PlaneSlotControl},
 * which draws the chips, and answers the cut as each request carries it:
 * {@link createValue}, {@link editValue}, {@link ghost}. The dialog's
 * {@link SplitCutRow} routes the viewer's picks in.
 */
export class SplitCutSlotControl implements ArmableControl {
  onArm?: () => void;
  onChange?: () => void;

  private readonly slot: PlaneSlotControl;
  /** What a click on a face (surfaces, or faces alone for solids) or an edge (curves) stands for. */
  private readonly catalogues: Record<CutCatalogue, OperandOptions> = {
    surface: new OperandOptions('surface', { label: 'Cut' }),
    curve: new OperandOptions('curve', { label: 'Cut' }),
    faces: new OperandOptions('surface', { label: 'Cut', facesOnly: true }),
  };
  /** What the targets are, as the dialog's tab says: solids, or faces. */
  private cuts: SplitMode = 'solid';
  private sceneObjects: SceneObjectRender[] = [];
  private planes: PlaneOption[] = [];
  /** The picked seed edge (the `sketchEdge` mode), or null. */
  private seed: SeedEdge | null = null;
  /** The surface or curve picks (the `picks` mode): one object, or faces or edges of one body. */
  private picks: CutPick[] = [];
  /** Edit mode: the statement's own cut; null in create mode. */
  private kept: KeptCut | null = null;

  constructor(private readonly host: HTMLElement) {
    this.slot = new PlaneSlotControl(host, { label: 'Cut', prompt: CUT_PROMPT.solid });
    this.slot.onArm = () => this.onArm?.();
    this.slot.onChange = () => this.onChange?.();
    // A single chip's ✕ — the seed's, a plane's — goes back to the statement's own cut, or the prompt.
    this.slot.onModeChange = () => {
      this.seed = null;
    };
    this.slot.onRemovePick = (index) => {
      this.picks.splice(index, 1);
      this.renderPicks();
    };
  }

  /** The row holds faces or edges picked as themselves, or one curve's edges: an edit writes them against the session boundary. */
  get picksGeometry(): boolean {
    return this.heldKind === 'picks' && this.picks.some(held => held.pick.kind === 'entity' || held.pick.kind === 'curve');
  }

  /** What the targets are: solids, or faces. */
  get mode(): SplitMode {
    return this.cuts;
  }

  /**
   * The dialog's tab changed what the targets are. The cut of solids is a
   * plane or a sketch line: a surface or a curve the row held lets go, and
   * faces stay — flat ones are their plane. No events fire.
   */
  setMode(mode: SplitMode): void {
    this.cuts = mode;
    this.slot.setPrompt(CUT_PROMPT[mode]);
    if (mode === 'solid' && this.heldKind === 'picks'
      && this.picks.some(held => held.pick.kind !== 'entity' || held.pick.entity.sub.type !== 'face')) {
      this.clearPicks();
    }
  }

  setArmed(armed: boolean): void {
    this.slot.setArmed(armed);
  }

  /** Create mode: nothing picked, no statement of its own. */
  reset(): void {
    this.seed = null;
    this.picks = [];
    this.kept = null;
    this.slot.reset();
    this.renderPicks();
  }

  /**
   * Edit mode: the statement's own cut — an origin-plane literal (`'xz'`)
   * as that plane itself — kept as written until a pick replaces it.
   */
  seedKeep(text: string): void {
    this.seed = null;
    this.picks = [];
    this.kept = { text, ref: null, kind: null };
    this.slot.seedKeep(text);
    this.renderPicks();
  }

  /** What the engine resolved the statement's own cut to (`ref`) — what its chip reads as — and what it built it as (`kind`). */
  setKeptSource(ref: SourceSlotRef | null, kind: SplitCutKind | null): void {
    if (this.kept) {
      this.kept = { text: this.kept.text, ref, kind };
      this.syncKept();
    }
  }

  /**
   * The statement's own cut as its chip reads: a pick of what the engine
   * resolved it to — a plane, a surface or a curve by its statement, a
   * sketched edge by its own, faces or edges on the feature they are on —
   * once the scene offers it.
   */
  private syncKept(): void {
    const ref = this.kept?.ref ?? null;
    const named = (['surface', 'curve'] as const)
      .map(catalogue => this.catalogues[catalogue].chipOfAll(this.catalogues[catalogue].resolve(ref) ?? []))
      .find(chip => chip !== null);
    const seed = ref?.kind === 'sketch' ? this.seedRowAt(ref) : undefined;
    const sketch = seed && resolveSketchRow(seed, this.sceneObjects);
    const seeded = seed && sketch && ref?.kind === 'sketch' ? PickChips.statement({ ...ref, label: SplitCutSlotControl.seedLabel(seed, sketch) }) : null;
    this.slot.setKeptChip(PickChips.kept(ref, this.sceneObjects, this.planes) ?? named ?? seeded);
  }

  /** The sketched edge a seed can be that is written at `loc`: one statement drawing one curve of its sketch. */
  private seedRowAt(loc: { filePath: string; line: number; column: number }): SceneObjectRender | undefined {
    return this.sceneObjects.find(o => o.sourceLocation?.filePath === loc.filePath && o.sourceLocation.line === loc.line
      && o.sourceLocation.column === loc.column && ENTITY_TYPES.has(o.type as string));
  }

  /** How a seed's chip names it: the sketched edge, and the sketch it is drawn in. */
  private static seedLabel(edge: SceneObjectRender, sketch: SceneObjectRender): string {
    return PickChips.sketchEntityLabel(edge, PickChips.nameOf(sketch, 'Sketch'));
  }

  // -------------------------------------------------------------------------
  // Picks
  // -------------------------------------------------------------------------

  /**
   * A viewport click: a sketch's wire seeds the cut, a face reads as a
   * surface pick — as that face, for the cut of solids — and an edge as a
   * curve pick, or as the sketch line it is; `ignored` for anything else. A
   * curve given as the cut of solids is refused.
   */
  takeClick(shapeId: string, sub: NonNullable<SubSelection>): PickOutcome {
    if (sub.type === 'sketch') {
      const owner = this.sceneObjects.find(obj => obj.sceneShapes?.some(shape => shape.shapeId === shapeId)
        || obj.hiddenShapes?.some(shape => shape.shapeId === shapeId));
      return owner ? this.takeSeed(owner, shapeId) : 'ignored';
    }
    if (sub.type !== 'face' && sub.type !== 'edge') {
      return 'ignored';
    }
    const catalogue: CutCatalogue = sub.type === 'edge' ? 'curve' : this.cuts === 'solid' ? 'faces' : 'surface';
    const pick = this.catalogues[catalogue].pickOfClick(shapeId, sub, false);
    if (!pick) {
      return 'ignored';
    }
    if ('message' in pick) {
      return pick;
    }
    // A sketch's edge reached as an edge is still the line drawn there: a seed.
    if (pick.kind === 'object' && pick.option.row.type === 'sketch') {
      return this.takeClick(shapeId, { type: 'sketch', index: 0 });
    }
    return catalogue === 'curve' && this.cuts === 'solid' ? { message: `A curve ${PARTS_NO_SOLID}` } : this.take({ pick, catalogue });
  }

  /**
   * A timeline row: a `plane()`'s is that plane, a sketched line's (or
   * arc's…) seeds the cut, a surface's or a curve's is that object whole —
   * refused as the cut of solids; `ignored` for any other row — a solid's,
   * a sketch's.
   */
  takeRow(row: SceneObjectRender): PickOutcome {
    if (row.type === 'plane') {
      const option = row.sourceLocation ? planeOptionForLocation(this.planes, row.sourceLocation) : undefined;
      return option ? this.takePlane(option) : { message: PLANE_UNAVAILABLE };
    }
    const seedShape = this.seedShapeOf(row);
    if (seedShape) {
      return this.takeSeed(row, seedShape);
    }
    const read = this.rowPick(row);
    if (!read) {
      return 'ignored';
    }
    if ('message' in read) {
      return read;
    }
    return this.cuts === 'solid' ? { message: `${row.name || 'That row'} ${PARTS_NO_SOLID}` } : this.take(read);
  }

  /** Whether the row would take a timeline row ({@link takeRow}), asked without taking it. */
  offers(row: SceneObjectRender): boolean {
    return row.type === 'plane' || this.seedShapeOf(row) !== null || (this.cuts === 'face' && this.rowPick(row) !== null);
  }

  /** A `plane()` quad clicked while the row is armed. */
  takePlaneQuad(shapeId: string): PickOutcome {
    const option = planeOptionForShape(shapeId, this.sceneObjects, this.planes);
    return option ? this.takePlane(option) : { message: PLANE_UNAVAILABLE };
  }

  /** An origin plane's quad clicked while the row is armed. */
  takeStandard(plane: StandardPlane): PickOutcome {
    this.clearPicks();
    this.slot.selectStandard(plane);
    return 'taken';
  }

  /** The `plane()` whose quad was clicked before the dialog opened, when the scene offers it; no events fire. */
  holdPlane(shapeId: string): boolean {
    return this.takePlaneQuad(shapeId) === 'taken';
  }

  /**
   * A new scene: the planes and the objects on offer rebuild, a picked
   * plane, seed or object re-finds its statement (and drops when it is
   * gone), and — when `dropEntities` — picked faces and edges drop, since
   * the render minted new ids. Answers whether a pick the user made was
   * dropped.
   */
  setScene(sceneObjects: SceneObjectRender[], opts: { dropEntities: boolean }): boolean {
    this.sceneObjects = sceneObjects;
    for (const catalogue of Object.values(this.catalogues)) {
      catalogue.setScene(sceneObjects);
    }
    this.planes = collectPlaneOptions(sceneObjects);
    this.slot.setOptions(this.planes);
    this.refindSeed();
    const before = this.picks.length;
    this.picks = this.picks.flatMap((held): CutPick[] => {
      if (held.pick.kind === 'entity') {
        return opts.dropEntities ? [] : [held];
      }
      const pick = this.catalogues[held.catalogue].pickLike(held.pick);
      return pick ? [{ pick, catalogue: held.catalogue }] : [];
    });
    this.renderPicks();
    this.syncKept();
    return this.picks.length < before;
  }

  /** Everything the row holds, for the viewport highlight: what it picked, or what the statement's own cut resolved to. */
  highlight(): CutHighlight {
    const lit: CutHighlight = { entities: [], wireIds: [], shapeIds: [], planeQuadIds: [] };
    const selection = this.slot.selection;
    if (selection?.kind === 'plane') {
      lit.planeQuadIds.push(...planeQuadShapeIds(selection.option, this.sceneObjects));
    } else if (selection?.kind === 'sketchEdge' && this.seed) {
      lit.wireIds.push(this.seed.shapeId);
    } else if (selection?.kind === 'picks') {
      for (const held of this.picks) {
        this.catalogues[held.catalogue].light(held.pick, lit);
      }
    } else if (selection?.kind === 'keep') {
      this.lightKept(lit);
    }
    return lit;
  }

  // -------------------------------------------------------------------------
  // Requests
  // -------------------------------------------------------------------------

  /** The create request's cut: in `plane` a plane or a seed, in `cut` a surface or a curve — or why there is none. */
  createValue(): SplitCutRef | Blocked {
    const selection = this.slot.selection;
    switch (selection?.kind) {
      case 'standard':
        return { plane: { kind: 'standard', plane: selection.plane } };
      case 'plane': {
        const { filePath, line, column } = selection.option;
        return { plane: { kind: 'plane', filePath, line, column } };
      }
      case 'sketchEdge':
        return this.seed
          ? { plane: { kind: 'sketchEdge', sketch: this.seed.sketch, line: this.seed.line } }
          : { error: 'Pick the sketch line first.' };
      case 'picks':
        return { cut: this.picks.map(held => SplitCutSlotControl.inputRef(held.pick)) };
      default:
        return { error: EMPTY_CUT[this.cuts] };
    }
  }

  /**
   * An edit's cut: nothing while the row keeps the statement's own — an
   * origin-plane literal read back as that very plane among it — else the
   * new one, as {@link createValue} gives it.
   */
  editValue(): CutEdit | Blocked {
    const selection = this.slot.selection;
    if (selection?.kind === 'keep' || (selection?.kind === 'standard' && this.writtenAs(selection.plane))) {
      return { value: {}, picksGeometry: false };
    }
    const value = this.createValue();
    return 'error' in value ? value : { value, picksGeometry: this.picksGeometry };
  }

  /**
   * The cut on the preview wire: the row's pick, or the statement's own cut
   * as the engine resolved it — a surface or a curve by its statement or
   * its faces or edges in `cut`, never in `plane`. Null while that is not
   * known (the answer still in flight, an expression it could not place).
   */
  ghost(): SplitGhostCut | null {
    const selection = this.slot.selection;
    switch (selection?.kind) {
      case 'standard':
        return { plane: { kind: 'standard', plane: selection.plane } };
      case 'plane':
        return { plane: { kind: 'plane', filePath: selection.option.filePath, line: selection.option.line } };
      case 'sketchEdge':
        return this.seed
          ? { plane: { kind: 'sketchEdge', filePath: this.seed.line.filePath, line: this.seed.line.line, column: this.seed.line.column } }
          : null;
      case 'picks':
        return { cut: this.picks.map(held => SplitCutSlotControl.ghostRef(held.pick)) };
      case 'keep':
        return this.keptGhost();
      default:
        return null;
    }
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /** Which kind of cut the row shows. */
  private get heldKind(): PlaneSelection['kind'] | undefined {
    return this.slot.selection?.kind;
  }

  /**
   * Take one surface or curve pick. A click on what the row holds takes it
   * back off; a face or an edge joins the faces or the edges of the same
   * body the row holds; anything else takes the place of what it held.
   */
  private take(cut: CutPick): PickOutcome {
    const held = this.heldKind === 'picks' ? this.picks : [];
    const at = held.findIndex(other => OperandOptions.same(other.pick, cut.pick));
    if (at >= 0) {
      this.picks = held.filter((_, index) => index !== at);
    } else if (held.length > 0 && held.every(other => SplitCutSlotControl.joins(other.pick, cut.pick))) {
      this.picks = [...held, cut];
    } else {
      this.picks = [cut];
    }
    this.seed = null;
    this.renderPicks();
    return 'taken';
  }

  /** A `plane()` as the cut. */
  private takePlane(option: PlaneOption): PickOutcome {
    this.clearPicks();
    this.slot.selectOption(option);
    return 'taken';
  }

  /**
   * A sketched edge seeds the cut — what it sweeps out of its sketch, a
   * line's plane or a curve's sheet. Only an entity statement that is a
   * direct child of a sketch qualifies ({@link ENTITY_TYPES}): the server
   * exports it through the sketch callback's return value. Picking the seed
   * the row holds takes it back off.
   */
  private takeSeed(owner: SceneObjectRender, shapeId: string): PickOutcome {
    const sketch = resolveSketchRow(owner, this.sceneObjects);
    if (!sketch || sketch === owner) {
      return { message: 'Pick a single sketch edge — the cut follows what that edge sweeps out of its sketch.' };
    }
    if (!ENTITY_TYPES.has(owner.type as string) || !owner.sourceLocation || !sketch.sourceLocation) {
      return { message: 'Only a sketched line, arc, circle, ellipse, elliptical arc or spline seeds a split — pick one of the sketch.' };
    }
    if (owner.sourceLocation.filePath !== sketch.sourceLocation.filePath) {
      return { message: 'The seed line and its sketch live in different files.' };
    }
    const held = this.heldKind === 'sketchEdge' ? this.seed : null;
    if (held && held.line.line === owner.sourceLocation.line && held.line.column === owner.sourceLocation.column) {
      this.seed = null;
      this.slot.setSketchEdgeChip(null);
      return 'taken';
    }
    this.clearPicks();
    this.seed = {
      shapeId,
      line: { ...owner.sourceLocation },
      sketch: { ...sketch.sourceLocation },
      label: SplitCutSlotControl.seedLabel(owner, sketch),
    };
    this.slot.setSketchEdgeChip(PickChips.statement({ ...this.seed.line, label: this.seed.label }));
    return 'taken';
  }

  /** The shape a sketched entity's row draws, when the row is one a seed can be; null for any other row. */
  private seedShapeOf(row: SceneObjectRender): string | null {
    const sketch = resolveSketchRow(row, this.sceneObjects);
    return sketch && sketch !== row && ENTITY_TYPES.has(row.type as string)
      ? OperandOptions.drawnShapeIds(row)[0] ?? null
      : null;
  }

  /**
   * What a surface's or a curve's timeline row stands for, by the shared
   * catalogues; null for a row of neither — a sketch whole is no cut, its
   * lines are.
   */
  private rowPick(row: SceneObjectRender): CutPick | { message: string } | null {
    if (resolveSketchRow(row, this.sceneObjects)) {
      return null;
    }
    for (const catalogue of ['surface', 'curve'] as const) {
      const pick = this.catalogues[catalogue].pickOfRow(row, false);
      if (pick) {
        return 'message' in pick ? pick : { pick, catalogue };
      }
    }
    return null;
  }

  /** The row leaves its surface or curve picks for another kind of cut. */
  private clearPicks(): void {
    this.seed = null;
    this.picks = [];
    this.renderPicks();
  }

  /** The seed edge re-finds its statement, which still draws an edge, by call site; it drops when it is gone. */
  private refindSeed(): void {
    const seed = this.seed;
    if (!seed) {
      return;
    }
    const owner = this.seedRowAt(seed.line);
    const shapeId = owner?.sceneShapes?.[0]?.shapeId ?? owner?.hiddenShapes?.[0]?.shapeId;
    if (shapeId) {
      this.seed = { ...seed, shapeId };
    } else {
      this.seed = null;
      this.slot.setSketchEdgeChip(null);
    }
  }

  /** The picks' chips, and the hidden curve or surface a pick holds drawn for as long as the row shows it. */
  private renderPicks(): void {
    this.slot.setPickChips(this.picks.length > 0
      ? this.picks.map(held => this.catalogues[held.catalogue].chip(held.pick, { removable: true }))
      : null);
    const option = this.heldKind === 'picks'
      ? this.picks.flatMap(held => held.pick.kind !== 'entity' && held.pick.option.consumer ? [held.pick.option] : [])[0]
      : undefined;
    consumedReveal.set(this, this.host, option ? { filePath: option.filePath, line: option.line, column: option.column } : null);
  }

  /** What the statement's own cut resolved to, lit as a pick of it would be. */
  private lightKept(lit: CutHighlight): void {
    const { ref, kind } = this.kept ?? { ref: null, kind: null };
    if (ref?.kind === 'sketch' && kind === 'plane') {
      lit.planeQuadIds.push(...planeQuadShapeIds(ref, this.sceneObjects));
      return;
    }
    if (ref?.kind === 'sketch' && kind === 'sheet') {
      const row = this.sceneObjects.find(obj => obj.sourceLocation?.filePath === ref.filePath
        && obj.sourceLocation.line === ref.line && obj.sourceLocation.column === ref.column);
      lit.wireIds.push(...(row ? OperandOptions.drawnShapeIds(row) : []));
      return;
    }
    const catalogue = this.catalogues[kind === 'curve' ? 'curve' : 'surface'];
    for (const pick of catalogue.resolve(ref) ?? []) {
      catalogue.light(pick, lit);
    }
  }

  /** The statement's own cut on the preview wire, as the engine resolved it and built it. */
  private keptGhost(): SplitGhostCut | null {
    const { text, ref, kind } = this.kept ?? { text: '', ref: null, kind: null };
    if (ref?.kind === 'sketch' && kind !== null) {
      if (kind === 'sheet') {
        return { plane: { kind: 'sketchEdge', filePath: ref.filePath, line: ref.line, column: ref.column } };
      }
      return kind === 'plane'
        ? { plane: { kind: 'plane', filePath: ref.filePath, line: ref.line } }
        : { cut: [{ kind: 'statement', filePath: ref.filePath, line: ref.line }] };
    }
    if (ref?.kind === 'entities' && kind !== null) {
      const refs = ref.entities.flatMap((entity): GhostOperandRef[] => entity.sub.type === 'face' || entity.sub.type === 'edge'
        ? [{ kind: entity.sub.type, shapeId: entity.shapeId, index: entity.sub.index }]
        : []);
      if (refs.length > 0) {
        return { cut: refs };
      }
    }
    const standard = standardPlaneFromText(text);
    return standard ? { plane: { kind: 'standard', plane: standard } } : null;
  }

  /** The statement's own cut is this origin plane, written as its literal. */
  private writtenAs(plane: StandardPlane): boolean {
    return this.kept?.text.trim().match(/^['"](xy|xz|yz)['"]$/)?.[1] === plane;
  }

  /** Whether a pick joins the picks the row holds: an edge or a face of the same body as the one held. */
  private static joins(held: ScenePick, pick: ScenePick): boolean {
    return held.kind === 'entity' && pick.kind === 'entity'
      && held.entity.shapeId === pick.entity.shapeId && held.entity.sub.type === pick.entity.sub.type;
  }

  /** A pick as the apply route takes it: an object by its statement's call site, a face or an edge by its viewport address, one curve by its edges. */
  private static inputRef(pick: ScenePick): OperandInputRef {
    if (pick.kind === 'object') {
      const { filePath, line, column } = pick.option;
      return { kind: 'statement', filePath, line, column };
    }
    return pick.kind === 'curve' ? curveEdgesRef(pick) : SplitCutSlotControl.entityRef(pick.entity);
  }

  /** A pick on the preview wire. */
  private static ghostRef(pick: ScenePick): GhostOperandRef {
    if (pick.kind === 'object') {
      return { kind: 'statement', filePath: pick.option.filePath, line: pick.option.line };
    }
    return pick.kind === 'curve' ? curveEdgesRef(pick) : SplitCutSlotControl.entityRef(pick.entity);
  }

  /** A face or an edge picked as itself, by its viewport address. */
  private static entityRef(entity: SelectedEntity): { kind: 'face' | 'edge'; shapeId: string; index: number } {
    return { kind: entity.sub.type === 'face' ? 'face' : 'edge', shapeId: entity.shapeId, index: entity.sub.index };
  }
}
