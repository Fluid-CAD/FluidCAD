import { fetchSketchNames, type SourceSlotRef } from '../../api';
import { edgeChains, shapeEdgeLines, type EdgeLine } from '../../helpers/edge-chains';
import { sameEntity } from '../../helpers/entities';
import { faceCountOf, holdsSurface, modelShapeIdsOf, modelShapesOf } from '../../helpers/scene-utils';
import type { SceneObjectRender, SubSelection } from '../../types';
import type { SelectedEntity } from '../../viewer';
import { ShapeLabels } from '../../../../lib/rendering/shape-labels.js';
import { consumedLabel, consumerName } from './consumed-option';
import {
  collectWireSources, labelWithSketchNames, resolveWireByShapeId, resolveWireRow, sketchWireShapeIds,
  wireEdgeLines, type SketchProfileOption,
} from './sketch-profiles';

/**
 * The entities of a sketch that can stand as a curve of their own: the
 * statements the server names through the sketch's return value
 * (`s.geometries.l1`). A shape drawn by one statement as several edges — a
 * rectangle, a slot, a polygon — has no such name for one of its sides, and
 * neither has the outcome of an operation (an offset, a projection): a
 * click on one of those stands for its sketch. A split's cut takes the same
 * entities as the edges it sweeps out of their sketch.
 */
export const ENTITY_TYPES: ReadonlySet<string> = new Set(['line', 'arc', 'circle', 'ellipse', 'eArc', 'bezier', 'spline']);

/** What an operand row collects: curves, or surfaces. */
export type OperandKind = 'curve' | 'surface';

/** A whole object a pick can name, by call site. */
export type OperandOption = {
  label: string;
  filePath: string;
  line: number;
  column: number;
  /** The feature that hid it in this world; a row reveals it while it holds it. */
  consumer?: string;
  /** False while a sketch has nothing drawn. */
  hasGeometry: boolean;
  /** Its row in this render: the sketch, the curve object, the first row holding the surface. */
  row: SceneObjectRender;
  /** One entity of a sketch on its own: the sketch it is drawn in. A whole object has none. */
  sketch?: OperandOption;
};

/**
 * One surface body of a statement that holds several — a piece a split
 * left — taken on its own. It is sent as its faces, one face pick each, and
 * the server names it through its statement (`sp.front()`, `sp.back()`).
 */
export type PieceOption = {
  /** The body's shape id in this render. */
  shapeId: string;
  /** How many faces the body has: a pick of it is one face pick per face. */
  faces: number;
  /** "Surface 9 · Split 2": the body's Shapes-panel label and its statement's name. */
  label: string;
  /** The statement holding it, as a whole object. */
  owner: OperandOption;
};

/** A pick the user made, or what a kept element stands for in the scene. */
export type ScenePick =
  | { kind: 'object'; option: OperandOption }
  | { kind: 'entity'; entity: SelectedEntity }
  | { kind: 'piece'; piece: PieceOption };

/** What a click on a sub-shape stands for: a whole object, by the statement that made it, one surface body of it, or the edge or face itself. */
type Clicked =
  | { kind: 'object'; row: SceneObjectRender; loc: { filePath: string; line: number } }
  | { kind: 'piece'; piece: PieceOption }
  /** One entity of a sketch on its own, while entities are picked. */
  | { kind: 'entity-object'; option: OperandOption }
  | { kind: 'entity'; entity: SelectedEntity };

/** What a pick lights in the viewport. */
export type OperandHighlight = {
  /** Picked edges and faces. */
  entities: SelectedEntity[];
  /** The wires of the sketches and curve objects held whole. */
  wireIds: string[];
  /** Every body and curve of the surface holders held whole. */
  shapeIds: string[];
};

/**
 * The whole objects a row of operand picks can name in one scene, and what
 * a click, a timeline row or a selection made before the dialog opened
 * stands for among them. What a click means is the same in every row that
 * takes curves or surfaces, so it is decided here:
 *
 * - for **curves**, an edge of a curve object (a helix, a curve tool's
 *   result, a loaded curve) or a sketch's wire is the whole object, an edge
 *   of a solid or a surface is that edge, and the timeline row of a sketch
 *   or a curve object is that object;
 * - for **surfaces**, a face of a surface is the whole object holding it, a
 *   face of a solid is that face, and the timeline row of an object holding
 *   a surface is that object. Where the object holds several surface bodies
 *   — the pieces a split leaves — a face of one is that body alone, a
 *   {@link PieceOption}; the object's row is still all of them.
 *
 * Which rows are curve objects and which hold a surface is asked of what
 * the scene rows hold (`isCurveObject`, `holdsSurface`), so a tool that
 * leaves one is taken without being listed. Whole objects are addressed by
 * call site, so a pick of one re-finds its option after each render
 * ({@link optionLike}). With `sketchEntities`, a curve catalogue also offers
 * each entity of a sketch that draws a curve of its own, by its own
 * statement — what a click on a sketch's wire stands for while a row picks
 * entities. With `vertices`, a curve catalogue takes a vertex as itself too
 * (a fill's guide points). With `facesOnly`, a surface catalogue takes every
 * face as that face, a surface's included, and no timeline row (the faces a
 * fill is continuous with): the whole surfaces stay on offer only for what a
 * statement already names.
 *
 * It holds no picks and draws nothing: the rows that take picks
 * ({@link OperandSlotControl}, the profile rows of an ordered list) ask it.
 */
export class OperandOptions {
  private scene: SceneObjectRender[] = [];
  private options: OperandOption[] = [];
  /** The entities of the sketches on offer, each by its own statement; none unless the catalogue takes them. */
  private entityOptions: OperandOption[] = [];
  /** The surface bodies of the statements holding several, each on its own; none for a curve catalogue. */
  private pieces: PieceOption[] = [];
  /** A curve catalogue's options as the wire-source collector gave them, for the name lookup. */
  private wireSources: SketchProfileOption[] = [];

  /**
   * `label` is the row's, which a refusal leads with; `sketchEntities` offers
   * a curve catalogue's single entities of sketches, `vertices` has it take
   * vertices, and `facesOnly` has a surface catalogue take single faces alone.
   */
  constructor(
    readonly kind: OperandKind,
    private readonly opts: { label: string; sketchEntities?: boolean; vertices?: boolean; facesOnly?: boolean },
  ) {}

  /** A click on a vertex is taken, as that vertex. */
  get takesVertices(): boolean {
    return this.kind === 'curve' && this.opts.vertices === true;
  }

  /** Every face is taken as that face, and no surface whole. */
  get takesFacesOnly(): boolean {
    return this.kind === 'surface' && this.opts.facesOnly === true;
  }

  /** Whether the catalogue takes a sub-shape of this type as itself: an edge (and a vertex, when it takes them) for curves, a face for surfaces. */
  takes(type: 'edge' | 'face' | 'vertex'): boolean {
    return this.kind === 'curve' ? type === 'edge' || (type === 'vertex' && this.takesVertices) : type === 'face';
  }

  /** The scene the options were collected from. */
  get sceneObjects(): SceneObjectRender[] {
    return this.scene;
  }

  /** Whether the scene offers an entity of a sketch a row could take on its own. */
  get offersEntities(): boolean {
    return this.entityOptions.length > 0;
  }

  /** A new scene: the options rebuild. */
  setScene(sceneObjects: SceneObjectRender[]): void {
    this.scene = sceneObjects;
    this.options = this.collectOptions();
    this.entityOptions = this.collectEntityOptions();
    this.pieces = this.collectPieces();
  }

  /**
   * Name the options after the variables their statements are bound to; an
   * unbound statement keeps its timeline name. The lookup is async: answers
   * whether it renamed them, false when the scene moved on meanwhile or
   * there was nothing to name.
   */
  async relabel(): Promise<boolean> {
    if (this.kind === 'surface') {
      return this.relabelSurfaces();
    }
    if (this.wireSources.length === 0) {
      return false;
    }
    const sources = this.wireSources;
    const labeled = await labelWithSketchNames(sources);
    if (this.wireSources !== sources) {
      return false;
    }
    this.options = this.wireOptions(labeled);
    this.entityOptions = this.collectEntityOptions();
    return true;
  }

  /** The whole object made at `loc`, when the scene offers it. */
  optionAt(loc: { filePath: string; line: number }): OperandOption | undefined {
    return this.options.find(option => option.filePath === loc.filePath && option.line === loc.line);
  }

  /** The entity of a sketch drawn at `loc`, when the catalogue takes entities and the scene offers it. */
  entityOptionAt(loc: { filePath: string; line: number }): OperandOption | undefined {
    return this.entityOptions.find(option => option.filePath === loc.filePath && option.line === loc.line);
  }

  /** This scene's option for what `held` is: the same statement, whole or as an entity. */
  optionLike(held: OperandOption): OperandOption | undefined {
    return held.sketch ? this.entityOptionAt(held) : this.optionAt(held);
  }

  /** A pick as this scene offers it: a whole object re-found by its statement (undefined when gone), an entity or a piece as it is. */
  pickLike(pick: ScenePick): ScenePick | undefined {
    if (pick.kind !== 'object') {
      return pick;
    }
    const match = this.optionLike(pick.option);
    return match ? { kind: 'object', option: match } : undefined;
  }

  /** Every row at a statement: a copy's clones carry its call site. */
  rowsAt(loc: { filePath: string; line: number }): SceneObjectRender[] {
    return this.scene.filter(obj => obj.sourceLocation?.filePath === loc.filePath && obj.sourceLocation.line === loc.line);
  }

  /**
   * What a click on a sub-shape stands for, by the catalogue's kind: for
   * curves, an edge of a curve object or a sketch's wire stands for the
   * whole object — or, with `entityPicking`, a sketch's wire for the one
   * entity drawn there — and an edge that has no statement to name is the
   * edge; for surfaces, a face of a surface stands for the whole object
   * holding it — for its body alone where the object holds several, or for
   * itself in a catalogue of faces only — and a face of a solid is the face.
   * A vertex is itself where the catalogue takes them.
   * A whole object is refused when the scene cannot name it. Null for what
   * the kind does not take.
   */
  pickOfClick(shapeId: string, sub: SubSelection, entityPicking: boolean): ScenePick | { message: string } | null {
    const clicked = this.clicked(shapeId, sub, entityPicking);
    if (!clicked) {
      return null;
    }
    if (clicked.kind === 'object') {
      return this.objectPick(clicked.row, clicked.loc);
    }
    return clicked.kind === 'entity-object' ? { kind: 'object', option: clicked.option } : clicked;
  }

  /**
   * What a timeline row stands for: with `entityPicking`, an entity of a
   * sketch on offer is that entity; otherwise, by the kind, a sketch (or one
   * of its entities) or a curve object for curves, an object holding a
   * surface for surfaces — refused when the scene cannot name it. Null for
   * a row of no such thing, and for every row in a catalogue of faces only.
   */
  pickOfRow(row: SceneObjectRender, entityPicking: boolean): ScenePick | { message: string } | null {
    const entity = entityPicking ? this.entityOptionOf(row) : undefined;
    if (entity) {
      return { kind: 'object', option: entity };
    }
    const source = this.kind === 'curve'
      ? resolveWireRow(row, this.scene)
      : holdsSurface(row) && !this.takesFacesOnly ? row : undefined;
    return source?.sourceLocation ? this.objectPick(source, source.sourceLocation) : null;
  }

  /**
   * Whether a click on this sub-shape is taken as the edge or the face
   * itself — an edge of a solid or a surface for curves, a face of a solid
   * (any face, in a catalogue of faces only) for surfaces — and so can be
   * grown by a double-click or a right-click group. A pick that stands for a
   * whole object is whole already, and a vertex grows nothing.
   */
  takesAsItself(shapeId: string, sub: SubSelection): boolean {
    if (!sub) {
      return false;
    }
    if (this.kind === 'curve') {
      return sub.type === 'edge' && !resolveWireByShapeId(shapeId, this.scene)?.sourceLocation;
    }
    return sub.type === 'face' && (this.takesFacesOnly || !this.surfaceHolder(shapeId)?.sourceLocation);
  }

  /**
   * What a kept element of a statement stands for in this scene, as picks:
   * the statement it names — whole, or one entity of a sketch — the piece
   * its faces make up when they are every face of one ({@link pieceOf}), or
   * the edges, faces or vertices its selection resolved to. Null when
   * nothing here can stand in for it (an expression, a statement the scene
   * does not offer).
   */
  resolve(ref: SourceSlotRef | null): ScenePick[] | null {
    if (ref?.kind === 'sketch') {
      const option = this.optionAt(ref) ?? this.entityOptionAt(ref);
      return option ? [{ kind: 'object', option }] : null;
    }
    const piece = ref?.kind === 'entities' ? this.pieceOf(ref.entities) : undefined;
    if (piece) {
      return [{ kind: 'piece', piece }];
    }
    if (ref?.kind === 'entities' && ref.entities.length > 0) {
      const picks: ScenePick[] = [];
      for (const entity of ref.entities) {
        if (!this.takes(entity.sub.type)) {
          return null;
        }
        picks.push({ kind: 'entity', entity: { shapeId: entity.shapeId, sub: entity.sub } });
      }
      return picks;
    }
    return null;
  }

  /**
   * What a pick lights, added to `lit`: an entity itself, a whole object
   * every body and curve it holds — a sketch's or a curve's wires, one
   * entity's own shapes.
   */
  light(pick: ScenePick, lit: OperandHighlight): void {
    if (pick.kind === 'entity') {
      lit.entities.push(pick.entity);
    } else if (pick.kind === 'piece') {
      lit.shapeIds.push(pick.piece.shapeId);
    } else if (pick.option.sketch) {
      lit.wireIds.push(...OperandOptions.drawnShapeIds(pick.option.row));
    } else if (this.kind === 'curve') {
      lit.wireIds.push(...sketchWireShapeIds(pick.option, this.scene));
    } else {
      lit.shapeIds.push(...this.rowsAt(pick.option).flatMap(row => modelShapeIdsOf(row, this.scene)));
    }
  }

  /**
   * Every edge a whole object's curves render, as the scene draws them — a
   * sketch's or a curve's wires, one entity's own — what tells whether it is
   * open or closed; null when one of them carries no line to read.
   */
  edgeLines(option: OperandOption): EdgeLine[] | null {
    if (!option.sketch) {
      return wireEdgeLines(option, this.scene);
    }
    const ids = new Set(OperandOptions.drawnShapeIds(option.row));
    const lines = [...(option.row.sceneShapes ?? []), ...(option.row.hiddenShapes ?? [])]
      .filter(shape => shape.shapeId !== undefined && ids.has(shape.shapeId))
      .map(shapeEdgeLines);
    return lines.length > 0 && lines.every((line): line is EdgeLine[] => line !== null) ? lines.flat() : null;
  }

  /**
   * The entities of a sketch that run on from `option`, one of them, end to
   * end — the chain or the closed loop it is drawn in, itself included, in
   * the order the sketch draws them. Only itself when its line cannot be
   * read, or where the chain it lies in forks.
   */
  entityChain(option: OperandOption): OperandOption[] {
    const siblings = this.entityOptions.filter(other => other.sketch !== undefined && option.sketch !== undefined
      && OperandOptions.sameOption(other.sketch, option.sketch));
    const own = siblings.findIndex(other => OperandOptions.sameOption(other, option));
    const lines = siblings.map(sibling => this.edgeLines(sibling));
    if (own < 0 || lines.some(line => line === null)) {
      return [option];
    }
    // An entity of several edges (a rectangle) stands in the chain by each of them.
    const owners = lines.flatMap((line, sibling) => line!.map(() => sibling));
    const chain = edgeChains(lines.flatMap(line => line!)).find(candidate => candidate.members.some(member => owners[member] === own));
    return chain && chain.shape !== 'forked'
      ? [...new Set(chain.members.map(member => owners[member]))].sort((a, b) => a - b).map(sibling => siblings[sibling])
      : [option];
  }

  /** The same object, piece or entity, taken the same way. */
  static same(a: ScenePick, b: ScenePick): boolean {
    if (a.kind === 'entity' && b.kind === 'entity') {
      return sameEntity(a.entity, b.entity);
    }
    if (a.kind === 'piece' && b.kind === 'piece') {
      return a.piece.shapeId === b.piece.shapeId;
    }
    return a.kind === 'object' && b.kind === 'object' && OperandOptions.sameOption(a.option, b.option);
  }

  /**
   * The faces of a picked piece, one face pick each — how the requests
   * carry it; nothing for any other pick.
   */
  static pieceFaces(pick: ScenePick): SelectedEntity[] {
    return pick.kind === 'piece'
      ? Array.from({ length: pick.piece.faces }, (_, index): SelectedEntity => ({ shapeId: pick.piece.shapeId, sub: { type: 'face', index } }))
      : [];
  }

  /** The same statement, taken the same way: whole, or as one entity of its sketch. */
  static sameOption(a: OperandOption, b: OperandOption): boolean {
    return a.filePath === b.filePath && a.line === b.line && (a.sketch === undefined) === (b.sketch === undefined);
  }

  /**
   * Whether a new pick takes the place of something held: an entity of a
   * sketch that of its sketch held whole, and a sketch that of its
   * entities held one by one; a piece that of its statement held whole, and
   * a statement that of its pieces.
   */
  static supersedes(pick: ScenePick, held: ScenePick): boolean {
    if (pick.kind === 'piece' && held.kind === 'object') {
      return OperandOptions.sameOption(pick.piece.owner, held.option);
    }
    if (pick.kind === 'object' && held.kind === 'piece') {
      return OperandOptions.sameOption(pick.option, held.piece.owner);
    }
    if (pick.kind !== 'object' || held.kind !== 'object') {
      return false;
    }
    const sketchOf = (option: OperandOption) => option.sketch ?? null;
    const [mine, theirs] = [sketchOf(pick.option), sketchOf(held.option)];
    if (mine && !theirs) {
      return OperandOptions.sameOption(mine, held.option);
    }
    return !mine && theirs !== null && OperandOptions.sameOption(pick.option, theirs);
  }

  /** The ids of the shapes a row draws, hidden ones included, construction and meta shapes left out. */
  static drawnShapeIds(row: SceneObjectRender): string[] {
    return [...(row.sceneShapes ?? []), ...(row.hiddenShapes ?? [])]
      .flatMap(shape => !shape.isMetaShape && !shape.isGuide && shape.shapeId ? [shape.shapeId] : []);
  }

  private clicked(shapeId: string, sub: SubSelection, entityPicking: boolean): Clicked | null {
    if (!sub) {
      return null;
    }
    if (this.kind === 'curve') {
      if (sub.type === 'vertex' && this.takesVertices) {
        return { kind: 'entity', entity: { shapeId, sub } };
      }
      if (sub.type !== 'edge' && sub.type !== 'sketch') {
        return null;
      }
      const entity = entityPicking ? this.entityOptionOfShape(shapeId) : undefined;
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
    const holder = this.takesFacesOnly ? undefined : this.surfaceHolder(shapeId);
    if (holder?.sourceLocation) {
      const piece = this.pieceAt(shapeId);
      return piece ? { kind: 'piece', piece } : { kind: 'object', row: holder, loc: holder.sourceLocation };
    }
    return { kind: 'entity', entity: { shapeId, sub } };
  }

  /**
   * What a hover over a sub-shape lights, where a click takes more than the
   * face under the cursor: the bodies a click on a face of a surface takes —
   * its piece, or every body of the object holding it. Null where a click
   * takes the face, the edge or the wire itself, which the hover lights as
   * it always does.
   */
  hoverBodies(shapeId: string, sub: SubSelection): string[] | null {
    if (this.kind !== 'surface' || sub?.type !== 'face') {
      return null;
    }
    const clicked = this.clicked(shapeId, sub, false);
    if (clicked?.kind === 'piece') {
      return [clicked.piece.shapeId];
    }
    if (clicked?.kind === 'object') {
      return this.rowsAt(clicked.loc).flatMap(row => modelShapeIdsOf(row, this.scene));
    }
    return null;
  }

  /** The piece a face of `shapeId` belongs to, when its statement holds several surface bodies. */
  private pieceAt(shapeId: string): PieceOption | undefined {
    return this.pieces.find(piece => piece.shapeId === shapeId);
  }

  /**
   * The piece `entities` make up when they are every face of one, each
   * once: how an argument naming a piece (`sp.front()`) resolves.
   */
  private pieceOf(entities: readonly { shapeId: string; sub: { type: string; index: number } }[]): PieceOption | undefined {
    const piece = entities.length > 0 ? this.pieceAt(entities[0].shapeId) : undefined;
    if (!piece || entities.length !== piece.faces) {
      return undefined;
    }
    const faces = new Set(entities.map(entity => entity.shapeId === piece.shapeId && entity.sub.type === 'face' ? entity.sub.index : -1));
    return faces.size === piece.faces && [...faces].every(index => index >= 0 && index < piece.faces) ? piece : undefined;
  }

  /**
   * The surface bodies of each statement holding more than one — the
   * pieces a split leaves —, each named after its Shapes-panel label and
   * its statement. A statement holding one surface is taken whole, and so
   * is a body whose faces the render does not list: it could not be sent
   * as its faces.
   */
  private collectPieces(): PieceOption[] {
    if (this.kind !== 'surface' || this.takesFacesOnly) {
      return [];
    }
    const labels = ShapeLabels.labelsFor(this.scene);
    return this.options.flatMap(owner => {
      const bodies = this.rowsAt(owner).flatMap(row => modelShapesOf(row, this.scene, ['surface']));
      if (bodies.length < 2) {
        return [];
      }
      return bodies.flatMap((body): PieceOption[] => {
        const faces = faceCountOf(body);
        return body.shapeId && faces > 0 ? [{
          shapeId: body.shapeId,
          faces,
          label: `${labels.get(body.shapeId)?.label ?? 'Surface'} · ${owner.row.name || owner.label}`,
          owner,
        }] : [];
      });
    });
  }

  /** A whole object as a pick, by the statement that made it — refused when the scene cannot name it. */
  private objectPick(row: SceneObjectRender, loc: { filePath: string; line: number }): ScenePick | { message: string } {
    const option = this.optionAt(loc);
    if (!option) {
      return { message: `${this.opts.label}: that ${row.type === 'sketch' ? 'sketch' : this.kind} cannot be used — only ones still in the scene can be.` };
    }
    if (!option.hasGeometry) {
      return { message: `Nothing is drawn in "${option.label}" yet.` };
    }
    return { kind: 'object', option };
  }

  /** The object holding the surface a face is on, when it is a surface's face. */
  private surfaceHolder(shapeId: string): SceneObjectRender | undefined {
    return this.scene.find(obj => obj.sourceLocation && holdsSurface(obj)
      && modelShapeIdsOf(obj, this.scene, ['surface']).includes(shapeId));
  }

  /** The entity option a timeline row stands for: the row of one entity of a sketch on offer. */
  private entityOptionOf(row: SceneObjectRender): OperandOption | undefined {
    return this.entityOptions.find(option => option.row.id === row.id);
  }

  /** The entity option whose row draws the shape clicked. */
  private entityOptionOfShape(shapeId: string): OperandOption | undefined {
    return this.entityOptions.find(option => OperandOptions.drawnShapeIds(option.row).includes(shapeId));
  }

  /**
   * The entities of the sketches on offer that draw a curve of their own,
   * each by its own statement: what a click takes while a row picks
   * entities. Construction geometry draws no curve a profile could use,
   * and a statement that is no single curve ({@link ENTITY_TYPES}) has no
   * name of its own.
   */
  private collectEntityOptions(): OperandOption[] {
    if (this.opts.sketchEntities !== true || this.kind !== 'curve') {
      return [];
    }
    const options: OperandOption[] = [];
    for (const sketch of this.options) {
      if (sketch.row.type !== 'sketch') {
        continue;
      }
      for (const row of this.scene) {
        const loc = row.sourceLocation;
        if (row.parentId !== sketch.row.id || !loc || !ENTITY_TYPES.has(row.type) || OperandOptions.drawnShapeIds(row).length === 0) {
          continue;
        }
        options.push({
          label: OperandOptions.entityLabel(row, sketch),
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

  /** The whole objects a row can take in this scene, one per statement. */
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

  /** The wire sources as options, each with its row: the sketch, or the curve object. */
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
   * A surface catalogue's options under their variables' names: the
   * statements that hold a surface are of any callee (a load, a copy, a
   * surface tool), so each is asked for as `'any'`.
   */
  private async relabelSurfaces(): Promise<boolean> {
    const options = this.options;
    if (options.length === 0) {
      return false;
    }
    const names = await fetchSketchNames(options.map(option => option.line), 'any');
    if (this.options !== options) {
      return false;
    }
    this.options = options.map((option, index) => {
      const name = names[index];
      return name ? { ...option, label: consumedLabel(name, option.consumer) } : option;
    });
    return true;
  }
}
