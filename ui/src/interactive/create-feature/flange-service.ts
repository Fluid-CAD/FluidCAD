import {
  applyFlange, applyFlangeEdit,
  type FeatureScalarValue, type FeatureSourcesResult, type FlangeApplyOptions, type FlangeEditOptions,
  type FlangeGhostRequest, type FlangePlacement, type GhostSolid, type ValueExpr,
} from '../../api';
import { hasSolid } from '../../helpers/scene-utils';
import type { SceneObjectRender } from '../../types';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { EMPTY_EDGE } from './flange-edge-row';
import { DEFAULT_ANGLE, FlangePanel, type FlangeRow } from './flange-panel';
import {
  convertPlacement, editableDimensions, moveSpanEnd, resizeSpan,
  type FlangeDimension, type FlangePlacementChange, type FlangePlacementKind, type FlangeSpan,
} from './flange-placement';
import { EMPTY_TARGET } from './flange-target-row';
import { OperandRowService, type Blocked, type OperandRowHooks } from './operand-row-service';
import { statedThickness } from './rules-thickness-line';
import { scopePartLocation } from './scope-targets';
import { bendDefaults, type BendDefaults } from './sheet-metal-rules-panel';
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
 * The edge a flange grows from as its preview read it, for what is drawn on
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
 * `flange(length, edge)`, a wall along a straight edge of an existing wall,
 * joined to it by a bend. Its rows ({@link FlangePanel}) take the edge — one
 * edge of a solid, or the narrow face along it — and, for a flange that
 * runs up to something, the plane or the face it ends on; the rest are the
 * bend's and the wall's options, the Width group placing a flange narrower
 * than its edge. A part must state sheet metal rules before it can take a
 * flange ({@link NEEDS_RULES}); the dialog shows their thickness and, in the
 * fields that override them, what they give this bend.
 *
 * Once the edge is picked and the fields read, the bend and the wall preview
 * as added material, and an engine refusal (a curved edge, a length shorter
 * than the bend) shows in the dialog. Each preview also answers the edge as
 * the flange reads it ({@link getEdgeFrame}): the Width select converts its
 * fields by it, so a switch of placement leaves the flange where it is, and
 * whatever draws the flange's distances on the model moves its ends through
 * {@link setSpanEnd} and {@link setSpanWidth}.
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
  /** What the preview being answered read of the edge, until it is drawn. */
  private answered: FlangeEdgeFrame | null = null;
  /** The edge as the preview on show read it, its span moved on by what the dialog wrote since; null with no preview on show. */
  private frame: FlangeEdgeFrame | null = null;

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
      if (this.frame) {
        this.write(convertPlacement(panel.placement, this.frame));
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

  /** The edge as the preview on show read it, with the flange's run along it; null while no preview is on show. */
  getEdgeFrame(): FlangeEdgeFrame | null {
    return this.frame;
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
    if (this.frame) {
      this.write(moveSpanEnd(this.panel.placement, this.frame, which, distanceFromThatEnd));
      this.panel.onChange?.();
    }
  }

  /**
   * Make the flange `width` wide, keeping what the placement on show keeps
   * fixed ({@link resizeSpan}); the preview and the statement follow as
   * after a field edit. Nothing without a preview on show.
   */
  setSpanWidth(width: number): void {
    if (this.frame) {
      this.write(resizeSpan(this.panel.placement, this.frame, width));
      this.panel.onChange?.();
    }
  }

  /**
   * Put a placement and its values in the dialog. The frame's span moves
   * with them at once, so that the next change measures from where this one
   * left the flange and not from a preview still to be answered.
   */
  private write(change: FlangePlacementChange): void {
    this.panel.setPlacement(change.kind);
    this.panel.setDimensions(change.dimensions);
    if (this.frame) {
      this.frame = { ...this.frame, ...change.span };
      this.onFrameChanged?.(this.frame);
    }
  }

  // -------------------------------------------------------------------------
  // What the tool says
  // -------------------------------------------------------------------------

  /** A flange grows from a wall: a solid is all the launcher asks of the scene. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return hasSolid(sceneObjects);
  }

  /** The edge, the length or the target it runs up to, and every option. */
  protected createRequest(): FlangeApplyOptions | Blocked {
    const edge = this.panel.edge.createValue();
    if (!edge) {
      return { error: EMPTY_EDGE };
    }
    const upTo = this.panel.endType === 'upto' ? this.panel.target.createValue() : null;
    if (this.panel.endType === 'upto' && !upTo) {
      return { error: EMPTY_TARGET };
    }
    const values = this.panel.read();
    return 'error' in values ? values : { ...values, edge, upTo };
  }

  /**
   * Every option restated, with what the statement keeps as written left
   * out or marked: the edge until it is re-picked, the target while its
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
    return {
      ...options,
      edge: this.panel.edge.editValue(),
      upTo,
      ...(length !== null && !FlangeFeatureService.asWritten(length, parsed.lengthText) ? { length } : {}),
      ...this.editSession({}, this.panel.edge.picksGeometry || picksTarget),
    };
  }

  /** The edge and the target as the preview addresses them, with the values once they all read. */
  protected ghostRequest(): FlangeGhostRequest | null {
    const edge = this.panel.edge.ghost();
    const upTo = this.panel.endType === 'upto' ? this.panel.target.ghost() : null;
    const values = this.panel.read();
    if (!edge || (this.panel.endType === 'upto' && !upTo) || 'error' in values) {
      return null;
    }
    return {
      feature: 'flange',
      op: values.op,
      edge,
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

  /** The edge picked says which part the statement lands in, and so whose rules the dialog shows. */
  protected override syncOptions(): void {
    const rules = this.rules.rulesFor?.(this.place()) ?? null;
    this.panel.setRules(rules ? { thickness: statedThickness(rules), bend: FlangeFeatureService.bendOf(rules) } : null);
  }

  protected override previewDerived(derived: Record<string, FeatureScalarValue> | undefined): void {
    this.answered = FlangeFeatureService.frameOf(derived);
  }

  /** The frame follows the preview on show: what its answer read of the edge, or none once it is cleared. */
  protected override previewDrawn(solids: GhostSolid[] | null): void {
    const frame = solids ? this.answered : null;
    this.answered = null;
    if (frame !== null || this.frame !== null) {
      this.frame = frame;
      this.onFrameChanged?.(frame);
    }
  }

  /** Where the flange is, for whoever knows the rules: the edited statement itself, or the part a new one lands in — its edge's. */
  private place(): TabPlace {
    const edited = this.editedStatement;
    return edited ? { statement: edited } : { part: scopePartLocation(this.panel.edge.pickedAt(), this.scene) };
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

  /** The frame a preview's answer carries, when it carries all of it. */
  private static frameOf(derived: Record<string, FeatureScalarValue> | undefined): FlangeEdgeFrame | null {
    const number = (key: string): number | null => {
      const value = derived?.[key];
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
