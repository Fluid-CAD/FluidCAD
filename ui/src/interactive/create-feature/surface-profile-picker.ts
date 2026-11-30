import type {
  BoundSketchProfileRef, CurvesProfileRef, EditSessionFields, ExtrudeSketchProfileRef, GhostCurveProfileRef,
  KeptProfileRef, ProfilePickRef, SelectionBoundaryRef, SourceSlotRef,
} from '../../api';
import { mergeUniqueEntities } from '../../helpers/entities';
import { isCurveObject } from '../../helpers/scene-utils';
import type { SceneObjectRender, SubSelection } from '../../types';
import type { SelectedEntity, Viewer } from '../../viewer';
import type { EditSession } from '../edit-session';
import { SelectionContextMenu } from '../selection-menu';
import type { PickOutcome } from './schema/schema-pickers';
import { sketchProfileRef, type SketchProfileOption } from './sketch-profiles';
import type { SurfaceProfileSlot } from './surface-profile-slot';

/** An edge, a face or a vertex of a body by its viewport address, as a pick and as the engine's sources name it. */
type PickedEntity = { shapeId: string; sub: { type: 'face' | 'edge' | 'vertex'; index: number } };

/** The message that keeps a request from being sent: Apply shows it, the previews wait. */
type Blocked = { error: string };

/** The profile of a surface as a create request names it: a sketch as a solid's would be, or curves. */
export type SurfaceCreateProfileRef = ExtrudeSketchProfileRef | CurvesProfileRef;

/** The profile of a surface as an edit names it: the statement's own kept, a sketch by call site, or curves. */
export type SurfaceEditProfileRef = KeptProfileRef | BoundSketchProfileRef | CurvesProfileRef;

/**
 * What the profile argument of an edited statement is, once the engine has
 * resolved it: a sketch (or anything else a solid fills), faces of a body,
 * or curves — a curve object, edges of a body. Null while that is not
 * known, or when it is an expression the engine cannot place.
 */
export type KeptProfileKind = 'sketch' | 'face' | 'curves' | null;

/** A statement as a preview names it. */
type StatementRef = { filePath: string; line: number };

/** What Apply is told while the slot holds nothing. */
export const SURFACE_PROFILE_EMPTY = 'Pick the profile of the surface: a sketch, a curve, or edges of a body.';

/** What Apply is told of a statement turned into a surface whose own profile is a face. */
export const FACE_PROFILE_KEPT = 'A surface is swept from curves, and this profile is a face. Pick a sketch, a curve, or edges of a body.';

/** What Apply is told of a statement turned into a solid whose own profile is a curve or edges. */
export const CURVE_PROFILE_KEPT = 'A solid fills what its profile encloses, and this profile is a curve. Pick a closed sketch, or choose Surface.';

/** What the dialog adds to the preview's refusal of an open profile: what its own controls offer in its place. */
export const OPEN_PROFILE_HINT = 'Close it, turn on Thin walls, or choose Surface to make a surface from it.';

/** The same for a cut, which has no surface to offer. */
export const OPEN_CUT_HINT = 'Close it, or turn on Thin walls to cut a slot along it.';

/** What the dialog adds to the preview's refusal of a solid from a curve or edges. */
export const NO_FACE_HINT = 'Pick a closed sketch or a face, or choose Surface to make a surface from it.';

/** The same for a feature whose solid is made from a sketch alone (a revolve). */
export const NO_FACE_SKETCH_HINT = 'Pick a closed sketch, or choose Surface to make a surface from it.';

/** What the dialog adds to a revolve's refusal of a profile that crosses its axis: the engine's own hint, which this wire drops. */
export const AXIS_CROSSING_HINT = 'Keep it on one side; it may touch the axis.';

/** What the dialog adds to a sweep's refusal of a surface along a path with a sharp corner: the engine's own hint, which this wire drops. */
export const SHARP_CORNER_HINT = 'Round the corner in the path, or sweep each straight run separately.';

/** The engine's refusals of a solid from a profile that encloses nothing, by the statement's callee. */
const OPEN_PROFILE = /^(\w+): the profile is open, so it encloses nothing to (?:fill|cut with)\.$/;
const NO_FACE = /^(\w+): the source has no face to \w+(?: with)?\.$/;
/** A revolve's refusal of a profile — a surface's curves, a solid's region or thin wall — that crosses its axis. */
const AXIS_CROSSING = /^\w+: the profile crosses the axis\.$/;
/** A sweep's refusal of a surface along a path with a sharp corner. */
const SHARP_CORNER = /^\w+: a surface cannot be swept around a sharp corner yet\.$/;
/** The engine's refusals whose hint this wire drops, each with the hint the dialog gives back. */
const DROPPED_HINTS: readonly (readonly [RegExp, string])[] = [
  [AXIS_CROSSING, AXIS_CROSSING_HINT],
  [SHARP_CORNER, SHARP_CORNER_HINT],
];

/** The features whose solid takes faces of a body as its profile, beside a sketch. */
const FACE_PROFILE_FEATURES: ReadonlySet<string> = new Set(['extrude']);

/** What the dialog's service gives the picker. */
export type SurfaceProfileHooks = {
  /** The tool's id (`extrude`): the right-click menu's element id derives from it. */
  tool: string;
  /** The slot holds the viewport: the dialog is armed, makes a surface, and its profile slot wears the border. */
  isLive: () => boolean;
  /** An edit session's boundary, which a group or a double-click resolves against; undefined in create mode. */
  boundary: () => SelectionBoundaryRef | undefined;
  /** What the slot holds changed: the dialog clears its message, repaints its highlight and previews. */
  onChange: () => void;
  /** A pick was refused: the reason, for the dialog to show. */
  onRefusal: (message: string) => void;
  /** The members a hovered right-click group would add, to light beside what the dialog holds; none once the hover ends. */
  onPreview: (members: SelectedEntity[]) => void;
};

/**
 * The service half of a profile dialog's Surface kind, over its
 * {@link SurfaceProfileSlot}: every gesture into the slot, and the slot as
 * the dialog's requests name it.
 *
 * - **Gestures.** A viewport click, a sketch's wire, a timeline row, a
 *   double-click and the right-click menu's groups land in the slot as they
 *   do in every curve row; the service hands each to the handler of the
 *   same name, and hears back through its hooks. A click, a double-click
 *   and a right-click are the slot's only while
 *   {@link SurfaceProfileHooks.isLive} holds — {@link handleClick} answers
 *   whether it took the click, so that the service routes it on otherwise
 *   (a revolve's axis slot); a sketch's wire and a timeline row are the
 *   slot's whenever the dialog makes a surface, which the service checks.
 * - **Requests.** {@link createRequest} and {@link editRequest} are the
 *   dialog's values and the profile, and nothing else: no scope, no region
 *   and no target face, which a surface cannot carry and which the server
 *   reads as asked for when the field is merely present. A dialog adds what
 *   its own surface takes beside them (a revolve's axis, a sweep's path).
 *   {@link ghostProfile} is the same profile as the preview addresses it.
 * - **Kinds.** What a change of kind ends ({@link syncKind}), what the
 *   engine says of an edited statement's own profile ({@link keptKind}),
 *   which of the two kinds cannot be made from it ({@link keptRefusal}),
 *   and what the dialog adds to the preview's refusals ({@link explain}).
 */
export class SurfaceProfilePicker {
  private readonly menu: SelectionContextMenu;

  constructor(
    container: HTMLElement,
    private readonly viewer: Viewer,
    private readonly slot: SurfaceProfileSlot,
    private readonly hooks: SurfaceProfileHooks,
  ) {
    // Every group is offered, and each lands in the slot as plain edges: a profile writes no chains.
    this.menu = new SelectionContextMenu(container, `fluidcad-${hooks.tool}-profile-menu`, {
      kinds: ['tangent', 'loop', 'classified', 'same-type', 'equal', 'sibling'],
      onSelectGroup: (_kind, _seed, members) => {
        if (this.hooks.isLive()) {
          this.land(this.slot.takeMembers(members));
        }
      },
      onPreview: (members) => this.hooks.onPreview(members ?? []),
      boundary: () => this.hooks.boundary(),
    });
  }

  // -------------------------------------------------------------------------
  // Gestures
  // -------------------------------------------------------------------------

  /**
   * A viewport click: a curve object's edge as the whole object, an edge of
   * a body as itself; a face is not a curve. Answers whether the click was
   * the slot's — false while it does not hold the viewport, for the dialog
   * to route the click on.
   */
  handleClick(shapeId: string | null, sub: SubSelection): boolean {
    if (!this.hooks.isLive()) {
      return false;
    }
    this.menu.hide();
    if (shapeId && sub) {
      this.land(this.slot.takeClick(shapeId, sub));
    }
    return true;
  }

  /** A sketch's wire clicked: the whole sketch. */
  handleSketchPick(shapeId: string): void {
    this.menu.hide();
    this.land(this.slot.takeClick(shapeId, { type: 'sketch', index: 0 }));
  }

  /**
   * A timeline row: a sketch's or a curve object's is taken whole. Answers
   * whether the slot had a use for the row — taken, or refused with its
   * reason — so that any other row keeps the timeline's own click.
   */
  handleTimelinePick(row: SceneObjectRender): boolean {
    const outcome = this.slot.takeRow(row);
    this.land(outcome);
    return outcome !== 'ignored';
  }

  /**
   * A double-click on an edge of a body: its rim loop, or its bucket, joins
   * the slot (the gesture's own two clicks have toggled the edge; the
   * members join either way). An answer that lands after the slot lost the
   * viewport is dropped.
   */
  async handleDoubleClick(shapeId: string | null, sub: SubSelection): Promise<void> {
    if (!this.hooks.isLive()) {
      return;
    }
    this.menu.hide();
    if (!shapeId || !sub) {
      return;
    }
    const outcome = await this.slot.takeDoubleClick(shapeId, sub, this.hooks.boundary());
    if (this.hooks.isLive()) {
      this.land(outcome);
    }
  }

  /** A right-click on an edge of a body: the multi-select menu for it, its group joining the slot. */
  handleContextMenu(shapeId: string | null, sub: SubSelection, clientX: number, clientY: number): void {
    if (!this.hooks.isLive()) {
      return;
    }
    this.menu.hide();
    if (!shapeId || sub?.type !== 'edge' || !this.slot.expands(shapeId, sub)) {
      return;
    }
    // The hover tint would otherwise be stashed as an "original" colour by
    // the preview highlight and stick around after the preview restores it.
    this.viewer.clearHover();
    void this.menu.open({ shapeId, sub }, clientX, clientY);
  }

  /** Close the right-click menu: the slot lost the viewport, or the dialog is closing. */
  close(): void {
    this.menu.hide();
  }

  /**
   * What the slot lights in the viewport — a sketch or a curve by its
   * wires, edges as themselves, a kept argument as what the engine resolved
   * it to — with `preview`, the edges a hovered menu group would add.
   * Nothing while the sketch slot shows.
   */
  highlight(preview: readonly SelectedEntity[] = []): { entities: SelectedEntity[]; wireIds: string[] } {
    const lit = this.slot.highlight();
    return { entities: mergeUniqueEntities(lit.entities, [...preview]), wireIds: lit.wireIds };
  }

  /** What the slot answered: a pick that landed is a change of the dialog's, a refusal shows in it. */
  private land(outcome: PickOutcome): void {
    if (outcome === 'taken') {
      this.hooks.onChange();
    } else if (outcome !== 'ignored') {
      this.hooks.onRefusal(outcome.message);
    }
  }

  // -------------------------------------------------------------------------
  // Requests
  // -------------------------------------------------------------------------

  /**
   * The dialog's own sketch option the slot holds whole, or null when it
   * holds anything else: `sketches` are the options of the dialog's sketch
   * slot. Such a sketch is sent as a solid's is — the active one consumed
   * implicitly — and is what Apply checks for something drawn.
   */
  sketchOption(sketches: SketchProfileOption[]): SketchProfileOption | null {
    const held = this.slot.held();
    const loc = held.kind === 'object' && held.row.type === 'sketch' ? held.row.sourceLocation : undefined;
    return loc ? sketches.find(option => option.feature === 'sketch' && sameStatement(option, loc)) ?? null : null;
  }

  /**
   * The create request of a surface: `values` — the panel's, which carry
   * the flag — and the profile, and no field beside them. Blocked while the
   * slot holds nothing.
   */
  createRequest<V extends object>(
    values: V,
    sketches: SketchProfileOption[],
  ): (V & { profile: SurfaceCreateProfileRef }) | Blocked {
    const held = this.slot.held();
    const sketch = this.sketchOption(sketches);
    if (sketch) {
      return { ...values, profile: sketchProfileRef(sketch) };
    }
    const picks = SurfaceProfilePicker.curvePicks(held);
    return picks ? { ...values, profile: { mode: 'curves', picks } } : { error: SURFACE_PROFILE_EMPTY };
  }

  /**
   * The edit request of a surface: `values`, the session's fields and the
   * profile, and no field beside them. The statement's own argument is kept
   * as written until a pick replaces it; picked edges are written against
   * the session's boundary — and so is anything `values` carries with
   * `picksBeside` set: a pick of the dialog's own beside the profile (a
   * revolve's axis edge).
   */
  editRequest<V extends object>(
    values: V,
    session: EditSession,
    opts: { picksBeside?: boolean } = {},
  ): (V & EditSessionFields & { profile: SurfaceEditProfileRef }) | Blocked {
    const held = this.slot.held();
    const profile = SurfaceProfilePicker.editProfile(held);
    if (!profile) {
      return { error: SURFACE_PROFILE_EMPTY };
    }
    const picks = held.kind === 'edges' || (held.kind === 'several' && held.entities.length > 0) || opts.picksBeside === true;
    return {
      ...values,
      expectedStatement: session.expectedStatement,
      before: picks ? session.boundary ?? undefined : undefined,
      profile,
    };
  }

  /**
   * The profile as the preview addresses it: a statement by its call site,
   * edges by their viewport addresses, several of them together, and kept
   * arguments as what the engine resolved each to. Null while there is
   * nothing it could sweep: an empty slot, a sketch with nothing drawn, an
   * argument not resolved yet.
   */
  ghostProfile(sketches: SketchProfileOption[]): GhostCurveProfileRef | null {
    const held = this.slot.held();
    if (held.kind === 'keep') {
      return SurfaceProfilePicker.ghostOfSources(this.slot.keptSources());
    }
    if (held.kind === 'edges') {
      return SurfaceProfilePicker.ghostOfEdges(held.entities);
    }
    if (held.kind === 'several') {
      // Whole objects and picked edges, with each kept argument as what the engine resolved it to.
      const statements: StatementRef[] = [];
      const entities: PickedEntity[] = [];
      for (const pick of held.picks) {
        const loc = pick.kind === 'object' ? pick.row.sourceLocation : undefined;
        if (loc) {
          statements.push({ filePath: loc.filePath, line: loc.line });
        } else if (pick.kind === 'entity') {
          entities.push(pick.entity);
        } else if (pick.kind === 'kept' && pick.ref?.kind === 'sketch') {
          statements.push({ filePath: pick.ref.filePath, line: pick.ref.line });
        } else if (pick.kind === 'kept' && pick.ref?.kind === 'entities') {
          entities.push(...pick.ref.entities as PickedEntity[]);
        } else {
          return null;
        }
      }
      const edges = SurfaceProfilePicker.edgeRefs(entities);
      return edges && statements.length + edges.length > 0 ? { kind: 'curves', statements, edges } : null;
    }
    const loc = held.kind === 'object' ? held.row.sourceLocation : undefined;
    if (!loc || this.sketchOption(sketches)?.hasGeometry === false) {
      return null;
    }
    return { filePath: loc.filePath, line: loc.line };
  }

  /** What the slot holds as the picks of a curve operand, in pick order, or null while it holds none it could send. */
  private static curvePicks(held: ReturnType<SurfaceProfileSlot['held']>): CurvesProfileRef['picks'] | null {
    const edgePick = (entity: SelectedEntity): ProfilePickRef[] =>
      entity.sub.type === 'edge' ? [{ kind: 'edge', shapeId: entity.shapeId, index: entity.sub.index }] : [];
    const at = (loc: { filePath: string; line: number; column: number }) =>
      ({ filePath: loc.filePath, line: loc.line, column: loc.column });
    // A whole object by its statement; one entity of a sketch by its sketch's statement and its own.
    const objectPick = (row: SceneObjectRender, sketch?: SceneObjectRender): ProfilePickRef[] => {
      const loc = row.sourceLocation;
      if (!loc) {
        return [];
      }
      if (!sketch) {
        return [{ kind: 'statement', ...at(loc) }];
      }
      return sketch.sourceLocation ? [{ kind: 'sketch-entity', sketch: at(sketch.sourceLocation), entity: at(loc) }] : [];
    };
    if (held.kind === 'edges') {
      return held.entities.flatMap(edgePick);
    }
    if (held.kind === 'several') {
      const picks = held.picks.flatMap((pick): CurvesProfileRef['picks'] => {
        if (pick.kind === 'kept') {
          // An argument of the statement, written back as it is.
          return [{ kind: 'verbatim', sourceIndex: pick.sourceIndex }];
        }
        return pick.kind === 'object' ? objectPick(pick.row, pick.sketch) : edgePick(pick.entity);
      });
      return picks.length > 0 ? picks : null;
    }
    const picks = held.kind === 'object' ? objectPick(held.row, held.sketch) : [];
    return picks.length > 0 ? picks : null;
  }

  private static editProfile(held: ReturnType<SurfaceProfileSlot['held']>): SurfaceEditProfileRef | null {
    if (held.kind === 'keep') {
      return { mode: 'keep' };
    }
    const loc = held.kind === 'object' && held.row.type === 'sketch' ? held.row.sourceLocation : undefined;
    if (loc) {
      return { mode: 'bound', filePath: loc.filePath, line: loc.line, column: loc.column };
    }
    const picks = SurfaceProfilePicker.curvePicks(held);
    return picks ? { mode: 'curves', picks } : null;
  }

  /** The entities as the edges a preview reads, or null when any of them is no edge. */
  private static edgeRefs(entities: readonly PickedEntity[]): { shapeId: string; index: number }[] | null {
    const edges = entities.flatMap(entity => entity.sub.type === 'edge' ? [{ shapeId: entity.shapeId, index: entity.sub.index }] : []);
    return edges.length === entities.length ? edges : null;
  }

  private static ghostOfEdges(entities: readonly PickedEntity[]): GhostCurveProfileRef | null {
    const edges = SurfaceProfilePicker.edgeRefs(entities);
    return edges && edges.length > 0 ? { kind: 'edges', edges } : null;
  }

  private static ghostOfSource(source: SourceSlotRef | null): GhostCurveProfileRef | null {
    if (source?.kind === 'sketch') {
      return { filePath: source.filePath, line: source.line };
    }
    return source?.kind === 'entities' ? SurfaceProfilePicker.ghostOfEdges(source.entities) : null;
  }

  /**
   * The statement's own profiles as the engine resolved them: one as it
   * is, several as one profile — each a statement, or the edges of a
   * selection. Null while there is none, or one of them is not resolved.
   */
  private static ghostOfSources(sources: readonly (SourceSlotRef | null)[]): GhostCurveProfileRef | null {
    if (sources.length <= 1) {
      return SurfaceProfilePicker.ghostOfSource(sources[0] ?? null);
    }
    const statements: StatementRef[] = [];
    const entities: PickedEntity[] = [];
    for (const source of sources) {
      if (source?.kind === 'sketch') {
        statements.push({ filePath: source.filePath, line: source.line });
      } else if (source?.kind === 'entities') {
        entities.push(...source.entities as PickedEntity[]);
      } else {
        return null;
      }
    }
    const edges = SurfaceProfilePicker.edgeRefs(entities);
    return edges ? { kind: 'curves', statements, edges } : null;
  }

  // -------------------------------------------------------------------------
  // Kinds
  // -------------------------------------------------------------------------

  /**
   * The dialog's kind was read again (on every change of the dialog): a
   * surface picks no regions, so region picking ends when Surface takes
   * over — the picks stay with the solid's sketch, parked — and a solid has
   * no use for the right-click menu of the surface's profile.
   */
  syncKind(surface: boolean, regions: { stop(): void }): void {
    if (surface) {
      regions.stop();
    } else {
      this.close();
    }
  }

  /**
   * What an edited statement's own profile is, from what the engine
   * resolved it to (`source`) in the scene before the statement: a
   * statement the dialog offers as a sketch is one — a curve among the
   * options (a sweep offers wire sources) is not — any other that holds
   * only curves is curves, and a selection is faces or edges by what it
   * selects. Several profiles (`source` a list) are curves — the profile
   * of a surface alone — once each of them is known to be a sketch or
   * curves; a face among them is a face.
   */
  static keptKind(
    source: SourceSlotRef | null | readonly (SourceSlotRef | null)[],
    sketches: SketchProfileOption[],
    sceneObjects: SceneObjectRender[],
  ): KeptProfileKind {
    if (Array.isArray(source)) {
      if (source.length <= 1) {
        return SurfaceProfilePicker.keptKind(source[0] ?? null, sketches, sceneObjects);
      }
      const kinds = source.map(one => SurfaceProfilePicker.keptKind(one, sketches, sceneObjects));
      if (kinds.includes('face')) {
        return 'face';
      }
      return kinds.includes(null) ? null : 'curves';
    }
    return SurfaceProfilePicker.keptOne(source as SourceSlotRef | null, sketches, sceneObjects);
  }

  private static keptOne(
    source: SourceSlotRef | null,
    sketches: SketchProfileOption[],
    sceneObjects: SceneObjectRender[],
  ): KeptProfileKind {
    if (source?.kind === 'entities' && source.entities.length > 0) {
      if (source.entities.every(entity => entity.sub?.type === 'face')) {
        return 'face';
      }
      return source.entities.every(entity => entity.sub?.type === 'edge') ? 'curves' : null;
    }
    if (source?.kind !== 'sketch') {
      return null;
    }
    if (sketches.some(option => option.feature !== 'curve' && sameStatement(option, source))) {
      return 'sketch';
    }
    const rows = sceneObjects.filter(row => row.sourceLocation && sameStatement(row.sourceLocation, source));
    return rows.some(row => isCurveObject(row, sceneObjects)) ? 'curves' : null;
  }

  /**
   * Why the kind on show cannot be made from the edited statement's own
   * profile while the dialog still keeps it, or null when it can — or when
   * the profile's kind is not known, which is left to the engine: a surface
   * from faces, a solid from curves.
   */
  static keptRefusal(surface: boolean, kept: KeptProfileKind): string | null {
    if (surface) {
      return kept === 'face' ? FACE_PROFILE_KEPT : null;
    }
    return kept === 'curves' ? CURVE_PROFILE_KEPT : null;
  }

  /**
   * A preview's refusal as the dialog says it. The engine's refusal of a
   * solid from a profile that encloses nothing carries no hint on this
   * wire, and its own names calls (`.thin(t)`, `.surface()`), so the dialog
   * adds what its controls offer: the Thin walls toggle and the Surface
   * tab, and a face beside a closed sketch where the feature's solid takes
   * one. A cut is offered no surface. A profile that crosses a revolve's
   * axis and a sweep's path with a sharp corner get the engine's own hint
   * back. Any other reason reads as it came.
   */
  static explain(reason: string): string {
    const open = OPEN_PROFILE.exec(reason);
    if (open) {
      return `${reason} ${open[1] === 'cut' ? OPEN_CUT_HINT : OPEN_PROFILE_HINT}`;
    }
    const noFace = NO_FACE.exec(reason);
    if (noFace) {
      if (noFace[1] === 'cut') {
        return reason;
      }
      return `${reason} ${FACE_PROFILE_FEATURES.has(noFace[1]) ? NO_FACE_HINT : NO_FACE_SKETCH_HINT}`;
    }
    const dropped = DROPPED_HINTS.find(([refusal]) => refusal.test(reason));
    return dropped ? `${reason} ${dropped[1]}` : reason;
  }
}

function sameStatement(a: { filePath: string; line: number }, b: { filePath: string; line: number }): boolean {
  return a.filePath === b.filePath && a.line === b.line;
}
