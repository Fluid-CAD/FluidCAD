import { StandardAxisId } from '../../scene/standard-axes';
import {
  applyRevolve, applyRevolveEdit, featureGhostScope, fetchFeatureGhost, fetchFeatureSources, FeatureEditTarget,
  GhostAxisRef, GhostSolid, ParsedFeatureStatement, RevolveApplyOptions, RevolveAxisRef,
  RevolveEditOptions, RevolveGhostRequest, RevolveOptionValues, SourceSlotRef,
} from '../../api';
import { toggleEntity } from '../../helpers/entities';
import { SceneObjectRender, SourceLocation, SubSelection } from '../../types';
import { SelectedEntity, Viewer } from '../../viewer';
import { Navbar } from '../../ui/navbar';
import { EditSession, EditSessionInfo } from '../edit-session';
import type { ConnectorPickDetail } from '../feature-dialog-registry';
import { SolidPickSelection } from '../solid-pick';
import { RevolvePanel } from './revolve-panel';
import { FeatureButton } from './feature-button';
import { FeatureGhostOverlay, GhostKind } from './feature-ghost';
import { ApplyRunner } from './apply-runner';
import { ConnectorOption } from './connector-options';
import { ConnectorPicks } from './connector-picks';
import { SketchUISuspender } from './sketch-suspender';
import { RegionPicker } from './region-picker';
import { OptionRelabeler, refreshScopeVariables } from './option-relabeler';
import { enclosingPartLocOf, ScopeTargetList, scopePartLocation } from './scope-targets';
import {
  collectSketchProfiles, labelWithSketchNames, optionsSignature, resolveSketchByShapeId, resolveSketchRow,
  SketchProfileOption, sketchWireShapeIds,
} from './sketch-profiles';
import {
  AXIS_UNAVAILABLE_MESSAGE, AxisOption, AxisRefs, axisLineShapeIds, axisOptionForLocation, axisOptionForShape,
  axisOptionsSignature, collectAxisOptions, labelWithAxisNames,
} from './axis-options';
import { SurfaceProfilePicker } from './surface-profile-picker';
import { PICKED_EDGES_RESET } from './surface-profile-slot';
import { profileToolOffered, type ProfileDialogSeed } from './profile-kind';
import { iconUrl } from '../../ui/icon-url';

/**
 * The Revolve dialog on the create rails: a profile sketch swept around an
 * axis. The profile slot takes sketches (timeline or wire clicks); the axis
 * slot takes a world axis clicked in 3D (the viewer shows the three as pick
 * targets while the slot is armed), an axis statement's dashed line clicked
 * in 3D (the first axis-picking dialog — the viewer's opt-in `pickAxes`
 * channel), an axis row in the timeline, a single solid edge picked in 3D —
 * written as `axis(<edge selector>)` — or a connector, its gizmo (every one
 * revealed while the slot is armed) or its row, standing for its Z axis
 * through its origin (`bolt`, `bolt.instance(1)`). Exactly one slot is
 * armed at a time (clicked to activate — the sweep/loft idiom) and the
 * viewer's pick channels follow it, so the slot border says where the next
 * 3D click lands. Apply writes `revolve(<axis>[, <angle>][, <profile>])`
 * with `.thin()`/`.remove()`/`.new()` chains — the re-render is the
 * preview, editor undo the rollback.
 *
 * On the Surface tab the statement ends in `.surface()`: the profile's
 * curves are turned without being filled. What differs is kept in the
 * branches that read {@link RevolvePanel.surface}: the profile is the
 * surface's own slot — a sketch, a curve object or edges of a body, picked
 * as in every curve row ({@link SurfaceProfilePicker}) — region picking is
 * off, and the requests carry the flag, the angle, the axis and the profile
 * and nothing a surface refuses. The axis slot is the same for both kinds,
 * and edge clicks go to whichever of the two slots is armed. A curve, or
 * edges of a body, selected before the tool was opened open the dialog on
 * Surface with them as its profile — but one edge alone, which may be meant
 * as the axis and opens the dialog as usual.
 */
export class RevolveFeatureService {
  private panel: RevolvePanel;
  private button: FeatureButton;
  private armed = false;
  private available = false;
  private profiles: SketchProfileOption[] = [];
  private axes: AxisOption[] = [];
  private sceneObjects: SceneObjectRender[] = [];
  private sceneSketchActive = false;
  private sketchUI: SketchUISuspender;
  /** The picked axis edge (the axis slot's `edge` mode), or null. */
  private axisEdgeEntity: SelectedEntity | null = null;
  /** The scene's connectors, which the axis slot takes too. */
  private connectors: ConnectorPicks;
  /** The `.scope(…)` targets, part-restricted whole-solid picks. */
  private scope = new ScopeTargetList();
  /** The edited statement's enclosing part — the scope picker's restriction. */
  private editPartLoc: SourceLocation | null = null;
  /** The shared whole-solid highlight (the scope chips' viewport echo). */
  private solidPick: SolidPickSelection;
  /** Statement being edited in place (timeline double-click), or null. */
  private editTarget: FeatureEditTarget | null = null;
  /** View-state half of edit mode: pre-statement rollback + boundary. */
  private session = new EditSession();
  /** Current sources of the edited statement, for highlighting keep slots. */
  private sourceSlots: { profile: SourceSlotRef; profiles: SourceSlotRef[]; axis: SourceSlotRef } | null = null;
  /** A full render arrived mid-session — a re-picked edge's shape id died. */
  private editSceneStale = false;
  private runner: ApplyRunner<RevolveApplyOptions | Parameters<typeof applyRevolveEdit>[1]>;
  private relabeler: OptionRelabeler<{ profiles: SketchProfileOption[]; axes: AxisOption[] }>;
  /** The translucent body the current values would sweep. */
  private ghost: FeatureGhostOverlay;
  /** The `.region(…)` picks — dialog state, written on Apply. */
  private regions: RegionPicker;
  /** The gestures into the profile slot of a surface, and that slot as the requests name it. */
  private surfaceProfile: SurfaceProfilePicker;

  constructor(
    container: HTMLElement,
    private viewer: Viewer,
    private navbar: Navbar,
    private hooks: {
      /** May return the current selection — a curve or edges of a body seed the profile of a surface. */
      onEnter?: () => ProfileDialogSeed | void;
      /** Armed or disarmed — lets the Sketch button owner re-check `isActive`. */
      onActiveChange?: () => void;
      onSuspendSketchUI?: () => void;
      onResumeSketchUI?: () => void;
    } = {},
  ) {
    const group = navbar.getGroup('create') ?? navbar.addGroup('create', { visible: false, immune: true });
    this.button = new FeatureButton(group, {
      icon: iconUrl('revolve'),
      label: 'Revolve',
      tip: 'Revolve a sketch around an axis',
      ariaLabel: 'Revolve a sketch around an axis',
    });
    this.button.onClick = () => {
      if (this.armed) {
        this.exit();
      } else {
        this.enter();
      }
    };
    this.sketchUI = new SketchUISuspender(viewer, hooks);
    this.connectors = new ConnectorPicks(container, viewer);
    this.ghost = new FeatureGhostOverlay(viewer);
    this.solidPick = new SolidPickSelection(viewer, { multiple: true });

    this.panel = new RevolvePanel(container);
    this.panel.onApply = () => void this.runner.apply();
    this.panel.onExit = () => this.exit();
    this.panel.onChange = () => {
      this.panel.setMessage(null);
      // The Solid / Surface tab may have moved.
      this.syncKind();
      // The profile choice drives the scope's part restriction (producers
      // win — the statement inserts in the profile's scope).
      this.refreshScope();
      this.runner.schedulePreview();
    };
    this.panel.onAxisModeChange = () => {
      // The slot left edge mode (✕, a standard/axis choice) — the entity
      // would otherwise silently ride along into the next edge state.
      this.axisEdgeEntity = null;
      this.refreshHighlight();
    };
    this.panel.onArmedSlotChange = () => {
      this.syncPickChannels();
      // Another slot took the viewport — region picking hands it over, and
      // the right-click menu of a surface's profile goes with it.
      if (this.panel.armedSlot !== 'profile') {
        this.regions.stop();
        this.surfaceProfile.close();
      }
    };
    this.panel.onRemoveScope = (index) => {
      this.scope.removeAt(index);
      this.panel.setMessage(null);
      this.refreshScope();
      this.runner.schedulePreview();
    };
    this.regions = new RegionPicker(viewer, this.panel.regionControl, {
      profile: () => this.ghostProfile(),
      onChange: () => {
        this.panel.setMessage(null);
        this.runner.schedulePreview();
      },
    });
    this.surfaceProfile = new SurfaceProfilePicker(container, viewer, this.panel.surfaceProfile, {
      tool: 'revolve',
      isLive: () => this.isCurveProfilePicking,
      boundary: () => this.session.boundary ?? undefined,
      onChange: () => {
        this.panel.setMessage(null);
        this.refreshHighlight();
        this.runner.schedulePreview();
      },
      onRefusal: (message) => this.panel.setMessage(message),
      onPreview: (members) => this.refreshHighlight(members),
    });

    this.runner = new ApplyRunner({
      panel: this.panel,
      session: this.session,
      isArmed: () => this.armed,
      build: () => this.editTarget ? this.buildEditRequest() : this.buildRequest(),
      onSchedule: () => this.regions.sync(),
      send: (request, extras) => this.editTarget
        ? applyRevolveEdit(this.editTarget, { ...(request as Parameters<typeof applyRevolveEdit>[1]), ...extras })
        : applyRevolve({ ...(request as RevolveApplyOptions), ...extras }),
      onApplied: () => this.exit(this.editTarget ? { editEnd: 'apply' } : { resume: 'lazy' }),
      failMessage: () => this.editTarget ? 'Could not apply the edit.' : 'Could not apply the revolve.',
      // The statement preview's geometric twin: the body the values describe,
      // drawn translucent in the viewport. Same debounce, same abort scope.
      ghost: {
        fetch: (_request, signal) => this.fetchGhost(signal),
        apply: (solids) => {
          if (solids) {
            this.ghost.set(solids, this.ghostKind());
          } else {
            this.ghost.clear();
          }
        },
      },
    });
    this.relabeler = new OptionRelabeler({
      sign: ({ profiles, axes }) => `${optionsSignature(profiles)}#${axisOptionsSignature(axes)}`,
      load: async ({ profiles, axes }) => {
        const [labeledProfiles, labeledAxes] = await Promise.all([
          labelWithSketchNames(profiles),
          labelWithAxisNames(axes),
        ]);
        return { profiles: labeledProfiles, axes: labeledAxes };
      },
      isArmed: () => this.armed,
      apply: ({ profiles, axes }) => {
        this.profiles = profiles;
        this.axes = axes;
        this.panel.setOptions(profiles, axes);
      },
    });
  }

  get isActive(): boolean {
    return this.armed;
  }

  /** The toolbar button, hidden by the Finish Sketch button during sketch mode. */
  get toolbarButton(): FeatureButton {
    return this.button;
  }

  /** An edit session is open (the viewport shows the pre-statement rollback). */
  get isEditing(): boolean {
    return this.editTarget !== null;
  }

  /**
   * The armed dialog owns viewport clicks; which picks are actually live
   * follows the panel's armed slot ({@link syncPickChannels}) — the viewer
   * routes edge and axis clicks here.
   */
  get isAxisPicking(): boolean {
    return this.armed;
  }

  /** The axis slot is armed: connector gizmos are revealed and land in it. */
  get isConnectorPicking(): boolean {
    return this.armed && this.panel.armedSlot === 'axis';
  }

  /**
   * The profile slot of a surface holds the viewport: an edge click, a
   * double-click and the right-click menu pick its curves — a curve object
   * whole, an edge of a body as itself. With the axis slot armed instead,
   * an edge click is the axis.
   */
  get isCurveProfilePicking(): boolean {
    return this.armed && this.panel.surface && this.panel.armedSlot === 'profile';
  }

  /** True while armed picking has suspended sketch editing. */
  get sketchUISuspended(): boolean {
    return this.sketchUI.suspended;
  }

  /**
   * Every render lands here. An open edit session owns the view: it keeps
   * the viewport rolled back to just before the edited statement, and at
   * that boundary the slot options rebuild from the pre-statement scene —
   * exactly the sketches and axes the revolve's arguments can reference.
   */
  handleSceneRendered(sceneObjects: SceneObjectRender[], stop: number, isRollback: boolean): void {
    const state = this.session.onSceneRendered(sceneObjects, stop, isRollback);
    if (state === 'inactive') {
      this.update(isRollback ? [] : sceneObjects);
      return;
    }
    if (!this.armed) {
      this.session.end('gone');
      return;
    }
    if (state === 'gone') {
      this.exit({ editEnd: 'gone' });
      return;
    }
    if (state === 'waiting') {
      // Mid-flight to the boundary — whatever the ghost was drawn against is
      // already gone from the view.
      this.ghost.clear();
      if (!isRollback) {
        this.editSceneStale = true;
        // The engine's answer named edges by ids the rebuild retires.
        this.panel.surfaceProfile.setKeepSource(null);
      }
      return;
    }
    // At the boundary: rebuild options from the pre-statement scene. A keep
    // chip whose argument named a statement becomes that statement's option.
    this.ghost.clear();
    this.sceneObjects = sceneObjects;
    this.profiles = collectSketchProfiles(sceneObjects);
    this.axes = collectAxisOptions(sceneObjects);
    this.panel.setConnectorOptions(this.connectors.collect(sceneObjects));
    this.scope.setScene(sceneObjects, this.scopePartLoc(), { resolveKeeps: true });
    this.panel.setScopeChips(this.scope.chips());
    // The surface's profile slot re-resolves against the pre-statement scene;
    // edges picked on any other scene drop with their ids.
    const edgesDropped = this.panel.surfaceProfile.setScene(sceneObjects, { dropEntities: this.editSceneStale });
    if (this.editSceneStale) {
      this.editSceneStale = false;
      // A scene rebuild killed the re-picked edge's shape id; the keep chip
      // is text-addressed and survives.
      if (this.axisEdgeEntity) {
        this.axisEdgeEntity = null;
        this.panel.setAxisEdgeChip(null);
        this.panel.setMessage('The code changed — the re-picked edge was reset.');
      } else if (edgesDropped) {
        this.panel.setMessage(PICKED_EDGES_RESET);
      }
      this.sourceSlots = null;
    }
    if (!this.sourceSlots) {
      void this.loadEditSources();
    }
    this.syncPickChannels();
    this.panel.setOptions(this.profiles, this.axes);
    this.syncKeptProfile();
    this.refreshLabels();
    this.refreshHighlight();
    this.runner.schedulePreview();
    this.regions.refresh();
  }

  update(sceneObjects: SceneObjectRender[]): void {
    this.sceneObjects = sceneObjects;
    this.profiles = collectSketchProfiles(sceneObjects);
    this.axes = collectAxisOptions(sceneObjects);
    this.connectors.collect(sceneObjects);
    this.sceneSketchActive = this.profiles[0]?.kind === 'active';
    // Offered whenever the scene has anything to work from — by the rule
    // Extrude follows: a curve or a surface among it, whose curves and edges
    // a surface is turned from — and on a blank document (see {@link
    // Viewer.sceneIsEmpty}).
    this.available = profileToolOffered(sceneObjects, this.profiles.length, this.viewer.sceneIsEmpty);
    this.navbar.setGroupVisible('create', this.available, 'revolve');
    this.syncButton();
    if (!this.armed) {
      return;
    }
    // The geometry under the ghost just changed — drop it now and let the
    // debounce redraw it. Correctness over the flicker.
    this.ghost.clear();
    if (!this.available) {
      this.exit({ resume: 'lazy' });
      return;
    }
    // A render can put a sketch back in front (live editing) — the armed
    // dialog keeps the free 3D view.
    if (this.sceneSketchActive) {
      this.sketchUI.suspend();
    }
    this.syncPickChannels();
    // Shape ids changed with the render — a picked axis edge is stale and
    // drops back to the pick prompt. Chosen scope solids and a connector
    // axis re-match by source line instead.
    if (this.axisEdgeEntity) {
      this.axisEdgeEntity = null;
      this.panel.setAxisEdgeChip(null);
    }
    this.panel.setConnectorOptions(this.connectors.all);
    this.scope.setScene(sceneObjects, this.scopePartLoc());
    this.panel.setScopeChips(this.scope.chips());
    // The surface's profile slot likewise: picked edges drop, a sketch or a
    // curve held whole re-finds its statement.
    this.panel.surfaceProfile.setScene(sceneObjects, { dropEntities: true });
    this.panel.setOptions(this.profiles, this.axes);
    this.refreshLabels();
    this.refreshHighlight();
    this.runner.schedulePreview();
    this.regions.refresh();
  }

  /**
   * Open the dialog over an existing revolve statement (timeline
   * double-click). The session rolls the viewport back to just before the
   * statement; both slots start on "Current: …" entries that keep the
   * statement's own expressions, and re-sourcing is live — other sketches
   * via the timeline/wire clicks, the axis via a world axis, an axis line
   * or a solid edge picked in 3D. Apply rewrites the statement in place.
   */
  enterEdit(
    target: FeatureEditTarget,
    parsed: Extract<ParsedFeatureStatement, { feature: 'revolve' }>,
    info: Omit<EditSessionInfo, 'target'>,
  ): void {
    if (this.armed) {
      this.exit();
    }
    this.hooks.onEnter?.();
    this.armed = true;
    this.editTarget = target;
    this.axisEdgeEntity = null;
    this.sourceSlots = null;
    this.editSceneStale = false;
    // The statement's enclosing part restricts the scope picker — derived
    // from the pre-rollback scene, where the edited row still renders.
    this.editPartLoc = enclosingPartLocOf(target, this.sceneObjects);
    this.scope.seedKeeps(parsed, target.filePath);
    this.regions.reset();
    this.regions.seed(parsed.regions);
    this.syncButton();
    this.sketchUI.suspend();
    this.session.begin({ ...info, target });
    void this.loadEditSources();
    void this.refreshScopeVariables();
    this.panel.showEdit({
      op: parsed.op,
      angle: parsed.angle ?? 360,
      symmetric: parsed.symmetric,
      thin: parsed.thin,
      surface: parsed.surface,
      axisLabel: parsed.axisText,
      profileLabel: parsed.profileText,
      profileLabels: parsed.profileTexts,
    });
    this.panel.setScopeChips(this.scope.chips());
    this.syncPickChannels();
    this.runner.schedulePreview();
  }

  private async refreshScopeVariables(): Promise<void> {
    const line = this.editTarget?.line ?? null;
    await refreshScopeVariables(line, this.panel,
      () => this.armed && (this.editTarget?.line ?? null) === line);
  }

  private async loadEditSources(): Promise<void> {
    const boundary = this.session.boundary;
    if (!boundary) {
      return;
    }
    const result = await fetchFeatureSources(boundary);
    if (!this.editTarget || this.session.boundary?.index !== boundary.index) {
      return;
    }
    this.sourceSlots = result.ok && result.feature === 'revolve'
      ? { profile: result.profile, profiles: result.profiles ?? [result.profile], axis: result.axis }
      : { profile: { kind: 'opaque' }, profiles: [{ kind: 'opaque' }], axis: { kind: 'opaque' } };
    // A connector axis reads as that connector's chip, still kept as written.
    this.panel.setKeptConnector(this.connectors.forSource(this.sourceSlots.axis));
    // The surface's kept chips light what the engine resolved, and its
    // first pick starts from them.
    this.panel.surfaceProfile.setKeepSources(this.sourceSlots.profiles);
    this.syncKeptProfile();
    this.refreshHighlight();
    // The ghost's keep slots read `sourceSlots`, which resolves after
    // `enterEdit` already scheduled its preview — re-kick so the ghost
    // appears now that the statement's own profile and axis are known.
    this.runner.schedulePreview();
  }

  enter(): void {
    if (this.armed) {
      return;
    }
    this.session.end('continue');
    const seeded = this.hooks.onEnter?.();
    this.armed = true;
    this.axisEdgeEntity = null;
    this.scope.clear();
    this.regions.reset();
    this.editPartLoc = null;
    // Composing a revolve means looking at the whole scene, not down the
    // active sketch plane — leave sketch editing right away (resumed on
    // cancel; an apply's re-render takes over).
    if (this.sceneSketchActive) {
      this.sketchUI.suspend();
    }
    this.syncButton();
    void this.refreshScopeVariables();
    // A curve or edges of a body selected when the tool arms open the
    // dialog on Surface with them in its Profile row; the slot reads them
    // against the scene, which it takes first.
    this.panel.surfaceProfile.setScene(this.sceneObjects, { dropEntities: true });
    this.panel.show(this.profiles, this.axes, { preselection: seeded ? seeded.seed : [] });
    this.syncPickChannels();
    this.refreshLabels();
    this.refreshScope();
    this.runner.schedulePreview();
  }

  /**
   * `resume: 'lazy'` re-enables sketch editing without forcing the mode
   * transition — for apply-success and scene-driven exits. User cancels
   * default to `'immediate'`; ending an edit session always resumes lazily
   * (a render follows every session end).
   */
  exit(opts: { resume?: 'immediate' | 'lazy'; editEnd?: 'apply' | 'cancel' | 'continue' | 'handoff' | 'gone' } = {}): void {
    if (!this.armed) {
      return;
    }
    const hadSession = this.session.active;
    this.session.end(opts.editEnd ?? 'cancel');
    if (hadSession) {
      opts = { ...opts, resume: 'lazy' };
    }
    this.armed = false;
    this.editTarget = null;
    this.sourceSlots = null;
    this.editSceneStale = false;
    this.axisEdgeEntity = null;
    this.scope.clear();
    this.regions.reset();
    this.editPartLoc = null;
    this.solidPick.set([]);
    this.surfaceProfile.close();
    // The surface's profile slot lets go of what it holds, a consumed curve it kept drawn among it.
    this.panel.surfaceProfile.reset('solid');
    this.syncButton();
    this.runner.cancelPreview();
    // The overlay is a compiledMesh sibling, so no render tears it down —
    // every way out of the dialog (apply, cancel, scene-driven) lands here.
    this.ghost.clear();
    this.connectors.close();
    this.viewer.clearHighlight();
    this.viewer.pickFilter = 'all';
    this.viewer.pickSketchWires = false;
    this.viewer.pickAxes = false;
    this.viewer.hideStandardAxes();
    this.viewer.setConnectorPicking(false);
    this.panel.hide();
    this.sketchUI.resume((opts.resume ?? 'immediate') === 'immediate');
  }

  /**
   * Routes viewer clicks while the dialog is armed: a solid edge sets the
   * axis to that edge (clicking it again clears it back), an axis line sets
   * the axis to that statement, empty-space clicks keep the selection. With
   * the profile slot of a surface armed, an edge is a curve of the profile
   * instead — a curve object whole, an edge of a body as itself — and never
   * the axis.
   */
  handleClick(shapeId: string | null, sub: SubSelection): void {
    if (this.surfaceProfile.handleClick(shapeId, sub)) {
      return;
    }
    if (!this.isAxisPicking || !shapeId || !sub) {
      return;
    }
    // The armed scope slot takes any face or edge click as a whole-solid
    // toggle; axis lines keep their meaning (they never scope anything).
    if (this.panel.armedSlot === 'scope' && (sub.type === 'face' || sub.type === 'edge')) {
      const option = this.scope.optionForShapeId(shapeId);
      if (!option) {
        this.panel.setMessage('That shape cannot scope the boolean — pick a solid in the same part.');
        return;
      }
      this.toggleScope(option);
      return;
    }
    if (sub.type === 'axis') {
      const option = axisOptionForShape(shapeId, this.sceneObjects, this.axes);
      if (!option) {
        this.panel.setMessage(AXIS_UNAVAILABLE_MESSAGE);
        return;
      }
      this.pickAxis(option);
      return;
    }
    if (sub.type !== 'edge') {
      return;
    }
    this.axisEdgeEntity = toggleEntity(this.axisEdgeEntity, { shapeId, sub });
    this.panel.setAxisEdgeChip(this.axisEdgeEntity ? 'Picked edge' : null);
    this.panel.setMessage(null);
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  /** A double-click on an edge of a body grows the surface's profile by its rim loop or its bucket. */
  handleDoubleClick(shapeId: string | null, sub: SubSelection): Promise<void> {
    return this.surfaceProfile.handleDoubleClick(shapeId, sub);
  }

  /** A right-click on an edge of a body offers its groups to the surface's profile. */
  handleContextMenu(shapeId: string | null, sub: SubSelection, clientX: number, clientY: number): void {
    this.surfaceProfile.handleContextMenu(shapeId, sub, clientX, clientY);
  }

  /**
   * A connector gizmo was clicked with the axis slot armed: the connector
   * is the axis — its Z axis through its origin. Several gizmos under the
   * cursor ask which first.
   */
  handleConnectorPick(connectorId: string | null, detail?: ConnectorPickDetail): void {
    if (!this.isConnectorPicking || !connectorId) {
      return;
    }
    const refusal = this.connectors.pick(connectorId, detail, option => this.pickConnectorAxis(option));
    if (refusal) {
      this.panel.setMessage(refusal);
    }
  }

  /**
   * A timeline row was clicked while the dialog is armed: a sketch row lands
   * in the profile slot, an axis or a connector row in the axis slot.
   * Consumed so the default rollback can't close the dialog mid-flow. On
   * the Surface tab a sketch's or a curve's row is the surface's profile,
   * and takes the border; any other row keeps the timeline's own click.
   */
  handleTimelinePick(obj: SceneObjectRender): boolean {
    if (!this.armed) {
      return false;
    }
    if (obj.type === 'connector') {
      const connector = this.connectors.forRow(obj);
      if (connector) {
        this.pickConnectorAxis(connector);
      } else {
        this.panel.setMessage(ConnectorPicks.UNREFERENCEABLE);
      }
      return true;
    }
    if (obj.type === 'axis' && obj.sourceLocation) {
      const option = axisOptionForLocation(this.axes, obj.sourceLocation);
      if (!option) {
        this.panel.setMessage(AXIS_UNAVAILABLE_MESSAGE);
        return true;
      }
      this.pickAxis(option);
      return true;
    }
    if (this.panel.surface) {
      const used = this.surfaceProfile.handleTimelinePick(obj);
      if (used) {
        this.panel.armProfile();
      }
      return used;
    }
    const sketch = resolveSketchRow(obj, this.sceneObjects);
    if (sketch?.sourceLocation) {
      this.pickSketch(sketch);
      return true;
    }
    // A solid row toggles it in the scope list — unambiguous, so no arming
    // is needed. Rows outside the scope's part fall through untouched.
    const option = this.scope.optionForRow(obj);
    if (option && this.panel.op !== 'new') {
      this.toggleScope(option);
      return true;
    }
    return false;
  }

  /** A sketch wire was clicked in the 3D view: selects it as the profile. */
  handleSketchPick(shapeId: string): boolean {
    if (!this.armed) {
      return false;
    }
    if (this.panel.surface) {
      this.surfaceProfile.handleSketchPick(shapeId);
      return true;
    }
    const sketch = resolveSketchByShapeId(shapeId, this.sceneObjects);
    if (!sketch?.sourceLocation) {
      return false;
    }
    this.pickSketch(sketch);
    return true;
  }

  /** A connector landed in the axis slot (a gizmo or a row) — its Z axis. */
  private pickConnectorAxis(option: ConnectorOption): void {
    this.axisEdgeEntity = null;
    this.panel.selectConnectorAxis(option);
    this.panel.setMessage(null);
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  /** An offered axis landed in the axis slot (3D or timeline pick). */
  private pickAxis(option: AxisOption): void {
    this.axisEdgeEntity = null;
    this.panel.selectAxis(option);
    this.panel.setMessage(null);
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  /** A shown world axis was clicked while the axis slot is armed. */
  private readonly onStandardAxisPick = (axis: StandardAxisId): void => {
    if (!this.armed || this.panel.armedSlot !== 'axis') {
      return;
    }
    this.axisEdgeEntity = null;
    this.panel.selectStandardAxis(axis);
    this.panel.setMessage(null);
    this.refreshHighlight();
    this.runner.schedulePreview();
  };

  private pickSketch(sketch: SceneObjectRender): void {
    const loc = sketch.sourceLocation!;
    const index = this.profiles.findIndex(o => o.filePath === loc.filePath && o.line === loc.line);
    if (index < 0) {
      this.panel.setMessage('That sketch was already consumed — only sketches still rendered in the scene can be revolved.');
      return;
    }
    this.panel.selectProfile(index);
    this.panel.setMessage(null);
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  /** Green while the revolution adds material, red while it cuts. */
  private ghostKind(): GhostKind {
    const values = this.panel.values();
    return !('error' in values) && values.op === 'remove' ? 'remove' : 'add';
  }

  /**
   * The live geometry for the current form state. Runs off the values the
   * statement preview just validated, so all that is left is to resolve the
   * two slots — and that is where the create and edit dialogs converge: both
   * hand the server explicit refs, so the endpoint never has to know which
   * mode asked. A slot the ghost can't address (a keep chip over an
   * expression, an armed edge slot with nothing picked yet) means no ghost.
   */
  private async fetchGhost(signal: AbortSignal): Promise<GhostSolid[] | null> {
    const values = this.panel.values();
    if ('error' in values) {
      return null;
    }
    // A surface turns its own slot's curves and names no regions: a field
    // merely present reads as asked for, and a surface refuses it.
    const profile = values.surface ? this.surfaceProfile.ghostProfile(this.profiles) : this.ghostProfile();
    const axis = this.ghostAxis();
    if (!profile || !axis) {
      return null;
    }
    const request: RevolveGhostRequest = {
      feature: 'revolve',
      op: values.op,
      angle: values.angle,
      symmetric: values.symmetric,
      thin: values.thin,
      profile,
      axis,
      ...(values.surface ? { surface: true } : { regions: this.regions.ghostPicks() }),
    };
    return fetchFeatureGhost(request, featureGhostScope(this.editTarget), signal, notice => this.sayGhostNotice(notice, signal));
  }

  /**
   * A refusal of the preview the server marks as worth saying — a profile
   * that is open and so encloses nothing to fill, one that crosses the
   * axis, curves a solid has no face of — reads in the dialog, with what
   * the dialog itself offers in its place: the Surface tab for an open
   * profile.
   */
  private sayGhostNotice(notice: string, signal: AbortSignal): void {
    if (!signal.aborted && this.armed) {
      this.panel.setMessage(SurfaceProfilePicker.explain(notice));
    }
  }

  /** The sketch the ghost revolves, or null while there is nothing to sweep. */
  private ghostProfile(): { filePath: string; line: number } | null {
    if (this.editTarget) {
      const selection = this.panel.profileSelection();
      if (selection?.kind === 'sketch') {
        return selection.option.hasGeometry
          ? { filePath: selection.option.filePath, line: selection.option.line }
          : null;
      }
      // The keep chip: the statement's own profile, once `loadEditSources`
      // has resolved it. Null while that is still in flight (the load
      // re-kicks the preview) or when the argument is an expression the
      // sources query couldn't address.
      return this.sourceSlots?.profile.kind === 'sketch'
        ? { filePath: this.sourceSlots.profile.filePath, line: this.sourceSlots.profile.line }
        : null;
    }
    const option = this.panel.selectedProfile();
    // An empty sketch blocks Apply but not the statement preview — and it has
    // no region to sweep, so it has no ghost either.
    if (!option || !option.hasGeometry) {
      return null;
    }
    return { filePath: option.filePath, line: option.line };
  }

  /**
   * The axis the ghost sweeps around, in the form the kernel resolves — a
   * keep as the statement's own axis resolved: an `axis()` call site, the
   * edge an inline `axis(<edge>)` was built on, a connector, or nothing the
   * ghost can address (a standard literal reads as the standard selection,
   * never as keep).
   */
  private ghostAxis(): GhostAxisRef | null {
    return AxisRefs.ghost(this.panel.axisSelection(), this.axisEdgeEntity, this.sourceSlots?.axis);
  }

  /** The axis slot's request field, or the message blocking it. */
  private axisRef(): RevolveAxisRef | { error: string } | null {
    const selection = this.panel.axisSelection();
    if (!selection || selection.kind === 'keep') {
      return null;
    }
    return AxisRefs.request(selection, this.axisEdgeEntity, 'Pick the axis edge first.');
  }

  /** The request for the current form state, or the message blocking it. */
  private buildRequest(): RevolveApplyOptions | { error: string } {
    const values = this.panel.values();
    if ('error' in values) {
      return values;
    }
    if (values.surface) {
      return this.buildSurfaceRequest(values);
    }
    const profile = this.panel.selectedProfile();
    if (!profile) {
      return { error: 'No sketch to revolve.' };
    }
    if (!profile.hasGeometry) {
      return { error: 'Draw a profile in the sketch first.' };
    }
    const axis = this.axisRef();
    if (axis === null) {
      return { error: 'Choose the axis to revolve around.' };
    }
    if ('error' in axis) {
      return axis;
    }
    return {
      op: values.op,
      angle: values.angle,
      symmetric: values.symmetric,
      thin: values.thin,
      profile: {
        mode: profile.kind === 'active' ? 'active' : 'bound',
        filePath: profile.filePath,
        line: profile.line,
        column: profile.column,
      },
      axis,
      // A separate body has no boolean to scope — the hidden section's picks
      // stay parked in case the user switches back.
      scope: values.op === 'new' ? undefined : this.scope.createRefs(),
      regions: this.regions.picks,
    };
  }

  /**
   * The create request of a surface: the flag, the angle, the axis and the
   * profile its slot holds — no scope and no regions, which a surface
   * refuses. A sketch with nothing drawn blocks it as it blocks a solid.
   */
  private buildSurfaceRequest(values: RevolveOptionValues): RevolveApplyOptions | { error: string } {
    const sketch = this.surfaceProfile.sketchOption(this.profiles);
    if (sketch && !sketch.hasGeometry) {
      return { error: 'Draw a profile in the sketch first.' };
    }
    const axis = this.axisRef();
    if (axis === null) {
      return { error: 'Choose the axis to revolve around.' };
    }
    if ('error' in axis) {
      return axis;
    }
    return this.surfaceProfile.createRequest({ ...values, axis }, this.profiles);
  }

  /**
   * The edit-mode apply payload. Slots still on their "Current: …" entry are
   * omitted, so the transform preserves the statement's expressions byte for
   * byte; a re-sourced axis ships as a standard axis, an axis-statement ref,
   * or an edge pick (the latter synthesized against the session boundary).
   * A surface's payload is its values, the axis, the session fields and its
   * profile alone: the server drops what the statement held that a surface
   * cannot carry.
   */
  private buildEditRequest(): Parameters<typeof applyRevolveEdit>[1] | { error: string } {
    const values = this.panel.values();
    if ('error' in values) {
      return values;
    }
    // The statement's own profile is one the kind on show cannot be made from.
    const refusal = this.panel.profileKind.keptRefusal();
    if (refusal) {
      return { error: refusal };
    }
    let axis: RevolveAxisRef | undefined;
    const axisResult = this.axisRef();
    if (axisResult !== null) {
      if ('error' in axisResult) {
        return axisResult;
      }
      axis = axisResult;
    }
    if (values.surface) {
      return this.surfaceProfile.editRequest({ ...values, axis }, this.session, { picksBeside: axis?.kind === 'edge' });
    }
    let profile: RevolveEditOptions['profile'];
    const profileSel = this.panel.profileSelection();
    if (profileSel?.kind === 'sketch') {
      if (!profileSel.option.hasGeometry) {
        return { error: `Nothing is drawn in "${profileSel.option.label}" yet.` };
      }
      profile = {
        mode: 'bound',
        filePath: profileSel.option.filePath,
        line: profileSel.option.line,
        column: profileSel.option.column,
      };
    }
    return {
      op: values.op,
      angle: values.angle,
      symmetric: values.symmetric,
      thin: values.thin,
      profile,
      axis,
      // The dialog owns the chain it shows: the full list on Add/Remove, an
      // explicit drop on New (`.new()` resets the fusion scope).
      scope: values.op === 'new' ? [] : this.scope.editRefs(),
      // Likewise the region list: the picks shown are the picks written.
      regions: this.regions.picks,
      regionSketch: this.ghostProfile() ?? undefined,
      expectedStatement: this.session.expectedStatement,
      before: axis?.kind === 'edge' ? this.session.boundary ?? undefined : undefined,
    };
  }

  /**
   * The viewer's pick channels follow the panel's armed slot, so the slot
   * border says exactly where the next 3D click lands: profile armed →
   * sketch wires only, and edges too for a surface, whose profile takes
   * curves and edges of a body; axis armed → solid edges, axis lines, the world
   * axes shown as pick targets and every connector gizmo, revealed; scope
   * armed → everything, resolved to whole solids. Timeline rows are typed
   * and always route (re-arming their slot).
   */
  private syncPickChannels(): void {
    if (!this.armed) {
      return;
    }
    const axisArmed = this.panel.armedSlot === 'axis';
    const scopeArmed = this.panel.armedSlot === 'scope';
    this.viewer.pickSketchWires = !axisArmed;
    this.viewer.pickAxes = axisArmed;
    this.viewer.pickFilter = scopeArmed ? 'all' : axisArmed ? 'edge' : this.profilePickFilter();
    this.viewer.setConnectorPicking(axisArmed);
    if (axisArmed) {
      this.viewer.showStandardAxes(this.onStandardAxisPick);
    } else {
      this.viewer.hideStandardAxes();
      this.connectors.close();
    }
    this.viewer.setPickedConnectors(this.connectorIds());
  }

  /**
   * What the armed profile slot picks in the viewport: nothing but sketch
   * wires for a solid; edges for a surface, as every curve row does.
   */
  private profilePickFilter(): Viewer['pickFilter'] {
    return this.isCurveProfilePicking ? this.panel.surfaceProfile.channels().pickFilter : 'none';
  }

  /** The axis slot's connector — picked or kept — whose gizmo the viewport enlarges. */
  private connectorIds(): string[] {
    const connector = this.panel.axisConnector();
    return connector ? [connector.id] : [];
  }

  /**
   * The part the scope picker is restricted to: the edited statement's own
   * enclosing part, or — create mode — the part the new statement lands in
   * for the chosen profile (see {@link scopePartLocation}): the profile's own
   * part, else the timeline's active part.
   */
  private scopePartLoc(): SourceLocation | null {
    if (this.editTarget) {
      return this.editPartLoc;
    }
    const option = this.panel.selectedProfile();
    return scopePartLocation(option ? { filePath: option.filePath, line: option.line } : null, this.sceneObjects);
  }

  /** Recompute the offered scope solids, the chips and the highlight. */
  private refreshScope(): void {
    if (!this.armed) {
      return;
    }
    this.scope.setScene(this.sceneObjects, this.scopePartLoc());
    this.panel.setScopeChips(this.scope.chips());
    this.refreshHighlight();
  }

  /** Toggle a solid scope chip (viewport or timeline pick). */
  private toggleScope(option: NonNullable<ReturnType<ScopeTargetList['optionForRow']>>): void {
    this.scope.toggle(option);
    this.panel.setMessage(null);
    this.refreshScope();
    this.runner.schedulePreview();
  }

  /**
   * Async label pass: sketches and axes bound to variables show their names
   * ("profile — line 3", "ringAxis — line 5"). Applied only if the dialog is
   * still armed on the same option sets when the lookups land.
   */
  private refreshLabels(): void {
    void this.relabeler.refresh({ profiles: this.profiles, axes: this.axes });
  }

  /**
   * Repaint the viewport selection: the profile's wires, the chosen axis
   * statement's dashed line (tinted whole, like sketch wires), and the
   * picked axis edge. Keep slots light up through the resolved current
   * sources at the rolled-back view.
   */
  private refreshHighlight(preview: SelectedEntity[] = []): void {
    if (!this.armed) {
      return;
    }
    const wireIds: string[] = [];
    const entities: SelectedEntity[] = [];

    if (this.panel.surface) {
      // A surface: what its profile slot holds, with `preview`, the edges a
      // hovered menu group would add. It has no scope.
      const lit = this.surfaceProfile.highlight(preview);
      wireIds.push(...lit.wireIds);
      entities.push(...lit.entities);
    } else {
      let profileOption = this.panel.selectedProfile();
      if (!profileOption && this.editTarget && this.panel.profileSelection()?.kind === 'keep'
        && this.sourceSlots?.profile.kind === 'sketch') {
        const slot = this.sourceSlots.profile;
        profileOption = this.profiles.find(o => o.filePath === slot.filePath && o.line === slot.line) ?? null;
      }
      // The active sketch is skipped in create mode — painting the sketch
      // being edited would fight the sketch tools (the extrude behavior).
      if (profileOption && (profileOption.kind === 'other' || this.editTarget)) {
        wireIds.push(...sketchWireShapeIds(profileOption, this.sceneObjects));
      }
    }

    const axisSel = this.panel.axisSelection();
    this.viewer.setSelectedStandardAxes(axisSel?.kind === 'standard' ? [axisSel.axis] : []);
    if (axisSel?.kind === 'axis') {
      wireIds.push(...axisLineShapeIds(axisSel.option, this.sceneObjects));
    } else if (axisSel?.kind === 'edge' && this.axisEdgeEntity) {
      entities.push(this.axisEdgeEntity);
    } else if (axisSel?.kind === 'keep' && this.sourceSlots?.axis.kind === 'sketch') {
      wireIds.push(...axisLineShapeIds(this.sourceSlots.axis, this.sceneObjects));
    } else if (axisSel?.kind === 'keep' && this.sourceSlots?.axis.kind === 'entities') {
      entities.push(...this.sourceSlots.axis.entities.map(e => ({ shapeId: e.shapeId, sub: e.sub })));
    }

    // A connector axis, picked or kept, draws its gizmo enlarged.
    this.viewer.setPickedConnectors(this.connectorIds());

    // The chosen scope solids ride the same pass, highlighted whole — parked under Surface.
    this.solidPick.set(this.panel.surface ? [] : this.scope.shapeIds());
    this.solidPick.refreshHighlight({ entities, wireIds });
  }

  /**
   * The Solid / Surface tab is read here on every change of the dialog: the
   * profile slot of the kind on show takes the viewport's edges or not,
   * what a change of kind ends ends, and a statement whose own profile the
   * kind on show cannot be made from says so at once.
   */
  private syncKind(): void {
    this.surfaceProfile.syncKind(this.panel.surface, this.regions);
    if (this.armed && this.panel.armedSlot === 'profile') {
      this.viewer.pickFilter = this.profilePickFilter();
    }
    const refusal = this.panel.profileKind.keptRefusal();
    if (refusal) {
      this.panel.setMessage(refusal);
    }
  }

  /** Edit mode: what the statement's own profile is, as far as the engine and the pre-statement scene say. */
  private syncKeptProfile(): void {
    const slots = this.sourceSlots;
    const source = slots && slots.profiles.length > 1 ? slots.profiles : slots?.profile ?? null;
    this.panel.setKeptProfile(SurfaceProfilePicker.keptKind(source, this.profiles, this.sceneObjects));
  }

  private syncButton(): void {
    this.button.setActive(this.armed);
    this.button.setVisible(this.available);
    // Every armed flip lands here — the Sketch button disables while a
    // create dialog is up.
    this.hooks.onActiveChange?.();
  }
}
