import {
  applySweep, applySweepEdit, featureGhostScope, fetchFeatureGhostResult, fetchFeatureSources,
  ApplyFeatureEntity, FeatureEditTarget, GhostPathRef, GhostSolid, ParsedFeatureStatement,
  SelectionGroupKind, SourceSlotRef, SweepApplyOptions,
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
import { FeatureGhostOverlay, GhostKind } from './feature-ghost';
import { ApplyRunner } from './apply-runner';
import { SketchUISuspender } from './sketch-suspender';
import { RegionPicker } from './region-picker';
import { OptionRelabeler, refreshScopeVariables } from './option-relabeler';
import { enclosingPartLocOf, ScopeTargetList, scopePartLocation } from './scope-targets';
import {
  collectWireSources, labelWithSketchNames, optionsSignature, resolveCurveObjectByShapeId, resolveWireByShapeId,
  resolveWireRow, SketchProfileOption, sketchWireShapeIds,
} from './sketch-profiles';
import { iconUrl } from '../../ui/icon-url';
import { hasSolid } from '../../helpers/scene-utils';

type SweepEditRequest = Parameters<typeof applySweepEdit>[1];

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
 */
export class SweepFeatureService {
  private panel: SweepPanel;
  private button: FeatureButton;
  private armed = false;
  private available = false;
  private profiles: SketchProfileOption[] = [];
  private sceneObjects: SceneObjectRender[] = [];
  private hasSolid = false;
  private sceneSketchActive = false;
  private sketchUI: SketchUISuspender;
  /** Statement being edited in place (timeline double-click), or null. */
  private editTarget: FeatureEditTarget | null = null;
  /** View-state half of edit mode: pre-statement rollback + boundary. */
  private session = new EditSession();
  /** Current sources of the edited statement, for seeding and highlighting. */
  private sourceSlots: { profile: SourceSlotRef; path: SourceSlotRef } | null = null;
  /** The seeded path entities were already offered to edge picking once. */
  private pathSeedApplied = false;
  /** A full render arrived mid-session — picks died, sources re-fetch. */
  private editSceneStale = false;

  /** The picked path edges (chain-aware — a chain writes `.withTangents()`). */
  private picks = new PickSelection();
  /** The rendered path chip rows — chip index to pick members. */
  private pathChipRows: { label: string; members: SelectedEntity[] }[] = [];
  /** The `.scope(…)` targets, part-restricted whole-solid picks. */
  private scope = new ScopeTargetList();
  /** The edited statement's enclosing part — the scope picker's restriction. */
  private editPartLoc: SourceLocation | null = null;
  /** The shared whole-solid highlight (the scope chips' viewport echo). */
  private solidPick: SolidPickSelection;
  private selectionMenu: SelectionContextMenu;
  private runner: ApplyRunner<SweepApplyOptions | SweepEditRequest>;
  private relabeler: OptionRelabeler<SketchProfileOption[]>;
  /** The translucent body the current profile would sweep along the path. */
  private ghost: FeatureGhostOverlay;
  /** The `.region(…)` picks — dialog state, written on Apply. */
  private regions: RegionPicker;

  constructor(
    container: HTMLElement,
    private viewer: Viewer,
    private navbar: Navbar,
    private hooks: {
      onEnter?: () => void;
      /** Armed or disarmed — lets the Sketch button owner re-check `isActive`. */
      onActiveChange?: () => void;
      onSuspendSketchUI?: () => void;
      onResumeSketchUI?: () => void;
    } = {},
  ) {
    const group = navbar.getGroup('create') ?? navbar.addGroup('create', { visible: false, immune: true });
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
      // The profile choice drives the scope's part restriction (producers
      // win — the statement inserts in the profile's scope).
      this.refreshScope();
      this.runner.schedulePreview();
    };
    this.panel.onPathModeChange = () => this.syncPathMode();
    this.panel.onArmedSlotChange = () => {
      this.syncPickFilter();
      // Another slot took the viewport — region picking hands it over.
      if (this.panel.armedSlot !== 'profile') {
        this.regions.stop();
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
    });

    this.runner = new ApplyRunner({
      panel: this.panel,
      session: this.session,
      isArmed: () => this.armed,
      build: () => this.editTarget ? this.buildEditRequest() : this.buildRequest(),
      onSchedule: () => this.regions.sync(),
      send: (request, extras) => this.editTarget
        ? applySweepEdit(this.editTarget, { ...(request as SweepEditRequest), ...extras })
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
        this.panel.setOptions(profiles, this.editTarget ? true : this.hasSolid);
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
    if (this.editSceneStale) {
      this.editSceneStale = false;
      if (this.picks.entities.length > 0) {
        this.picks.clear();
        this.pathSeedApplied = false;
        this.panel.setMessage('The code changed — the re-picked path was reset.');
      }
      this.sourceSlots = null;
    }
    if (!this.sourceSlots) {
      void this.loadEditSources();
    }
    this.panel.setOptions(this.profiles, true);
    void this.relabeler.refresh(this.profiles);
    this.refreshPathChips();
    this.refreshHighlight();
    this.runner.schedulePreview();
    this.regions.refresh();
  }

  update(sceneObjects: SceneObjectRender[]): void {
    this.sceneObjects = sceneObjects;
    this.profiles = collectWireSources(sceneObjects);
    this.hasSolid = hasSolid(sceneObjects);
    this.sceneSketchActive = this.profiles[0]?.kind === 'active';
    // Offered whenever the scene has anything to work from — like Loft — and
    // on a blank document (see {@link Viewer.sceneIsEmpty}). The dialog itself
    // explains what's missing (a profile sketch, a path).
    this.available = this.hasSolid || this.profiles.length > 0 || this.viewer.sceneIsEmpty;
    this.navbar.setGroupVisible('create', this.available, 'sweep');
    this.syncButton();
    this.hideContextMenu();
    if (!this.armed) {
      return;
    }
    if (!this.available) {
      this.exit({ resume: 'lazy' });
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
    this.panel.setOptions(this.profiles, this.hasSolid);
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
      pathLabel: parsed.pathText,
      profileLabel: parsed.profileText,
    });
    this.panel.setScopeChips(this.scope.chips());
    this.syncPickFilter();
    this.runner.schedulePreview();
  }

  /**
   * Current sources of the edited statement: the profile/path sketches (for
   * highlighting) and the path's resolved edges — the seed offered when edge
   * picking arms, so re-picking starts from the statement's own selection.
   */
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
      ? { profile: result.profile, path: result.path }
      : { profile: { kind: 'opaque' }, path: { kind: 'opaque' } };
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
    this.hooks.onEnter?.();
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
    this.panel.show(this.profiles, this.hasSolid);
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
    if (!this.isEdgePicking || !shapeId || !sub || sub.type !== 'edge') {
      return;
    }
    this.hideContextMenu();
    // A curve object's wire renders as regular edges — clicking one selects
    // the object as the named path source (`sweep(profile, spring)`), not a
    // raw edge pick. One not among the options (it has no statement to name)
    // falls through to edge picking.
    const owner = resolveCurveObjectByShapeId(shapeId, this.sceneObjects);
    if (owner?.sourceLocation) {
      const loc = owner.sourceLocation;
      if (this.panel.selectSketch('path', loc.filePath, loc.line)) {
        this.panel.setMessage(null);
        this.refreshHighlight();
        this.runner.schedulePreview();
        return;
      }
    }
    this.panel.setMessage(null);
    this.ensureEdgesSeed();
    this.toggleEntity({ shapeId, sub });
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
   * plain picks.
   */
  async handleDoubleClick(shapeId: string | null, sub: SubSelection): Promise<void> {
    if (!this.isEdgePicking || !shapeId || !sub || sub.type !== 'edge') {
      return;
    }
    this.hideContextMenu();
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

  /** Right-click on an edge: the multi-select menu for that path pick. */
  handleContextMenu(shapeId: string | null, sub: SubSelection, clientX: number, clientY: number): void {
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
   * can't close the dialog mid-flow.
   */
  handleTimelinePick(obj: SceneObjectRender): boolean {
    if (!this.armed) {
      return false;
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
   * sketch lands in the focused slot.
   */
  handleSketchPick(shapeId: string): boolean {
    if (!this.armed) {
      return false;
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
   * point — shows in the dialog: another pick is what settles it.
   */
  private async fetchGhost(signal: AbortSignal): Promise<GhostSolid[] | null> {
    const values = this.panel.values();
    if ('error' in values) {
      return null;
    }
    const profile = this.ghostProfile();
    const path = this.ghostPath();
    if (!profile || !path) {
      return null;
    }
    const result = await fetchFeatureGhostResult({
      feature: 'sweep',
      op: values.op,
      thin: values.thin,
      extendStart: values.extendStart,
      extendEnd: values.extendEnd,
      profile,
      path,
      regions: this.regions.ghostPicks(),
    }, featureGhostScope(this.editTarget), signal);
    if (result.notice && !signal.aborted && this.armed) {
      this.panel.setMessage(result.notice);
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
    if (selection.kind === 'edges') {
      return this.ghostEdges(this.picks.entities);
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

  /** The request for the current form state, or the message blocking it. */
  private buildRequest(): SweepApplyOptions | { error: string } {
    const values = this.panel.values();
    if ('error' in values) {
      return values;
    }
    const profile = this.panel.selectedProfile();
    if (!profile) {
      return { error: 'No profile sketch to sweep.' };
    }
    if (!profile.hasGeometry) {
      return { error: 'Draw a profile in the sketch first.' };
    }
    const pathSel = this.panel.pathSelection();
    if (!pathSel) {
      return { error: 'Choose a path for the sweep.' };
    }
    let path: SweepApplyOptions['path'];
    if (pathSel.kind === 'sketch') {
      const option = pathSel.option;
      if (option.filePath === profile.filePath && option.line === profile.line) {
        return { error: 'The profile and path must be different sketches.' };
      }
      if (!option.hasGeometry) {
        return { error: 'The path sketch has nothing drawn.' };
      }
      path = { kind: 'sketch', filePath: option.filePath, line: option.line, column: option.column };
    } else {
      if (this.picks.isEmpty) {
        return { error: 'Pick the path edges first.' };
      }
      path = {
        kind: 'edges',
        entities: this.picks.entities,
        chains: this.picks.apiChains(),
      };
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
   * The edit-mode apply payload. Slots still on their "Current: …" entry are
   * omitted, so the transform preserves the statement's expressions byte for
   * byte; a re-sourced path/profile ships as a sketch ref or edge picks (the
   * latter synthesized against the session boundary).
   */
  private buildEditRequest(): Parameters<typeof applySweepEdit>[1] | { error: string } {
    const values = this.panel.values();
    if ('error' in values) {
      return values;
    }
    const pathSel = this.panel.pathSelection();
    const profileSel = this.panel.profileSelection();

    let path: Parameters<typeof applySweepEdit>[1]['path'];
    if (pathSel?.kind === 'sketch') {
      if (!pathSel.option.hasGeometry) {
        return { error: 'The path sketch has nothing drawn.' };
      }
      path = {
        kind: 'sketch',
        filePath: pathSel.option.filePath,
        line: pathSel.option.line,
        column: pathSel.option.column,
      };
    } else if (pathSel?.kind === 'edges') {
      if (this.picks.isEmpty) {
        return { error: 'Pick the path edges first.' };
      }
      path = {
        kind: 'edges',
        entities: this.picks.entities,
        chains: this.picks.apiChains(),
      };
    }
    let profile: Parameters<typeof applySweepEdit>[1]['profile'];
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
   * 3D. `previewMembers` (a hovered menu item) show on top of the selection.
   */
  private refreshHighlight(previewMembers: SelectedEntity[] = []): void {
    if (!this.armed) {
      return;
    }
    const sketches: SketchProfileOption[] = [];
    const keepEntities: SelectedEntity[] = [];
    const profile = this.panel.selectedProfile();
    if (profile) {
      sketches.push(profile);
    }
    const path = this.panel.pathSelection();
    if (path?.kind === 'sketch') {
      sketches.push(path.option);
    }
    // Slots kept on the statement's own expressions light up through the
    // resolved current sources at the rolled-back view.
    const keepSlot = (slot: SourceSlotRef | undefined): void => {
      if (slot?.kind === 'entities') {
        keepEntities.push(...slot.entities.map(e => ({ shapeId: e.shapeId, sub: e.sub })));
      } else if (slot?.kind === 'sketch') {
        const option = this.profiles.find(o => o.filePath === slot.filePath && o.line === slot.line);
        if (option) {
          sketches.push(option);
        }
      }
    };
    if (this.panel.profileSelection()?.kind === 'keep') {
      keepSlot(this.sourceSlots?.profile);
    }
    if (path?.kind === 'keep') {
      keepSlot(this.sourceSlots?.path);
    }
    const wireIds = sketches.flatMap(option => sketchWireShapeIds(option, this.sceneObjects));
    const shown = mergeUniqueEntities(mergeUniqueEntities(this.picks.entities, keepEntities), previewMembers);
    // The chosen scope solids ride the same pass, highlighted whole.
    this.solidPick.set(this.scope.shapeIds());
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
   * others keep the full-time edge picking the path slot owns.
   */
  private syncPickFilter(): void {
    if (!this.armed) {
      return;
    }
    this.viewer.pickFilter = this.panel.armedSlot === 'scope' ? 'all' : 'edge';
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
    this.button.setVisible(this.available);
    // Every armed flip lands here — the Sketch button disables while a
    // create dialog is up.
    this.hooks.onActiveChange?.();
  }
}
