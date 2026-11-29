import {
  applyExtrude, applyExtrudeEdit, featureGhostScope, fetchFeatureGhost, fetchFeatureSources, ExtrudeEditOptions,
  ExtrudeOptionValues, FeatureEditTarget, GhostExtrudeProfileRef, GhostSolid, ParsedFeatureStatement, SourceSlotRef,
} from '../../api';
import { mergeUniqueEntities, sameEntity, toggleEntity } from '../../helpers/entities';
import { SceneObjectRender, SourceLocation, SubSelection } from '../../types';
import { SelectedEntity, Viewer } from '../../viewer';
import { Navbar } from '../../ui/navbar';
import { EditSession, EditSessionInfo } from '../edit-session';
import { SolidPickSelection } from '../solid-pick';
import { ExtrudePanel } from './extrude-panel';
import { FeatureButton } from './feature-button';
import { ApplyRunner } from './apply-runner';
import { FeatureGhostOverlay, GhostKind } from './feature-ghost';
import { ExtrudeTargetSlot, type ExtrudeTargetState } from './extrude-target-slot';
import { SketchUISuspender } from './sketch-suspender';
import { RegionPicker } from './region-picker';
import { OptionRelabeler, refreshScopeVariables } from './option-relabeler';
import { enclosingPartLocOf, ScopeTargetList, scopePartLocation } from './scope-targets';
import {
  collectExtrudeProfiles, labelWithSketchNames, optionsSignature, resolveProfileByShapeId, resolveProfileRow,
  sketchProfileRef, SketchProfileOption, sketchWireShapeIds,
} from './sketch-profiles';
import { SurfaceProfilePicker } from './surface-profile-picker';
import { iconUrl } from '../../ui/icon-url';
import { hasCurve, hasSolid, hasSurface } from '../../helpers/scene-utils';

type ExtrudeApplyRequest = Parameters<typeof applyExtrude>[0];

/**
 * The create-features toolbar group (Extrude, for now). Unlike the modify
 * group it registers as `immune`, staying visible while the exclusive sketch
 * toolbar owns the bar — extruding is how a sketch gets finished: applying
 * writes `extrude(25)` after the active sketch, whose consumption is also
 * what exits sketch mode. Outside sketch mode the button shows whenever the
 * scene has anything to work from — an unconsumed sketch or a solid (matching
 * Loft); the dialog's dropdown offers the unconsumed sketches and
 * a chosen one is bound to a variable (`const s = sketch(…)` → `extrude(25,
 * s)`). A planar face of a solid is a profile too: with the profile slot
 * holding the viewport (the default), a face click takes the sketch's place
 * and the statement sweeps that face as it stands (`extrude(25,
 * e.endFaces())`). In the "Up to face" direction mode a face click sets the
 * extrusion's target instead (`extrude(<face>, s)`) — its "Up to first face"
 * / "Up to last face" siblings write the literal the kernel resolves
 * (`extrude('first-face', s)`) and pick nothing; otherwise the re-render is
 * the preview and editor undo is the rollback, as on the modify rails.
 *
 * On the Surface tab the statement ends in `.surface()`: the profile's
 * curves are swept without being filled. What differs is kept in the
 * branches that read {@link ExtrudePanel.surface}: the profile is the
 * surface's own slot — a sketch, a curve object or edges of a body, picked
 * as in every curve row ({@link SurfaceProfilePicker}) — region picking is
 * off, and the requests carry the flag, the distances and the profile and
 * nothing a surface refuses. A scene that holds a curve and nothing a solid
 * could be made from opens the dialog on Surface.
 */
export class ExtrudeFeatureService {
  private panel: ExtrudePanel;
  private button: FeatureButton;
  private armed = false;
  private available = false;
  private options: SketchProfileOption[] = [];
  private sceneObjects: SceneObjectRender[] = [];
  private hasSolid = false;
  /** The scene holds a curve and nothing a solid could be made from: the dialog opens on Surface. */
  private surfaceOnly = false;
  private sceneSketchActive = false;
  /** The picked up-to-face target ("Up to face" direction, both modes). */
  private toFaceEntity: SelectedEntity | null = null;
  /** The face picked as the profile, in place of a sketch (both modes). */
  private profileFace: SelectedEntity | null = null;
  /** The `.scope(…)` targets, part-restricted whole-solid picks. */
  private scope = new ScopeTargetList();
  /** The edited statement's enclosing part — the scope picker's restriction. */
  private editPartLoc: SourceLocation | null = null;
  /** The shared whole-solid highlight (the scope chips' viewport echo). */
  private solidPick: SolidPickSelection;
  /** A full render arrived mid-session — a re-picked face's or edge's shape id died. */
  private editSceneStale = false;
  /** An edit session has not seen its boundary yet: what the surface's profile slot picked before it was on another scene. */
  private beforeBoundary = false;
  /** Statement being edited in place (timeline double-click), or null. */
  private editTarget: FeatureEditTarget | null = null;
  /** View-state half of edit mode: pre-statement rollback + boundary. */
  private session = new EditSession();
  /** The statement's current profile source, for highlighting the keep slot. */
  private sourceProfile: SourceSlotRef | null = null;
  /** The statement's current to-face target, for highlighting its keep chip. */
  private sourceToFace: SourceSlotRef | null = null;
  private sketchUI: SketchUISuspender;
  /** The translucent body the current values would build, drawn in the view. */
  private ghost: FeatureGhostOverlay;
  /** The `.region(…)` picks — dialog state, written on Apply. */
  private regions: RegionPicker;
  /** The gestures into the profile slot of a surface, and that slot as the requests name it. */
  private surfaceProfile: SurfaceProfilePicker;
  private runner: ApplyRunner<ExtrudeApplyRequest | ExtrudeEditOptions>;
  private relabeler: OptionRelabeler<SketchProfileOption[]>;

  constructor(
    container: HTMLElement,
    private viewer: Viewer,
    private navbar: Navbar,
    private hooks: {
      /**
       * May return the current selection — one selected face seeds the
       * dialog as its profile.
       */
      onEnter?: () => { seed: SelectedEntity[] } | void;
      /** Armed or disarmed — lets the Sketch button owner re-check `isActive`. */
      onActiveChange?: () => void;
      /** An edit session armed while a sketch is edited — release the sketch UI. */
      onSuspendSketchUI?: () => void;
      /** The suspension ended without an apply — restore the sketch UI. */
      onResumeSketchUI?: () => void;
    } = {},
  ) {
    const group = navbar.addGroup('create', { visible: false, immune: true });
    this.button = new FeatureButton(group, {
      icon: iconUrl('extrude'),
      label: 'Extrude',
      tip: 'Extrude a sketch or a face',
      ariaLabel: 'Extrude a sketch or a face',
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

    this.panel = new ExtrudePanel(container);
    this.panel.onApply = () => void this.runner.apply();
    this.panel.onExit = () => this.exit();
    this.panel.onChange = () => {
      this.panel.setMessage(null);
      // The Solid / Surface tab may have moved.
      this.syncKind();
      // The profile chip's ✕ drops a picked face — the entity goes with it.
      this.syncProfileFace();
      this.syncFacePickMode();
      // The profile choice drives the scope's part restriction (producers
      // win — the statement inserts in the profile's scope).
      this.refreshScope();
      this.runner.schedulePreview();
    };
    this.panel.onRemoveFace = () => {
      this.toFaceEntity = null;
      this.panel.setFaceChip(null);
      this.panel.setMessage(null);
      this.refreshHighlight();
      this.runner.schedulePreview();
    };
    this.panel.onRemoveScope = (index) => {
      this.scope.removeAt(index);
      this.panel.setMessage(null);
      this.refreshScope();
      this.runner.schedulePreview();
    };
    this.panel.onArmedPickChange = () => {
      // A face or scope slot took the viewport — region picking hands it
      // over (the panel re-arms the slot as the picker reports it off). The
      // profile slot takes nothing from it: the regions are the profile's.
      if (!this.panel.profilePickArmed) {
        this.regions.stop();
      }
      this.syncFacePickMode();
    };
    this.regions = new RegionPicker(viewer, this.panel.regionControl, {
      profile: () => this.ghostProfile(),
      onChange: () => {
        this.panel.setMessage(null);
        this.runner.schedulePreview();
      },
      // The extrude panel keeps its profile slot armed alongside the solid
      // slots (sketch picks never compete with face picks), so region
      // picking cannot quiet them by arming the profile slot the way the
      // other swept dialogs do — it tells the panel outright.
      onActiveChange: (active) => this.panel.setRegionPickLive(active),
    });
    this.surfaceProfile = new SurfaceProfilePicker(container, viewer, this.panel.surfaceProfile, {
      tool: 'extrude',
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
        ? applyExtrudeEdit(this.editTarget, { ...(request as ExtrudeEditOptions), ...extras })
        : applyExtrude({ ...(request as ExtrudeApplyRequest), ...extras }),
      onApplied: () => this.exit(this.editTarget ? { editEnd: 'apply' } : { resume: 'lazy' }),
      failMessage: () => this.editTarget ? 'Could not apply the edit.' : 'Could not apply the extrude.',
      // An empty sketch blocks Apply but not the preview — the would-be
      // statement still shows with nothing in the profile yet.
      validateApply: () => {
        const option = this.editTarget ? null : this.sketchOnShow();
        return option && !option.hasGeometry ? { error: 'Draw a profile in the sketch first.' } : null;
      },
      // Create-mode distance previews stay quiet — transient failures would
      // flash while sketching. The statement changed shape under the dialog
      // (an undo, a concurrent edit), or a picked face — the target or the
      // profile — has no safe selector or cannot be swept, or a surface's
      // picked curves do not come to one argument: those show before Apply.
      surfacePreviewReasons: () => this.editTarget !== null || this.panel.isToFace() || this.profileFace !== null
        || this.panel.surface,
      // The statement preview's geometric twin: the prism the values describe,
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

  /** The toolbar button, hidden by the Finish Sketch button during sketch mode. */
  get toolbarButton(): FeatureButton {
    return this.button;
  }

  /** An edit session is open (the viewport shows the pre-statement rollback). */
  get isEditing(): boolean {
    return this.editTarget !== null;
  }

  /**
   * Target-face picks are live while the dialog's direction is "Up to face"
   * and its slot holds the viewport — the click sets the extrusion's target
   * face. In edit mode the pick resolves against the rolled-back
   * pre-statement scene (the loft edit behavior). The armed scope slot takes
   * the clicks over instead (whole-solid picks), the armed profile slot
   * takes them as the profile.
   */
  get isFacePicking(): boolean {
    return this.armed && this.panel.isToFace() && !this.panel.scopePickArmed && !this.panel.profilePickArmed;
  }

  /**
   * The profile slot holds the viewport — a face click sets the profile, the
   * face the statement sweeps in place of a sketch. Region picking suspends
   * it: those clicks pick regions of the sketch.
   */
  get isProfileFacePicking(): boolean {
    return this.armed && !this.panel.surface && this.panel.profilePickArmed && !this.regions.isActive;
  }

  /**
   * The profile slot of a surface holds the viewport: an edge click, a
   * double-click and the right-click menu pick its curves — a curve object
   * whole, an edge of a body as itself. A face is no curve.
   */
  get isCurveProfilePicking(): boolean {
    return this.armed && this.panel.surface && this.panel.profilePickArmed;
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
   * exactly the sketches the extrude's argument can reference (its own
   * current profile included, unconsumed there).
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
        // The engine's answer named faces and edges by ids the rebuild retires.
        this.sourceProfile = null;
        this.panel.surfaceProfile.setKeepSource(null);
        this.editSceneStale = true;
      }
      return;
    }
    // At the boundary: rebuild options from the pre-statement scene. A keep
    // chip whose argument named a statement becomes that statement's option.
    this.ghost.clear();
    this.sceneObjects = sceneObjects;
    this.options = collectExtrudeProfiles(sceneObjects);
    this.scope.setScene(sceneObjects, this.scopePartLoc(), { resolveKeeps: true });
    // The surface's profile slot re-resolves against the pre-statement scene;
    // edges picked on any other scene drop with their ids.
    const edgesDropped = this.panel.surfaceProfile.setScene(sceneObjects, {
      dropEntities: this.editSceneStale || this.beforeBoundary,
    });
    this.beforeBoundary = false;
    if (this.editSceneStale) {
      this.editSceneStale = false;
      // A scene rebuild killed the re-picked face's shape id; the keep chip
      // is text-addressed and survives.
      if (this.toFaceEntity || this.profileFace) {
        this.toFaceEntity = null;
        this.panel.setFaceChip(null);
        this.dropProfileFace();
        this.panel.setMessage('The code changed — the re-picked face was reset.');
      } else if (edgesDropped) {
        this.panel.setMessage('The code changed — the re-picked edges were reset.');
      }
    }
    this.viewer.pickSketchWires = true;
    this.viewer.pickProfileWires = true;
    this.panel.setOptions(this.options);
    this.syncKeptProfile();
    this.syncFacePickMode();
    if (!this.sourceProfile) {
      void this.loadEditSources();
    }
    void this.relabeler.refresh(this.options);
    this.panel.setScopeChips(this.scope.chips());
    this.refreshHighlight();
    this.runner.schedulePreview();
    this.regions.refresh();
  }

  /**
   * Scene re-rendered: recompute the offered profiles and button visibility.
   * The dialog stays open across re-renders.
   */
  update(sceneObjects: SceneObjectRender[]): void {
    this.sceneObjects = sceneObjects;
    this.options = collectExtrudeProfiles(sceneObjects);
    this.sceneSketchActive = this.options[0]?.kind === 'active';
    this.hasSolid = hasSolid(sceneObjects);
    // A curve of its own, or the edges of a surface, can be extruded as a
    // surface. Where the scene holds a curve and neither a sketch to fill
    // nor a body with a face to sweep, a surface is all there is to make.
    const curve = hasCurve(sceneObjects);
    const surface = hasSurface(sceneObjects);
    this.surfaceOnly = curve && !this.hasSolid && !surface && this.options.length === 0;
    // Offered whenever the scene has anything to work from — like Loft. With
    // no unconsumed sketch the dialog opens on a placeholder dropdown, which
    // is also what a blank document gets (see {@link Viewer.sceneIsEmpty}):
    // there the whole toolbar shows rather than three buttons.
    this.available = this.hasSolid || this.options.length > 0 || curve || surface || this.viewer.sceneIsEmpty;
    // The group is shared with the Sketch button — vote via our own slot and
    // hide our own button; the group shows while either contributor needs it.
    this.navbar.setGroupVisible('create', this.available, 'extrude');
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
    // Shape ids changed with the render — a picked target face is stale and
    // drops back to the pick prompt (the loft behavior), and a picked profile
    // face to the sketch it replaced. Chosen scope solids re-match by source
    // line instead.
    if (this.toFaceEntity) {
      this.toFaceEntity = null;
      this.panel.setFaceChip(null);
    }
    this.dropProfileFace();
    this.scope.setScene(sceneObjects, this.scopePartLoc());
    // The surface's profile slot likewise: picked edges drop, a sketch or a
    // curve held whole re-finds its statement.
    this.panel.surfaceProfile.setScene(sceneObjects, { dropEntities: true });
    this.viewer.pickSketchWires = true;
    this.viewer.pickProfileWires = true;
    this.panel.setOptions(this.options);
    this.syncFacePickMode();
    void this.relabeler.refresh(this.options);
    this.panel.setScopeChips(this.scope.chips());
    this.refreshHighlight();
    this.runner.schedulePreview();
    this.regions.refresh();
  }

  /**
   * Open the dialog over an existing extrude/cut statement (timeline
   * double-click). The session rolls the viewport back to just before the
   * statement; the profile dropdown starts on a "Current: …" entry that
   * keeps the statement's own profile and offers the pre-statement sketches
   * as replacements — pickable via the dropdown, timeline rows, or wire
   * clicks in 3D. Apply rewrites the statement in place.
   */
  enterEdit(
    target: FeatureEditTarget,
    parsed: Extract<ParsedFeatureStatement, { feature: 'extrude' }>,
    info: Omit<EditSessionInfo, 'target'>,
  ): void {
    if (this.armed) {
      this.exit();
    }
    this.hooks.onEnter?.();
    this.armed = true;
    this.editTarget = target;
    this.sourceProfile = null;
    this.sourceToFace = null;
    this.toFaceEntity = null;
    this.profileFace = null;
    this.editSceneStale = false;
    this.beforeBoundary = true;
    // The statement's enclosing part restricts the scope picker — derived
    // from the pre-rollback scene, where the edited row still renders.
    this.editPartLoc = enclosingPartLocOf(target, this.sceneObjects);
    this.scope.seedKeeps(parsed, target.filePath);
    this.regions.reset();
    this.regions.seed(parsed.regions);
    this.syncButton();
    this.sketchUI.suspend();
    this.viewer.pickSketchWires = true;
    this.viewer.pickProfileWires = true;
    this.session.begin({ ...info, target });
    void this.loadEditSources();
    void this.refreshScopeVariables();
    this.panel.showEdit({
      op: parsed.op,
      distance: parsed.distance,
      distance2: parsed.distance2,
      symmetric: parsed.symmetric,
      draft: parsed.draft,
      endOffset: parsed.endOffset,
      drill: parsed.drill,
      thin: parsed.thin,
      surface: parsed.surface,
      profileLabel: parsed.profileText,
      toFaceLabel: parsed.toFaceText,
      toFaceKind: parsed.toFaceKind,
    });
    this.panel.setScopeChips(this.scope.chips());
    this.syncFacePickMode();
    this.runner.schedulePreview();
  }

  private async refreshScopeVariables(): Promise<void> {
    const line = this.editTarget?.line ?? null;
    await refreshScopeVariables(line, this.panel,
      () => this.armed && (this.editTarget?.line ?? null) === line);
  }

  /** The statement's current profile and target, for highlighting keep slots. */
  private async loadEditSources(): Promise<void> {
    const boundary = this.session.boundary;
    if (!boundary) {
      return;
    }
    const result = await fetchFeatureSources(boundary);
    if (!this.editTarget || this.session.boundary?.index !== boundary.index) {
      return;
    }
    if (result.ok && (result.feature === 'extrude' || result.feature === 'cut')) {
      this.sourceProfile = result.profile;
      this.sourceToFace = result.toFace ?? null;
    } else {
      this.sourceProfile = { kind: 'opaque' };
      this.sourceToFace = null;
    }
    // The surface's kept chip lights what the engine resolved, and its
    // first pick starts from it.
    this.panel.surfaceProfile.setKeepSource(this.sourceProfile);
    this.syncKeptProfile();
    this.refreshHighlight();
    // The ghost's keep-profile path reads `sourceProfile`, which resolves
    // after `enterEdit` already scheduled its preview — re-kick so the ghost
    // appears now that the statement's own sketch is known.
    this.runner.schedulePreview();
  }

  enter(): void {
    if (this.armed) {
      return;
    }
    this.session.end('continue');
    const seeded = this.hooks.onEnter?.();
    this.armed = true;
    this.toFaceEntity = null;
    this.profileFace = null;
    this.scope.clear();
    this.regions.reset();
    this.editPartLoc = null;
    // Composing the extrude — and looking over its ghost preview — means the
    // whole scene, not the view down the active sketch plane: leave sketch
    // editing right away (resumed on cancel; an apply's re-render takes over).
    if (this.sceneSketchActive) {
      this.sketchUI.suspend();
    }
    // Clicking a sketch's wires in the 3D view selects it as the profile.
    this.viewer.pickSketchWires = true;
    this.viewer.pickProfileWires = true;
    this.syncButton();
    void this.refreshScopeVariables();
    this.panel.show(this.options, { surface: this.surfaceOnly });
    this.panel.surfaceProfile.setScene(this.sceneObjects, { dropEntities: true });
    // A face already selected when the tool arms is the face to extrude: it
    // opens in the profile slot, ahead of the default sketch — the explicit
    // selection wins, and the chip's ✕ hands the slot back to that sketch.
    const seedFace = seeded ? singleFace(seeded.seed) : null;
    if (seedFace) {
      this.profileFace = seedFace;
      this.panel.setProfileFace('Picked face');
    }
    // The direction select persists across sessions — re-arm face picking
    // when the dialog reopens on "Up to face".
    this.syncFacePickMode();
    void this.relabeler.refresh(this.options);
    this.refreshScope();
    this.runner.schedulePreview();
  }

  /**
   * `resume: 'lazy'` re-enables sketch editing without forcing the mode
   * transition — for apply-success and scene-driven exits, where a render
   * follows. User cancels default to `'immediate'` (a create-mode
   * suspension has no follow-up render to resume it); ending an edit
   * session always resumes lazily (a render follows every session end —
   * the cancel-restore rollback, an apply's rebuild).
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
    this.sourceProfile = null;
    this.sourceToFace = null;
    this.toFaceEntity = null;
    this.profileFace = null;
    this.scope.clear();
    this.regions.reset();
    this.editPartLoc = null;
    this.solidPick.set([]);
    this.editSceneStale = false;
    this.beforeBoundary = false;
    this.surfaceProfile.close();
    // The surface's profile slot lets go of what it holds, a consumed curve it kept drawn among it.
    this.panel.surfaceProfile.reset('solid');
    this.viewer.pickFilter = 'all';
    this.viewer.pickSketchWires = false;
    this.viewer.pickProfileWires = false;
    this.viewer.clearHighlight();
    this.syncButton();
    this.runner.cancelPreview();
    // The overlay is a compiledMesh sibling, so no render tears it down —
    // every way out of the dialog (apply, cancel, scene-driven) lands here.
    this.ghost.clear();
    this.panel.hide();
    this.sketchUI.resume((opts.resume ?? 'immediate') === 'immediate');
  }

  /**
   * Highlight the selected profile's wires — and the picked up-to-face
   * target — in the 3D view. The active sketch is skipped in create mode
   * (the shared create-dialog behavior): it is the default selection, drawn
   * front and center in the suspended view already. An edit session's keep
   * entry lights up the statement's own profile via the resolved current
   * source.
   */
  private refreshHighlight(preview: SelectedEntity[] = []): void {
    if (!this.armed) {
      return;
    }
    if (this.panel.surface) {
      // A surface: what its profile slot holds — a sketch or a curve by its
      // wires, edges as themselves, a kept argument as what the engine
      // resolved it to — with `preview`, the edges a hovered menu group
      // would add. It has no target face and no scope.
      const lit = this.panel.surfaceProfile.highlight();
      this.solidPick.set([]);
      this.solidPick.refreshHighlight({ entities: mergeUniqueEntities(lit.entities, preview), wireIds: lit.wireIds });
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
    // The profile face: the pick, or an edit session's keep chip through the
    // resolved current source (a face-sourced statement's own faces).
    const faces: SelectedEntity[] = [];
    if (this.profileFace) {
      faces.push(this.profileFace);
    } else if (this.editTarget && this.panel.profileSelection()?.kind === 'keep'
      && this.sourceProfile?.kind === 'entities') {
      faces.push(...this.sourceProfile.entities.map(e => ({ shapeId: e.shapeId, sub: e.sub })));
    }
    // The target face: the re-pick, or an edit session's keep chip through
    // the resolved current source (the statement's own face at the boundary).
    if (this.isFacePicking) {
      if (this.toFaceEntity) {
        faces.push(this.toFaceEntity);
      } else if (this.editTarget && this.panel.faceSelection()?.kind === 'keep'
        && this.sourceToFace?.kind === 'entities') {
        faces.push(...this.sourceToFace.entities.map(e => ({ shapeId: e.shapeId, sub: e.sub })));
      }
    }
    // The chosen scope solids ride the same pass, highlighted whole.
    this.solidPick.set(this.scope.shapeIds());
    this.solidPick.refreshHighlight({ entities: faces, wireIds });
  }

  /**
   * The part the scope picker is restricted to: the edited statement's own
   * enclosing part, or — create mode — the part the new statement lands in
   * for the chosen profile (see {@link scopePartLocation}): the profile's own
   * part, else the timeline's active part. Null offers top-level solids only.
   */
  private scopePartLoc(): SourceLocation | null {
    if (this.editTarget) {
      return this.editPartLoc;
    }
    const option = this.panel.selectedOption();
    // A face profile pins the statement like a sketch does: to the part of
    // the statement its solid belongs to.
    const primary = option
      ? { filePath: option.filePath, line: option.line }
      : this.profileFace ? this.statementOfShape(this.profileFace.shapeId) : null;
    return scopePartLocation(primary, this.sceneObjects);
  }

  /** The statement a rendered shape belongs to, by its row's source location. */
  private statementOfShape(shapeId: string): SourceLocation | null {
    return this.sceneObjects.find(o => o.sceneShapes?.some(s => s.shapeId === shapeId))?.sourceLocation ?? null;
  }

  /**
   * Drop the picked profile face (its shape died, or a sketch took the
   * slot): the chip goes back to the sketch it replaced.
   */
  private dropProfileFace(): void {
    if (!this.profileFace) {
      return;
    }
    this.profileFace = null;
    this.panel.setProfileFace(null);
  }

  /** The slot no longer shows a face (its ✕, a sketch pick) — forget the entity. */
  private syncProfileFace(): void {
    if (this.profileFace && this.panel.profileSelection()?.kind !== 'face') {
      this.profileFace = null;
    }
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

  private syncButton(): void {
    this.button.setActive(this.armed);
    this.button.setVisible(this.available);
    // Every armed flip lands here — the Sketch button disables while a
    // create dialog is up.
    this.hooks.onActiveChange?.();
  }

  /**
   * A timeline row was clicked while the dialog is armed. A sketch row (or a
   * child entity of one — the rect/circle rows nested under it) selects that
   * sketch as the profile. Returns true to consume the click — including on
   * an already-consumed sketch, where the timeline's default rollback would
   * otherwise close the dialog mid-flow.
   */
  handleTimelinePick(obj: SceneObjectRender): boolean {
    if (!this.armed) {
      return false;
    }
    if (this.panel.surface) {
      // A sketch's or a curve's row is the surface's profile; any other row keeps the timeline's own click.
      return this.surfaceProfile.handleTimelinePick(obj);
    }
    const sketch = resolveProfileRow(obj, this.sceneObjects);
    if (sketch?.sourceLocation) {
      this.pickSketch(sketch);
      return true;
    }
    // A solid row toggles it in the scope list — unambiguous, so no arming
    // is needed. Rows outside the scope's part fall through untouched.
    const option = this.scope.optionForRow(obj);
    if (option && this.scopeOffered()) {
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
    const sketch = resolveProfileByShapeId(shapeId, this.sceneObjects);
    if (!sketch?.sourceLocation) {
      return false;
    }
    this.pickSketch(sketch);
    return true;
  }

  private pickSketch(sketch: SceneObjectRender): void {
    const loc = sketch.sourceLocation!;
    const index = this.options.findIndex(o => o.filePath === loc.filePath && o.line === loc.line);
    if (index < 0) {
      this.panel.setMessage('That sketch cannot be extruded here — pick one in the active part.');
      return;
    }
    this.panel.selectProfile(index);
    // The sketch takes the slot from a picked face.
    this.syncProfileFace();
    this.panel.setMessage(null);
    this.refreshScope();
    this.runner.schedulePreview();
  }

  /**
   * Routes viewer clicks: with the scope slot armed, any face or edge click
   * selects the owning solid whole and toggles it in the scope list; while
   * target-face picking is live instead, a face click sets the up-to-face
   * target; and with the profile slot holding the viewport, a face click
   * sets the profile (clicking a picked face again clears it). Empty-space
   * clicks keep everything. A surface's profile slot takes the click as a
   * curve row does: an edge as a curve object whole or as itself.
   */
  handleClick(shapeId: string | null, sub: SubSelection): void {
    if (this.isCurveProfilePicking) {
      this.surfaceProfile.handleClick(shapeId, sub);
      return;
    }
    if (this.isScopePicking) {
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
    if (!shapeId || !sub || sub.type !== 'face') {
      return;
    }
    if (this.isProfileFacePicking) {
      // "Up to first/last face" picks nothing itself, so a face click there
      // is most often aimed at the target: it never takes the slot from a
      // sketch. The chip's ✕ empties the slot for a face.
      if (this.sketchHoldsProfile() && this.panel.faceTarget() !== null) {
        this.panel.setMessage(SKETCH_KEPT_MESSAGE);
        return;
      }
      this.profileFace = toggleEntity(this.profileFace, { shapeId, sub });
      this.panel.setProfileFace(this.profileFace ? 'Picked face' : null);
      this.panel.setMessage(this.targetIsProfileFace() ? SAME_FACE_MESSAGE : null);
      // The profile choice drives the scope's part restriction.
      this.refreshScope();
      this.runner.schedulePreview();
      return;
    }
    if (!this.isFacePicking) {
      return;
    }
    this.toFaceEntity = toggleEntity(this.toFaceEntity, { shapeId, sub });
    this.panel.setFaceChip(this.toFaceEntity ? 'Picked face' : null);
    // Said at the click, not only on Apply: the preview stays quiet about it.
    this.panel.setMessage(this.targetIsProfileFace() ? SAME_FACE_MESSAGE : null);
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  /** A double-click on an edge of a body grows the surface's profile by its rim loop or its bucket. */
  async handleDoubleClick(shapeId: string | null, sub: SubSelection): Promise<void> {
    if (this.isCurveProfilePicking) {
      await this.surfaceProfile.handleDoubleClick(shapeId, sub);
    }
  }

  /** A right-click on an edge of a body offers its groups to the surface's profile. */
  handleContextMenu(shapeId: string | null, sub: SubSelection, clientX: number, clientY: number): void {
    if (this.isCurveProfilePicking) {
      this.surfaceProfile.handleContextMenu(shapeId, sub, clientX, clientY);
    }
  }

  /** The scope section applies at all — hidden outright on the New op. */
  private scopeOffered(): boolean {
    return this.panel.op !== 'new';
  }

  /** Toggle a solid scope chip (viewport or timeline pick). */
  private toggleScope(option: NonNullable<ReturnType<ScopeTargetList['optionForRow']>>): void {
    this.scope.toggle(option);
    this.panel.setMessage(null);
    this.refreshScope();
    this.runner.schedulePreview();
  }

  /**
   * The viewer's pick mode follows the armed slot: "Up to face" picks faces
   * only; the armed scope slot opens everything — any face or edge click
   * resolves to its owning solid — and so does the profile slot, which takes
   * a sketch's wires as readily as a face. The profile slot of a surface
   * picks edges, as every curve row does. (The sketch suspension is owned by
   * enter/exit — the dialog holds the free 3D view for its whole lifetime.)
   */
  private syncFacePickMode(): void {
    if (!this.armed) {
      return;
    }
    if (this.isCurveProfilePicking) {
      this.viewer.pickFilter = this.panel.surfaceProfile.channels().pickFilter;
      return;
    }
    this.viewer.pickFilter = this.isFacePicking ? 'face' : 'all';
  }

  /**
   * The Solid / Surface tab is read here on every change of the dialog. A
   * surface picks no regions, so region picking ends when Surface takes
   * over (the picks stay with the solid's sketch, parked); a solid has no
   * use for the right-click menu of the surface's profile. And a statement
   * whose own profile the kind on show cannot be made from says so at once.
   */
  private syncKind(): void {
    if (this.panel.surface) {
      this.regions.stop();
    } else {
      this.surfaceProfile.close();
    }
    const refusal = this.keptProfileRefusal();
    if (refusal) {
      this.panel.setMessage(refusal);
    }
  }

  /**
   * Edit mode: what the statement's own profile is, as far as the engine
   * and the pre-statement scene say — the panel parks what a face cannot
   * carry, and each kind refuses the profile it cannot be made from.
   */
  private syncKeptProfile(): void {
    this.panel.setKeptProfile(SurfaceProfilePicker.keptKind(this.sourceProfile, this.options, this.sceneObjects));
  }

  /** Why the kind on show cannot be made from the statement's own profile while the dialog keeps it, or null. */
  private keptProfileRefusal(): string | null {
    return this.editTarget ? SurfaceProfilePicker.keptRefusal(this.panel.surface, this.panel.keptProfileOnShow()) : null;
  }

  /** The dialog's own sketch the kind on show holds as its profile, or null: what Apply checks for something drawn. */
  private sketchOnShow(): SketchProfileOption | null {
    return this.panel.surface ? this.surfaceProfile.sketchOption(this.options) : this.panel.selectedOption();
  }

  /** Green while the extrusion adds material, red while it cuts. */
  private ghostKind(): GhostKind {
    const values = this.panel.values();
    return !('error' in values) && values.op === 'remove' ? 'remove' : 'add';
  }

  /**
   * The live geometry for the current form state. Runs off the values the
   * statement preview just validated, so what is left to resolve is the
   * profile and, on the "Up to face" directions, the target — and that is
   * where the create and edit dialogs converge: both hand the server
   * explicit refs (a `{filePath, line}` profile, a `{shapeId, index}` face),
   * so the endpoint never has to know which mode asked. A surface asks in
   * its own words ({@link fetchSurfaceGhost}).
   */
  private async fetchGhost(signal: AbortSignal): Promise<GhostSolid[] | null> {
    const values = this.panel.values();
    if ('error' in values) {
      return null;
    }
    if (values.surface) {
      return this.fetchSurfaceGhost(values, signal);
    }
    const profile = this.ghostProfileRef();
    if (!profile) {
      return null;
    }
    const faceProfile = 'kind' in profile;
    // A face-bounded direction with no target to end on draws nothing.
    const target = ExtrudeTargetSlot.ghostTarget(this.targetState());
    if (!target) {
      return null;
    }
    return fetchFeatureGhost({
      feature: 'extrude',
      op: values.op,
      distance: values.distance,
      distance2: values.distance2,
      symmetric: values.symmetric,
      draft: values.draft,
      endOffset: values.endOffset,
      drill: values.drill,
      // A face is swept as it stands — no thin wall, no regions.
      thin: faceProfile ? null : values.thin,
      profile,
      regions: faceProfile ? undefined : this.regions.ghostPicks(),
      ...target,
    }, featureGhostScope(this.editTarget), signal, notice => this.sayGhostNotice(notice, signal));
  }

  /**
   * The surface the current values would build: the flag, the distances and
   * the profile as its slot holds it. The request names no regions and no
   * target face — a field merely present reads as asked for, and a surface
   * refuses both.
   */
  private async fetchSurfaceGhost(values: ExtrudeOptionValues, signal: AbortSignal): Promise<GhostSolid[] | null> {
    const profile = this.surfaceProfile.ghostProfile(this.options);
    if (!profile) {
      return null;
    }
    return fetchFeatureGhost({
      feature: 'extrude',
      op: values.op,
      distance: values.distance,
      distance2: values.distance2,
      symmetric: values.symmetric,
      draft: values.draft,
      endOffset: values.endOffset,
      drill: values.drill,
      thin: values.thin,
      surface: true,
      profile,
    }, featureGhostScope(this.editTarget), signal, notice => this.sayGhostNotice(notice, signal));
  }

  /**
   * A refusal of the preview the server marks as worth saying — a profile
   * that is open and so encloses nothing to fill, one a surface cannot be
   * swept from — reads in the dialog, with what the dialog itself offers in
   * its place: the Surface tab for an open profile.
   */
  private sayGhostNotice(notice: string, signal: AbortSignal): void {
    if (!signal.aborted && this.armed) {
      this.panel.setMessage(SurfaceProfilePicker.explain(notice));
    }
  }

  /** The direction and face-slot state the ghost's target resolves from. */
  private targetState(): ExtrudeTargetState {
    return {
      literal: this.panel.faceTarget(),
      picking: this.panel.isToFace(),
      picked: this.toFaceEntity,
      selection: this.panel.faceSelection(),
      kept: this.sourceToFace,
    };
  }

  /**
   * The profile the ghost extrudes: the picked face — or, in the edit dialog
   * with the "Current: …" chip kept, a face-sourced statement's own single
   * face as the sources query resolved it — else the sketch. Null while
   * there is nothing to sweep.
   */
  private ghostProfileRef(): Exclude<GhostExtrudeProfileRef, { kind: 'edges' }> | null {
    if (this.profileFace) {
      return this.profileFace.sub?.type === 'face'
        ? { kind: 'face', shapeId: this.profileFace.shapeId, index: this.profileFace.sub.index }
        : null;
    }
    if (this.editTarget && this.panel.profileSelection()?.kind === 'keep'
      && this.sourceProfile?.kind === 'entities') {
      const [entity, ...rest] = this.sourceProfile.entities;
      return entity && rest.length === 0 && entity.sub.type === 'face'
        ? { kind: 'face', shapeId: entity.shapeId, index: entity.sub.index }
        : null;
    }
    return this.ghostProfile();
  }

  /** The sketch the ghost extrudes, or null while there is nothing to sweep. */
  private ghostProfile(): { filePath: string; line: number } | null {
    // A face profile has no sketch behind it — and no regions to read.
    if (this.profileFace) {
      return null;
    }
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
    // An empty sketch blocks Apply but not the statement preview — and it has
    // no region to sweep, so it has no ghost either.
    if (!option || !option.hasGeometry) {
      return null;
    }
    return { filePath: option.filePath, line: option.line };
  }

  /**
   * "Up to face" ends on the very face being extruded: a zero-length sweep
   * the kernel refuses. Usually the face was meant as the target only and a
   * click with the profile slot armed made it the profile as well.
   */
  private targetIsProfileFace(): boolean {
    return this.panel.isToFace() && this.profileFace !== null && this.toFaceEntity !== null
      && sameEntity(this.profileFace, this.toFaceEntity);
  }

  /** The profile slot holds a sketch — chosen, or the edited statement's own. */
  private sketchHoldsProfile(): boolean {
    const selection = this.panel.profileSelection();
    return selection?.kind === 'sketch' || (selection?.kind === 'keep' && !this.panel.profileIsFace());
  }

  /** The create request for the current form state, or the blocking message. */
  private buildRequest(): ExtrudeApplyRequest | { error: string } {
    const values = this.panel.values();
    if ('error' in values) {
      return values;
    }
    if (values.surface) {
      // The flag, the distances and the profile: no target face, no scope, no regions.
      return this.surfaceProfile.createRequest(values, this.options);
    }
    const option = this.panel.selectedOption();
    if (!option && !this.profileFace) {
      return { error: 'Pick a sketch or a face to extrude.' };
    }
    if (this.targetIsProfileFace()) {
      return { error: SAME_FACE_MESSAGE };
    }
    return {
      ...values,
      profile: option ? sketchProfileRef(option) : { mode: 'face', entity: this.profileFace! },
      toFace: this.panel.faceTarget()
        ?? (this.panel.isToFace() ? this.toFaceEntity ?? undefined : undefined),
      // A separate body has no boolean to scope — the hidden section's picks
      // stay parked in case the user switches back.
      scope: values.op === 'new' ? undefined : this.scope.createRefs(),
      // A face is swept as it stands — the sketch's region picks stay parked.
      regions: option ? this.regions.picks : undefined,
    };
  }

  /**
   * The edit-mode apply payload: the form values plus the session fields —
   * the staleness guard, the re-sourced profile when the slot moved off its
   * "Current: …" entry (a sketch by call site, a face as a pick with the
   * boundary it resolves against), and the to-face target while one of those directions
   * is selected — `keep` for the statement's own target, a face pick (with
   * the boundary it resolves against) for a re-pick, the literal for
   * first/last-face. No toFace field means the distance form. A surface's
   * payload is its values, the session fields and its profile alone.
   */
  private buildEditRequest(): ExtrudeEditOptions | { error: string } {
    const values = this.panel.values();
    if ('error' in values) {
      return values;
    }
    // The statement's own profile is one the kind on show cannot be made from.
    const refusal = this.keptProfileRefusal();
    if (refusal) {
      return { error: refusal };
    }
    if (values.surface) {
      // The flag, the distances and the profile: the server drops what the
      // statement held that a surface cannot carry.
      return this.surfaceProfile.editRequest(values, this.session);
    }
    if (this.targetIsProfileFace()) {
      return { error: SAME_FACE_MESSAGE };
    }
    const selection = this.panel.profileSelection();
    const profile: ExtrudeEditOptions['profile'] = selection?.kind === 'sketch'
      ? {
        mode: 'bound' as const,
        feature: selection.option.feature === 'offset' ? 'offset' as const : undefined,
        filePath: selection.option.filePath,
        line: selection.option.line,
        column: selection.option.column,
      }
      : this.profileFace ? { mode: 'face', entity: this.profileFace } : undefined;
    // A face profile — re-picked, or the statement's own — has no regions.
    const faceProfile = this.panel.profileIsFace();
    let toFace: ExtrudeEditOptions['toFace'];
    const faceTarget = this.panel.faceTarget();
    if (faceTarget) {
      toFace = { kind: faceTarget };
    } else if (this.panel.isToFace()) {
      toFace = this.toFaceEntity
        ? { kind: 'face', entity: this.toFaceEntity }
        : { kind: 'keep' };
    }
    return {
      ...values,
      expectedStatement: this.session.expectedStatement,
      before: toFace?.kind === 'face' || profile?.mode === 'face' ? this.session.boundary ?? undefined : undefined,
      profile,
      toFace,
      // The dialog owns the chain it shows: the full list on Add/Remove, and
      // an explicit drop on New — `.new()` resets the fusion scope, so a
      // statement rewritten to a separate body must not keep one.
      scope: values.op === 'new' ? [] : this.scope.editRefs(),
      // Likewise the region list: the picks shown are the picks written.
      regions: faceProfile ? [] : this.regions.picks,
      regionSketch: faceProfile ? undefined : this.ghostProfile() ?? undefined,
    };
  }
}

const SKETCH_KEPT_MESSAGE = 'This direction finds its face itself — the sketch stays the profile. Remove the sketch to extrude a face instead.';

const SAME_FACE_MESSAGE = 'The face to extrude is also the face to extrude up to — remove it from the profile to extrude the sketch, or pick another target.';

/** The selection when it is exactly one face — the only one that names a profile. */
function singleFace(selection: SelectedEntity[]): SelectedEntity | null {
  const [entity, ...rest] = selection;
  return entity && rest.length === 0 && entity.sub?.type === 'face' ? entity : null;
}
