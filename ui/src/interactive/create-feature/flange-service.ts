import {
  applyFlange, applyFlangeEdit,
  type FeatureScalarValue, type FeatureSourcesResult, type FlangeApplyOptions, type FlangeEdgeRef, type FlangeEditOptions,
  type FlangeGhostRequest, type FlangePlacement, type GhostSolid, type ValueExpr,
} from '../../api';
import { hasSolid } from '../../helpers/scene-utils';
import type { SceneObjectRender, SubSelection } from '../../types';
import { sceneUnit } from '../../units/scene-unit';
import { convertLength } from '../../units/units';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { EMPTY_EDGE } from './flange-edge-row';
import { DEFAULT_ANGLE, FlangePanel, type FlangeRow, type FlangeRulesShown } from './flange-panel';
import {
  convertPlacement, editableDimensions, moveSpanEnd, resizeSpan,
  type FlangeDimension, type FlangePlacementChange, type FlangePlacementKind, type FlangeSpan,
} from './flange-placement';
import { EMPTY_TARGET } from './flange-target-row';
import { OperandRowService, type Blocked, type OperandRowHooks } from './operand-row-service';
import { statedThickness } from './rules-thickness-line';
import { scopePartLocation } from './scope-targets';
import { bendDefaults, DEFAULT_GAP_MM, type BendDefaults } from './sheet-metal-rules-panel';
import type { TabPlace } from './tab-service';

/** The parsed statement the dialog edits. */
type ParsedFlange = ParsedFeatureOf<'flange'>;

/** What the Flange dialog reads and sends: no operand rows, its edge and its target beside them. */
type FlangeWires = {
  parsed: ParsedFlange;
  sources: Extract<FeatureSourcesResult, { feature: 'flange' }>;
  create: FlangeApplyOptions;
  edit: FlangeEditOptions;
  ghost: FlangeGhostRequest;
};

/** A point or a direction of the model, as `[x, y, z]`. */
type Triple = [number, number, number];

/**
 * An edge a flange grows from as its preview read it, for what is drawn on
 * the model along it: where the edge starts (`origin`, on the side the
 * flange bends to), its direction from start to end (`along`), the
 * directions out of the wall (`outward`) and of the bend (`up`), all unit
 * vectors, and the flange's run along the edge ({@link FlangeSpan}).
 */
export type FlangeEdgeFrame = FlangeSpan & { origin: Triple; along: Triple; outward: Triple; up: Triple };

/** What the page tells the dialog beside the operand-row hooks: the rules a flange follows. */
export type FlangeHooks = OperandRowHooks & {
  /**
   * The rules row the flange follows, or null when there are none: those
   * around an existing `statement`, or of the part a new one lands in (the
   * file's top level for a null `part`). Without the hook no part is known
   * to state rules.
   */
  rulesFor?: (flange: TabPlace) => SceneObjectRender | null;
  /** Open the Rules dialog for that flange; this dialog has closed. */
  onEditRules?: (flange: TabPlace) => void;
};

/**
 * The sheet metal Flange dialog, opened from the Sheet Metal menu:
 * `flange(length, edges)`, a wall along each straight edge of an existing
 * wall, joined to it by a bend, the corners between them mitred and
 * relieved. Its rows ({@link FlangePanel}) take the edges — edges of a
 * solid, or the narrow faces along them, a double-click taking a whole
 * outline — and, for a flange that runs up to something, the plane or the
 * face it ends on; the rest are the bends' and the walls' options, the
 * Width group placing flanges narrower than their edges, Gap and Mitre the
 * corners of several. A part must state sheet metal rules before it can
 * take a flange ({@link NEEDS_RULES}); the dialog shows their thickness and,
 * in the fields that override them, what they give these bends.
 *
 * Once the edges are picked and the fields read, the bends and the walls
 * preview as added material, their corners as built, and an engine refusal
 * (a curved edge, a length shorter than the bend) shows in the dialog. Each
 * preview also answers every edge as the flange reads it; one of them is
 * on show ({@link getEdgeFrame}): the picked edge the pointer last rested
 * on, the first one until then. The Width select converts its fields by
 * it, so a switch of placement leaves that flange where it is, and
 * whatever draws the flange's distances on the model moves its ends through
 * {@link setSpanEnd} and {@link setSpanWidth} — the values every edge takes.
 *
 * A timeline double-click on a flange's row reopens the dialog over the
 * statement: the view rolls back to just before it, the edge and the target
 * open as "Current: …" chips kept as written until re-picked, the options as
 * written. The arming, the gestures, editing and the preview are the
 * operand-row dialogs' ({@link OperandRowService}).
 */
export class FlangeFeatureService extends OperandRowService<never, FlangeRow, FlangeWires, FlangePanel> {
  /** What the Flange cell's tooltip says while the part new statements land in states no rules. */
  static readonly NEEDS_RULES = 'Needs a sheet metal part: state its rules and make its first wall with Tab';

  /**
   * The edge frame changed: a preview answered (`frame` what it read), the
   * dialog moved the flange along its edge ahead of the next preview, or
   * the preview was cleared — the dialog closed, the edge was taken out, the
   * engine refused the values — and there is none (`null`).
   */
  onFrameChanged?: (frame: FlangeEdgeFrame | null) => void;

  private readonly rules: FlangeHooks;
  /** The edges the last preview asked about, in the order its answer lists their frames. */
  private requested: FlangeEdgeRef[] = [];
  /** What the preview being answered read of the edges, until it is drawn. */
  private answered: { edges: FlangeEdgeRef[]; frames: FlangeEdgeFrame[] } | null = null;
  /**
   * The edges as the preview on show read them, the one on show's span
   * moved on by what the dialog wrote since; null with no preview on show.
   */
  private frames: { edges: FlangeEdgeRef[]; frames: FlangeEdgeFrame[] } | null = null;
  /** The picked edge the pointer last rested on: its frame is the one on show. */
  private shown: FlangeEdgeRef | null = null;

  constructor(
    container: HTMLElement,
    viewer: Viewer,
    launcher: FeatureLauncher = detachedLauncher(),
    hooks: FlangeHooks = {},
  ) {
    const panel = new FlangePanel(container, viewer);
    super(container, viewer, launcher, hooks, panel, {
      kind: 'flange',
      noun: 'flange',
      create: applyFlange,
      edit: applyFlangeEdit,
      extraRows: { edge: panel.edge, target: panel.target },
      ghostKind: 'add',
    });
    this.rules = hooks;
    panel.onPlacementChange = () => {
      const frame = this.getEdgeFrame();
      if (frame) {
        this.write(convertPlacement(panel.placement, frame));
      }
    };
    panel.onEditRules = () => {
      const place = this.place();
      this.exit();
      this.rules.onEditRules?.(place);
    };
  }

  /** The Up to row is armed: a `plane()` quad is its pick. */
  get isPlanePicking(): boolean {
    return this.isActive && this.panel.armedRow === 'target';
  }

  /** A `plane()` quad clicked while Up to is armed. */
  handlePlanePick(shapeId: string): void {
    if (this.isPlanePicking) {
      this.panel.target.pickPlaneQuad(shapeId);
    }
  }

  // -------------------------------------------------------------------------
  // The flange along its edge
  // -------------------------------------------------------------------------

  /**
   * The edge on show as the preview read it, with the flange's run along
   * it: the picked edge the pointer last rested on, else the first; null
   * while no preview is on show.
   */
  getEdgeFrame(): FlangeEdgeFrame | null {
    return this.frames?.frames[this.shownIndex()] ?? null;
  }

  /** The dialog takes the pointer while it holds several edges: the one under it is the one whose distances show. */
  get isEdgeHovering(): boolean {
    return this.isActive && this.panel.edge.count > 1;
  }

  /**
   * The pointer rests on a face or an edge: one of the edges the preview on
   * show read puts its distances on show, and keeps them there after the
   * pointer moves on.
   */
  override handleHover(shapeId: string | null, sub: SubSelection, clientX: number, clientY: number): void {
    super.handleHover(shapeId, sub, clientX, clientY);
    this.showEdgeAt(shapeId, sub);
  }

  /**
   * The pointer rests on one of the edges the dialog holds — which the view
   * shows selected, so no plain hover tells of it: its distances go on show.
   */
  handleSelectedHover(shapeId: string, sub: SubSelection): void {
    this.showEdgeAt(shapeId, sub);
  }

  /** Put the distances of the edge at `shapeId`/`sub` on show, when it is one the preview on show read. */
  private showEdgeAt(shapeId: string | null, sub: SubSelection): void {
    if (!this.isActive || !shapeId || (sub?.type !== 'edge' && sub?.type !== 'face') || !this.frames) {
      return;
    }
    const hovered: FlangeEdgeRef = { kind: sub.type, shapeId, index: sub.index };
    const at = this.frames.edges.findIndex(edge => FlangeFeatureService.sameEdge(edge, hovered));
    if (at < 0 || at === this.shownIndex()) {
      return;
    }
    this.shown = hovered;
    this.onFrameChanged?.(this.getEdgeFrame());
  }

  /** The placement the Width select is on. */
  getPlacementKind(): FlangePlacementKind {
    return this.panel.placement;
  }

  /** Which of the flange's start distance, width and end distance the placement on show edits. */
  editableDimensions(): Record<FlangeDimension, boolean> {
    return editableDimensions(this.panel.placement);
  }

  /**
   * Move one end of the flange to `distanceFromThatEnd` from the edge's end
   * on its side — the start for `'start'` — the other end staying where it
   * is, written in the fields of the placement on show ({@link moveSpanEnd});
   * the preview and the statement follow as after a field edit. Nothing
   * without a preview on show to measure the edge by.
   */
  setSpanEnd(which: 'start' | 'end', distanceFromThatEnd: number): void {
    const frame = this.getEdgeFrame();
    if (frame) {
      this.write(moveSpanEnd(this.panel.placement, frame, which, distanceFromThatEnd));
      this.panel.onChange?.();
    }
  }

  /**
   * Make the flange `width` wide, keeping what the placement on show keeps
   * fixed ({@link resizeSpan}); the preview and the statement follow as
   * after a field edit. Nothing without a preview on show.
   */
  setSpanWidth(width: number): void {
    const frame = this.getEdgeFrame();
    if (frame) {
      this.write(resizeSpan(this.panel.placement, frame, width));
      this.panel.onChange?.();
    }
  }

  /**
   * Put a placement and its values in the dialog. The span of the edge on
   * show moves with them at once, so that the next change measures from
   * where this one left the flange and not from a preview still to be
   * answered; the other edges' follow with that preview.
   */
  private write(change: FlangePlacementChange): void {
    this.panel.setPlacement(change.kind);
    this.panel.setDimensions(change.dimensions);
    if (this.frames) {
      const at = this.shownIndex();
      const frames = this.frames.frames.map((frame, index) => index === at ? { ...frame, ...change.span } : frame);
      this.frames = { ...this.frames, frames };
      this.onFrameChanged?.(this.getEdgeFrame());
    }
  }

  /** Where the edge on show stands among the edges the preview on show read. */
  private shownIndex(): number {
    const shown = this.shown;
    const at = shown && this.frames ? this.frames.edges.findIndex(edge => FlangeFeatureService.sameEdge(edge, shown)) : -1;
    return at < 0 ? 0 : at;
  }

  private static sameEdge(a: FlangeEdgeRef, b: FlangeEdgeRef): boolean {
    return a.kind === b.kind && a.shapeId === b.shapeId && a.index === b.index;
  }

  // -------------------------------------------------------------------------
  // What the tool says
  // -------------------------------------------------------------------------

  /** A flange grows from a wall: a solid is all the launcher asks of the scene. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return hasSolid(sceneObjects);
  }

  /** The edges, the length or the target it runs up to, and every option. */
  protected createRequest(): FlangeApplyOptions | Blocked {
    const edges = this.panel.edge.createValue();
    if (!edges) {
      return { error: EMPTY_EDGE };
    }
    const upTo = this.panel.endType === 'upto' ? this.panel.target.createValue() : null;
    if (this.panel.endType === 'upto' && !upTo) {
      return { error: EMPTY_TARGET };
    }
    const values = this.panel.read();
    return 'error' in values ? values : { ...values, edges, upTo };
  }

  /**
   * Every option restated, with what the statement keeps as written left
   * out or marked: the edges until they are re-picked, the target while its
   * chip is the statement's own, the length while its field reads as the
   * statement wrote it.
   */
  protected editRequest(_rows: object, parsed: ParsedFlange): FlangeEditOptions | Blocked {
    const upTo = this.panel.endType === 'upto' ? this.panel.target.editValue() : null;
    if (this.panel.endType === 'upto' && !upTo) {
      return { error: EMPTY_TARGET };
    }
    const values = this.panel.read();
    if ('error' in values) {
      return values;
    }
    const { length, ...options } = values;
    const picksTarget = this.panel.endType === 'upto' && this.panel.target.picksGeometry;
    const edges = this.panel.edge.editValue();
    if (!edges && !this.panel.edge.keepsStatement) {
      return { error: EMPTY_EDGE };
    }
    return {
      ...options,
      edges,
      upTo,
      ...(length !== null && !FlangeFeatureService.asWritten(length, parsed.lengthText) ? { length } : {}),
      ...this.editSession({}, this.panel.edge.picksGeometry || picksTarget),
    };
  }

  /** The edges and the target as the preview addresses them, with the values once they all read. */
  protected ghostRequest(): FlangeGhostRequest | null {
    const edges = this.panel.edge.ghost();
    const upTo = this.panel.endType === 'upto' ? this.panel.target.ghost() : null;
    const values = this.panel.read();
    if (!edges || (this.panel.endType === 'upto' && !upTo) || 'error' in values) {
      return null;
    }
    this.requested = edges;
    return {
      feature: 'flange',
      op: values.op,
      edges,
      length: values.length,
      upTo,
      angle: values.angle ?? DEFAULT_ANGLE,
      flip: values.flip,
      position: values.position,
      from: values.from,
      radius: values.radius,
      kFactor: values.kFactor,
      ...FlangeFeatureService.widthOptions(values.placement),
      relief: values.relief?.type ?? null,
      reliefDepth: values.relief?.depth ?? null,
      reliefWidth: values.relief?.width ?? null,
      miter: values.miter,
      gap: values.gap,
      cornerRelief: values.cornerRelief,
    };
  }

  /** The edge and the target on the statement's own as "Current: …" chips, the options as written. */
  protected override seedEdit(parsed: ParsedFlange): void {
    this.panel.edge.seedKeep(parsed.edgeText);
    this.panel.target.seedKeep(parsed.upToText);
    this.panel.seedOptions(parsed);
  }

  /** What the statement's own edge and target resolve to, which their chips light and the preview stands on. */
  protected override seedSources(sources: FlangeWires['sources'] | null): void {
    this.panel.edge.setKeptSource(sources?.edge ?? null);
    this.panel.target.setKeptSource(sources?.target ?? null);
  }

  /**
   * The edge picked says which part the statement lands in, and so whose
   * rules the dialog shows; Gap and Mitre are on show for several edges.
   */
  protected override syncOptions(): void {
    const rules = this.rules.rulesFor?.(this.place()) ?? null;
    this.panel.setRules(rules ? FlangeFeatureService.rulesShown(rules) : null);
    this.panel.setCornersShown(this.panel.edge.count > 1);
  }

  protected override previewDerived(derived: Record<string, FeatureScalarValue> | undefined): void {
    const frames = FlangeFeatureService.framesOf(derived);
    this.answered = frames ? { edges: this.requested, frames } : null;
  }

  /** The frames follow the preview on show: what its answer read of the edges, or none once it is cleared. */
  protected override previewDrawn(solids: GhostSolid[] | null): void {
    const frames = solids ? this.answered : null;
    this.answered = null;
    if (frames !== null || this.frames !== null) {
      this.frames = frames;
      this.onFrameChanged?.(this.getEdgeFrame());
    }
  }

  /** Where the flange is, for whoever knows the rules: the edited statement itself, or the part a new one lands in — its edge's. */
  private place(): TabPlace {
    const edited = this.editedStatement;
    return edited ? { statement: edited } : { part: scopePartLocation(this.panel.edge.pickedAt(), this.scene) };
  }

  /** What the dialog shows of a rules row: its thickness, what it gives a bend, and its gap. */
  private static rulesShown(rules: SceneObjectRender): FlangeRulesShown {
    const gap: unknown = rules.object?.gap;
    return {
      thickness: statedThickness(rules),
      bend: FlangeFeatureService.bendOf(rules),
      gap: typeof gap === 'number' && Number.isFinite(gap) ? gap : convertLength(DEFAULT_GAP_MM, 'mm', sceneUnit.current),
    };
  }

  /** What a rules row gives a bend: what it states, and the engine's default for what it leaves out. */
  private static bendOf(rules: SceneObjectRender): BendDefaults {
    const stated = (key: string): number | null => {
      const value: unknown = rules.object?.[key];
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    };
    const radius = stated('radius') ?? stated('thickness');
    const defaults = bendDefaults(stated('thickness'), radius);
    return {
      radius,
      kFactor: stated('kFactor') ?? defaults.kFactor,
      reliefDepth: stated('reliefDepth') ?? defaults.reliefDepth,
      reliefWidth: stated('reliefWidth') ?? defaults.reliefWidth,
    };
  }

  /** A placement as the preview takes it: the width options the statement would write. */
  private static widthOptions(placement: FlangePlacement): Pick<FlangeGhostRequest, 'width' | 'offset' | 'offsetFrom' | 'inset'> {
    switch (placement.kind) {
      case 'full':
        return { width: null, offset: null, offsetFrom: 'start', inset: null };
      case 'centred':
        return { width: placement.width, offset: null, offsetFrom: 'start', inset: null };
      case 'both':
        return { width: null, offset: null, offsetFrom: 'start', inset: [placement.start, placement.end] };
      default:
        return { width: placement.width, offset: placement.offset, offsetFrom: placement.kind, inset: null };
    }
  }

  /** Whether a field's value is the statement's own text read back: the statement then keeps it as written. */
  private static asWritten(value: ValueExpr, text: string | null): boolean {
    return text !== null && (String(value) === text.trim() || (typeof value === 'number' && Number(text) === value));
  }

  /**
   * The frames a preview's answer carries, one per edge in the request's
   * order — `frame<i>.…` for each of its `edgeCount` — when it carries all
   * of them; an answer without `edgeCount` carries the one, unprefixed.
   */
  private static framesOf(derived: Record<string, FeatureScalarValue> | undefined): FlangeEdgeFrame[] | null {
    const count = derived?.edgeCount;
    if (typeof count !== 'number') {
      const single = FlangeFeatureService.frameOf(derived, '');
      return single ? [single] : null;
    }
    const frames: FlangeEdgeFrame[] = [];
    for (let at = 0; at < count; at++) {
      const frame = FlangeFeatureService.frameOf(derived, `frame${at}.`);
      if (!frame) {
        return null;
      }
      frames.push(frame);
    }
    return frames.length > 0 ? frames : null;
  }

  /** The frame a preview's answer carries under `prefix`, when it carries all of it. */
  private static frameOf(derived: Record<string, FeatureScalarValue> | undefined, prefix: string): FlangeEdgeFrame | null {
    const number = (key: string): number | null => {
      const value = derived?.[`${prefix}${key}`];
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    };
    const triple = (name: string): Triple | null => {
      const [x, y, z] = [number(`${name}X`), number(`${name}Y`), number(`${name}Z`)];
      return x === null || y === null || z === null ? null : [x, y, z];
    };
    const [origin, along, outward, up] = [triple('origin'), triple('along'), triple('outward'), triple('up')];
    const [edgeLength, spanStart, spanLength] = [number('edgeLength'), number('spanStart'), number('spanLength')];
    if (!origin || !along || !outward || !up || edgeLength === null || spanStart === null || spanLength === null) {
      return null;
    }
    return { origin, along, outward, up, edgeLength, spanStart, spanLength };
  }
}
