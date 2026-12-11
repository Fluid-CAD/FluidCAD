import {
  applyHem, applyHemEdit,
  type FeatureScalarValue, type FeatureSourcesResult, type GhostSolid, type HemApplyOptions, type HemEditOptions,
  type HemGhostRequest,
} from '../../api';
import { hasSolid } from '../../helpers/scene-utils';
import type { SceneObjectRender, SubSelection } from '../../types';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { EdgeFrames, type FlangeEdgeFrame } from './edge-frames';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { FlangeFeatureService, type FlangeHooks } from './flange-service';
import {
  convertPlacement, editableDimensions, moveSpanEnd, resizeSpan,
  type FlangeDimension, type FlangePlacementChange, type FlangePlacementKind,
} from './flange-placement';
import { HemPanel, type HemRow, type HemRulesShown } from './hem-panel';
import { OperandRowService, type Blocked } from './operand-row-service';
import { scopePartLocation } from './scope-targets';
import type { TabPlace } from './tab-service';

/** The parsed statement the dialog edits. */
type ParsedHem = ParsedFeatureOf<'hem'>;

/** What the Hem dialog reads and sends: no operand rows, its edges beside them. */
type HemWires = {
  parsed: ParsedHem;
  sources: Extract<FeatureSourcesResult, { feature: 'hem' }>;
  create: HemApplyOptions;
  edit: HemEditOptions;
  ghost: HemGhostRequest;
};

/** What an Apply with the Edge row empty is told. */
export const EMPTY_HEM_EDGE = 'Pick the edge of a wall to fold back.';

/**
 * The sheet metal Hem dialog, opened from the Sheet Metal menu:
 * `hem(length, edges)` folds the border of a wall back on itself along
 * each straight edge — closed, open, teardrop or rolled. Its rows
 * ({@link HemPanel}) take the edges as the Flange dialog's do (edges of a
 * solid or the narrow faces along them, a double-click taking a whole
 * outline); the rest are the fold's sizes for the type on show, its side
 * and position, the flange's Width group and Mitre. A part must state sheet
 * metal rules before it takes a hem (the cell is locked as the flange's
 * is); the dialog shows their thickness and, in the blank fields, what they
 * give this hem.
 *
 * Once the edges are picked and the fields read, the fold previews as
 * added material, its corners as built, and an engine refusal shows in the
 * dialog. Each preview answers every edge as the build reads it
 * ({@link EdgeFrames}), which the flange's dimensions on the model draw
 * from (it is a `FlangeSpanHost`). A timeline double-click reopens the
 * dialog over the statement, its edges as one "Current: …" chip kept as
 * written until re-picked, as the flange's.
 */
export class HemFeatureService extends OperandRowService<never, HemRow, HemWires, HemPanel> {
  /** The edge frame on show changed, or there is none. */
  onFrameChanged?: (frame: FlangeEdgeFrame | null) => void;

  private readonly rules: FlangeHooks;
  /** The edges as the previews read them, and the one on show. */
  private readonly frames = new EdgeFrames();

  constructor(
    container: HTMLElement,
    viewer: Viewer,
    launcher: FeatureLauncher = detachedLauncher(),
    hooks: FlangeHooks = {},
  ) {
    const panel = new HemPanel(container);
    super(container, viewer, launcher, hooks, panel, {
      kind: 'hem',
      noun: 'hem',
      create: applyHem,
      edit: applyHemEdit,
      extraRows: { edge: panel.edge },
      ghostKind: 'add',
    });
    this.rules = hooks;
    this.frames.onChange = frame => this.onFrameChanged?.(frame);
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

  // -------------------------------------------------------------------------
  // The hem along its edge: the run on show, for the dimensions on the model
  // -------------------------------------------------------------------------

  /** The edge on show as the preview read it, with the hem's run along it; null while none is on show. */
  getEdgeFrame(): FlangeEdgeFrame | null {
    return this.frames.current();
  }

  /** The dialog takes the pointer while it holds several edges: the one under it is the one whose distances show. */
  get isEdgeHovering(): boolean {
    return this.isActive && this.panel.edge.count > 1;
  }

  override handleHover(shapeId: string | null, sub: SubSelection, clientX: number, clientY: number): void {
    super.handleHover(shapeId, sub, clientX, clientY);
    if (this.isActive) {
      this.frames.showEdgeAt(shapeId, sub);
    }
  }

  /** The pointer rests on one of the edges the dialog holds: its distances go on show. */
  handleSelectedHover(shapeId: string, sub: SubSelection): void {
    if (this.isActive) {
      this.frames.showEdgeAt(shapeId, sub);
    }
  }

  getPlacementKind(): FlangePlacementKind {
    return this.panel.placement;
  }

  editableDimensions(): Record<FlangeDimension, boolean> {
    return editableDimensions(this.panel.placement);
  }

  /** Move one end of the hem along its edge, as the flange's dimensions on the model do. */
  setSpanEnd(which: 'start' | 'end', distanceFromThatEnd: number): void {
    const frame = this.getEdgeFrame();
    if (frame) {
      this.write(moveSpanEnd(this.panel.placement, frame, which, distanceFromThatEnd));
      this.panel.onChange?.();
    }
  }

  /** Make the hem `width` wide, as the flange's dimensions on the model do. */
  setSpanWidth(width: number): void {
    const frame = this.getEdgeFrame();
    if (frame) {
      this.write(resizeSpan(this.panel.placement, frame, width));
      this.panel.onChange?.();
    }
  }

  private write(change: FlangePlacementChange): void {
    this.panel.setPlacement(change.kind);
    this.panel.setDimensions(change.dimensions);
    this.frames.moveSpan(change.span);
  }

  // -------------------------------------------------------------------------
  // What the tool says
  // -------------------------------------------------------------------------

  /** A hem folds a wall: a solid is all the launcher asks of the scene. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return hasSolid(sceneObjects);
  }

  /** The edges, the length (none for a roll) and every option. */
  protected createRequest(): HemApplyOptions | Blocked {
    const edges = this.panel.edge.createValue();
    if (!edges) {
      return { error: EMPTY_HEM_EDGE };
    }
    const values = this.panel.read();
    return 'error' in values ? values : { ...values, edges };
  }

  /**
   * Every option restated, with what the statement keeps as written left
   * out: the edges until they are re-picked, the length while its field
   * reads as the statement wrote it. A roll sends no length: it writes none.
   */
  protected editRequest(_rows: object, parsed: ParsedHem): HemEditOptions | Blocked {
    const values = this.panel.read();
    if ('error' in values) {
      return values;
    }
    const { length, ...options } = values;
    const edges = this.panel.edge.editValue();
    if (!edges && !this.panel.edge.keepsStatement) {
      return { error: EMPTY_HEM_EDGE };
    }
    return {
      ...options,
      edges,
      ...(length !== null && !FlangeFeatureService.asWritten(length, parsed.lengthText) ? { length } : {}),
      ...this.editSession({}, this.panel.edge.picksGeometry),
    };
  }

  /** The edges as the preview addresses them, with the values once they all read. */
  protected ghostRequest(): HemGhostRequest | null {
    const edges = this.panel.edge.ghost();
    const values = this.panel.read();
    if (!edges || 'error' in values) {
      return null;
    }
    this.frames.asked(edges);
    return {
      feature: 'hem',
      edges,
      length: values.length,
      type: values.type,
      gap: values.gap,
      radius: values.radius,
      angle: values.angle,
      flip: values.flip,
      position: values.position,
      kFactor: values.kFactor,
      ...FlangeFeatureService.widthOptions(values.placement),
      relief: values.relief?.type ?? null,
      reliefDepth: values.relief?.depth ?? null,
      reliefWidth: values.relief?.width ?? null,
      miter: values.miter,
    };
  }

  /** The edges on the statement's own as a "Current: …" chip, the options as written. */
  protected override seedEdit(parsed: ParsedHem): void {
    this.panel.edge.seedKeep(parsed.edgeText);
    this.panel.seedOptions(parsed);
  }

  /** What the statement's own edges resolve to, which the chip lights and the preview stands on. */
  protected override seedSources(sources: HemWires['sources'] | null): void {
    this.panel.edge.setKeptSource(sources?.edges ?? null);
  }

  /** The edge picked says which part the statement lands in, and so whose rules the dialog shows; Mitre is on show for several edges. */
  protected override syncOptions(): void {
    const rules = this.rules.rulesFor?.(this.place()) ?? null;
    this.panel.setRules(rules ? HemFeatureService.rulesShown(rules) : null);
    this.panel.setCornersShown(this.panel.edge.count > 1);
  }

  protected override previewDerived(derived: Record<string, FeatureScalarValue> | undefined): void {
    this.frames.answer(derived);
  }

  protected override previewDrawn(solids: GhostSolid[] | null): void {
    this.frames.drawn(solids);
  }

  /** Where the hem is, for whoever knows the rules: the edited statement itself, or the part a new one lands in — its edge's. */
  private place(): TabPlace {
    const edited = this.editedStatement;
    return edited ? { statement: edited } : { part: scopePartLocation(this.panel.edge.pickedAt(), this.scene) };
  }

  /** What the dialog shows of a rules row: the flange's, with the thickness as a number for an open hem's gap. */
  static rulesShown(rules: SceneObjectRender): HemRulesShown {
    const thickness: unknown = rules.object?.thickness;
    return {
      ...FlangeFeatureService.rulesShown(rules),
      sheet: typeof thickness === 'number' && Number.isFinite(thickness) ? thickness : null,
    };
  }
}
