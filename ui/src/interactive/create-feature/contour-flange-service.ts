import {
  applyContourFlange, applyContourFlangeEdit,
  type ContourFlangeApplyOptions, type ContourFlangeEditOptions, type ContourFlangeGhostRequest,
  type FeatureScalarValue, type FeatureSourcesResult, type GhostSolid,
} from '../../api';
import type { SceneObjectRender, SubSelection } from '../../types';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { ContourFlangePanel, type ContourFlangeRow, type ContourRulesShown } from './contour-flange-panel';
import { EMPTY_SKETCH } from './contour-profile-row';
import { EdgeFrames, type FlangeEdgeFrame } from './edge-frames';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { FlangeFeatureService, type FlangeHooks } from './flange-service';
import {
  convertPlacement, editableDimensions, moveSpanEnd, resizeSpan,
  type FlangeDimension, type FlangePlacementChange, type FlangePlacementKind,
} from './flange-placement';
import { OperandRowService, type Blocked } from './operand-row-service';
import { statedThickness } from './rules-thickness-line';
import { scopePartLocation } from './scope-targets';
import { collectSketchProfiles } from './sketch-profiles';
import type { TabPlace } from './tab-service';

/** The parsed statement the dialog edits. */
type ParsedContourFlange = ParsedFeatureOf<'contour-flange'>;

/** What the Contour Flange dialog reads and sends: no operand rows, its profile and its edges beside them. */
type ContourFlangeWires = {
  parsed: ParsedContourFlange;
  sources: Extract<FeatureSourcesResult, { feature: 'contour-flange' }>;
  create: ContourFlangeApplyOptions;
  edit: ContourFlangeEditOptions;
  ghost: ContourFlangeGhostRequest;
};

/**
 * The sheet metal Contour Flange dialog, opened from the Sheet Metal menu:
 * `contourFlange(profile)` folds an open sketch profile into walls and
 * bends and sweeps it along the sketch's normal, starting a part;
 * `contourFlange(profile, edges)` runs it along edges of a wall. Its rows
 * ({@link ContourFlangePanel}) take the profile's sketch — the active one
 * by default — and, optionally, the edges: the form follows them, offering
 * the extent and the side of the sheet with none, the flange's Width group
 * and its corners with some.
 *
 * Starting a part that states no rules, a Thickness field stands in for
 * them: Apply writes `sheetMetal(thickness)` ahead of the statement, as the
 * Tab dialog does. Along edges the rules are the part's, which must state
 * them.
 *
 * The section previews as added material once the profile and the fields
 * read; an engine refusal (a closed profile, a segment too short for its
 * bends) shows in the dialog. Along edges each preview answers every edge
 * as the build reads it ({@link EdgeFrames}), which the flange's
 * dimensions on the model draw from (it is a `FlangeSpanHost`). A timeline
 * double-click reopens the dialog over the statement, its profile and its
 * edges as "Current: …" chips kept as written until re-picked.
 */
export class ContourFlangeFeatureService extends OperandRowService<never, ContourFlangeRow, ContourFlangeWires, ContourFlangePanel> {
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
    const panel = new ContourFlangePanel(container);
    super(container, viewer, launcher, hooks, panel, {
      kind: 'contour-flange',
      noun: 'contour flange',
      create: applyContourFlange,
      edit: applyContourFlangeEdit,
      extraRows: { profile: panel.profile, edges: panel.edges },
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
  // Along edges: the run on show, for the dimensions on the model
  // -------------------------------------------------------------------------

  /** The edge on show as the preview read it, with the run along it; null while none is on show. */
  getEdgeFrame(): FlangeEdgeFrame | null {
    return this.frames.current();
  }

  /** The dialog takes the pointer while it holds several edges: the one under it is the one whose distances show. */
  get isEdgeHovering(): boolean {
    return this.isActive && this.panel.edges.count > 1;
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

  /** The placement the Width select is on; starting a part there is none to dimension. */
  getPlacementKind(): FlangePlacementKind {
    return this.panel.isAlongEdges ? this.panel.placement : 'full';
  }

  editableDimensions(): Record<FlangeDimension, boolean> {
    return editableDimensions(this.panel.placement);
  }

  /** Move one end of the run to `distanceFromThatEnd` from the edge's end on its side, as the flange's dialog does. */
  setSpanEnd(which: 'start' | 'end', distanceFromThatEnd: number): void {
    const frame = this.getEdgeFrame();
    if (frame) {
      this.write(moveSpanEnd(this.panel.placement, frame, which, distanceFromThatEnd));
      this.panel.onChange?.();
    }
  }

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

  /** A contour flange is folded from a sketch: one in the scene is all the launcher asks. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return collectSketchProfiles(sceneObjects).length > 0;
  }

  /** The profile, the edges — none starting a part — and every option. */
  protected createRequest(): ContourFlangeApplyOptions | Blocked {
    const profile = this.panel.profile.createValue();
    if (!profile) {
      return { error: this.panel.profile.emptyProfile };
    }
    if (this.panel.profile.selectedOption()?.hasGeometry === false) {
      return { error: EMPTY_SKETCH };
    }
    const values = this.panel.read();
    if ('error' in values) {
      return values;
    }
    return { ...values, profile, edges: this.panel.edges.createValue() ?? [] };
  }

  /**
   * Every option restated, the profile and the edges left out while they
   * are the statement's own; edges taken off an edge-run statement make it
   * one that starts a part.
   */
  protected editRequest(_rows: object, parsed: ParsedContourFlange): ContourFlangeEditOptions | Blocked {
    const values = this.panel.read();
    if ('error' in values) {
      return values;
    }
    const { thickness: _thickness, ...options } = values;
    let edges = this.panel.edges.editValue();
    if (!edges && !this.panel.edges.keepsStatement && parsed.edgeText !== null) {
      edges = [];
    }
    return {
      ...options,
      profile: this.panel.profile.editValue(),
      edges,
      ...this.editSession({}, this.panel.edges.picksGeometry),
    };
  }

  /** The profile and the edges as the preview addresses them, with the values once they all read. */
  protected ghostRequest(): ContourFlangeGhostRequest | null {
    const profile = this.panel.profile.sketch();
    if (!profile || this.panel.profile.selectedOption()?.hasGeometry === false) {
      return null;
    }
    const values = this.panel.read();
    if ('error' in values) {
      return null;
    }
    const edges = this.panel.isAlongEdges ? this.panel.edges.ghost() : [];
    if (!edges) {
      return null;
    }
    this.frames.asked(edges);
    const extent = values.extent;
    return {
      feature: 'contour-flange',
      op: values.op,
      profile,
      edges,
      distance: extent?.distance ?? null,
      distance2: extent?.kind === 'two' ? extent.distance2 : null,
      symmetric: extent?.kind === 'symmetric',
      side: this.panel.isAlongEdges ? null : values.side,
      radius: values.radius,
      thickness: values.thickness ?? null,
      ...FlangeFeatureService.widthOptions(values.placement),
      miter: values.miter,
      gap: values.gap,
      cornerRelief: values.cornerRelief,
    };
  }

  /** The profile and the edges on the statement's own as "Current: …" chips, the options as written. */
  protected override seedEdit(parsed: ParsedContourFlange): void {
    this.panel.profile.seedKeep(parsed.profileText);
    if (parsed.edgeText !== null) {
      this.panel.edges.seedKeep(parsed.edgeText);
    } else {
      this.panel.edges.reset();
    }
    this.panel.seedOptions(parsed);
  }

  /** What the statement's own profile and edges resolve to, which their chips light and the preview stands on. */
  protected override seedSources(sources: ContourFlangeWires['sources'] | null): void {
    this.panel.profile.setKeptSource(sources?.profile ?? null);
    this.panel.edges.setKeptSource(sources?.edges ?? null);
  }

  /**
   * The edges say which form the dialog shows; the profile — else the first
   * edge — which part the statement lands in, and so whose rules it shows,
   * or the Thickness field a part without them takes.
   */
  protected override syncOptions(): void {
    // An edit that keeps the statement's edges runs along them before the engine has said which they are.
    const edges = this.panel.edges.keepsStatement ? Math.max(1, this.panel.edges.count) : this.panel.edges.count;
    this.panel.setEdges(edges);
    const rules = this.rules.rulesFor?.(this.place()) ?? null;
    this.panel.setRules(rules ? ContourFlangeFeatureService.rulesShown(rules) : null);
    this.panel.setThickness(rules
      ? { kind: 'rules', text: statedThickness(rules) }
      : { kind: this.editedStatement ? 'none' : 'field' });
  }

  protected override previewDerived(derived: Record<string, FeatureScalarValue> | undefined): void {
    this.frames.answer(derived);
  }

  protected override previewDrawn(solids: GhostSolid[] | null): void {
    this.frames.drawn(solids);
  }

  /** Where the contour flange is, for whoever knows the rules: the edited statement, or the part a new one lands in. */
  private place(): TabPlace {
    const edited = this.editedStatement;
    if (edited) {
      return { statement: edited };
    }
    return { part: scopePartLocation(this.panel.profile.pickedAt() ?? this.panel.edges.pickedAt(), this.scene) };
  }

  /** What the dialog shows of a rules row: its thickness, its radius and K-factor, and its gap. */
  private static rulesShown(rules: SceneObjectRender): ContourRulesShown {
    const shown = FlangeFeatureService.rulesShown(rules);
    return { thickness: shown.thickness, radius: shown.bend.radius, kFactor: shown.bend.kFactor, gap: shown.gap };
  }
}
