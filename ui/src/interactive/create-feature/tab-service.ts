import {
  applyTab, applyTabEdit, featureGhostScope, fetchFeatureGhostResult, fetchFeatureSources, FeatureEditTarget, GhostSolid,
  ParsedFeatureStatement, SourceSlotRef, TabApplyOptions, TabEditOptions,
} from '../../api';
import { SceneObjectRender, SourceLocation, SubSelection } from '../../types';
import { Viewer } from '../../viewer';
import { sceneUnit } from '../../units/scene-unit';
import { roundToUnitDecimals } from '../../units/units';
import { EditSession, EditSessionInfo } from '../edit-session';
import type { FeatureDialogExit } from '../feature-dialog-registry';
import { SolidPickSelection } from '../solid-pick';
import { TabPanel } from './tab-panel';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { ApplyRunner } from './apply-runner';
import { FeatureGhostOverlay } from './feature-ghost';
import { SketchUISuspender } from './sketch-suspender';
import { RegionPicker } from './region-picker';
import { OptionRelabeler, refreshScopeVariables } from './option-relabeler';
import { enclosingPartLocOf, ScopeTargetList, scopePartLocation } from './scope-targets';
import type { SolidTargetOption } from './solid-targets';
import {
  collectSketchProfiles, labelWithSketchNames, optionsSignature, resolveSketchByShapeId, resolveSketchRow,
  sketchProfileRef, SketchProfileOption, sketchWireShapeIds,
} from './sketch-profiles';

/** Where a tab is written: an existing statement, or the part a new one lands in (null: the file's top level). */
export type TabPlace = { statement: FeatureEditTarget } | { part: SourceLocation | null };

/**
 * The sheet metal Tab dialog, opened from the Sheet Metal menu: `tab(profile)`
 * fills a closed sketch profile with a flat wall as thick as the rules of
 * its part. The profile is picked like an extrude's — the slot's chip, a
 * sketch's timeline row, or its wires in 3D — with its regions under the
 * pointer; a tab is no extrude of a face, so a face click is the profile of
 * nothing. Like Extrude it finishes the active sketch: applying writes the
 * statement after it.
 *
 * The thickness is the rules' and the dialog only shows it, with a link to
 * the Rules dialog. A part that states no rules yet gets them from this
 * dialog: a Thickness field, sent with the tab, and Apply writes
 * `sheetMetal(thickness)` ahead of it. An existing tab never offers that
 * field: its rules are edited where they are stated.
 *
 * The solid previews as the material it adds. A timeline double-click on a
 * tab's row reopens the dialog over the statement, the view rolled back to
 * just before it, the profile on a "Current: …" chip.
 */
export class TabFeatureService {
  private panel: TabPanel;
  private armed = false;
  private options: SketchProfileOption[] = [];
  private sceneObjects: SceneObjectRender[] = [];
  private sceneSketchActive = false;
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
  /** The statement's current profile source, for highlighting the keep slot. */
  private sourceProfile: SourceSlotRef | null = null;
  private sketchUI: SketchUISuspender;
  /** The translucent wall the current values would build, drawn in the view. */
  private ghost: FeatureGhostOverlay;
  /** The `.region(…)` picks — dialog state, written on Apply. */
  private regions: RegionPicker;
  private runner: ApplyRunner<TabApplyOptions | TabEditOptions>;
  private relabeler: OptionRelabeler<SketchProfileOption[]>;

  constructor(
    container: HTMLElement,
    private viewer: Viewer,
    private launcher: FeatureLauncher = detachedLauncher(),
    private hooks: {
      onEnter?: () => void;
      /** Armed or disarmed — lets the Sketch button owner re-check `isActive`. */
      onActiveChange?: () => void;
      /** An edit session armed while a sketch is edited — release the sketch UI. */
      onSuspendSketchUI?: () => void;
      /** The suspension ended without an apply — restore the sketch UI. */
      onResumeSketchUI?: () => void;
      /**
       * The rules row the tab follows, or null when there are none to
       * follow: those of the part a new statement lands in (the file's top
       * level for a null `part`), or those around an existing `statement`.
       * Without the hook no part is known to state rules.
       */
      rulesFor?: (tab: TabPlace) => SceneObjectRender | null;
      /** Open the Rules dialog for that tab; this dialog has closed. */
      onEditRules?: (tab: TabPlace) => void;
    } = {},
  ) {
    this.launcher.onClick = () => {
      if (this.armed) {
        this.exit();
      } else {
        this.enter();
      }
    };
    this.sketchUI = new SketchUISuspender(viewer, hooks);
    this.ghost = new FeatureGhostOverlay(viewer);
    this.solidPick = new SolidPickSelection(viewer, { multiple: true });

    this.panel = new TabPanel(container);
    this.panel.onApply = () => void this.runner.apply();
    this.panel.onExit = () => this.exit();
    this.panel.onChange = () => {
      this.panel.setMessage(null);
      // The profile choice drives the part the statement lands in.
      this.refreshPart();
      this.runner.schedulePreview();
    };
    this.panel.onRemoveScope = (index) => {
      this.scope.removeAt(index);
      this.panel.setMessage(null);
      this.refreshPart();
      this.runner.schedulePreview();
    };
    // The regions answer the pointer only while the profile slot holds the viewport.
    this.panel.onArmedPickChange = () => this.regions.sync();
    this.panel.onEditRules = () => {
      const place = this.place();
      this.exit();
      this.hooks.onEditRules?.(place);
    };
    this.regions = new RegionPicker(viewer, this.panel.regionControl, {
      profile: () => this.ghostProfile(),
      onChange: () => {
        this.panel.setMessage(null);
        this.runner.schedulePreview();
      },
      // The scope slot picks solids by their faces — a region must not take
      // the click meant for the face behind it.
      pickable: () => this.panel.profilePickArmed,
    });

    this.runner = new ApplyRunner({
      panel: this.panel,
      session: this.session,
      isArmed: () => this.armed,
      build: () => this.editTarget ? this.buildEditRequest() : this.buildRequest(),
      onSchedule: () => this.regions.sync(),
      send: (request, extras) => this.editTarget
        ? applyTabEdit(this.editTarget, { ...(request as TabEditOptions), ...extras })
        : applyTab({ ...(request as TabApplyOptions), ...extras }),
      onApplied: () => this.exit(this.editTarget ? { editEnd: 'apply' } : { resume: 'lazy' }),
      failMessage: () => this.editTarget ? 'Could not apply the edit.' : 'Could not apply the tab.',
      // An empty sketch blocks Apply but not the preview — the would-be
      // statement still shows with nothing in the profile yet.
      validateApply: () => {
        const option = this.editTarget ? null : this.panel.selectedOption();
        return option && !option.hasGeometry ? { error: 'Draw a profile in the sketch first.' } : null;
      },
      // Create-mode previews stay quiet — transient failures would flash
      // while sketching; edit-mode drift surfaces before Apply.
      surfacePreviewReasons: () => this.editTarget !== null,
      ghost: {
        fetch: (_request, signal) => this.fetchGhost(signal),
        apply: (solids) => {
          if (solids) {
            this.ghost.set(solids, 'add');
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
      apply: (options) => {
        this.options = options;
        this.panel.setOptions(options);
      },
    });
  }

  get isActive(): boolean {
    return this.armed;
  }

  /** An edit session is open (the viewport shows the pre-statement rollback). */
  get isEditing(): boolean {
    return this.editTarget !== null;
  }

  /** The scope slot is armed — face/edge clicks toggle whole scope solids. */
  get isScopePicking(): boolean {
    return this.armed && this.panel.scopePickArmed;
  }

  /** True while an edit session has suspended sketch editing. */
  get sketchUISuspended(): boolean {
    return this.sketchUI.suspended;
  }

  /**
   * Every render lands here. An open edit session owns the view: it keeps
   * the viewport rolled back to just before the edited statement, and at
   * that boundary the profile options rebuild from the pre-statement scene —
   * the sketches the tab's argument can reference, its own among them.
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
        this.sourceProfile = null;
      }
      return;
    }
    // At the boundary: rebuild options from the pre-statement scene. A keep
    // chip whose argument named a statement becomes that statement's option.
    this.ghost.clear();
    this.sceneObjects = sceneObjects;
    this.options = collectSketchProfiles(sceneObjects);
    this.scope.setScene(sceneObjects, this.partLoc(), { resolveKeeps: true });
    this.viewer.pickSketchWires = true;
    this.panel.setOptions(this.options);
    if (!this.sourceProfile) {
      void this.loadEditSources();
    }
    void this.relabeler.refresh(this.options);
    this.panel.setScopeChips(this.scope.chips());
    this.syncThickness();
    this.refreshHighlight();
    this.runner.schedulePreview();
    this.regions.refresh();
  }

  /**
   * Scene re-rendered: recompute the offered profiles. The dialog stays open
   * across re-renders.
   */
  update(sceneObjects: SceneObjectRender[]): void {
    this.sceneObjects = sceneObjects;
    this.options = collectSketchProfiles(sceneObjects);
    this.sceneSketchActive = this.options[0]?.kind === 'active';
    this.syncLauncher();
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
    this.panel.setOptions(this.options);
    void this.relabeler.refresh(this.options);
    // Chosen scope solids re-match by source line; the rules may have changed.
    this.refreshPart();
    this.runner.schedulePreview();
    this.regions.refresh();
  }

  /**
   * Open the dialog over an existing tab statement (timeline double-click).
   * The session rolls the viewport back to just before the statement; the
   * profile slot starts on a "Current: …" chip keeping the statement's own
   * profile, the regions and the scope on what it names. `row` is the
   * statement's own row: it says whether the tab was drawn on a wall, where
   * the side is the wall's and the dialog does not offer one. Apply rewrites
   * the statement in place.
   */
  enterEdit(
    target: FeatureEditTarget,
    parsed: Extract<ParsedFeatureStatement, { feature: 'tab' }>,
    info: Omit<EditSessionInfo, 'target'>,
    row?: SceneObjectRender,
  ): void {
    if (this.armed) {
      this.exit();
    }
    this.hooks.onEnter?.();
    this.armed = true;
    this.editTarget = target;
    this.sourceProfile = null;
    // The statement's enclosing part restricts the scope picker — derived
    // from the pre-rollback scene, where the edited row still renders.
    this.editPartLoc = enclosingPartLocOf(target, this.sceneObjects);
    this.scope.seedKeeps(parsed, target.filePath);
    this.regions.reset();
    this.regions.seed(parsed.regions);
    this.syncLauncher();
    this.sketchUI.suspend();
    this.viewer.pickSketchWires = true;
    this.session.begin({ ...info, target });
    void this.loadEditSources();
    void this.refreshScopeVariables();
    this.panel.showEdit({
      op: parsed.op,
      side: parsed.side,
      profileLabel: parsed.profileText,
      onWall: row?.object?.onWall === true,
    });
    this.panel.setScopeChips(this.scope.chips());
    this.syncThickness();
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
    // Composing the tab — and looking over its ghost — means the whole
    // scene, not the view down the active sketch plane: leave sketch editing
    // right away (resumed on cancel; an apply's re-render takes over).
    if (this.sceneSketchActive) {
      this.sketchUI.suspend();
    }
    // Clicking a sketch's wires in the 3D view selects it as the profile.
    this.viewer.pickSketchWires = true;
    this.syncLauncher();
    void this.refreshScopeVariables();
    this.panel.show(this.options);
    void this.relabeler.refresh(this.options);
    this.refreshPart();
    this.runner.schedulePreview();
  }

  /**
   * `resume: 'lazy'` re-enables sketch editing without forcing the mode
   * transition — for apply-success and scene-driven exits, where a render
   * follows. User cancels default to `'immediate'`; ending an edit session
   * always resumes lazily (a render follows every session end).
   */
  exit(opts: FeatureDialogExit = {}): void {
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
    this.sourceProfile = null;
    this.scope.clear();
    this.regions.reset();
    this.editPartLoc = null;
    this.solidPick.set([]);
    this.viewer.pickSketchWires = false;
    this.viewer.clearHighlight();
    this.syncLauncher();
    this.runner.cancelPreview();
    // The overlay is a compiledMesh sibling, so no render tears it down —
    // every way out of the dialog (apply, cancel, scene-driven) lands here.
    this.ghost.clear();
    this.panel.hide();
    this.sketchUI.resume((opts.resume ?? 'immediate') === 'immediate');
  }

  /**
   * A timeline row was clicked while the dialog is armed. A sketch row (or a
   * child entity of one) selects that sketch as the profile; a solid row
   * toggles it in the scope list while the operation has one. Returns true
   * to consume the click.
   */
  handleTimelinePick(obj: SceneObjectRender): boolean {
    if (!this.armed) {
      return false;
    }
    const sketch = resolveSketchRow(obj, this.sceneObjects);
    if (sketch?.sourceLocation) {
      this.pickSketch(sketch);
      return true;
    }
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
    const sketch = resolveSketchByShapeId(shapeId, this.sceneObjects);
    if (!sketch?.sourceLocation) {
      return false;
    }
    this.pickSketch(sketch);
    return true;
  }

  /**
   * A viewer click with the scope slot armed: any face or edge selects its
   * owning solid whole and toggles it in the scope list. Empty-space clicks
   * keep everything.
   */
  handleClick(shapeId: string | null, sub: SubSelection): void {
    if (!this.isScopePicking || !shapeId || !sub || (sub.type !== 'face' && sub.type !== 'edge')) {
      return;
    }
    const option = this.scope.optionForShapeId(shapeId);
    if (!option) {
      this.panel.setMessage('That shape cannot scope the tab — pick a solid in the same part.');
      return;
    }
    this.toggleScope(option);
  }

  private pickSketch(sketch: SceneObjectRender): void {
    const loc = sketch.sourceLocation!;
    const index = this.options.findIndex(o => o.filePath === loc.filePath && o.line === loc.line);
    if (index < 0) {
      this.panel.setMessage('That sketch cannot be used here — pick one in the active part.');
      return;
    }
    this.panel.selectProfile(index);
    this.panel.setMessage(null);
    this.refreshPart();
    this.runner.schedulePreview();
  }

  /** Toggle a solid scope chip (viewport or timeline pick). */
  private toggleScope(option: SolidTargetOption): void {
    this.scope.toggle(option);
    this.panel.setMessage(null);
    this.refreshPart();
    this.runner.schedulePreview();
  }

  /**
   * The part the statement is written in: the edited statement's own
   * enclosing part, or — create mode — the part the new statement lands in
   * for the chosen profile (see {@link scopePartLocation}). Its solids are
   * the scope picker's, and a new tab follows its rules. Null is the
   * file's top level.
   */
  private partLoc(): SourceLocation | null {
    if (this.editTarget) {
      return this.editPartLoc;
    }
    const option = this.panel.selectedOption();
    return scopePartLocation(option ? { filePath: option.filePath, line: option.line } : null, this.sceneObjects);
  }

  /** Where the tab is, for whoever knows the rules: the edited statement itself, or the part a new one lands in. */
  private place(): TabPlace {
    return this.editTarget ? { statement: this.editTarget } : { part: this.partLoc() };
  }

  /** What follows from the part at hand: the offered scope solids with their chips, the thickness, the highlight. */
  private refreshPart(): void {
    if (!this.armed) {
      return;
    }
    this.scope.setScene(this.sceneObjects, this.partLoc());
    this.panel.setScopeChips(this.scope.chips());
    this.syncThickness();
    this.refreshHighlight();
  }

  /**
   * The thickness row: the rules' own thickness where the part states them,
   * the dialog's field where a new tab's part states none, and for an
   * existing tab without rules only that there are none.
   */
  private syncThickness(): void {
    const rules = this.hooks.rulesFor?.(this.place()) ?? null;
    if (rules) {
      this.panel.setThickness({ kind: 'rules', text: statedThickness(rules) });
    } else {
      this.panel.setThickness({ kind: this.editTarget ? 'none' : 'field' });
    }
  }

  private async refreshScopeVariables(): Promise<void> {
    const line = this.editTarget?.line ?? null;
    await refreshScopeVariables(line, this.panel,
      () => this.armed && (this.editTarget?.line ?? null) === line);
  }

  /** The statement's current profile, for highlighting the keep slot and previewing from it. */
  private async loadEditSources(): Promise<void> {
    const boundary = this.session.boundary;
    if (!boundary) {
      return;
    }
    const result = await fetchFeatureSources(boundary);
    if (!this.editTarget || this.session.boundary?.index !== boundary.index) {
      return;
    }
    this.sourceProfile = result.ok && result.feature === 'tab' ? result.profile : { kind: 'opaque' };
    this.refreshHighlight();
    // The ghost's keep-profile path reads `sourceProfile`, which resolves
    // after `enterEdit` already scheduled its preview — re-kick so the ghost
    // appears now that the statement's own sketch is known.
    this.runner.schedulePreview();
  }

  /**
   * Highlight the selected profile's wires and the chosen scope solids
   * whole. The active sketch is skipped in create mode (the shared
   * create-dialog behavior): it is the default selection, drawn front and
   * center already. An edit session's keep entry lights up the statement's
   * own profile via the resolved current source.
   */
  private refreshHighlight(): void {
    if (!this.armed) {
      return;
    }
    let option = this.panel.selectedOption();
    if (!option && this.editTarget && this.panel.profileSelection()?.kind === 'keep'
      && this.sourceProfile?.kind === 'sketch') {
      const slot = this.sourceProfile;
      option = this.options.find(o => o.filePath === slot.filePath && o.line === slot.line) ?? null;
    }
    const wireIds = option && (option.kind === 'other' || this.editTarget)
      ? sketchWireShapeIds(option, this.sceneObjects)
      : [];
    this.solidPick.set(this.scope.shapeIds());
    this.solidPick.refreshHighlight({ wireIds });
  }

  private syncLauncher(): void {
    this.launcher.setActive(this.armed);
    // With no sketch in the scene there is nothing to make a tab of; an
    // open dialog keeps its launcher live to close it.
    this.launcher.setDisabled(this.options.length === 0 && !this.armed);
    // Every armed flip lands here — the Sketch button disables while a
    // create dialog is up.
    this.hooks.onActiveChange?.();
  }

  /**
   * The live geometry for the current form state: the wall the values
   * describe. Create and edit both hand the server an explicit profile ref.
   * A refusal the server marks as worth saying — an open profile, a sketch
   * on a body no sheet metal tool made — shows in the dialog.
   */
  private async fetchGhost(signal: AbortSignal): Promise<GhostSolid[] | null> {
    const values = this.panel.values();
    if ('error' in values) {
      return null;
    }
    const profile = this.ghostProfile();
    if (!profile) {
      return null;
    }
    const result = await fetchFeatureGhostResult({
      feature: 'tab',
      op: values.op,
      side: values.side,
      profile,
      regions: this.regions.ghostPicks(),
      thickness: values.thickness ?? null,
      // The scene holds the applied tab mid-edit: the wall its sketch was
      // drawn on is read from what that tab found when it built.
      exclude: this.editTarget
        ? { filePath: this.editTarget.filePath, line: this.editTarget.line }
        : undefined,
    }, featureGhostScope(this.editTarget), signal);
    if (signal.aborted || !this.armed) {
      return result.solids;
    }
    if (result.notice) {
      this.panel.setMessage(result.notice);
    }
    // A new tab learns here that its sketch lies on a wall; an edited one
    // was told by its row, and keeps the side its statement wrote.
    if (result.solids && !this.editTarget && this.panel.setOnWall(result.derived?.onWall === true)) {
      // The statement shown was previewed with the side just dropped.
      this.runner.schedulePreview();
    }
    return result.solids;
  }

  /** The sketch the ghost fills, or null while there is nothing to build. */
  private ghostProfile(): { filePath: string; line: number } | null {
    if (this.editTarget) {
      const selection = this.panel.profileSelection();
      if (selection?.kind === 'sketch') {
        return { filePath: selection.option.filePath, line: selection.option.line };
      }
      // The keep chip: the statement's own profile, once `loadEditSources`
      // has resolved it. Null while that is still in flight (the load
      // re-kicks the preview) or when the argument is an expression the
      // sources query couldn't address.
      return this.sourceProfile?.kind === 'sketch'
        ? { filePath: this.sourceProfile.filePath, line: this.sourceProfile.line }
        : null;
    }
    const option = this.panel.selectedOption();
    // An empty sketch blocks Apply but not the statement preview — and it
    // has no region to fill, so it has no ghost either.
    if (!option || !option.hasGeometry) {
      return null;
    }
    return { filePath: option.filePath, line: option.line };
  }

  /** The create request for the current form state, or the blocking message. */
  private buildRequest(): TabApplyOptions | { error: string } {
    const values = this.panel.values();
    if ('error' in values) {
      return values;
    }
    const option = this.panel.selectedOption();
    if (!option) {
      return { error: 'Pick a sketch for the tab.' };
    }
    return {
      ...values,
      profile: sketchProfileRef(option),
      // A separate body has no boolean to scope — the hidden section's picks
      // stay parked in case the user switches back.
      scope: values.op === 'new' ? undefined : this.scope.createRefs(),
      regions: this.regions.picks,
    };
  }

  /**
   * The edit-mode apply payload: the form values plus the session's
   * staleness guard, the re-sourced profile when the slot moved off its
   * "Current: …" entry, and the full scope and region lists — the dialog
   * owns the chains it shows, and a statement rewritten to a separate body
   * keeps no scope.
   */
  private buildEditRequest(): TabEditOptions | { error: string } {
    const values = this.panel.values();
    if ('error' in values) {
      return values;
    }
    const selection = this.panel.profileSelection();
    return {
      op: values.op,
      side: values.side,
      expectedStatement: this.session.expectedStatement,
      profile: selection?.kind === 'sketch'
        ? {
          mode: 'bound',
          filePath: selection.option.filePath,
          line: selection.option.line,
          column: selection.option.column,
        }
        : undefined,
      scope: values.op === 'new' ? [] : this.scope.editRefs(),
      regions: this.regions.picks,
      regionSketch: this.ghostProfile() ?? undefined,
    };
  }
}

/** The thickness a rules row states, in the document's unit; empty when the row carries no number. */
function statedThickness(rules: SceneObjectRender): string {
  const thickness: unknown = rules.object?.thickness;
  if (typeof thickness !== 'number' || !Number.isFinite(thickness)) {
    return '';
  }
  const unit = sceneUnit.current;
  return `${roundToUnitDecimals(thickness, unit)} ${unit}`;
}
