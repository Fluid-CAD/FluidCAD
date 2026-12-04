import {
  applySweep, applySweepEdit, featureGhostScope, fetchFeatureGhostResult, fetchFeatureSources,
  ApplyFeatureEntity, FeatureEditTarget, GhostPathRef, GhostSolid, ParsedFeatureStatement,
  SelectionGroupKind, SourceSlotRef, SweepApplyOptions, SweepEditOptions, SweepGhostRequest,
  SweepOptionValues, SweepPathRef,
} from '../../api';
import { mergeUniqueEntities } from '../../helpers/entities';
import { EditSession, EditSessionInfo } from '../edit-session';
import { expandDoubleClick } from '../pick-expansion';
import { PickSelection } from '../pick-selection';
import { SelectionContextMenu } from '../selection-menu';
import { SceneObjectRender, SourceLocation, SubSelection } from '../../types';
import { SelectedEntity, Viewer } from '../../viewer';
import { Navbar } from '../../ui/navbar';
import { SolidPickSelection } from '../solid-pick';
import { SweepPanel } from './sweep-panel';
import { FeatureButton } from './feature-button';
import { createGroup } from './toolbar-groups';
import { FeatureGhostOverlay, GhostKind } from './feature-ghost';
import { ApplyRunner } from './apply-runner';
import { SketchUISuspender } from './sketch-suspender';
import { RegionPicker } from './region-picker';
import { OptionRelabeler, refreshScopeVariables } from './option-relabeler';
import { enclosingPartLocOf, ScopeTargetList, scopePartLocation } from './scope-targets';
import {
  collectWireSources, labelWithSketchNames, optionsSignature, resolveWireByShapeId,
  resolveWireRow, SketchProfileOption, sketchWireShapeIds,
} from './sketch-profiles';
import { curveEntities, OperandOptions } from './operand-options';
import { SurfaceProfilePicker } from './surface-profile-picker';
import { PICKED_EDGES_RESET } from './surface-profile-slot';
import type { ProfileDialogSeed } from './profile-kind';
import { iconUrl } from '../../ui/icon-url';
import { hasSolid, hasSurface } from '../../helpers/scene-utils';

/**
 * The Sweep dialog on the create rails: a profile sketch swept along a path.
 * The profile slot takes sketches; the path slot takes any wire source — a
 * sketch or a curve object (timeline or wire clicks into the armed slot); the path
 * alternatively takes edge picks, live in the 3D view the whole
 * time the dialog is armed — an edge click re-sources the path to picked
 * edges (listed as removable chips), plain clicks accumulate, right-click
 * offers the multi-select menu (tangent chain, classified bucket, occluded
 * picks), double-click expands the classified bucket, exactly like the
 * modify rails. Arming from inside a sketch suspends sketch editing (same
 * mechanism as sketch-on-face) so the camera is free and clicks pick edges.
 * Apply writes `sweep(<path>[, <profile>])` with `.thin()`/`.remove()`/
 * `.new()` chains — the re-render is the preview, editor undo the rollback.
 *
 * On the Surface tab the statement ends in `.surface()`: the profile's
 * curves are carried along the path without being filled. What differs is
 * kept in the branches that read {@link SweepPanel.surface}: the profile is
 * the surface's own slot — a sketch, a curve object, single edges of a
 * sketch or edges of a body, picked as in every curve row
 * ({@link SurfaceProfilePicker}) — region picking is off, and the requests
 * carry the flag, the extend amounts, the path and the profile and nothing
 * a surface refuses. The path slot is the same for both kinds; edge clicks,
 * sketch wires and timeline rows go to whichever of the path and the
 * profile slot is armed. What was selected before the tool was opened is
 * sorted by whether it is open: a closed curve, or edges of a body that
 * close a loop, open the dialog on Surface with them as its profile; a
 * helix, an open curve, or edges of a body in one open chain are its path.
 */
export class SweepFeatureService {
  private panel: SweepPanel;
  private button: FeatureButton;
  private armed = false;
  private profiles: SketchProfileOption[] = [];
  private sceneObjects: SceneObjectRender[] = [];
  /** The scene holds a solid or a surface, whose edges the path may be picked from. */
  private hasBody = false;
  private sceneSketchActive = false;
  private sketchUI: SketchUISuspender;
  /** Statement being edited in place (timeline double-click), or null. */
  private editTarget: FeatureEditTarget | null = null;
  /** View-state half of edit mode: pre-statement rollback + boundary. */
  private session = new EditSession();
  /** Current sources of the edited statement, for seeding and highlighting; `profiles` are a surface's, one per argument. */
  private sourceSlots: { profile: SourceSlotRef; profiles: SourceSlotRef[]; path: SourceSlotRef } | null = null;
  /** The seeded path entities were already offered to edge picking once. */
  private pathSeedApplied = false;
  /** A full render arrived mid-session — picks died, sources re-fetch. */
  private editSceneStale = false;

  /** The picked path edges (chain-aware — a chain writes `.withTangents()`). */
  private picks = new PickSelection();
  /** What a click on a curve means for the path: the rule every curve row shares, a curve of an object of several among it. */
  private readonly pathCurves = new OperandOptions('curve', { label: 'Path' });
  /** The rendered path chip rows — chip index to pick members. */
  private pathChipRows: { label: string; members: SelectedEntity[] }[] = [];
  /** The `.scope(…)` targets, part-restricted whole-solid picks. */
  private scope = new ScopeTargetList();
  /** The edited statement's enclosing part — the scope picker's restriction. */
  private editPartLoc: SourceLocation | null = null;
  /** The shared whole-solid highlight (the scope chips' viewport echo). */
  private solidPick: SolidPickSelection;
  private selectionMenu: SelectionContextMenu;
  private runner: ApplyRunner<SweepApplyOptions | SweepEditOptions>;
  private relabeler: OptionRelabeler<SketchProfileOption[]>;
  /** The translucent body the current profile would sweep along the path. */
  private ghost: FeatureGhostOverlay;
  /** The `.region(…)` picks — dialog state, written on Apply. */
  private regions: RegionPicker;
  /** The gestures into the profile slot of a surface, and that slot as the requests name it. */
  private surfaceProfile: SurfaceProfilePicker;

  constructor(
    container: HTMLElement,
    private viewer: Viewer,
    navbar: Navbar,
    private hooks: {
      /** May return the current selection — what closes seeds the profile of a surface, an open chain the path. */
      onEnter?: () => ProfileDialogSeed | void;
      /** Armed or disarmed — lets the Sketch button owner re-check `isActive`. */
      onActiveChange?: () => void;
      onSuspendSketchUI?: () => void;
      onResumeSketchUI?: () => void;
    } = {},
  ) {
    const group = createGroup(navbar);
    this.button = new FeatureButton(group, {
      icon: iconUrl('sweep'),
      label: 'Sweep',
      tip: 'Sweep a sketch along a path',
      ariaLabel: 'Sweep a sketch along a path',
    });
    this.button.onClick = () => {
      if (this.armed) {
        this.exit();
      } else {
        this.enter();
      }
    };
    this.sketchUI = new SketchUISuspender(viewer, hooks);
    this.ghost = new FeatureGhostOverlay(viewer);
    this.solidPick = new SolidPickSelection(viewer, { multiple: true });

    this.panel = new SweepPanel(container);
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
    this.panel.onPathModeChange = () => this.syncPathMode();
    this.panel.onArmedSlotChange = () => {
      this.syncPickFilter();
      // The scope slot picks solids by their faces — the regions step aside.
      this.regions.sync();
      // Another slot took the viewport — the right-click menu of a
      // surface's profile hands it over; the path's menu goes when the
      // surface's profile takes it.
      if (this.panel.armedSlot !== 'profile') {
        this.surfaceProfile.close();
      } else if (this.isCurveProfilePicking) {
        this.hideContextMenu();
      }
    };
    this.panel.onRemoveScope = (index) => {
      this.scope.removeAt(index);
      this.panel.setMessage(null);
      this.refreshScope();
      this.runner.schedulePreview();
    };
    this.panel.onRemovePathChip = (index) => this.removePathChip(index);
    this.panel.onPathChipHover = (index) => {
      // Hovering a chip shows just that chip's edges, so the row can be told
      // apart from its siblings; leaving restores the full selection.
      const members = index !== null ? this.pathChipRows[index]?.members : undefined;
      if (members) {
        this.viewer.highlightEntities(members);
      } else {
        this.refreshHighlight();
      }
    };

    // Right-click menu for path edge picks: multi-select groups + sibling
    // buckets ("Select other"). A path is one connected chain, so the loops
    // (a surface's rim loop, a face's loop) are offered and the geometric
    // same-type/equal groups (scattered edges) are not.
    this.selectionMenu = new SelectionContextMenu(container, 'fluidcad-sweep-pick-menu', {
      kinds: ['tangent', 'loop', 'classified', 'sibling'],
      onSelectGroup: (kind, seed, members) => this.applyGroup(kind, seed, members),
      onPreview: (members) => {
        if (this.isEdgePicking) {
          this.refreshHighlight(members ?? []);
        }
      },
      boundary: () => this.session.boundary ?? undefined,
    });

    this.regions = new RegionPicker(viewer, this.panel.regionControl, {
      profile: () => this.ghostProfile(),
      onChange: () => {
        this.panel.setMessage(null);
        this.runner.schedulePreview();
      },
      // Edge, wire and axis picks keep the pointer over a region on their
      // own; only the scope slot's face clicks would lose it to one. A
      // surface picks no regions.
      pickable: () => !this.panel.surface && this.panel.armedSlot !== 'scope',
    });
    this.surfaceProfile = new SurfaceProfilePicker(container, viewer, this.panel.surfaceProfile, {
      tool: 'sweep',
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
        ? applySweepEdit(this.editTarget, { ...(request as SweepEditOptions), ...extras })
        : applySweep({ ...(request as SweepApplyOptions), ...extras }),
      onApplied: () => this.exit(this.editTarget ? { editEnd: 'apply' } : { resume: 'lazy' }),
      failMessage: () => this.editTarget ? 'Could not apply the edit.' : 'Could not apply the sweep.',
      // The statement preview's geometric twin: the body the profile would
      // sweep along the path, drawn translucent in the viewport. Same
      // debounce, same abort scope.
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
      sign: optionsSignature,
      load: labelWithSketchNames,
      isArmed: () => this.armed,
      apply: (profiles) => {
        this.profiles = profiles;
        this.panel.setOptions(profiles, this.editTarget ? true : this.hasBody);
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
   * Edge picks are live the whole time the dialog is armed, in both modes —
   * an edge click re-sources the path to picked edges. The viewer routes
   * edge clicks, double-clicks and right-clicks here.
   */
  get isEdgePicking(): boolean {
    return this.armed;
  }

  /**
   * The profile slot of a surface holds the viewport: an edge click, a
   * sketch's wire, a timeline row, a double-click and the right-click menu
   * pick its curves — a curve object whole, or the one curve clicked of
   * one that holds several, an edge of a body as itself. With the path
   * slot armed instead, they are the path.
   */
  get isCurveProfilePicking(): boolean {
    return this.armed && this.panel.surface && this.panel.armedSlot === 'profile';
  }

  /** True while armed edge picking has suspended sketch editing. */
  get sketchUISuspended(): boolean {
    return this.sketchUI.suspended;
  }

  /**
   * Every render lands here. An open edit session owns the view: it keeps
   * the viewport rolled back to just before the edited statement, and at
   * that boundary the slot options rebuild from the pre-statement scene —
   * exactly the sketches and edges the sweep's arguments can reference.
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
    this.profiles = collectWireSources(sceneObjects);
    this.scope.setScene(sceneObjects, this.scopePartLoc(), { resolveKeeps: true });
    this.panel.setScopeChips(this.scope.chips());
    this.hideContextMenu();
    // The surface's profile slot re-resolves against the pre-statement scene;
    // edges picked on any other scene drop with their ids.
    const edgesDropped = this.panel.surfaceProfile.setScene(sceneObjects, { dropEntities: this.editSceneStale });
    if (this.editSceneStale) {
      this.editSceneStale = false;
      if (this.picks.entities.length > 0) {
        this.picks.clear();
        this.pathSeedApplied = false;
        this.panel.setMessage('The code changed — the re-picked path was reset.');
      } else if (edgesDropped) {
        this.panel.setMessage(PICKED_EDGES_RESET);
      }
      this.sourceSlots = null;
    }
    if (!this.sourceSlots) {
      void this.loadEditSources();
    }
    this.panel.setOptions(this.profiles, true);
    this.syncPathCurve(sceneObjects);
    this.syncKeptProfile();
    void this.relabeler.refresh(this.profiles);
    this.refreshPathChips();
    this.refreshHighlight();
    this.runner.schedulePreview();
    this.regions.refresh();
  }

  update(sceneObjects: SceneObjectRender[]): void {
    this.sceneObjects = sceneObjects;
    this.profiles = collectWireSources(sceneObjects);
    this.hasBody = hasSolid(sceneObjects) || hasSurface(sceneObjects);
    this.sceneSketchActive = this.profiles[0]?.kind === 'active';
    this.syncButton();
    this.hideContextMenu();
    if (!this.armed) {
      return;
    }
    // The geometry under the ghost just changed — drop it now and let the
    // debounce redraw it. Correctness over the flicker.
    this.ghost.clear();
    // A render can put a sketch back in front (live editing) — the armed
    // dialog keeps the free 3D view.
    if (this.sceneSketchActive) {
      this.sketchUI.suspend();
    }
    this.viewer.pickSketchWires = true;
    this.syncPickFilter();
    // Shape ids changed with the render; the viewer already cleared
    // highlights. Chosen scope solids re-match by source line instead.
    this.picks.clear();
    this.scope.setScene(sceneObjects, this.scopePartLoc());
    this.panel.setScopeChips(this.scope.chips());
    // The surface's profile slot likewise: picked edges drop, a sketch or a
    // curve held whole re-finds its statement.
    this.panel.surfaceProfile.setScene(sceneObjects, { dropEntities: true });
    this.panel.setOptions(this.profiles, this.hasBody);
    this.syncPathCurve(sceneObjects);
    void this.relabeler.refresh(this.profiles);
    this.refreshPathChips();
    this.refreshHighlight();
    this.runner.schedulePreview();
    this.regions.refresh();
  }

  /**
   * Open the dialog over an existing sweep statement (timeline
   * double-click). The session rolls the viewport back to just before the
   * statement; both slots start on "Current: …" entries that keep the
   * statement's own expressions, and re-sourcing is live — other sketches
   * via the dropdowns/timeline/wire clicks, path edges by picking in 3D
   * (seeded with the statement's current edges when they resolve). Apply
   * rewrites the statement in place.
   */
  enterEdit(
    target: FeatureEditTarget,
    parsed: Extract<ParsedFeatureStatement, { feature: 'sweep' }>,
    info: Omit<EditSessionInfo, 'target'>,
  ): void {
    if (this.armed) {
      this.exit();
    }
    this.hooks.onEnter?.();
    this.armed = true;
    this.editTarget = target;
    this.picks.clear();
    this.pathChipRows = [];
    this.sourceSlots = null;
    this.pathSeedApplied = false;
    this.editSceneStale = false;
    // The statement's enclosing part restricts the scope picker — derived
    // from the pre-rollback scene, where the edited row still renders.
    this.editPartLoc = enclosingPartLocOf(target, this.sceneObjects);
    this.scope.seedKeeps(parsed, target.filePath);
    this.regions.reset();
    this.regions.seed(parsed.regions);
    this.syncButton();
    this.sketchUI.suspend();
    this.viewer.pickSketchWires = true;
    this.session.begin({ ...info, target });
    void this.loadEditSources();
    void this.refreshScopeVariables();
    this.panel.showEdit({
      op: parsed.op,
      thin: parsed.thin,
      extendStart: parsed.extendStart,
      extendEnd: parsed.extendEnd,
      surface: parsed.surface,
      pathLabel: parsed.pathText,
      profileLabel: parsed.profileText,
      profileLabels: parsed.profileTexts,
    });
    this.panel.setScopeChips(this.scope.chips());
    this.syncPickFilter();
    this.runner.schedulePreview();
  }

  /**
   * Push the variables in scope at the statement (edit mode) or at the end
   * of the file (create mode) to the dialog's expression fields. A response
   * landing after the dialog closed or re-targeted is dropped.
   */
  private async refreshScopeVariables(): Promise<void> {
    const line = this.editTarget?.line ?? null;
    await refreshScopeVariables(line, this.panel,
      () => this.armed && (this.editTarget?.line ?? null) === line);
  }

  /**
   * Current sources of the edited statement: the profile/path sketches (for
   * highlighting), the path's resolved edges — the seed offered when edge
   * picking arms, so re-picking starts from the statement's own selection —
   * and each of a surface's profiles, which its kept chips light and its
   * first pick starts from.
   */
  private async loadEditSources(): Promise<void> {
    const boundary = this.session.boundary;
    if (!boundary) {
      return;
    }
    const result = await fetchFeatureSources(boundary);
    if (!this.editTarget || this.session.boundary?.index !== boundary.index) {
      return;
    }
    this.sourceSlots = result.ok && result.feature === 'sweep'
      ? { profile: result.profile, profiles: result.profiles ?? [result.profile], path: result.path }
      : { profile: { kind: 'opaque' }, profiles: [{ kind: 'opaque' }], path: { kind: 'opaque' } };
    this.panel.surfaceProfile.setKeepSources(this.sourceSlots.profiles);
    this.syncKeptProfile();
    this.refreshHighlight();
    // The ghost's keep slots read `sourceSlots`, which resolves after
    // `enterEdit` already scheduled its preview — re-kick so the ghost appears
    // now that the statement's own profile and path are known.
    this.runner.schedulePreview();
  }

  enter(): void {
    if (this.armed) {
      return;
    }
    this.session.end('continue');
    const seeded = this.hooks.onEnter?.();
    this.armed = true;
    this.scope.clear();
    this.regions.reset();
    this.editPartLoc = null;
    // Composing a sweep means looking at the whole scene, not down the
    // active sketch plane — leave sketch editing right away (resumed on
    // cancel; an apply's re-render takes over).
    if (this.sceneSketchActive) {
      this.sketchUI.suspend();
    }
    this.viewer.pickSketchWires = true;
    this.syncButton();
    void this.refreshScopeVariables();
    // What was selected when the tool arms is sorted by whether it is open:
    // what closes opens the dialog on Surface with it in its Profile row,
    // the open chain is the path. The slot reads the selection against the
    // scene, which it takes first.
    this.panel.surfaceProfile.setScene(this.sceneObjects, { dropEntities: true });
    const path = this.panel.show(this.profiles, this.hasBody, { preselection: seeded ? seeded.seed : [] });
    this.syncPathCurve(this.sceneObjects);
    this.takePathSelection(path);
    this.syncPickFilter();
    void this.relabeler.refresh(this.profiles);
    this.refreshPathChips();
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
    this.pathSeedApplied = false;
    this.editSceneStale = false;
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
    this.picks.clear();
    this.pathChipRows = [];
    this.viewer.clearHighlight();
    this.viewer.pickFilter = 'all';
    this.viewer.pickSketchWires = false;
    this.hideContextMenu();
    this.panel.hide();
    this.sketchUI.resume((opts.resume ?? 'immediate') === 'immediate');
  }

  /**
   * Routes viewer edge clicks while the dialog is armed: the first pick
   * re-sources the path to edges (in edit mode seeded with the statement's
   * own edges, so re-picking is incremental), further plain clicks
   * accumulate, clicking a selected edge deselects it (a chain member
   * deselects its whole chain), empty-space clicks keep the selection.
   * With the profile slot of a surface armed, an edge is a curve of the
   * profile instead — a curve object whole, or one curve of it, an edge of
   * a body as itself — and never the path.
   */
  handleClick(shapeId: string | null, sub: SubSelection): void {
    // The armed scope slot takes any face or edge click as a whole-solid
    // toggle instead of a path edge.
    if (this.armed && this.panel.armedSlot === 'scope') {
      if (!shapeId || !sub || (sub.type !== 'face' && sub.type !== 'edge')) {
        return;
      }
      const option = this.scope.optionForShapeId(shapeId);
      if (!option) {
        this.panel.setMessage('That shape cannot scope the boolean — pick a solid in the same part.');
        return;
      }
      this.toggleScope(option);
      return;
    }
    if (this.surfaceProfile.handleClick(shapeId, sub)) {
      return;
    }
    if (!this.isEdgePicking || !shapeId || !sub || sub.type !== 'edge') {
      return;
    }
    this.hideContextMenu();
    if (this.pickPathCurve(shapeId, sub)) {
      this.panel.setMessage(null);
      this.refreshHighlight();
      this.runner.schedulePreview();
      return;
    }
    this.panel.setMessage(null);
    this.ensureEdgesSeed();
    this.toggleEntity({ shapeId, sub });
  }

  /**
   * A curve object's wire renders as regular edges — clicking one selects
   * the object as the named path source (`sweep(profile, spring)`), or,
   * where it holds several curves, the one clicked (its edges the path), by
   * the rule every curve row shares ({@link OperandOptions}) — not a raw
   * edge pick. Answers whether it did: one not among the options (it has no
   * statement to name) is left to edge picking.
   */
  private pickPathCurve(shapeId: string, sub: SubSelection): boolean {
    const pick = this.pathCurves.pickOfClick(shapeId, sub, false);
    if (!pick || 'message' in pick || pick.kind === 'entity') {
      return false;
    }
    return pick.kind === 'curve'
      ? this.panel.selectCurve(pick)
      : this.panel.selectSketch('path', pick.option.filePath, pick.option.line);
  }

  /**
   * The path's curve of a curve object, when it holds one, re-finds its
   * curve in this scene — by the object's call site and the curve's place
   * among its curves — and is named after the object's variable once the
   * names are in.
   */
  private syncPathCurve(sceneObjects: SceneObjectRender[]): void {
    this.pathCurves.setScene(sceneObjects);
    this.holdPathCurve();
    void this.pathCurves.relabel().then(named => {
      if (named && this.armed) {
        this.holdPathCurve();
      }
    });
  }

  /** The path's curve, when it holds one, as this scene's catalogue offers it — gone, the slot lets it go. */
  private holdPathCurve(): void {
    const path = this.panel.pathSelection();
    if (path?.kind === 'curve') {
      this.panel.holdPathCurve(this.pathCurves.pickLike(path.pick) ?? null);
    }
  }

  /**
   * The path selected before the tool was opened, taken as clicks in the
   * path slot take it: an edge of a curve as the curve whole — or the one
   * curve it lies on, of a curve object that holds several — an edge of a
   * body as itself, joining the picked edges.
   */
  private takePathSelection(entities: readonly SelectedEntity[]): void {
    this.picks.merge(entities.filter(entity => !(entity.sub.type === 'edge' && this.pickPathCurve(entity.shapeId, entity.sub))));
  }

  /**
   * The first edge gesture of an edit session starts from the statement's
   * own path edges (when they resolve) instead of from scratch.
   */
  private ensureEdgesSeed(): void {
    if (!this.editTarget || this.pathSeedApplied) {
      return;
    }
    this.pathSeedApplied = true;
    if (this.picks.entities.length === 0 && this.sourceSlots?.path.kind === 'entities') {
      this.picks.entities = this.sourceSlots.path.entities.map(e => ({ shapeId: e.shapeId, sub: e.sub }));
    }
  }

  /** Toggle a plain pick; a chain member toggles its whole chain off. */
  private toggleEntity(entity: SelectedEntity): void {
    this.picks.toggle(entity);
    // Chips first: an emptied edit selection collapses back to the kept
    // path, and the highlight must paint that state.
    this.refreshPathChips();
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  /** A path chip's ✕: remove that pick (a chain chip removes its chain). */
  private removePathChip(index: number): void {
    const row = this.pathChipRows[index];
    if (!row) {
      return;
    }
    this.panel.setMessage(null);
    this.toggleEntity(row.members[0]);
  }

  /**
   * Double-click: expand the pick ({@link expandDoubleClick}) — a surface's
   * rim edge to its rim loop, kept whole as a loop chain like the menu's
   * Boundary Loop, any other edge to its whole classified bucket, merged as
   * plain picks; one curve of a curve object to the whole object. With the
   * profile slot of a surface armed, the rim loop or the bucket grows the
   * profile instead.
   */
  async handleDoubleClick(shapeId: string | null, sub: SubSelection): Promise<void> {
    if (this.isCurveProfilePicking) {
      return this.surfaceProfile.handleDoubleClick(shapeId, sub);
    }
    if (!this.isEdgePicking || !shapeId || !sub || sub.type !== 'edge') {
      return;
    }
    this.hideContextMenu();
    const whole = this.pathCurves.wholeOfDoubleClick(shapeId, sub);
    if (whole) {
      if (this.panel.selectSketch('path', whole.option.filePath, whole.option.line)) {
        this.refreshHighlight();
        this.runner.schedulePreview();
      }
      return;
    }
    const result = await expandDoubleClick({ shapeId, sub }, this.session.boundary ?? undefined);
    if (!this.isEdgePicking) {
      return;
    }
    if ('error' in result) {
      this.panel.setMessage(result.error);
      return;
    }
    this.ensureEdgesSeed();
    if (result.kind === 'loop') {
      this.addChain({ shapeId, sub }, result.members, 'loop');
    } else {
      this.mergeEntities(result.members);
    }
  }

  /** Merge group members into the path selection as plain picks. */
  private mergeEntities(members: SelectedEntity[]): void {
    if (!this.picks.merge(members.filter(m => m.sub.type === 'edge'))) {
      return;
    }
    this.refreshPathChips();
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  /** Right-click on an edge: the multi-select menu for that path pick — or, the profile slot of a surface armed, for the profile. */
  handleContextMenu(shapeId: string | null, sub: SubSelection, clientX: number, clientY: number): void {
    if (this.isCurveProfilePicking) {
      this.surfaceProfile.handleContextMenu(shapeId, sub, clientX, clientY);
      return;
    }
    if (!this.isEdgePicking) {
      return;
    }
    this.hideContextMenu();
    if (!shapeId || !sub || sub.type !== 'edge') {
      return;
    }
    // The hover tint would otherwise be stashed as an "original" color by the
    // preview highlight and stick around after the preview restores it.
    this.viewer.clearHover();
    void this.selectionMenu.open({ shapeId, sub }, clientX, clientY);
  }

  /** A multi-select menu group was clicked. */
  private applyGroup(kind: SelectionGroupKind, seed: SelectedEntity, members: SelectedEntity[]): void {
    if (!this.isEdgePicking) {
      return;
    }
    this.panel.setMessage(null);
    this.ensureEdgesSeed();
    if (kind === 'tangent' || kind === 'loop') {
      this.addChain(seed, members, kind);
    } else {
      this.mergeEntities(members);
    }
  }

  /** Record a tangent or loop chain: it owns its members, replacing overlapping picks. */
  private addChain(seed: SelectedEntity, members: SelectedEntity[], kind: 'tangent' | 'loop'): void {
    this.picks.addChain(seed, members, kind);
    this.refreshPathChips();
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  /**
   * A timeline row was clicked while the dialog is armed: the sketch lands in
   * the focused slot. Consumed on any sketch row so the default rollback
   * can't close the dialog mid-flow. With the profile slot of a surface
   * armed, a sketch's, an entity's or a curve's row is the profile's; any
   * other row keeps the timeline's own click.
   */
  handleTimelinePick(obj: SceneObjectRender): boolean {
    if (!this.armed) {
      return false;
    }
    if (this.isCurveProfilePicking) {
      return this.surfaceProfile.handleTimelinePick(obj);
    }
    const sketch = resolveWireRow(obj, this.sceneObjects);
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

  /**
   * A sketch wire was clicked in the 3D view: same as a timeline pick — the
   * sketch lands in the focused slot; the profile slot of a surface takes
   * the sketch whole, or the one edge clicked while it picks sketch edges.
   */
  handleSketchPick(shapeId: string): boolean {
    if (!this.armed) {
      return false;
    }
    if (this.isCurveProfilePicking) {
      this.surfaceProfile.handleSketchPick(shapeId);
      return true;
    }
    const sketch = resolveWireByShapeId(shapeId, this.sceneObjects);
    if (!sketch?.sourceLocation) {
      return false;
    }
    this.pickSketch(sketch);
    return true;
  }

  private pickSketch(sketch: SceneObjectRender): void {
    const loc = sketch.sourceLocation!;
    // A curve object is a bare wire: it can only be the path, never the
    // planar profile. Route it to the path slot regardless of which slot is
    // armed; a sketch pick while the scope slot is armed lands in the path
    // too (a sketch is never a scope solid).
    const curve = sketch.type !== 'sketch';
    const slot = curve || this.panel.armedSlot === 'scope'
      ? 'path'
      : this.panel.armedSlot;
    if (!this.panel.selectSketch(slot, loc.filePath, loc.line)) {
      this.panel.setMessage(curve
        ? 'That curve cannot be used — only curves still in the scene can be.'
        : 'That sketch was already consumed — only sketches still rendered in the scene can be used.');
      return;
    }
    // A path pick already synced the mode via onPathModeChange.
    this.panel.setMessage(null);
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  /** Green while the sweep adds material, red while it cuts. */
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
   * expression, a path slot with nothing picked yet) means no ghost. A
   * refusal the server marks as worth saying — a path that forks, with the
   * point; a profile that is open, and so encloses nothing to fill; curves
   * a solid has no face of; a surface's path with a sharp corner — shows in
   * the dialog, with what the dialog itself offers in its place
   * ({@link SurfaceProfilePicker.explain}): another pick, or the Surface
   * tab for an open profile.
   */
  private async fetchGhost(signal: AbortSignal): Promise<GhostSolid[] | null> {
    const values = this.panel.values();
    if ('error' in values) {
      return null;
    }
    // A surface sweeps its own slot's curves and names no regions: a field
    // merely present reads as asked for, and a surface refuses it.
    const profile = values.surface ? this.surfaceProfile.ghostProfile(this.profiles) : this.ghostProfile();
    const path = this.ghostPath();
    if (!profile || !path) {
      return null;
    }
    const request: SweepGhostRequest = {
      feature: 'sweep',
      op: values.op,
      thin: values.thin,
      extendStart: values.extendStart,
      extendEnd: values.extendEnd,
      profile,
      path,
      ...(values.surface ? { surface: true } : { regions: this.regions.ghostPicks() }),
    };
    const result = await fetchFeatureGhostResult(request, featureGhostScope(this.editTarget), signal);
    if (result.notice && !signal.aborted && this.armed) {
      this.panel.setMessage(SurfaceProfilePicker.explain(result.notice));
    }
    return result.solids;
  }

  /** The sketch the ghost sweeps, or null while there is nothing to sweep. */
  private ghostProfile(): { filePath: string; line: number } | null {
    const selection = this.panel.profileSelection();
    if (selection?.kind === 'sketch') {
      // An empty sketch blocks Apply but not the statement preview — and it
      // has no region to sweep, so it has no ghost either.
      return selection.option.hasGeometry
        ? { filePath: selection.option.filePath, line: selection.option.line }
        : null;
    }
    // The keep chip: the statement's own profile, once `loadEditSources` has
    // resolved it. Null while that is still in flight (the load re-kicks the
    // preview) or when the argument is an expression the sources query
    // couldn't address.
    return this.sourceSlots?.profile.kind === 'sketch'
      ? { filePath: this.sourceSlots.profile.filePath, line: this.sourceSlots.profile.line }
      : null;
  }

  /** The spine the ghost runs along, in the form the kernel resolves. */
  private ghostPath(): GhostPathRef | null {
    const selection = this.panel.pathSelection();
    if (!selection) {
      return null;
    }
    if (selection.kind === 'sketch') {
      return selection.option.hasGeometry
        ? { kind: 'wire', filePath: selection.option.filePath, line: selection.option.line }
        : null;
    }
    if (selection.kind === 'edges' || selection.kind === 'curve') {
      return this.ghostEdges(selection.kind === 'curve' ? curveEntities(selection.pick) : this.picks.entities);
    }
    // Keep: the statement's own path — a wire statement by call site, or the
    // edges its selector currently names.
    const slot = this.sourceSlots?.path;
    if (slot?.kind === 'sketch') {
      return { kind: 'wire', filePath: slot.filePath, line: slot.line };
    }
    return slot?.kind === 'entities' ? this.ghostEdges(slot.entities) : null;
  }

  /**
   * A pick set as the spine it names. All of it or none: a path is one
   * connected chain, so a selection carrying anything that isn't an edge is a
   * statement the ghost can't stand in for — and a subset of the picks would
   * be a different spine, not a partial one.
   */
  private ghostEdges(entities: ApplyFeatureEntity[]): GhostPathRef | null {
    if (entities.length === 0 || entities.some(entity => entity.sub.type !== 'edge')) {
      return null;
    }
    return {
      kind: 'edges',
      entities: entities.map(entity => ({ shapeId: entity.shapeId, index: entity.sub.index })),
    };
  }

  /**
   * The path slot's request field — a wire statement by call site, or the
   * picked edges with their chains — or the message blocking it; null while
   * the slot is empty, or keeps the statement's own path (edit mode).
   */
  private pathRef(): SweepPathRef | { error: string } | null {
    const selection = this.panel.pathSelection();
    if (selection?.kind === 'sketch') {
      const { filePath, line, column, hasGeometry } = selection.option;
      return hasGeometry ? { kind: 'sketch', filePath, line, column } : { error: 'The path sketch has nothing drawn.' };
    }
    if (selection?.kind === 'edges') {
      return this.picks.isEmpty
        ? { error: 'Pick the path edges first.' }
        : { kind: 'edges', entities: this.picks.entities, chains: this.picks.apiChains() };
    }
    // One curve of a curve object: its edges, which the server names as the one curve.
    return selection?.kind === 'curve' ? { kind: 'edges', entities: curveEntities(selection.pick), chains: [] } : null;
  }

  /** The path of a new statement, which it must have and its profile may not name as well, or the message blocking it. */
  private createPathRef(): SweepPathRef | { error: string } {
    if (this.panel.pathIsProfile()) {
      return { error: 'The profile and path must be different sketches.' };
    }
    return this.pathRef() ?? { error: 'Choose a path for the sweep.' };
  }

  /** The request for the current form state, or the message blocking it. */
  private buildRequest(): SweepApplyOptions | { error: string } {
    const values = this.panel.values();
    if ('error' in values) {
      return values;
    }
    if (values.surface) {
      return this.buildSurfaceRequest(values);
    }
    const profile = this.panel.selectedProfile();
    if (!profile) {
      return { error: 'No profile sketch to sweep.' };
    }
    if (!profile.hasGeometry) {
      return { error: 'Draw a profile in the sketch first.' };
    }
    const path = this.createPathRef();
    if ('error' in path) {
      return path;
    }
    return {
      op: values.op,
      thin: values.thin,
      extendStart: values.extendStart,
      extendEnd: values.extendEnd,
      newVariables: values.newVariables,
      profile: {
        mode: profile.kind === 'active' ? 'active' : 'bound',
        filePath: profile.filePath,
        line: profile.line,
        column: profile.column,
      },
      path,
      // A separate body has no boolean to scope — the hidden section's picks
      // stay parked in case the user switches back.
      scope: values.op === 'new' ? undefined : this.scope.createRefs(),
      regions: this.regions.picks,
    };
  }

  /**
   * The create request of a surface: the flag, the extend amounts, the path
   * and the profile its slot holds — no scope and no regions, which a
   * surface refuses. A sketch with nothing drawn blocks it as it blocks a
   * solid.
   */
  private buildSurfaceRequest(values: SweepOptionValues): SweepApplyOptions | { error: string } {
    const sketch = this.surfaceProfile.sketchOption(this.profiles);
    if (sketch && !sketch.hasGeometry) {
      return { error: 'Draw a profile in the sketch first.' };
    }
    const path = this.createPathRef();
    if ('error' in path) {
      return path;
    }
    return this.surfaceProfile.createRequest({ ...values, path }, this.profiles);
  }

  /**
   * The edit-mode apply payload. Slots still on their "Current: …" entry are
   * omitted, so the transform preserves the statement's expressions byte for
   * byte; a re-sourced path/profile ships as a sketch ref or edge picks (the
   * latter synthesized against the session boundary). The extend amounts
   * are always sent: an edit without them drops the chains. A surface's
   * payload is its values, the path, the session fields and its profile
   * alone: the server drops what the statement held that a surface cannot
   * carry.
   */
  private buildEditRequest(): SweepEditOptions | { error: string } {
    const values = this.panel.values();
    if ('error' in values) {
      return values;
    }
    // The statement's own profile is one the kind on show cannot be made from.
    const refusal = this.panel.profileKind.keptRefusal();
    if (refusal) {
      return { error: refusal };
    }
    let path: SweepPathRef | undefined;
    const pathResult = this.pathRef();
    if (pathResult !== null) {
      if ('error' in pathResult) {
        return pathResult;
      }
      path = pathResult;
    }
    if (values.surface) {
      return this.surfaceProfile.editRequest({ ...values, path }, this.session, { picksBeside: path?.kind === 'edges' });
    }
    const profileSel = this.panel.profileSelection();
    let profile: SweepEditOptions['profile'];
    if (profileSel?.kind === 'sketch') {
      if (!profileSel.option.hasGeometry) {
        return { error: `Nothing is drawn in "${profileSel.option.label}" yet.` };
      }
      profile = {
        kind: 'sketch',
        filePath: profileSel.option.filePath,
        line: profileSel.option.line,
        column: profileSel.option.column,
      };
    }
    return {
      op: values.op,
      thin: values.thin,
      extendStart: values.extendStart,
      extendEnd: values.extendEnd,
      newVariables: values.newVariables,
      path,
      profile,
      // The dialog owns the chain it shows: the full list on Add/Remove, an
      // explicit drop on New (`.new()` resets the fusion scope).
      scope: values.op === 'new' ? [] : this.scope.editRefs(),
      // Likewise the region list: the picks shown are the picks written.
      regions: this.regions.picks,
      regionSketch: this.ghostProfile() ?? undefined,
      expectedStatement: this.session.expectedStatement,
      before: path?.kind === 'edges' ? this.session.boundary ?? undefined : undefined,
    };
  }

  // -------------------------------------------------------------------------
  // Path-mode sync + sketch-editing suspension
  // -------------------------------------------------------------------------

  /**
   * The path slot left edge mode (a sketch pick, a ✕ back to the kept
   * expression): drop the edge picks and re-offer the edit seed on the next
   * edge gesture.
   */
  private syncPathMode(): void {
    if (this.panel.pathSelection()?.kind === 'edges') {
      return;
    }
    this.picks.clear();
    this.pathChipRows = [];
    this.pathSeedApplied = false;
    this.hideContextMenu();
    this.refreshHighlight();
  }

  /**
   * Repaint the viewport selection: the picked path edges plus the wires of
   * the sketches chosen in the slots — the dialog's inputs stay visible in
   * 3D; a surface's profile as its slot holds it. `previewMembers` (a
   * hovered menu item) show on top of the selection.
   */
  private refreshHighlight(previewMembers: SelectedEntity[] = []): void {
    if (!this.armed) {
      return;
    }
    const sketches: SketchProfileOption[] = [];
    const entities: SelectedEntity[] = [];
    const wireIds: string[] = [];
    // Slots kept on the statement's own expressions light up through the
    // resolved current sources at the rolled-back view.
    const keepSlot = (slot: SourceSlotRef | undefined): void => {
      if (slot?.kind === 'entities') {
        entities.push(...slot.entities.map(e => ({ shapeId: e.shapeId, sub: e.sub })));
      } else if (slot?.kind === 'sketch') {
        const option = this.profiles.find(o => o.filePath === slot.filePath && o.line === slot.line);
        if (option) {
          sketches.push(option);
        }
      }
    };
    if (this.panel.surface) {
      // What the surface's profile slot holds, kept arguments as what they resolved to.
      const lit = this.surfaceProfile.highlight();
      wireIds.push(...lit.wireIds);
      entities.push(...lit.entities);
    } else {
      const profile = this.panel.selectedProfile();
      if (profile) {
        sketches.push(profile);
      }
      if (this.panel.profileSelection()?.kind === 'keep') {
        keepSlot(this.sourceSlots?.profile);
      }
    }
    const path = this.panel.pathSelection();
    if (path?.kind === 'sketch') {
      sketches.push(path.option);
    } else if (path?.kind === 'curve') {
      wireIds.push(path.pick.curve.shapeId);
    } else if (path?.kind === 'keep') {
      keepSlot(this.sourceSlots?.path);
    }
    wireIds.push(...sketches.flatMap(option => sketchWireShapeIds(option, this.sceneObjects)));
    const shown = mergeUniqueEntities(mergeUniqueEntities(this.picks.entities, entities), previewMembers);
    // The chosen scope solids ride the same pass, highlighted whole — parked under Surface.
    this.solidPick.set(this.panel.surface ? [] : this.scope.shapeIds());
    this.solidPick.refreshHighlight({ entities: shown, wireIds });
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
   * The viewer's pick filter follows the armed slot: the scope slot opens
   * everything (any face or edge click resolves to its owning solid), the
   * profile slot of a surface picks what every curve row picks, the others
   * keep the full-time edge picking the path slot owns.
   */
  private syncPickFilter(): void {
    if (!this.armed) {
      return;
    }
    this.viewer.pickFilter = this.panel.armedSlot === 'scope' ? 'all'
      : this.isCurveProfilePicking ? this.panel.surfaceProfile.channels().pickFilter
        : 'edge';
  }

  /**
   * The Solid / Surface tab is read here on every change of the dialog: the
   * profile slot of the kind on show takes the viewport's edges or not,
   * what a change of kind ends ends, and a statement whose own profile the
   * kind on show cannot be made from says so at once.
   */
  private syncKind(): void {
    this.surfaceProfile.syncKind(this.panel.surface, this.regions);
    this.syncPickFilter();
    const refusal = this.panel.profileKind.keptRefusal();
    if (refusal) {
      this.panel.setMessage(refusal);
    }
  }

  /** Edit mode: what the statement's own profile is, as far as the engine and the pre-statement scene say. */
  private syncKeptProfile(): void {
    this.panel.profileKind.setKept(SurfaceProfilePicker.keptKind(this.sourceSlots?.profiles ?? null, this.profiles, this.sceneObjects));
  }

  /**
   * Reflect the pick set into the path slot's chips. An edit selection
   * emptied out by ✕ clicks reverts to the statement's own path — the kept
   * expression is what Apply would preserve, and it stays reachable.
   */
  private refreshPathChips(): void {
    this.pathChipRows = this.picks.chipRows();
    if (this.pathChipRows.length === 0 && this.editTarget
      && this.panel.pathSelection()?.kind === 'edges') {
      this.pathSeedApplied = false;
      this.panel.setPathKeep();
      return;
    }
    this.panel.setPathEdgeChips(this.pathChipRows.map((row, index) => ({
      label: row.label,
      badge: String(index + 1),
      removable: true,
    })));
  }

  private hideContextMenu(): void {
    this.selectionMenu.hide();
  }

  private syncButton(): void {
    this.button.setActive(this.armed);
    // Every armed flip lands here — the Sketch button disables while a
    // create dialog is up.
    this.hooks.onActiveChange?.();
  }
}
