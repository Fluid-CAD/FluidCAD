import type {
  GhostSectionRef, LoftEditProfileRef, LoftProfileRef, SelectionBoundaryRef, SketchSourceRef, SourceSlotRef,
} from '../../api';
import { curveClosure, edgeChains, entityEdgeLine, type EdgeLine } from '../../helpers/edge-chains';
import { sameEntity } from '../../helpers/entities';
import type { SceneObjectRender, SourceLocation, SubSelection } from '../../types';
import type { SelectedEntity } from '../../viewer';
import { expandDoubleClick } from '../pick-expansion';
import type { PickSlotChip } from '../pick-slot';
import type { CurvePickTarget } from './curve-pick-gestures';
import {
  curveEntities, OperandOptions, pickSource, type OperandHighlight, type OperandOption, type ScenePick, type StatementPick,
} from './operand-options';
import type { ResultKind } from './panel-controls';
import type { PickOutcome } from './schema/schema-pickers';
import { sourceChip } from './sketch-profiles';

/**
 * One profile of an ordered list, one argument of the statement each: a
 * sketch, a curve object or one entity of a sketch, by its statement, or
 * one curve of a curve object that holds several (a {@link StatementPick});
 * a face of a body (a solid's); edges of bodies picked as one profile (a
 * surface's), written as one selector; or, in an edit, argument
 * `sourceIndex` of the statement kept as written.
 */
type ProfileRow =
  | StatementPick
  | { kind: 'face'; entity: SelectedEntity }
  | { kind: 'edges'; entities: SelectedEntity[] }
  | { kind: 'kept'; sourceIndex: number; label: string };

/** Whether a profile is a closed loop, one open curve, or neither as far as the scene can tell. */
export type ProfileClosure = 'closed' | 'open' | null;

/**
 * What a profile is, for the result kinds: faces of a body, which only a
 * solid takes; a statement whole that both take — a sketch, or a curve
 * object an edited statement already has, which the engine reads by its
 * wire; or curves only a surface takes — a curve object picked, which a
 * solid is not written from, one entity of a sketch, edges of a body. Null
 * while that is not known.
 */
export type ProfileKind = 'faces' | 'whole' | 'curves' | null;

/**
 * What the profile rows tell their dialog: the rows moved (`order[i]` is
 * the old place of row `i`, -1 for a new one) — not on a fresh start,
 * {@link ProfileRows.reset} or {@link ProfileRows.seedKeep}, which the
 * dialog makes itself — and the labels changed.
 */
export type ProfileRowsHooks = {
  onRemap?: (order: number[]) => void;
  onRelabel?: () => void;
};

/** What Apply is told of a kept row in a create request: there is no statement to keep it from. */
const KEPT_IN_CREATE = 'A kept profile only exists while editing a statement.';

/**
 * The ordered profiles of a statement that takes them one argument each (a
 * loft's), for both result kinds. A solid fills each profile, so it takes
 * sketches and faces of bodies; a surface skins through each profile's
 * curves, so it takes sketches, curve objects, single edges of a sketch and
 * edges of bodies. The list is the same for both kinds: a row the kind on
 * show cannot take stays in its place and the dialog says so
 * ({@link kindRefusal}), so a change of kind never reorders the profiles
 * nor loses one.
 *
 * What a click means is the curve rows' rule ({@link OperandOptions}): an
 * edge of a curve object is the whole object — or the one curve it lies on,
 * where the object holds several, which a double-click grows to the whole
 * object — a sketch's wire the whole sketch — or, while
 * {@link entityPicking} is on, the one entity clicked — and an edge of a
 * body that edge. A whole object or a curve of one picked is a row of its
 * own, in the place of the rows of its whole or its parts it supersedes;
 * picked again, it goes. Edges of bodies are one profile while they
 * run on as one curve: an edge, or a group of them (a double-click's loop,
 * a right-click group), joins the last row when that row is edges and they
 * continue its chain, and starts a new row otherwise — so the edges of one
 * profile are picked one after another, and a loop or a chain picked whole
 * is a profile at once. An edge picked again leaves its row.
 *
 * Whole objects are addressed by call site and re-found after each render
 * — a curve of one by its place among the object's curves too; picked
 * faces and edges die with the render that minted their ids
 * ({@link setScene}). An edit opens on the statement's own arguments, one
 * kept row each ({@link seedKeep}), which move and go like any row; a list
 * holding them all in their order is untouched, and writes nothing.
 *
 * The rows call no viewer and draw nothing: the dialog renders
 * {@link chips}, routes the gestures in (as a {@link CurvePickTarget} for a
 * surface's curves) and reads the rows back as its requests name them.
 */
export class ProfileRows implements CurvePickTarget {
  private readonly catalogue: OperandOptions;
  private rows: ProfileRow[] = [];
  /** Edit mode: how many arguments the statement has; null in create mode. */
  private seeded: number | null = null;
  /** Edit mode: what the engine resolved each of the statement's arguments to; empty until it answers. */
  private keepSources: (SourceSlotRef | null)[] = [];
  /** A click on a sketch's wire is the entity clicked, not the sketch. */
  private picksEntities = false;
  /** Counts every change of the rows or of what a kept one resolved to. */
  private revisions = 0;

  /** `label` is the list's, which a refusal leads with. */
  constructor(label: string, private readonly hooks: ProfileRowsHooks = {}) {
    this.catalogue = new OperandOptions('curve', { label, sketchEntities: true });
  }

  /** How many profiles the list holds. */
  get count(): number {
    return this.rows.length;
  }

  /** A number that changes whenever the rows, or what a kept one resolved to, do: what derives from them is stale. */
  get revision(): number {
    return this.revisions;
  }

  /** Whether a click on a sketch's wire takes that one edge of the sketch, not the sketch whole. */
  get entityPicking(): boolean {
    return this.picksEntities;
  }

  /** Whether the scene offers an entity of a sketch a row could take on its own. */
  get offersEntities(): boolean {
    return this.catalogue.offersEntities;
  }

  /** Switch a click on a sketch's wire between one edge of the sketch (on) and the sketch whole (off). */
  setEntityPicking(on: boolean): void {
    this.picksEntities = on;
  }

  /** Create mode: no row. */
  reset(): void {
    this.seeded = null;
    this.keepSources = [];
    this.picksEntities = false;
    this.setRows([], { fresh: true });
  }

  /** Edit mode: the statement's own arguments, as written, a kept row each. */
  seedKeep(texts: readonly string[]): void {
    this.seeded = texts.length;
    this.keepSources = [];
    this.picksEntities = false;
    this.setRows(texts.map((label, sourceIndex): ProfileRow => ({ kind: 'kept', sourceIndex, label })), { fresh: true });
  }

  /** Edit mode: what the engine resolved each of the statement's arguments to, in the order written. */
  setKeepSources(sources: readonly (SourceSlotRef | null)[]): void {
    this.keepSources = [...sources];
    this.revisions++;
  }

  /** Whether the list is the statement's own: every argument kept, in its order. */
  get untouched(): boolean {
    return this.seeded !== null && this.rows.length === this.seeded
      && this.rows.every((row, index) => row.kind === 'kept' && row.sourceIndex === index);
  }

  /**
   * A new scene: the objects on offer rebuild, a row of a whole object
   * re-finds its statement (and goes when it is gone), and — with
   * `dropEntities` — picked faces and edges go, since the render minted new
   * ids. Answers which picks the user made were dropped.
   */
  setScene(sceneObjects: SceneObjectRender[], opts: { dropEntities: boolean }): { faces: boolean; edges: boolean } {
    this.catalogue.setScene(sceneObjects);
    const dropped = { faces: false, edges: false };
    // A row re-found is the same row, so the dialog's per-row state stays with it.
    this.setRows(this.rows.filter(row => {
      if (ProfileRows.isStatement(row)) {
        const match = this.catalogue.pickLike(row);
        if (match) {
          Object.assign(row, match);
        }
        return match !== undefined;
      }
      if (row.kind === 'kept' || !opts.dropEntities) {
        return true;
      }
      dropped[row.kind === 'face' ? 'faces' : 'edges'] = true;
      return false;
    }));
    void this.relabel();
    return dropped;
  }

  // -------------------------------------------------------------------------
  // Gestures
  // -------------------------------------------------------------------------

  /** A face clicked for a solid: a row of its own, or — picked again — gone. */
  takeFace(entity: SelectedEntity): void {
    const held = this.rows.findIndex(row => row.kind === 'face' && sameEntity(row.entity, entity));
    if (held >= 0) {
      this.remove(held);
    } else {
      this.setRows([...this.rows, { kind: 'face', entity }]);
    }
  }

  /**
   * The sketch or the curve made at `loc`, whole, as a row of its own: what
   * a solid's sketch pick is. Answers `held` when the list has it already,
   * and `ignored` when the scene does not offer it.
   */
  addObject(loc: { filePath: string; line: number }): 'taken' | 'held' | 'ignored' {
    const option = this.catalogue.optionAt(loc);
    if (!option) {
      return 'ignored';
    }
    if (this.rows.some(row => row.kind === 'object' && OperandOptions.sameOption(row.option, option))) {
      return 'held';
    }
    this.setRows([...this.rows, { kind: 'object', option }]);
    return 'taken';
  }

  /** A viewport click on a curve: a whole object or one curve of one as a row, an edge of a body into the edges of a profile. */
  takeClick(shapeId: string, sub: SubSelection): PickOutcome {
    const pick = this.catalogue.pickOfClick(shapeId, sub, this.picksEntities);
    if (!pick) {
      return 'ignored';
    }
    if ('message' in pick) {
      return pick;
    }
    if (pick.kind !== 'entity') {
      return this.toggle(pick);
    }
    const holder = this.rows.findIndex(row => row.kind === 'edges' && row.entities.some(held => sameEntity(held, pick.entity)));
    if (holder >= 0) {
      this.dropEdge(holder, pick.entity);
      return 'taken';
    }
    this.addEdges([pick.entity]);
    return 'taken';
  }

  /** A timeline row: a sketch's, an entity's (while entities are picked) or a curve's, whole, as a row — or gone, picked again. */
  takeRow(row: SceneObjectRender): PickOutcome {
    const pick = this.catalogue.pickOfRow(row, this.picksEntities);
    if (!pick) {
      return 'ignored';
    }
    if ('message' in pick) {
      return pick;
    }
    return pick.kind !== 'entity' ? this.toggle(pick) : 'ignored';
  }

  /** Whether a double-click or a right-click group on this pick grows the edges of a profile: an edge of a body does. */
  expands(shapeId: string, sub: SubSelection): boolean {
    return this.catalogue.takesAsItself(shapeId, sub);
  }

  /**
   * A double-click on an edge of a body (its two clicks have already
   * toggled the edge): its rim loop or its bucket is taken as a group. A
   * render that lands meanwhile drops the answer: its ids are stale. On one
   * curve of a curve object it is the whole object, a row in the place of
   * the object's curves held.
   */
  async takeDoubleClick(shapeId: string, sub: SubSelection, before?: SelectionBoundaryRef): Promise<PickOutcome> {
    const whole = this.catalogue.wholeOfDoubleClick(shapeId, sub);
    if (whole) {
      return this.holdsStatement(whole) >= 0 ? 'ignored' : this.place(whole);
    }
    if (sub?.type !== 'edge' || !this.expands(shapeId, sub)) {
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
   * A right-click group's members, or a double-click's expansion: the edges
   * of bodies among them that no row holds yet, as one group — the last
   * row's edges grown, when they continue its chain, or a profile of their
   * own. The ones a row holds stay where they are.
   */
  takeMembers(members: SelectedEntity[]): PickOutcome {
    const fresh = members.filter(member => member.sub.type === 'edge' && this.expands(member.shapeId, member.sub)
      && !this.rows.some(row => row.kind === 'edges' && row.entities.some(held => sameEntity(held, member))));
    if (fresh.length === 0) {
      return 'ignored';
    }
    this.addEdges(fresh);
    return 'taken';
  }

  /**
   * The selection made before the dialog opened, read as clicks would read
   * it and taken in place of any row: faces of bodies a row each; curve
   * objects a row each, and edges of bodies a row per connected chain, in
   * the order the selection named them — an edge of a curve object that
   * holds several curves names the one it lies on. Nothing is taken from a
   * selection that holds faces beside curves, anything else (a vertex, an
   * object the scene cannot name), a fork, an edge whose line the scene
   * does not draw — nor, with `loneProfile` false, one that makes a single
   * profile: the dialog may mean it for another of its slots (a guide).
   * Answers the kind the rows taken are profiles of, or null when nothing
   * was taken.
   */
  open(selection: readonly SelectedEntity[], opts: { loneProfile?: boolean } = {}): ResultKind | null {
    const faces = selection.filter(entity => entity.sub.type === 'face');
    if (faces.length > 0) {
      return faces.length === selection.length ? this.openOn(faces.map((entity): ProfileRow => ({ kind: 'face', entity })), 'solid', opts) : null;
    }
    const placed: { at: number; row: ProfileRow }[] = [];
    const loose: { at: number; entity: SelectedEntity }[] = [];
    for (const [at, entity] of selection.entries()) {
      const pick = entity.sub.type === 'vertex' ? null : this.catalogue.pickOfClick(entity.shapeId, entity.sub, false);
      if (!pick || 'message' in pick) {
        return null;
      }
      if (pick.kind === 'entity') {
        loose.push({ at, entity: pick.entity });
      } else if (!placed.some(({ row }) => ProfileRows.isStatement(row) && OperandOptions.same(row, pick))) {
        placed.push({ at, row: pick });
      }
    }
    const lines = loose.map(({ entity }) => entityEdgeLine(entity, this.catalogue.sceneObjects));
    if (!lines.every((line): line is EdgeLine => line !== null)) {
      return null;
    }
    for (const chain of edgeChains(lines)) {
      if (chain.shape === 'forked') {
        return null;
      }
      const members = chain.members.map(index => loose[index]);
      placed.push({ at: Math.min(...members.map(member => member.at)), row: { kind: 'edges', entities: members.map(member => member.entity) } });
    }
    return this.openOn(placed.sort((a, b) => a.at - b.at).map(({ row }) => row), 'surface', opts);
  }

  /** Take the row at `index` out. */
  remove(index: number): void {
    if (index >= 0 && index < this.rows.length) {
      this.setRows(this.rows.filter((_, i) => i !== index));
    }
  }

  /** Move the row at `from` to place `to`: the order is the statement's argument order. */
  reorder(from: number, to: number): void {
    if (from === to || from < 0 || to < 0 || from >= this.rows.length || to >= this.rows.length) {
      return;
    }
    const rows = [...this.rows];
    const [moved] = rows.splice(from, 1);
    rows.splice(to, 0, moved);
    this.setRows(rows);
  }

  // -------------------------------------------------------------------------
  // Reading the rows
  // -------------------------------------------------------------------------

  /** The rows as chips, in argument order: a statement's own label and its line (one curve's `Curve 2 · ic`), a face or edges as picked, a kept argument as written. */
  chips(): PickSlotChip[] {
    return this.rows.map(row => {
      if (ProfileRows.isStatement(row)) {
        return sourceChip(pickSource(row));
      }
      if (row.kind === 'face') {
        return { label: 'Picked face' };
      }
      if (row.kind === 'edges') {
        return { label: row.entities.length === 1 ? 'Picked edge' : `Picked edges (${row.entities.length})` };
      }
      return { label: row.label };
    });
  }

  /** What the rows light in the viewport: faces and edges as themselves, objects by their curves, kept arguments as what they resolved to. */
  highlight(): OperandHighlight {
    const lit: OperandHighlight = { entities: [], wireIds: [], shapeIds: [] };
    for (const pick of this.rows.flatMap(row => this.picksOf(row) ?? [])) {
      this.catalogue.light(pick, lit);
    }
    return lit;
  }

  /**
   * Whether a row names the statement at `loc`: a sketch or a curve whole,
   * the sketch one of its entities is drawn in, the curve object one of its
   * curves is of, or a kept argument the engine resolved to it.
   */
  names(loc: { filePath: string; line: number }): boolean {
    return this.rows.some(row => (this.picksOf(row) ?? []).some(pick => pick.kind !== 'entity'
      && [pick.option, pick.option.sketch].some(option => option && option.filePath === loc.filePath && option.line === loc.line)));
  }

  /** The first sketch a row holds whole: where a new statement lands. */
  firstSketch(): SourceLocation | null {
    const row = this.rows.find(row => row.kind === 'object' && row.option.row.type === 'sketch' && !row.option.sketch);
    return row?.kind === 'object' ? { filePath: row.option.filePath, line: row.option.line, column: row.option.column } : null;
  }

  /**
   * What the profile at `index` is ({@link ProfileKind}), as far as the
   * scene and the engine tell; null while a kept argument is not resolved,
   * which is left to the engine.
   */
  kindAt(index: number): ProfileKind {
    const picks = this.picksOf(this.rows[index]);
    if (!picks || picks.length === 0) {
      return null;
    }
    if (picks.every(pick => pick.kind === 'entity' && pick.entity.sub.type === 'face')) {
      return 'faces';
    }
    if (picks.length === 1 && picks[0].kind === 'object' && !picks[0].option.sketch) {
      return this.rows[index].kind === 'kept' || picks[0].option.row.type === 'sketch' ? 'whole' : 'curves';
    }
    return picks.every(pick => pick.kind !== 'entity' || pick.entity.sub.type === 'edge') ? 'curves' : null;
  }

  /**
   * Why the result kind on show cannot be made from the rows, or null: the
   * first profile that is faces for a surface, or curves for a solid.
   * Whether a statement held whole encloses anything a solid fills is the
   * engine's to say.
   */
  kindRefusal(kind: ResultKind): string | null {
    for (const index of this.rows.keys()) {
      const what = this.kindAt(index);
      if (kind === 'surface' && what === 'faces') {
        return `Profile ${index + 1} is a face, and a surface is made from curves. Take it off, or choose Solid.`;
      }
      if (kind === 'solid' && what === 'curves') {
        return `Profile ${index + 1} is a curve, and a solid fills what its profiles enclose. Take it off, or choose Surface.`;
      }
    }
    return null;
  }

  /**
   * Whether the profile at `index` is a closed loop or one open curve, read
   * off the edge lines the scene draws ({@link curveClosure}); a face is
   * closed. Null when that cannot be told: a kept argument not resolved, a
   * line the scene does not carry, several runs of curves or a fork.
   */
  closureAt(index: number): ProfileClosure {
    const picks = this.picksOf(this.rows[index]);
    if (!picks || picks.length === 0) {
      return null;
    }
    if (picks.every(pick => pick.kind === 'entity' && pick.entity.sub.type === 'face')) {
      return 'closed';
    }
    const lines: EdgeLine[] = [];
    for (const pick of picks) {
      const own = this.catalogue.linesOf(pick);
      if (!own) {
        return null;
      }
      lines.push(...own);
    }
    return curveClosure(lines);
  }

  /** The first profile that is one open curve, from 0, or null when none is known to be. */
  firstOpen(): number | null {
    const index = [...this.rows.keys()].find(i => this.closureAt(i) === 'open');
    return index ?? null;
  }

  /**
   * The rows as a create request names them, or the message blocking it: a
   * sketch or a curve by its statement, an entity of a sketch through its
   * sketch, a face or the edges of a profile — one curve of a curve
   * object's among them — by their viewport addresses.
   */
  createRefs(): LoftProfileRef[] | { error: string } {
    const refs: LoftProfileRef[] = [];
    for (const row of this.rows) {
      if (row.kind === 'kept') {
        return { error: KEPT_IN_CREATE };
      }
      const ref = this.refOf(row);
      if ('error' in ref) {
        return ref;
      }
      refs.push(ref);
    }
    return refs;
  }

  /**
   * The rows as an edit names them, or the message blocking it: none
   * (undefined) while the list is the statement's own, untouched; otherwise
   * every row, a kept argument by its place in the statement.
   */
  editRefs(): { profiles: LoftEditProfileRef[] | undefined } | { error: string } {
    if (this.untouched) {
      return { profiles: undefined };
    }
    const profiles: LoftEditProfileRef[] = [];
    for (const row of this.rows) {
      const ref = row.kind === 'kept' ? { kind: 'verbatim' as const, sourceIndex: row.sourceIndex } : this.refOf(row);
      if ('error' in ref) {
        return ref;
      }
      profiles.push(ref);
    }
    return { profiles };
  }

  /** Whether a row holds picked geometry — faces or edges, one curve's among them, written against an edit's scene before the statement. */
  get picksGeometry(): boolean {
    return this.rows.some(row => row.kind === 'face' || row.kind === 'edges' || row.kind === 'curve');
  }

  /**
   * The profile at `index` as a preview addresses it: a statement by its
   * call site (an entity of a sketch by its own line), faces or edges by
   * their viewport addresses, a kept argument as what the engine resolved it
   * to. Null while it cannot be: a sketch with nothing drawn, an argument
   * not resolved yet, or one the preview cannot stand in for.
   */
  sectionAt(index: number): GhostSectionRef | null {
    const row = this.rows[index];
    if (row?.kind === 'object') {
      return row.option.hasGeometry ? { kind: 'sketch', filePath: row.option.filePath, line: row.option.line } : null;
    }
    if (row?.kind === 'face') {
      return row.entity.sub.type === 'face' ? { kind: 'faces', entities: [{ shapeId: row.entity.shapeId, index: row.entity.sub.index }] } : null;
    }
    if (row?.kind === 'edges' || row?.kind === 'curve') {
      return ProfileRows.entitiesSection(ProfileRows.edgesOf(row));
    }
    const source = row ? this.keepSources[row.sourceIndex] : undefined;
    if (source?.kind === 'sketch') {
      return { kind: 'sketch', filePath: source.filePath, line: source.line };
    }
    return source?.kind === 'entities' ? ProfileRows.entitiesSection(source.entities) : null;
  }

  /** Every profile as a preview addresses it, in order, or null when one of them cannot be: a subset would loft another surface. */
  sections(): GhostSectionRef[] | null {
    const sections: GhostSectionRef[] = [];
    for (const index of this.rows.keys()) {
      const section = this.sectionAt(index);
      if (!section) {
        return null;
      }
      sections.push(section);
    }
    return sections;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /** Replace the rows, telling the dialog where each came from — unless `fresh`, a start it makes itself. */
  private setRows(rows: ProfileRow[], opts: { fresh?: boolean } = {}): void {
    const order = rows.map(row => this.rows.indexOf(row));
    this.rows = rows;
    this.revisions++;
    if (!opts.fresh) {
      this.hooks.onRemap?.(order);
    }
  }

  /** Name the options after their variables; the rows re-find theirs, and the dialog repaints. */
  private async relabel(): Promise<void> {
    if (!await this.catalogue.relabel()) {
      return;
    }
    for (const row of this.rows) {
      if (ProfileRows.isStatement(row)) {
        Object.assign(row, this.catalogue.pickLike(row) ?? {});
      }
    }
    this.revisions++;
    this.hooks.onRelabel?.();
  }

  /** The rows a selection was read as, in place of any, unless a single profile is not to be taken. */
  private openOn(rows: ProfileRow[], kind: ResultKind, opts: { loneProfile?: boolean }): ResultKind | null {
    if (rows.length === 0 || (rows.length === 1 && opts.loneProfile === false)) {
      return null;
    }
    this.setRows(rows);
    return kind;
  }

  /** A whole object or a curve of one picked: {@link place}d — or, held already, gone. */
  private toggle(pick: StatementPick): PickOutcome {
    const held = this.holdsStatement(pick);
    if (held >= 0) {
      this.remove(held);
      return 'taken';
    }
    return this.place(pick);
  }

  /**
   * A whole object or a curve of one as a row of its own at the end — or in
   * the place of the first row it supersedes, the others going: its whole
   * held, for an entity of a sketch or a curve of an object; its parts, for
   * the whole.
   */
  private place(pick: StatementPick): PickOutcome {
    const superseded = (row: ProfileRow) => ProfileRows.isStatement(row) && OperandOptions.supersedes(pick, row);
    const first = this.rows.findIndex(superseded);
    const row: ProfileRow = { ...pick };
    if (first < 0) {
      this.setRows([...this.rows, row]);
    } else {
      this.setRows(this.rows.flatMap((other, index) => index === first ? [row] : superseded(other) ? [] : [other]));
    }
    return 'taken';
  }

  /** The row that holds `pick`, taken the same way, or -1. */
  private holdsStatement(pick: StatementPick): number {
    return this.rows.findIndex(row => ProfileRows.isStatement(row) && OperandOptions.same(row, pick));
  }

  /** A row that names a statement: a whole object, one entity of a sketch, one curve of a curve object. */
  private static isStatement(row: ProfileRow): row is StatementPick {
    return row.kind === 'object' || row.kind === 'curve';
  }

  /** The edges of a profile picked as edges — of bodies, or the one curve of a curve object. */
  private static edgesOf(row: Extract<ProfileRow, { kind: 'edges' | 'curve' }>): SelectedEntity[] {
    return row.kind === 'curve' ? curveEntities(row) : row.entities;
  }

  /** Edges picked together: the last row grows by them when it is edges they continue, else they are a profile of their own. */
  private addEdges(entities: SelectedEntity[]): void {
    const last = this.rows.at(-1);
    if (last?.kind === 'edges' && this.continues(last.entities, entities)) {
      last.entities = [...last.entities, ...entities];
      this.setRows([...this.rows]);
      return;
    }
    this.setRows([...this.rows, { kind: 'edges', entities }]);
  }

  /**
   * Whether `more` carries on the curve `held` makes: together they are one
   * chain, open or closed, with no fork. Edges whose lines the scene does
   * not draw are taken to carry on — they were picked one after another.
   */
  private continues(held: readonly SelectedEntity[], more: readonly SelectedEntity[]): boolean {
    const lines = [...held, ...more].map(entity => entityEdgeLine(entity, this.catalogue.sceneObjects));
    if (!lines.every((line): line is EdgeLine => line !== null)) {
      return true;
    }
    const chains = edgeChains(lines);
    return chains.length === 1 && chains[0].shape !== 'forked';
  }

  /** An edge picked again leaves its row; the row goes with its last edge. */
  private dropEdge(index: number, entity: SelectedEntity): void {
    const row = this.rows[index];
    if (row.kind !== 'edges') {
      return;
    }
    const left = row.entities.filter(held => !sameEntity(held, entity));
    if (left.length === 0) {
      this.remove(index);
      return;
    }
    row.entities = left;
    this.setRows([...this.rows]);
  }

  /** What a row stands for in this scene, as picks: itself, or a kept argument as what the engine resolved it to (null while it is not). */
  private picksOf(row: ProfileRow | undefined): ScenePick[] | null {
    if (!row) {
      return null;
    }
    if (ProfileRows.isStatement(row)) {
      return [row];
    }
    if (row.kind === 'face') {
      return [{ kind: 'entity', entity: row.entity }];
    }
    if (row.kind === 'edges') {
      return row.entities.map((entity): ScenePick => ({ kind: 'entity', entity }));
    }
    const source = this.keepSources[row.sourceIndex] ?? null;
    if (source?.kind === 'entities' && source.entities.length > 0) {
      return source.entities.map((entity): ScenePick => ({ kind: 'entity', entity: { shapeId: entity.shapeId, sub: entity.sub } }));
    }
    return this.catalogue.resolve(source);
  }

  /** A row the user picked, as a request names it, or the message blocking it. */
  private refOf(row: Exclude<ProfileRow, { kind: 'kept' }>): LoftProfileRef | { error: string } {
    if (row.kind === 'face') {
      return { kind: 'face', entity: row.entity };
    }
    if (row.kind === 'edges' || row.kind === 'curve') {
      return { kind: 'edges', entities: ProfileRows.edgesOf(row) };
    }
    const { option } = row;
    if (!option.hasGeometry) {
      return { error: `Nothing is drawn in "${option.label}" yet.` };
    }
    const at = (of: OperandOption): SketchSourceRef => ({ filePath: of.filePath, line: of.line, column: of.column });
    return option.sketch
      ? { kind: 'sketch-entity', sketch: at(option.sketch), entity: at(option) }
      : { kind: 'sketch', ...at(option) };
  }

  /** Picks of one kind as the preview's section: faces, or edges; null for a mix or none. */
  private static entitiesSection(entities: readonly { shapeId: string; sub: { type: string; index: number } }[]): GhostSectionRef | null {
    const type = entities[0]?.sub.type;
    if ((type !== 'face' && type !== 'edge') || entities.some(entity => entity.sub.type !== type)) {
      return null;
    }
    return { kind: type === 'face' ? 'faces' : 'edges', entities: entities.map(entity => ({ shapeId: entity.shapeId, index: entity.sub.index })) };
  }
}
