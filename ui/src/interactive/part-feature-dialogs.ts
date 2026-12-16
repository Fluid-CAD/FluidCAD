import type { FeatureEditTarget, ParsedFeatureStatement } from '../api';
import type { ConnectorData, SceneObjectRender } from '../types';
import type { BooleanFeatureService } from './create-feature/boolean-service';
import type { BridgeFeatureService } from './create-feature/bridge-service';
import type { ColorFeatureService } from './create-feature/color-service';
import type { CompositeCurveFeatureService } from './create-feature/composite-curve-service';
import type { ConnectorFeatureService } from './create-feature/connector-service';
import type { CopyFeatureService } from './create-feature/copy-service';
import type { ExtrudeFeatureService } from './create-feature/extrude-service';
import type { HelixFeatureService } from './create-feature/helix-service';
import type { HoleFeatureService } from './create-feature/hole/hole-service';
import type { IntersectionCurveFeatureService } from './create-feature/intersection-curve-service';
import type { LoftFeatureService } from './create-feature/loft-service';
import type { MirrorFeatureService } from './create-feature/mirror-service';
import type { OffsetCurveFeatureService } from './create-feature/offset-curve-service';
import type { FillFeatureService } from './create-feature/fill-service';
import type { FlangeFeatureService } from './create-feature/flange-service';
import type { ContourFlangeFeatureService } from './create-feature/contour-flange-service';
import type { LoftedFlangeFeatureService } from './create-feature/lofted-flange-service';
import type { BendFeatureService } from './create-feature/bend-service';
import type { JogFeatureService } from './create-feature/jog-service';
import type { HemFeatureService } from './create-feature/hem-service';
import type { CutoutFeatureService } from './create-feature/cutout-service';
import type { UnbendFeatureService } from './create-feature/unbend-service';
import type { RebendFeatureService } from './create-feature/rebend-service';
import type { DeleteFaceFeatureService } from './create-feature/delete-face-service';
import type { OffsetSurfaceFeatureService } from './create-feature/offset-surface-service';
import type { PlaneFeatureService } from './create-feature/plane-service';
import type { ProjectedCurveFeatureService } from './create-feature/projected-curve-service';
import type { RepeatFeatureService } from './create-feature/repeat-service';
import type { RevolveFeatureService } from './create-feature/revolve-service';
import type { RibFeatureService } from './create-feature/rib-service';
import type { RotateFeatureService } from './create-feature/rotate-service';
import type { SheetMetalRulesService } from './create-feature/sheet-metal-rules-service';
import type { SplitFeatureService } from './create-feature/split-service';
import type { SweepFeatureService } from './create-feature/sweep-service';
import type { TabFeatureService } from './create-feature/tab-service';
import type { TextEditService } from './create-feature/text-edit-service';
import type { ThickenFeatureService } from './create-feature/thicken-service';
import type { TranslateFeatureService } from './create-feature/translate-service';
import type { WrapFeatureService } from './create-feature/wrap-service';
import {
  FeatureDialogRegistry, ServiceDialog,
  type FeatureDialogExit, type FeatureDialogService, type FeatureEditInfo, type ParsedFeatureKind,
} from './feature-dialog-registry';

/** The built-in part-mode dialog services, constructed by the page. */
export type PartDialogServices = {
  extrude: ExtrudeFeatureService;
  rib: RibFeatureService;
  hole: HoleFeatureService;
  revolve: RevolveFeatureService;
  sweep: SweepFeatureService;
  wrap: WrapFeatureService;
  loft: LoftFeatureService;
  helix: HelixFeatureService;
  intersectionCurve: IntersectionCurveFeatureService;
  projectedCurve: ProjectedCurveFeatureService;
  offsetCurve: OffsetCurveFeatureService;
  bridge: BridgeFeatureService;
  compositeCurve: CompositeCurveFeatureService;
  thicken: ThickenFeatureService;
  offsetSurface: OffsetSurfaceFeatureService;
  fill: FillFeatureService;
  deleteFace: DeleteFaceFeatureService;
  sheetMetalRules: SheetMetalRulesService;
  tab: TabFeatureService;
  flange: FlangeFeatureService;
  contourFlange: ContourFlangeFeatureService;
  loftedFlange: LoftedFlangeFeatureService;
  bend: BendFeatureService;
  jog: JogFeatureService;
  hem: HemFeatureService;
  cutout: CutoutFeatureService;
  unbend: UnbendFeatureService;
  rebend: RebendFeatureService;
  repeat: RepeatFeatureService;
  copy: CopyFeatureService;
  mirror: MirrorFeatureService;
  translate: TranslateFeatureService;
  rotate: RotateFeatureService;
  split: SplitFeatureService;
  connector: ConnectorFeatureService;
  boolean: BooleanFeatureService;
  color: ColorFeatureService;
  plane: PlaneFeatureService;
  text: TextEditService;
};

/**
 * The text edit dialog (a timeline double-click on a text row). It is
 * edit-only and pick-less: it takes no viewer or timeline picks, has no
 * toolbar button and leaves the Sketch button alone. Open means editing, and
 * the sketch UI stays suspended for as long as it is open.
 */
class TextEditDialog implements FeatureDialogService {
  readonly id = 'text';
  readonly editRowTypes = ['text'];
  readonly parsedFeatures: readonly ParsedFeatureKind[] = ['text'];
  readonly toolbarButton = null;
  readonly pinsSketchToolbar = false;
  readonly blocksSketchButton = false;
  readonly isPicking = false;

  constructor(private readonly service: TextEditService) {}

  get isActive(): boolean {
    return this.service.isActive;
  }

  get isEditing(): boolean {
    return this.service.isActive;
  }

  get sketchUISuspended(): boolean {
    return this.service.isActive;
  }

  exit(opts: FeatureDialogExit = {}): void {
    this.service.exit(opts.editEnd);
  }

  enterEdit(target: FeatureEditTarget, parsed: ParsedFeatureStatement, info: FeatureEditInfo): void {
    if (parsed.feature === 'text') {
      this.service.enterEdit(target, parsed, info);
    }
  }

  handleSceneRendered(sceneObjects: SceneObjectRender[], stop: number, isRollback: boolean): void {
    this.service.handleSceneRendered(sceneObjects, stop, isRollback);
  }
}

/**
 * Registers the built-in part-mode dialogs, each through a thin adapter over
 * its service. The order is the scene fan-out's and the timeline intercept's;
 * `part-feature-dialogs.test.ts` pins it. The viewport chains used to list
 * the dialogs in other orders, which never mattered: one dialog is armed at a
 * time, and every claim below reads its own dialog's armed state.
 */
export class PartFeatureDialogs {
  static register(registry: FeatureDialogRegistry, s: PartDialogServices): void {
    registry.register(new ServiceDialog('extrude', s.extrude, {
      // Cut is extrude's remove operation.
      edit: { rowTypes: ['extrude', 'cut'], kind: 'extrude', open: (t, p, i) => s.extrude.enterEdit(t, p, i) },
      toolbarButton: s.extrude.toolbarButton,
      pinsSketchToolbar: true,
      // A face click always has a slot to land in while the dialog is up:
      // the profile slot takes it as the face to extrude, "Up to face" as
      // the target face, an armed scope slot as a whole solid. On the
      // Surface tab the profile slot is a curve row: an edge click lands in
      // it, and an edge of a body grows it by the right-click menu's groups
      // or a double-click's rim loop or bucket.
      picking: (d) => (d.isActive && !d.isEditing) || d.isProfileFacePicking || d.isCurveProfilePicking
        || d.isFacePicking || d.isScopePicking,
      claims: {
        click: (d) => d.isProfileFacePicking || d.isCurveProfilePicking || d.isFacePicking || d.isScopePicking,
        contextMenu: (d) => d.isCurveProfilePicking,
        doubleClick: (d) => d.isCurveProfilePicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('rib', s.rib, {
      edit: { rowTypes: ['rib'], kind: 'rib', open: (t, p, i) => s.rib.enterEdit(t, p, i) },
      toolbarButton: s.rib.toolbarButton,
      pinsSketchToolbar: true,
      picking: (d) => d.isPicking,
      // A face or edge selects its whole solid into the scope slot.
      claims: { click: (d) => d.isPicking },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('hole', s.hole, {
      edit: { rowTypes: ['hole'], kind: 'hole', open: (t, p, i) => s.hole.enterEdit(t, p, i) },
      toolbarButton: s.hole.toolbarButton,
      pinsSketchToolbar: true,
      picking: (d) => d.isPicking,
      claims: {
        // A vertex dot or a face/edge anchor is a placement; a face or edge
        // with the scope slot armed its whole solid.
        click: (d) => d.isPicking,
        connector: (d) => d.isPicking,
        // The anchor suggestion floats at the hovered face/edge.
        hover: (d) => d.isPicking,
      },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('revolve', s.revolve, {
      edit: { rowTypes: ['revolve'], kind: 'revolve', open: (t, p, i) => s.revolve.enterEdit(t, p, i) },
      toolbarButton: s.revolve.toolbarButton,
      pinsSketchToolbar: true,
      picking: (d) => d.isAxisPicking,
      // An edge, an axis line or (axis slot armed) a connector gizmo is the
      // axis. On the Surface tab with the profile slot armed, an edge click
      // is a curve of the profile instead, and an edge of a body grows it by
      // the right-click menu's groups or a double-click's rim loop or bucket.
      claims: {
        click: (d) => d.isAxisPicking,
        axis: (d) => d.isAxisPicking,
        connector: (d) => d.isConnectorPicking,
        contextMenu: (d) => d.isCurveProfilePicking,
        doubleClick: (d) => d.isCurveProfilePicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('sweep', s.sweep, {
      edit: { rowTypes: ['sweep'], kind: 'sweep', open: (t, p, i) => s.sweep.enterEdit(t, p, i) },
      toolbarButton: s.sweep.toolbarButton,
      pinsSketchToolbar: true,
      picking: (d) => (d.isActive && !d.isEditing) || d.isEdgePicking,
      // Live path picking owns edge clicks, and the right-click chain and
      // double-click bucket expansion of the modify tools. On the Surface
      // tab with the profile slot armed, the service hands all three to the
      // profile instead.
      claims: {
        click: (d) => d.isEdgePicking,
        contextMenu: (d) => d.isEdgePicking,
        doubleClick: (d) => d.isEdgePicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('wrap', s.wrap, {
      edit: { rowTypes: ['wrap'], kind: 'wrap', open: (t, p, i) => s.wrap.enterEdit(t, p, i) },
      toolbarButton: s.wrap.toolbarButton,
      pinsSketchToolbar: true,
      picking: (d) => d.isFacePicking,
      // The pick is the target face.
      claims: { click: (d) => d.isFacePicking },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('loft', s.loft, {
      edit: { rowTypes: ['loft'], kind: 'loft', open: (t, p, i) => s.loft.enterEdit(t, p, i) },
      toolbarButton: s.loft.toolbarButton,
      pinsSketchToolbar: true,
      picking: (d) => d.isFacePicking,
      // Face profiles, scoped vertex connections and solid scope picks. On
      // the Surface tab an edge click is a curve of the profiles, and an
      // edge of a body grows them by the right-click menu's groups or a
      // double-click's rim loop or bucket while their list is armed.
      claims: {
        click: (d) => d.isFacePicking,
        contextMenu: (d) => d.isCurveProfilePicking,
        doubleClick: (d) => d.isCurveProfilePicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('helix', s.helix, {
      edit: { rowTypes: ['helix'], kind: 'helix', open: (t, p, i) => s.helix.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // An edge or a connector gizmo (axis mode) or a face (face mode) is the helix's source.
      claims: { click: (d) => d.isPicking, axis: (d) => d.isAxisPicking, connector: (d) => d.isConnectorPicking },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('intersection-curve', s.intersectionCurve, {
      edit: {
        rowTypes: ['intersection-curve'],
        kind: 'intersection-curve',
        open: (t, p, i) => s.intersectionCurve.enterEdit(t, p, i),
      },
      picking: (d) => d.isPicking,
      // Two surface rows: a face is that face for the armed row, of a solid
      // or a surface, and grows it by the right-click
      // menu's groups or a double-click's bucket. A surface's row in the
      // timeline lands there too.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
      },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('projected-curve', s.projectedCurve, {
      edit: {
        rowTypes: ['projected-curve'],
        kind: 'projected-curve',
        open: (t, p, i) => s.projectedCurve.enterEdit(t, p, i),
      },
      picking: (d) => d.isPicking,
      // A curve row, a surface row and a direction. A click lands in the
      // armed row; an edge or a face of a body grows its operand row by the
      // right-click menu's groups or a double-click's chain or bucket. The
      // Direction row takes axis lines, plane quads and connector gizmos
      // too, and Curves a sketch's wire; a row of the timeline lands in the
      // armed row as well.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
        axis: (d) => d.isDirectionPicking,
        plane: (d) => d.isDirectionPicking,
        connector: (d) => d.isDirectionPicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('offset-curve', s.offsetCurve, {
      // Only the curve form of `offset(…)` (outside a sketch, with `{ on }`)
      // makes an offset-curve row; the sketch tool's `offset` rows keep
      // their own dialog, and the surface form opens Surfaces › Offset.
      edit: {
        rowTypes: ['offset-curve'],
        kind: 'offset-curve',
        open: (t, p, i) => s.offsetCurve.enterEdit(t, p, i),
      },
      picking: (d) => d.isPicking,
      // A curve row and a surface row. A click lands in the armed row; an
      // edge or a face of a body grows it by the right-click menu's groups
      // or a double-click's chain, rim loop or bucket. Edges takes a
      // sketch's wire too, and a row of the timeline lands in the armed row.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('bridge', s.bridge, {
      edit: { rowTypes: ['bridge'], kind: 'bridge', open: (t, p, i) => s.bridge.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // Two end rows. A click lands in the armed one: a vertex as itself,
      // an edge — a sketch's edge by its wire — as the end its anchor
      // suggestion floats nearest the click; the hover floats it. The
      // right-click menu and a double-click grow no end; a timeline row is
      // refused in the row's words.
      claims: {
        click: (d) => d.isPicking,
        hover: (d) => d.isHoverPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('curve', s.compositeCurve, {
      // The composite curve, `curve(...parts)`: its row type and its
      // statement kind are both `curve`.
      edit: { rowTypes: ['curve'], kind: 'curve', open: (t, p, i) => s.compositeCurve.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // One curve row, its pieces. A click lands in it: an edge of a body as
      // that edge, a curve or a sketch — by its wire — whole; an edge of a
      // body grows it by the right-click menu's groups or a double-click's
      // chain or rim loop, and a row of the timeline lands there too.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('thicken', s.thicken, {
      edit: { rowTypes: ['thicken'], kind: 'thicken', open: (t, p, i) => s.thicken.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // One surface row and the scope beside it. A click lands in the armed
      // row: a face takes that face, of a solid or a surface — grown by the
      // right-click menu's groups or a double-click's bucket — and with
      // Scope armed a face or an edge its solid; a row of the timeline lands
      // in the armed row too.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
      },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('offset-surface', s.offsetSurface, {
      // The surface form of `offset(…)`: outside a sketch, with no `{ on }`.
      edit: {
        rowTypes: ['offset-surface'],
        kind: 'offset-surface',
        open: (t, p, i) => s.offsetSurface.enterEdit(t, p, i),
      },
      picking: (d) => d.isPicking,
      // One surface row. A click lands in it: a face takes that face, of a
      // solid or a surface — grown by the right-click menu's groups or a
      // double-click's bucket —; a surface's row in the timeline lands there
      // too, whole.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
      },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('fill', s.fill, {
      edit: { rowTypes: ['fill'], kind: 'fill', open: (t, p, i) => s.fill.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // Three rows. A click lands in the armed one. Boundary: an edge of a
      // body as that edge, a curve or a sketch — by its wire — whole; an
      // edge grows it by a double-click's rim loop or chain, or by the
      // right-click menu's groups. Adjacent faces: a face as that face, of
      // a surface too, grown the same ways. Guides: as Boundary, and a
      // vertex as the point it lies at. A row of the timeline lands in a
      // curve row.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('delete-face', s.deleteFace, {
      edit: {
        rowTypes: ['delete-face'],
        kind: 'delete-face',
        open: (t, p, i) => s.deleteFace.enterEdit(t, p, i),
      },
      picking: (d) => d.isPicking,
      // One row of single faces. A click lands in it: a face takes that
      // face, of a solid or a surface, never its body — grown by the
      // right-click menu's groups or a double-click's bucket. A row of the
      // timeline is refused in the dialog: a body is no face to delete.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
      },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('sheet-metal-rules', s.sheetMetalRules, {
      edit: {
        rowTypes: ['sheet-metal-rules'],
        kind: 'sheet-metal-rules',
        open: (t, p, i) => s.sheetMetalRules.enterEdit(t, p, i),
      },
      // The rules name no geometry: the dialog takes no pick of any kind.
      picking: () => false,
    }));
    // After the rules: on a render the tab reads the thickness off the rows
    // the rules dialog has just taken.
    registry.register(new ServiceDialog('tab', s.tab, {
      edit: { rowTypes: ['tab'], kind: 'tab', open: (t, p, i, row) => s.tab.enterEdit(t, p, i, row) },
      pinsSketchToolbar: true,
      // A sketch's wires and its regions are the profile for as long as a
      // new tab is composed; a face or edge is a whole solid only with the
      // scope slot armed.
      picking: (d) => (d.isActive && !d.isEditing) || d.isScopePicking,
      claims: { click: (d) => d.isScopePicking },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('flange', s.flange, {
      edit: { rowTypes: ['flange'], kind: 'flange', open: (t, p, i) => s.flange.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // Two rows. A click lands in the armed one: in Edge an edge of a wall,
      // or the narrow face along it, added to the list or taken off it; in
      // Up to a face, a plane quad or an origin plane. A double-click grows
      // Edge by the group of the edge (a wall's outline); the right-click
      // menu grows neither. A plane's timeline row lands in Up to, any other
      // is refused in the armed row's words. With several edges the dialog
      // follows the pointer: the picked edge under it shows its distances.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
        plane: (d) => d.isPlanePicking,
        hover: (d) => d.isEdgeHovering,
      },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('contour-flange', s.contourFlange, {
      edit: { rowTypes: ['contour-flange'], kind: 'contour-flange', open: (t, p, i) => s.contourFlange.enterEdit(t, p, i) },
      pinsSketchToolbar: true,
      picking: (d) => d.isPicking,
      // Two rows. Profile takes a sketch — its wires in the view, its row
      // in the timeline; Edges an edge of a wall, or the narrow face along
      // it, added to the list or taken off it, a double-click growing it by
      // the wall's outline. With several edges the dialog follows the
      // pointer: the picked edge under it shows its distances.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
        hover: (d) => d.isEdgeHovering,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('lofted-flange', s.loftedFlange, {
      edit: { rowTypes: ['lofted-flange'], kind: 'lofted-flange', open: (t, p, i) => s.loftedFlange.enterEdit(t, p, i) },
      pinsSketchToolbar: true,
      picking: (d) => d.isPicking,
      // Three rows. Profile 1 and Profile 2 each take a sketch — its wires
      // in the view, its row in the timeline —, the first handing the
      // border to the second; Rip point takes a click on a wire of Profile
      // 1's sketch, at the point of it under the pointer.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('bend', s.bend, {
      edit: { rowTypes: ['bend'], kind: 'bend', open: (t, p, i) => s.bend.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // One row of lines. A click lands in it: on a sketch's wire the line
      // drawn there, written through its sketch; a straight edge as that
      // edge; a curve object whole. A sketch's or a curve's timeline row is
      // taken whole. A click on the arrow the dialog draws on the model is
      // the overlay's (it keeps the other side), never a pick.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('jog', s.jog, {
      edit: { rowTypes: ['jog'], kind: 'jog', open: (t, p, i) => s.jog.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // One row, the line, as a bend's: on a sketch's wire the line drawn
      // there, written through its sketch; a straight edge as that edge; a
      // curve object whole. A sketch's or a curve's timeline row is taken
      // whole. A click on the arrow the dialog draws on the model is the
      // overlay's (it keeps the other side), never a pick.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('hem', s.hem, {
      edit: { rowTypes: ['hem'], kind: 'hem', open: (t, p, i) => s.hem.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // One row, as the flange's Edge: a click takes an edge of a wall, or
      // the narrow face along it, onto the list or off it; a double-click
      // grows it by the wall's outline. With several edges the dialog
      // follows the pointer: the picked edge under it shows its distances.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
        hover: (d) => d.isEdgeHovering,
      },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('cutout', s.cutout, {
      edit: { rowTypes: ['cutout'], kind: 'cutout', open: (t, p, i) => s.cutout.enterEdit(t, p, i) },
      pinsSketchToolbar: true,
      picking: (d) => d.isPicking,
      // Two rows. Profile takes a sketch — its wires in the view, its row
      // in the timeline; Scope a solid — a face or an edge of one in the
      // view, or its row — onto the list or off it.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('unbend', s.unbend, {
      edit: { rowTypes: ['unbend'], kind: 'unbend', open: (t, p, i) => s.unbend.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // Two rows. Bends takes the curved face of a bend onto the list or
      // off it, a double-click growing it by the face's group; Fixed one
      // face of a wall, in place of the one it held.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
      },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('rebend', s.rebend, {
      edit: { rowTypes: ['rebend'], kind: 'rebend', open: (t, p, i) => s.rebend.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // One row, chosen in its dropdown or by an unbend's timeline row; the
      // view takes no pick.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
      },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('repeat', s.repeat, {
      // `repeat('mirror'|'rotate', …)` rows carry the mirror and rotate
      // feature types; they parse as `repeat` all the same. A raw-matrix
      // repeat surfaces its parse refusal as the toast.
      edit: {
        rowTypes: ['repeat-linear', 'repeat-circular', 'repeat-matrix'],
        kind: 'repeat',
        open: (t, p, i) => s.repeat.enterEdit(t, p, i),
      },
      picking: (d) => d.isPicking,
      claims: {
        // An edge is the repeat axis, a face (Mirror type) the mirror plane.
        click: (d) => d.isPicking,
        axis: (d) => d.isAxisPicking,
        plane: (d) => d.isPlanePicking,
        // A connector gizmo: an armed axis slot's axis, else the dialog
        // explains that Copy repeats connectors.
        connector: (d) => d.isPicking,
      },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('copy', s.copy, {
      // A connector copy row opens it too, filed with its part's connectors;
      // a copy that follows a repeat (`copy(holes, bolt)`) opens on "Along a
      // repeat". A 2D copy row edits on the sketch rails, not here.
      edit: {
        rowTypes: ['copy-linear', 'copy-circular', 'copy-pattern'],
        kind: 'copy',
        open: (t, p, i) => s.copy.enterEdit(t, p, i),
      },
      picking: (d) => d.isPicking,
      claims: {
        // A face or edge selects its whole solid as a target, or (axis slot
        // armed) an edge is the copy axis; a connector gizmo is a target or
        // the axis.
        click: (d) => d.isPicking,
        axis: (d) => d.isAxisPicking,
        connector: (d) => d.isPicking,
      },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('mirror', s.mirror, {
      // The 3D `mirror()` rows; a 2D mirror row edits on the sketch rails.
      edit: { rowTypes: ['mirror'], kind: 'mirror', open: (t, p, i) => s.mirror.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // A face or edge selects its whole solid as a target, or (plane slot
      // armed) a face is the mirror plane.
      claims: { click: (d) => d.isPicking, plane: (d) => d.isPlanePicking },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('translate', s.translate, {
      edit: { rowTypes: ['translate'], kind: 'translate', open: (t, p, i) => s.translate.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // A face or edge selects its whole solid as a target; the gizmo's own
      // gestures never reach the click chain.
      claims: { click: (d) => d.isPicking },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('rotate', s.rotate, {
      edit: { rowTypes: ['rotate'], kind: 'rotate', open: (t, p, i) => s.rotate.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // A face or edge selects its whole solid as a target, or (axis slot
      // armed) an edge or a connector gizmo is the rotation axis.
      claims: { click: (d) => d.isPicking, axis: (d) => d.isAxisPicking, connector: (d) => d.isConnectorPicking },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('split', s.split, {
      edit: { rowTypes: ['split'], kind: 'split', open: (t, p, i) => s.split.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // Two tabs, Targets and Cut in each. A click lands in the armed row: in
      // the Solid tab's Targets a face or an edge takes its solid whole; in
      // the Face tab's — a surface row — a face takes that face, grown by
      // the right-click menu's groups or a double-click's bucket; in Cut a
      // face or an edge of a body takes that face or edge (a curve whole or
      // its one curve clicked, a surface by its one face, in the Face tab),
      // a sketch's wire seeds the cut and a plane quad is the cut plane. A
      // row of the timeline lands in the row that takes it.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isPicking,
        doubleClick: (d) => d.isPicking,
        plane: (d) => d.isPlanePicking,
      },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new ServiceDialog('connector', s.connector, {
      // A connector row sits inside its part() body. The copies a `copy()`
      // made of one have no statement of their own and never open it.
      edit: {
        rowTypes: ['connector'],
        kind: 'connector',
        open: (t, p, i, row) => s.connector.enterEdit(t, p, i, PartFeatureDialogs.connectorFrameOf(row)),
      },
      pinsSketchToolbar: true,
      picking: (d) => d.isPicking,
      claims: {
        // A face or edge locks the floated anchor suggestion into the source slot.
        click: (d) => d.isPicking,
        // The armed tool floats its anchor suggestion at the hovered face/edge.
        hover: (d) => d.isActive,
      },
    }));
    registry.register(new ServiceDialog('boolean', s.boolean, {
      edit: { rowTypes: ['fuse', 'subtract', 'common'], kind: 'boolean', open: (t, p, i) => s.boolean.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // A face or edge selects its whole solid into the armed target slot.
      claims: { click: (d) => d.isPicking },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('color', s.color, {
      edit: { rowTypes: ['color'], kind: 'color', open: (t, p, i) => s.color.enterEdit(t, p, i) },
      picking: (d) => d.isPicking,
      // A face or edge selects its whole solid (Shape tab) or the face
      // itself (Face tab); the Face tab also takes the modify tools'
      // right-click groups and double-click bucket expansion.
      claims: {
        click: (d) => d.isPicking,
        contextMenu: (d) => d.isFacePicking,
        doubleClick: (d) => d.isFacePicking,
      },
      timelinePicks: true,
    }));
    registry.register(new ServiceDialog('plane', s.plane, {
      // A plane row qualifies only when it is a plane() statement's own (see
      // the timeline's isFeatureEditable).
      edit: { rowTypes: ['plane'], kind: 'plane', open: (t, p, i) => s.plane.enterEdit(t, p, i) },
      toolbarButton: s.plane.toolbarButton,
      pinsSketchToolbar: true,
      picking: (d) => d.isPicking,
      // A base slot in pick mode takes faces, edges and plane quads; the
      // From-edge type takes a single-curve sketch as its edge.
      claims: { click: (d) => d.isPicking, plane: (d) => d.isPlanePicking },
      timelinePicks: true,
      sketchPicks: true,
    }));
    registry.register(new TextEditDialog(s.text));
  }

  /**
   * The built frame a connector row carries — the dialog's live gizmo
   * recovers the anchor it stands on from it, so the rotation and offset
   * fields preview even before the source is re-picked. A connector whose
   * build failed serializes only its name; the dialog then opens ghost-less.
   */
  static connectorFrameOf(row: SceneObjectRender): ConnectorData | null {
    const data = row.object as ConnectorData | undefined;
    return data?.origin && data.xDirection && data.yDirection && data.normal ? data : null;
  }
}
