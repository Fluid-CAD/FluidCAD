import {
  applyLoft, applyLoftEdit, featureGhostScope, fetchFeatureGhostResult, fetchFeatureSources, FeatureEditTarget,
  GhostSectionRef, GhostSolid, LoftApplyOptions, LoftEditGuideRef, LoftGhostRequest,
  ParsedFeatureStatement, SketchSourceRef, SourceSlotRef,
} from '../../api';
import { entityEdgeLine, type ScenePoint } from '../../helpers/edge-chains';
import { mergeUniqueEntities } from '../../helpers/entities';
import { worldFromMm } from '../../units/scene-scale';
import { SceneObjectRender, SourceLocation, SubSelection } from '../../types';
import { SelectedEntity, Viewer } from '../../viewer';
import { Navbar } from '../../ui/navbar';
import { EditSession, EditSessionInfo } from '../edit-session';
import { SolidPickSelection } from '../solid-pick';
import { LoftPanel } from './loft-panel';
import { LoftConnections, type ConnectionPoint } from './loft-connections';
import { LoftConnectionsOverlay } from './loft-connections-overlay';
import { FeatureButton } from './feature-button';
import { FeatureGhostOverlay, GhostKind } from './feature-ghost';
import { ApplyRunner } from './apply-runner';
import { SketchUISuspender } from './sketch-suspender';
import { OptionRelabeler, refreshScopeVariables } from './option-relabeler';
import { enclosingPartLocOf, ScopeTargetList, scopePartLocation } from './scope-targets';
import {
  collectWireSources, labelWithSketchNames, optionsSignature, resolveCurveObjectByShapeId, resolveWireByShapeId,
  resolveWireRow, sourceChip, SketchProfileOption, sketchWireShapeIds,
} from './sketch-profiles';
import { CurvePickGestures } from './curve-pick-gestures';
import { ProfileRows } from './profile-rows';
import { profileToolOffered, type ProfileDialogSeed } from './profile-kind';
import { SurfaceProfilePicker } from './surface-profile-picker';
import { PICKED_EDGES_RESET } from './surface-profile-slot';
import { iconUrl } from '../../ui/icon-url';

type LoftEditRequest = Parameters<typeof applyLoftEdit>[1];

/** One guide in the dialog: a sketch, or a kept statement argument. */
type LoftGuideItem =
  | { kind: 'sketch'; option: SketchProfileOption }
  | { kind: 'verbatim'; sourceIndex: number; label: string };

/** What Apply is told while the list holds fewer than two profiles. */
const TOO_FEW = { solid: 'A loft needs at least two profiles — pick faces or add sketches.', surface: 'A loft needs at least two profiles — pick sketches, curves or edges of a body.' } as const;

/** What the profile list asks for while it holds none, and one. */
const PROFILE_HINTS = {
  solid: ['Pick sketches or faces', '1 sketch — add at least one more'],
  surface: ['Pick sketches, curves or edges of a body', '1 profile — add at least one more'],
} as const;

/**
 * The Loft dialog on the create rails: an ordered multi-profile slot. Each
 * profile is a numbered, removable chip whose order is the loft's argument
 * order ({@link ProfileRows}). Profiles come from three sources: face picks
 * in the 3D view (live the whole time the dialog is armed — each click
 * appends a chip, clicking a picked face removes it), sketch-wire picks,
 * and timeline sketch clicks. Up to two guide sketches or curves ride in
 * their own slot — sketch picks land in whichever slot was clicked last —
 * and the start/end takeoff conditions in theirs. Arming from inside a
 * sketch suspends sketch editing immediately (the sweep behavior) so the
 * camera is free and clicks pick faces. Apply writes `loft(<profiles…>)`
 * with `.guides()`/`.startCondition()`/`.endCondition()`/`.thin()`/
 * `.remove()`/`.new()` chains.
 *
 * On the Surface tab the statement ends in `.surface()`: the profiles'
 * curves are skinned without being filled. The list is the same, and takes
 * what a surface is lofted through — sketches open or closed, curve
 * objects, single edges of a sketch (the Pick sketch edges link) and edges
 * of bodies, the edges of one profile picked one after another as they run
 * on, a double-click's loop or a right-click group a profile at once —
 * through the gestures every curve row has ({@link CurvePickGestures}).
 * The requests carry the flag, and no operation but new, no thin walls and
 * no scope. Whether each profile is open is read off the edge lines the
 * scene draws: while one is, the guides and the connections are parked and
 * the tangent takeoff blocked, each with the reason, and the preview's
 * refusals, marked by the engine, say what the dialog could not tell. A
 * profile the kind on show cannot take — a face for a surface, a curve for
 * a solid — keeps its place and blocks Apply with the way out. Two or more
 * curves or chains of edges selected before the tool was opened open it on
 * Surface with them as its profiles, two or more faces on Solid.
 */
export class LoftFeatureService {
  private panel: LoftPanel;
  private button: FeatureButton;
  private armed = false;
  private available = false;
  /** The wire sources the guides can name: sketches and curves. */
  private profiles: SketchProfileOption[] = [];
  private sceneObjects: SceneObjectRender[] = [];
  private sceneSketchActive = false;
  private sketchUI: SketchUISuspender;
  /** Statement being edited in place (timeline double-click), or null. */
  private editTarget: FeatureEditTarget | null = null;
  /** View-state half of edit mode: pre-statement rollback + boundary. */
  private session = new EditSession();
  /** Argument count of the parsed statement's guides — the clean-list baseline. */
  private editParsedGuides = 0;
  /** Whether the parsed statement has connections, which an open profile's parking drops. */
  private editHasConnections = false;
  /** Current sources per original argument position, for highlighting. */
  private sourceSlots: { profiles: SourceSlotRef[]; guides: SourceSlotRef[] } | null = null;
  /** A full render arrived mid-session — face chips died, sources re-fetch. */
  private editSceneStale = false;

  /** The ordered profiles, one argument each. */
  private rows: ProfileRows;
  private guides: LoftGuideItem[] = [];
  private connections = new LoftConnections();
  private profileVertices: {
    revision: number;
    sceneObjects: SceneObjectRender[];
    vertices: SelectedEntity[][];
  } | null = null;
  private matching: LoftConnectionsOverlay;
  private sourceRequest = 0;
  /** The `.scope(…)` targets, part-restricted whole-solid picks. */
  private scope = new ScopeTargetList();
  /** The edited statement's enclosing part — the scope picker's restriction. */
  private editPartLoc: SourceLocation | null = null;
  /** The shared whole-solid highlight (the scope chips' viewport echo). */
  private solidPick: SolidPickSelection;
  private runner: ApplyRunner<LoftApplyOptions | LoftEditRequest>;
  private relabeler: OptionRelabeler<SketchProfileOption[]>;
  /** The translucent body the current chips and values would skin. */
  private ghost: FeatureGhostOverlay;
  /** The gestures into the profile list of a surface: clicks, sketch wires, timeline rows, double-clicks and the right-click menu. */
  private gestures: CurvePickGestures;

  constructor(
    container: HTMLElement,
    private viewer: Viewer,
    private navbar: Navbar,
    private hooks: {
      /** May return the current selection — two or more curves, chains of edges or faces seed the profiles. */
      onEnter?: () => ProfileDialogSeed | void;
      /** Armed or disarmed — lets the Sketch button owner re-check `isActive`. */
      onActiveChange?: () => void;
      onSuspendSketchUI?: () => void;
      onResumeSketchUI?: () => void;
    } = {},
  ) {
    const group = navbar.getGroup('create') ?? navbar.addGroup('create', { visible: false, immune: true });
    this.button = new FeatureButton(group, {
      icon: iconUrl('loft'),
      label: 'Loft',
      tip: 'Loft between two or more profiles',
      ariaLabel: 'Loft between two or more profiles',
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
    this.matching = new LoftConnectionsOverlay(viewer);
    this.solidPick = new SolidPickSelection(viewer, { multiple: true });
    this.rows = new ProfileRows('Profiles', {
      onRemap: (order) => this.connections.remap(order),
      onRelabel: () => {
        if (this.armed) {
          this.refreshProfilesUI();
        }
      },
    });

    this.panel = new LoftPanel(container);
    this.panel.onApply = () => void this.applyThroughRunner();
    this.panel.onExit = () => this.exit();
    this.panel.onChange = () => {
      this.panel.setMessage(null);
      // The Solid / Surface tab may have moved.
      this.syncKind();
      // The op tab gates the scope section (hidden on New) — re-derive its
      // chips and the highlight alongside the preview.
      this.refreshScope();
      this.schedulePreview();
    };
    this.panel.onRemoveProfile = (index) => {
      this.rows.remove(index);
      this.profilesChanged();
    };
    this.panel.onReorderProfile = (from, to) => {
      this.rows.reorder(from, to);
      this.profilesChanged();
    };
    this.panel.onRemoveGuide = (index) => this.removeGuide(index);
    this.panel.onArmedSectionChange = () => {
      // The right-click menu of a surface's profiles goes with their border.
      if (!this.isCurveProfilePicking) {
        this.gestures.close();
      }
      this.refreshProfilesUI();
    };
    this.panel.onToggleSketchEdges = () => {
      this.rows.setEntityPicking(!this.rows.entityPicking);
      this.refreshProfilesUI();
    };
    this.panel.onRemoveConnection = index => {
      this.connections.remove(index);
      this.connectionsChanged();
    };
    this.panel.onRemoveScope = (index) => {
      this.scope.removeAt(index);
      this.panel.setMessage(null);
      this.refreshScope();
      this.schedulePreview();
    };

    this.gestures = new CurvePickGestures(container, viewer, this.rows, {
      tool: 'loft',
      isLive: () => this.isCurveProfilePicking,
      boundary: () => this.session.boundary ?? undefined,
      onChange: () => this.profilesChanged(),
      onRefusal: (message) => this.panel.setMessage(message),
      onPreview: (members) => this.refreshProfilesUI(members),
    });

    this.runner = new ApplyRunner({
      panel: this.panel,
      session: this.session,
      isArmed: () => this.armed,
      build: () => this.editTarget ? this.buildEditRequest() : this.buildRequest(),
      send: (request, extras) => this.editTarget
        ? applyLoftEdit(this.editTarget, { ...(request as LoftEditRequest), ...extras })
        : applyLoft({ ...(request as LoftApplyOptions), ...extras }),
      onApplied: () => this.exit(this.editTarget ? { editEnd: 'apply' } : { resume: 'lazy' }),
      failMessage: () => this.editTarget ? 'Could not apply the edit.' : 'Could not apply the loft.',
      // A scene-driven preview (update() reruns it without a user action)
      // must clear a refusal that no longer applies.
      onPreviewSuccess: () => this.panel.setMessage(null),
      // The statement preview's geometric twin: the surface the chips describe,
      // drawn translucent in the viewport. Same debounce, same abort scope.
      validateApply: () => {
        const blocked = this.connectionError();
        return blocked ? { error: blocked } : null;
      },
      ghost: {
        fetch: (_request, signal) => this.fetchGhost(signal),
        apply: (solids) => {
          this.matching.setGhost(solids);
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
        for (const guide of this.guides) {
          if (guide.kind === 'sketch') {
            const refreshed = this.findOption(guide.option.filePath, guide.option.line);
            if (refreshed) {
              guide.option = refreshed;
            }
          }
        }
        this.refreshProfilesUI();
      },
    });
  }

  /** Apply keeps the count-aware enable state in sync around the runner. */
  private async applyThroughRunner(): Promise<void> {
    await this.runner.apply();
    this.syncApplyEnabled();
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

  /** Face picks are live the whole time the dialog is armed, in both modes. */
  get isFacePicking(): boolean {
    return this.armed;
  }

  /**
   * The profile list of a surface holds the viewport: an edge click, a
   * sketch's wire, a timeline row, a double-click and the right-click menu
   * pick its curves — a curve object whole, an edge of a body into the
   * edges of a profile.
   */
  get isCurveProfilePicking(): boolean {
    return this.armed && this.panel.surface && this.panel.armedSection === 'profiles';
  }

  /** True while the armed dialog has suspended sketch editing. */
  get sketchUISuspended(): boolean {
    return this.sketchUI.suspended;
  }

  /**
   * Every render lands here. An open edit session owns the view: it keeps
   * the viewport rolled back to just before the edited statement, and at
   * that boundary the option lists rebuild from the pre-statement scene —
   * exactly the sketches and solids the loft's arguments can reference.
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
      this.runner.cancelPreview();
      this.clearGhost();
      if (!isRollback) {
        this.editSceneStale = true;
        this.sourceRequest++;
        this.connections.resolve([]);
      }
      return;
    }
    // At the boundary: rebuild options from the pre-statement scene. Sketch
    // and curve chips re-match by line, kept chips are position-addressed
    // and survive; a scene rebuild killed every picked face's and edge's id.
    this.clearGhost();
    this.gestures.close();
    this.sceneObjects = sceneObjects;
    this.profiles = collectWireSources(sceneObjects);
    this.scope.setScene(sceneObjects, this.scopePartLoc(), { resolveKeeps: true });
    const dropped = this.rows.setScene(sceneObjects, { dropEntities: this.editSceneStale });
    if (this.editSceneStale) {
      this.editSceneStale = false;
      const verticesReset = this.connections.invalidatePicks();
      if (dropped.faces) {
        this.panel.setMessage('The code changed — re-picked faces were reset.');
      } else if (dropped.edges) {
        this.panel.setMessage(PICKED_EDGES_RESET);
      }
      if (verticesReset) {
        this.panel.setMessage('The code changed. Pick the connection vertices again.');
      }
      this.sourceSlots = null;
    }
    this.guides = this.guides.filter(guide => {
      if (guide.kind !== 'sketch') {
        return true;
      }
      const refreshed = this.findOption(guide.option.filePath, guide.option.line);
      if (!refreshed) {
        return false;
      }
      guide.option = refreshed;
      return true;
    });
    if (!this.sourceSlots) {
      void this.loadEditSources();
    }
    void this.relabeler.refresh(this.profiles);
    this.refreshProfilesUI();
    this.schedulePreview();
  }

  update(sceneObjects: SceneObjectRender[]): void {
    this.sceneObjects = sceneObjects;
    this.profiles = collectWireSources(sceneObjects);
    this.sceneSketchActive = this.profiles[0]?.kind === 'active';
    // A loft needs two profile sources: two sketches, or what any profile
    // tool works from beside a sketch — the faces of a solid, the curves and
    // the edges of bodies a surface is lofted through. A blank document
    // shows the button regardless (see {@link Viewer.sceneIsEmpty}).
    const sketches = this.profiles.filter(o => o.feature === 'sketch').length;
    this.available = sketches >= 2 || profileToolOffered(sceneObjects, 0, this.viewer.sceneIsEmpty);
    this.navbar.setGroupVisible('create', this.available, 'loft');
    this.syncButton();
    if (!this.armed) {
      return;
    }
    // The geometry under the ghost just changed — drop it now and let the
    // debounce redraw it. Correctness over the flicker.
    this.clearGhost();
    this.gestures.close();
    if (this.connections.invalidatePicks()) {
      this.panel.setMessage('The code changed. Pick the connection vertices again.');
    }
    if (!this.available) {
      this.exit({ resume: 'lazy' });
      return;
    }
    // A render can put a sketch back in front (live editing) — the armed
    // dialog keeps the free 3D view.
    if (this.sceneSketchActive) {
      this.sketchUI.suspend();
    }
    this.syncPickFilter();
    // Shape ids changed with the render: face and edge chips are stale and
    // drop; sketch and curve chips (and guides) — and the chosen scope
    // solids — are line-addressed and survive while still offered.
    this.scope.setScene(sceneObjects, this.scopePartLoc());
    this.rows.setScene(sceneObjects, { dropEntities: true });
    this.guides = this.guides.filter((guide): guide is LoftGuideItem & { kind: 'sketch' } => {
      if (guide.kind !== 'sketch') {
        return false;
      }
      const refreshed = this.findOption(guide.option.filePath, guide.option.line);
      if (!refreshed) {
        return false;
      }
      guide.option = refreshed;
      return true;
    });
    void this.relabeler.refresh(this.profiles);
    this.refreshProfilesUI();
    this.schedulePreview();
  }

  /**
   * Open the dialog over an existing loft statement (timeline double-click).
   * The session rolls the viewport back to just before the statement; its
   * arguments seed the chip lists as verbatim entries — removable and
   * reorderable like any chip — and face picking / sketch adding is live
   * exactly like create mode. A statement that ends in `.surface()` opens on
   * Surface. Apply rewrites the statement in place; an untouched list keeps
   * its argument texts verbatim.
   */
  enterEdit(
    target: FeatureEditTarget,
    parsed: Extract<ParsedFeatureStatement, { feature: 'loft' }>,
    info: Omit<EditSessionInfo, 'target'>,
  ): void {
    if (this.armed) {
      this.exit();
    }
    this.hooks.onEnter?.();
    this.armed = true;
    this.editTarget = target;
    this.editParsedGuides = parsed.guideTexts.length;
    this.editHasConnections = (parsed.connectionTexts ?? []).length > 0;
    this.rows.seedKeep(parsed.profileTexts);
    this.connections.seed(parsed.connectionTexts ?? []);
    this.guides = parsed.guideTexts.map((label, sourceIndex) => ({ kind: 'verbatim', sourceIndex, label }));
    this.sourceSlots = null;
    this.editSceneStale = false;
    // The statement's enclosing part restricts the scope picker — derived
    // from the pre-rollback scene, where the edited row still renders.
    this.editPartLoc = enclosingPartLocOf(target, this.sceneObjects);
    this.scope.seedKeeps(parsed, target.filePath);
    this.syncButton();
    this.sketchUI.suspend();
    this.viewer.pickSketchWires = true;
    this.session.begin({ ...info, target });
    void this.loadEditSources();
    void this.refreshScopeVariables();
    this.panel.showEdit({
      op: parsed.op,
      surface: parsed.surface,
      thin: parsed.thin,
      startCondition: parsed.startCondition,
      endCondition: parsed.endCondition,
    });
    this.panel.setScopeChips(this.scope.chips());
    this.syncPickFilter();
    this.refreshProfilesUI();
    this.schedulePreview();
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
   * Current sources per original argument position — what the kept chips
   * light up in the rolled-back view, preview as, and are open or closed
   * by (verbatim chips carry the truth as text; nothing here feeds the
   * apply payload).
   */
  private async loadEditSources(): Promise<void> {
    const boundary = this.session.boundary;
    if (!boundary) {
      return;
    }
    const request = ++this.sourceRequest;
    const target = this.editTarget;
    const result = await fetchFeatureSources(boundary);
    if (!this.armed || this.editTarget !== target || request !== this.sourceRequest
      || this.session.boundary?.index !== boundary.index) {
      return;
    }
    if (result.ok && result.feature === 'loft') {
      this.sourceSlots = { profiles: result.profiles, guides: result.guides };
      this.connections.resolve(result.connections ?? []);
    } else {
      this.sourceSlots = { profiles: [], guides: [] };
      this.connections.resolve([]);
    }
    this.rows.setKeepSources(this.sourceSlots.profiles);
    this.refreshProfilesUI();
    // The ghost's kept chips read the sources, which resolve after
    // `enterEdit` already scheduled its preview — re-kick so the ghost appears
    // now that the statement's own profiles and guides are known.
    this.schedulePreview();
  }

  enter(): void {
    if (this.armed) {
      return;
    }
    this.session.end('continue');
    const seeded = this.hooks.onEnter?.();
    this.armed = true;
    // Composing a loft means looking at the whole scene, not down the active
    // sketch plane — leave sketch editing right away (resumed on cancel; an
    // apply's re-render takes over).
    if (this.sceneSketchActive) {
      this.sketchUI.suspend();
    }
    this.syncButton();
    this.viewer.pickSketchWires = true;
    this.rows.reset();
    this.guides = [];
    this.connections.seed([]);
    this.scope.clear();
    this.editPartLoc = null;
    void this.refreshScopeVariables();
    // Two or more curves, chains of edges or faces selected when the tool
    // arms are its profiles, in the order selected; the rows read them
    // against the scene, which they take first.
    this.rows.setScene(this.sceneObjects, { dropEntities: true });
    const kind = this.rows.open(seeded ? seeded.seed : [], { loneProfile: false });
    this.panel.show({ surface: kind === 'surface' });
    this.syncPickFilter();
    void this.relabeler.refresh(this.profiles);
    this.refreshScope();
    this.refreshProfilesUI();
    this.schedulePreview();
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
    this.sourceRequest++;
    this.editTarget = null;
    this.sourceSlots = null;
    this.editSceneStale = false;
    this.scope.clear();
    this.editPartLoc = null;
    this.solidPick.set([]);
    this.gestures.close();
    this.syncButton();
    this.runner.cancelPreview();
    // The overlay is a compiledMesh sibling, so no render tears it down —
    // every way out of the dialog (apply, cancel, scene-driven) lands here.
    this.ghost.clear();
    this.matching.set([], null, false);
    this.matching.setGhost(null);
    this.rows.reset();
    this.guides = [];
    this.connections.seed([]);
    this.viewer.clearHighlight();
    this.viewer.pickFilter = 'all';
    this.viewer.setVertexPickScope(null);
    this.viewer.pickSketchWires = false;
    this.panel.hide();
    this.sketchUI.resume((opts.resume ?? 'immediate') === 'immediate');
  }

  /**
   * Routes viewer clicks while the dialog is armed: for a solid, a face
   * pick appends a profile chip and clicking an already-picked face removes
   * it; for a surface, an edge is a curve of the profiles — or, with the
   * guides armed, a curve object's edge is a guide. Empty-space clicks keep
   * the list.
   */
  handleClick(shapeId: string | null, sub: SubSelection): void {
    if (this.armed && this.panel.armedSection === 'connections') {
      if (shapeId && sub?.type === 'vertex') {
        this.pickConnection(shapeId, sub);
      }
      return;
    }
    // The armed scope slot takes any face or edge click as a whole-solid
    // toggle instead of a profile pick.
    if (this.armed && this.panel.armedSection === 'scope') {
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
    if (this.armed && this.panel.surface) {
      if (this.panel.armedSection === 'guides') {
        this.pickGuideEdge(shapeId, sub);
      } else {
        this.gestures.handleClick(shapeId, sub);
      }
      return;
    }
    if (!this.armed || !shapeId || !sub || sub.type !== 'face') {
      return;
    }
    this.rows.takeFace({ shapeId, sub });
    this.profilesChanged();
  }

  /** Double-click: an edge of a body's loop or bucket joins the profiles of a surface while their list is armed. */
  async handleDoubleClick(shapeId: string | null, sub: SubSelection): Promise<void> {
    if (this.isCurveProfilePicking) {
      await this.gestures.handleDoubleClick(shapeId, sub);
    }
  }

  /** Right-click on an edge of a body: the multi-select menu for the profiles of a surface while their list is armed. */
  handleContextMenu(shapeId: string | null, sub: SubSelection, clientX: number, clientY: number): void {
    if (this.isCurveProfilePicking) {
      this.gestures.handleContextMenu(shapeId, sub, clientX, clientY);
    }
  }

  /**
   * A timeline row was clicked while the dialog is armed: the sketch appends
   * a profile chip — for a surface, a sketch's, an entity's or a curve's
   * row is a profile while the list is armed. Consumed on any sketch row so
   * the default rollback can't close the dialog mid-flow.
   */
  handleTimelinePick(obj: SceneObjectRender): boolean {
    if (!this.armed) {
      return false;
    }
    if (this.panel.armedSection === 'connections') {
      return true;
    }
    if (this.isCurveProfilePicking) {
      return this.gestures.handleTimelinePick(obj);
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

  /** A sketch wire was clicked in the 3D view: same as a timeline pick — a surface's profiles take the sketch whole, or the one edge clicked while they pick sketch edges. */
  handleSketchPick(shapeId: string): boolean {
    if (!this.armed) {
      return false;
    }
    if (this.panel.armedSection === 'connections') {
      return true;
    }
    if (this.isCurveProfilePicking) {
      this.gestures.handleSketchPick(shapeId);
      return true;
    }
    const sketch = resolveWireByShapeId(shapeId, this.sceneObjects);
    if (!sketch?.sourceLocation) {
      return false;
    }
    this.pickSketch(sketch);
    return true;
  }

  /**
   * Sketch picks land in whichever section was focused last. For a solid, a
   * curve object is a bare wire — it can only ever be a guide, so it always
   * lands there.
   */
  private pickSketch(sketch: SceneObjectRender): void {
    const loc = sketch.sourceLocation!;
    const option = this.findOption(loc.filePath, loc.line);
    if (!option) {
      this.panel.setMessage(sketch.type !== 'sketch'
        ? 'That curve cannot be used — only curves still in the scene can be.'
        : 'That sketch was already consumed — only sketches still rendered in the scene can be used.');
      return;
    }
    if (this.panel.armedSection === 'guides' || option.feature === 'curve') {
      this.addGuide(option);
    } else {
      this.addSketchProfile(option);
    }
  }

  /** With the guides of a surface armed, an edge click: a curve object's is a guide; a body's edge is no statement a guide can name. */
  private pickGuideEdge(shapeId: string | null, sub: SubSelection): void {
    if (!shapeId || sub?.type !== 'edge') {
      return;
    }
    const curve = resolveCurveObjectByShapeId(shapeId, this.sceneObjects);
    if (curve?.sourceLocation) {
      this.pickSketch(curve);
      return;
    }
    this.panel.setMessage('A guide is a sketch or a curve — an edge of a body can only be part of a profile.');
  }

  /**
   * True when the sketch is already in the loft, as a profile or a guide.
   * A kept (verbatim) chip counts through its resolved current source, so
   * the add-dropdowns never offer a sketch the statement already references.
   */
  private usesSketch(filePath: string, line: number): boolean {
    return this.rows.names({ filePath, line }) || this.guides.some(guide => {
      if (guide.kind === 'sketch') {
        return guide.option.filePath === filePath && guide.option.line === line;
      }
      const slot = this.sourceSlots?.guides[guide.sourceIndex];
      return slot?.kind === 'sketch' && slot.filePath === filePath && slot.line === line;
    });
  }

  private addSketchProfile(option: SketchProfileOption): void {
    if (!this.armed) {
      return;
    }
    if (option.feature === 'curve') {
      this.panel.setMessage('A curve is a wire — it can guide the loft, but a profile must be a sketch or a face.');
      return;
    }
    if (this.usesSketch(option.filePath, option.line)) {
      this.panel.setMessage('That sketch is already in the loft — each profile and guide must be different.');
      return;
    }
    if (this.rows.addObject(option) === 'ignored') {
      this.panel.setMessage('That sketch was already consumed — only sketches still rendered in the scene can be used.');
      return;
    }
    this.profilesChanged();
  }

  private addGuide(option: SketchProfileOption): void {
    if (!this.armed) {
      return;
    }
    if (this.guides.length >= 2) {
      this.panel.setMessage('A loft takes at most two guides.');
      return;
    }
    if (this.usesSketch(option.filePath, option.line)) {
      this.panel.setMessage('That sketch is already in the loft — each profile and guide must be different.');
      return;
    }
    this.panel.setMessage(null);
    this.guides = [...this.guides, { kind: 'sketch', option }];
    this.refreshProfilesUI();
    this.schedulePreview();
  }

  private removeGuide(index: number): void {
    if (index < 0 || index >= this.guides.length) {
      return;
    }
    this.panel.setMessage(null);
    this.guides = this.guides.filter((_, i) => i !== index);
    this.refreshProfilesUI();
    this.schedulePreview();
  }

  /** The profiles changed by a gesture: the message is the kind's say, the list repaints and previews. */
  private profilesChanged(): void {
    this.panel.setMessage(null);
    this.sayKindRefusal();
    this.refreshProfilesUI();
    this.schedulePreview();
  }

  /** Green while the loft adds material, red while it cuts. */
  private ghostKind(): GhostKind {
    const values = this.panel.values();
    return !('error' in values) && values.op === 'remove' ? 'remove' : 'add';
  }

  /**
   * The live geometry for the current chips. Runs off the values the statement
   * preview just validated, so all that is left is to resolve the two lists —
   * and that is where the create and edit dialogs converge: both hand the
   * server explicit refs, so the endpoint never has to know which mode asked.
   * A chip the ghost can't address (a kept argument over an inline sketch, a
   * face pick whose sources haven't loaded) means no ghost at all — a loft
   * skinned through a subset of its sections would be a different surface,
   * not a partial one. Guides and connections parked by an open profile do
   * not travel. A refusal the server marks as worth saying shows in the
   * dialog with what the dialog offers in its place
   * ({@link SurfaceProfilePicker.explain}).
   */
  private async fetchGhost(signal: AbortSignal): Promise<GhostSolid[] | null> {
    const values = this.panel.values();
    if ('error' in values) {
      return null;
    }
    const parked = this.panel.closedOnlyBlocked;
    const profiles = this.rows.sections();
    const guides = parked ? [] : this.ghostGuides();
    // Rows still being picked stay out of the ghost (Apply is blocked on them
    // anyway) so the loft and its matching stay visible while picking.
    const connections = parked ? [] : this.connections.completeWorldPoints();
    if (!profiles || !guides || !connections || profiles.length < 2) {
      return null;
    }
    const request: LoftGhostRequest = {
      feature: 'loft',
      op: values.op,
      thin: values.thin,
      profiles,
      guides,
      connections,
      startCondition: values.startCondition,
      endCondition: values.endCondition,
      ...(values.surface ? { surface: true } : {}),
    };
    const result = await fetchFeatureGhostResult(request, featureGhostScope(this.editTarget), signal);
    if (!signal.aborted && this.armed && result.notice) {
      this.panel.setMessage(SurfaceProfilePicker.explain(result.notice));
    }
    return result.solids;
  }

  /** The rails, by producing statement, or null if one can't travel. */
  private ghostGuides(): { filePath: string; line: number }[] | null {
    const guides: { filePath: string; line: number }[] = [];
    for (const guide of this.guides) {
      if (guide.kind === 'sketch') {
        if (!guide.option.hasGeometry) {
          return null;
        }
        guides.push({ filePath: guide.option.filePath, line: guide.option.line });
        continue;
      }
      const slot = this.sourceSlots?.guides[guide.sourceIndex];
      if (slot?.kind !== 'sketch') {
        return null;
      }
      guides.push({ filePath: slot.filePath, line: slot.line });
    }
    return guides;
  }

  /**
   * What blocks a request of either mode before the profiles are read:
   * fewer than two, one the kind on show cannot take, thin walls beside
   * guides (the panel blocks the toggle; this only guards a state the UI
   * failed to keep out).
   */
  private profilesError(values: { surface?: true; thin: unknown }): { error: string } | null {
    const kind = values.surface ? 'surface' : 'solid';
    if (this.rows.count < 2) {
      return { error: TOO_FEW[kind] };
    }
    const refusal = this.rows.kindRefusal(kind);
    if (refusal) {
      return { error: refusal };
    }
    if (this.guides.length > 0 && values.thin) {
      return { error: 'Guides cannot be combined with thin walls — remove the guides first.' };
    }
    return null;
  }

  /** The request for the current form state, or the message blocking it. */
  private buildRequest(): LoftApplyOptions | { error: string } {
    const values = this.panel.values();
    if ('error' in values) {
      return values;
    }
    const blocked = this.profilesError(values);
    if (blocked) {
      return blocked;
    }
    const profiles = this.rows.createRefs();
    if ('error' in profiles) {
      return profiles;
    }
    const guides: SketchSourceRef[] = [];
    for (const guide of this.guides) {
      if (guide.kind !== 'sketch') {
        return { error: 'A kept guide only exists while editing a statement.' };
      }
      if (!guide.option.hasGeometry) {
        return { error: `Nothing is drawn in "${guide.option.label}" yet.` };
      }
      guides.push({ filePath: guide.option.filePath, line: guide.option.line, column: guide.option.column });
    }
    const parked = this.panel.closedOnlyBlocked;
    return {
      op: values.op,
      thin: values.thin,
      profiles,
      guides: parked ? [] : guides,
      connections: parked ? [] : this.connections.refs(false),
      startCondition: values.startCondition,
      endCondition: values.endCondition,
      // A surface carries the flag and no scope; a separate body has no
      // boolean to scope — the hidden section's picks stay parked in case
      // the user switches back.
      ...(values.surface
        ? { surface: true }
        : { scope: values.op === 'new' ? undefined : this.scope.createRefs() }),
    };
  }

  /**
   * The edit-mode apply payload. Untouched lists — every chip still a
   * verbatim entry in its original argument order — are omitted entirely, so
   * the transform preserves the statement's texts byte for byte. A changed
   * list ships in full: verbatim keeps by position, sketches and curves by
   * call site, face and edge picks for synthesis against the session
   * boundary. The conditions are always sent: an edit without them drops the
   * chains. Guides and connections parked by an open profile are dropped
   * from the statement.
   */
  private buildEditRequest(): LoftEditRequest | { error: string } {
    const values = this.panel.values();
    if ('error' in values) {
      return values;
    }
    const blocked = this.profilesError(values);
    if (blocked) {
      return blocked;
    }
    const edited = this.rows.editRefs();
    if ('error' in edited) {
      return edited;
    }
    const guidesClean = this.guides.length === this.editParsedGuides
      && this.guides.every((guide, i) => guide.kind === 'verbatim' && guide.sourceIndex === i);
    let guides: LoftEditGuideRef[] | undefined;
    if (!guidesClean) {
      guides = this.guides.map(guide => guide.kind === 'verbatim'
        ? { kind: 'verbatim' as const, sourceIndex: guide.sourceIndex }
        : {
          kind: 'sketch' as const,
          filePath: guide.option.filePath,
          line: guide.option.line,
          column: guide.option.column,
        });
    }
    const parked = this.panel.closedOnlyBlocked;
    return {
      op: values.op,
      thin: values.thin,
      startCondition: values.startCondition,
      endCondition: values.endCondition,
      profiles: edited.profiles,
      // Parked by an open profile: what the statement has is dropped, and nothing is written.
      guides: parked ? (this.editParsedGuides > 0 ? [] : undefined) : guides,
      connections: parked ? (this.editHasConnections ? [] : undefined) : this.connections.refs(true),
      // The dialog owns the chain it shows: the full list on Add/Remove, an
      // explicit drop on New (`.new()` resets the fusion scope). A surface
      // carries the flag and no scope, which the server drops.
      ...(values.surface
        ? { surface: true }
        : { scope: values.op === 'new' ? [] : this.scope.editRefs() }),
      expectedStatement: this.session.expectedStatement,
      before: this.rows.picksGeometry || (!parked && this.connections.hasPicks) ? this.session.boundary ?? undefined : undefined,
    };
  }

  // -------------------------------------------------------------------------
  // Profile list + sketch-editing suspension
  // -------------------------------------------------------------------------

  /** Repaint the dialog from the lists: chips, prompts, the blocks an open profile sets, and the viewport highlight with `previewMembers` (a hovered menu group) on top. */
  private refreshProfilesUI(previewMembers: SelectedEntity[] = []): void {
    const kind = this.panel.surface ? 'surface' : 'solid';
    this.panel.setOpenProfile(this.panel.surface ? this.rows.firstOpen() : null);
    this.syncPickFilter();
    this.panel.setConnections(this.connections.chips(index => {
      this.connections.edit(index);
      this.refreshProfilesUI();
    }), (!this.connections.incomplete && this.connectionError()) || this.connections.prompt(this.rows.count));
    this.panel.setProfiles(this.rows.chips());
    this.panel.setSketchEdges({ picking: this.rows.entityPicking, offered: this.rows.offersEntities });
    this.panel.setGuides(this.guides.map(guide =>
      guide.kind === 'sketch' ? sourceChip(guide.option) : { label: guide.label }));
    this.panel.setThinBlocked(this.guides.length > 0);
    const count = this.rows.count;
    this.panel.setHint(count < 2 ? PROFILE_HINTS[kind][count] : null);
    // Every selected input lights up: the profiles as they stand, the wires
    // of every guide, the connection vertices, and the chosen scope solids
    // whole; what is parked — the scope under Surface, the guides and the
    // connections beside an open profile — does not.
    const lit = this.rows.highlight();
    const parked = this.panel.closedOnlyBlocked;
    const guideSketches = parked ? [] : this.guides.flatMap(guide => {
      if (guide.kind === 'sketch') {
        return [guide.option];
      }
      const slot = this.sourceSlots?.guides[guide.sourceIndex];
      const option = slot?.kind === 'sketch' ? this.findOption(slot.filePath, slot.line) : undefined;
      return option ? [option] : [];
    });
    const wireIds = [...lit.wireIds, ...guideSketches.flatMap(option => sketchWireShapeIds(option, this.sceneObjects))];
    const vertices = this.connectionHighlights();
    this.solidPick.set(this.panel.surface ? [] : this.scope.shapeIds());
    this.solidPick.refreshHighlight({
      entities: mergeUniqueEntities([...lit.entities, ...vertices.all], previewMembers),
      wireIds,
    });
    this.viewer.setVertexPickEmphasis(vertices.active);
    this.matching.set(parked ? [] : this.connections.rows, this.connections.active, this.panel.armedSection === 'connections');
    this.syncApplyEnabled();
  }

  /**
   * The Solid / Surface tab is read here on every change of the dialog: a
   * solid picks no single edges of a sketch, and a profile the kind on show
   * cannot take says so at once.
   */
  private syncKind(): void {
    if (!this.panel.surface) {
      this.rows.setEntityPicking(false);
      this.gestures.close();
    }
    this.sayKindRefusal();
  }

  /** Say why the kind on show cannot be made from the profiles, when it cannot. */
  private sayKindRefusal(): void {
    const refusal = this.rows.kindRefusal(this.panel.surface ? 'surface' : 'solid');
    if (refusal) {
      this.panel.setMessage(refusal);
    }
  }

  /**
   * The part the scope picker is restricted to: the edited statement's own
   * enclosing part, or — create mode — the part the new statement lands in
   * for the first sketch profile (see {@link scopePartLocation}): that
   * profile's own part, else the timeline's active part.
   */
  private scopePartLoc(): SourceLocation | null {
    if (this.editTarget) {
      return this.editPartLoc;
    }
    return scopePartLocation(this.rows.firstSketch(), this.sceneObjects);
  }

  /** Recompute the offered scope solids, the chips and the highlight. */
  private refreshScope(): void {
    if (!this.armed) {
      return;
    }
    this.scope.setScene(this.sceneObjects, this.scopePartLoc());
    this.panel.setScopeChips(this.scope.chips());
    this.refreshProfilesUI();
  }

  /** Toggle a solid scope chip (viewport or timeline pick). */
  private toggleScope(option: NonNullable<ReturnType<ScopeTargetList['optionForRow']>>): void {
    this.scope.toggle(option);
    this.panel.setMessage(null);
    this.refreshScope();
    this.schedulePreview();
  }

  /**
   * The viewer's pick filter follows the armed section: the scope slot opens
   * everything (any face or edge click resolves to its owning solid), the
   * connections take vertices, and the others keep the full-time picking the
   * profiles slot owns — faces for a solid, edges and sketch wires for a
   * surface.
   */
  private syncPickFilter(): void {
    if (!this.armed) {
      return;
    }
    const connections = this.panel.armedSection === 'connections';
    this.viewer.pickFilter = connections ? 'vertex'
      : this.panel.armedSection === 'scope' ? 'all'
        : this.panel.surface ? 'edge' : 'face';
    this.viewer.pickSketchWires = !connections;
    this.viewer.setVertexPickScope(connections ? this.connectionProfiles().flat().map(entity => ({
      shapeId: entity.shapeId, indices: [entity.sub.index],
    })) : null);
  }

  private findOption(filePath: string, line: number): SketchProfileOption | undefined {
    return this.profiles.find(o => o.filePath === filePath && o.line === line);
  }

  /**
   * The pickable vertices of every profile, in profile order. One UI refresh
   * reads this for the pick scope, the highlights and each pick, so it is
   * rebuilt only when what it derives from is replaced.
   */
  private connectionProfiles(): SelectedEntity[][] {
    const cached = this.profileVertices;
    if (cached && cached.revision === this.rows.revision && cached.sceneObjects === this.sceneObjects) {
      return cached.vertices;
    }
    const vertices = this.buildConnectionProfiles();
    this.profileVertices = { revision: this.rows.revision, sceneObjects: this.sceneObjects, vertices };
    return vertices;
  }

  /**
   * Face membership is topology data; tessellation and whole-solid
   * ownership are insufficient. A profile of edges offers the vertices at
   * their ends.
   */
  private buildConnectionProfiles(): SelectedEntity[][] {
    const shapes = new Map(this.sceneObjects.flatMap(obj => obj.sceneShapes ?? []).map(shape => [shape.shapeId, shape]));
    return Array.from({ length: this.rows.count }, (_, index) => {
      const section = this.rows.sectionAt(index);
      if (!section) {
        return [];
      }
      const members = section.kind === 'sketch'
        ? sketchWireShapeIds(section, this.sceneObjects).map(shapeId => ({ shapeId, indices: null }))
        : this.sectionVertexIndices(section, shapes);
      return members.flatMap(({ shapeId, indices: picked }) => {
        const shape = shapes.get(shapeId);
        const positions = shape?.vertices ?? [];
        // A closed one-vertex curve has only an artificial seam, not a usable corner.
        if (positions.length < 6 || shape?.isMetaShape || shape?.isGuide) {
          return [];
        }
        const indices = picked ?? Array.from({ length: positions.length / 3 }, (_, i) => i);
        if (indices.length < 2) {
          return [];
        }
        return indices.map(index => ({ shapeId, sub: {
          type: 'vertex' as const, index,
          position: { x: positions[index * 3], y: positions[index * 3 + 1], z: positions[index * 3 + 2] },
        } }));
      });
    });
  }

  /** The vertices of a section of picked geometry, shape by shape: a face's own, or those at the ends of the edges. */
  private sectionVertexIndices(
    section: Exclude<GhostSectionRef, { kind: 'sketch' }>,
    shapes: Map<string | undefined, { vertices?: number[]; faceVertices?: number[][] }>,
  ): { shapeId: string; indices: number[] }[] {
    if (section.kind === 'faces') {
      return section.entities.map(entity => ({ shapeId: entity.shapeId, indices: shapes.get(entity.shapeId)?.faceVertices?.[entity.index] ?? [] }));
    }
    // Each end with how near a vertex must lie to be it: a share of its edge's size, as the edges chain.
    const ends = new Map<string, { at: ScenePoint; within: number }[]>();
    for (const entity of section.entities) {
      const line = entityEdgeLine({ shapeId: entity.shapeId, sub: { type: 'edge', index: entity.index } }, this.sceneObjects);
      if (line) {
        const within = Math.max(worldFromMm(1e-6), line.size * 1e-3);
        ends.set(entity.shapeId, [...(ends.get(entity.shapeId) ?? []), { at: line.start, within }, { at: line.end, within }]);
      }
    }
    return [...ends].map(([shapeId, points]) => {
      const positions = shapes.get(shapeId)?.vertices ?? [];
      const indices = Array.from({ length: positions.length / 3 }, (_, i) => i).filter(i => points.some(({ at, within }) =>
        Math.hypot(positions[i * 3] - at[0], positions[i * 3 + 1] - at[1], positions[i * 3 + 2] - at[2]) <= within));
      return { shapeId, indices };
    });
  }

  private pickConnection(shapeId: string, sub: Extract<SubSelection, { type: 'vertex' }>): void {
    if (this.rows.count < 2) {
      this.panel.setMessage('Add at least two profiles before picking connection vertices.');
      return;
    }
    const identities = [{ shapeId, index: sub.index }, ...(sub.alternates ?? []).filter(entity => !entity.instanceId)];
    const profiles = this.connectionProfiles();
    const matches = profiles.map(vertices => vertices.find(vertex => identities.some(identity =>
      identity.shapeId === vertex.shapeId && identity.index === vertex.sub.index)));
    const row = this.connections.active === null ? null : this.connections.rows[this.connections.active];
    let profile = matches.findIndex((vertex, index) => vertex && !row?.points[index]);
    if (profile < 0) {
      profile = matches.findIndex(Boolean);
    }
    const vertex = matches[profile];
    if (!vertex || vertex.sub.type !== 'vertex' || !vertex.sub.position) {
      this.panel.setMessage('Pick a vertex on one of the loft profiles.');
      return;
    }
    const p = vertex.sub.position;
    const point: ConnectionPoint = [p.x, p.y, p.z];
    const used = this.connections.rows.findIndex((candidate, index) => index !== this.connections.active
      && candidate.points[profile]?.point?.every((value, axis) => Math.abs(value - point[axis]) <= worldFromMm(1e-6)));
    if (used >= 0) {
      this.panel.setMessage(`That vertex is already used by C${used + 1}. Select its chip to edit the connection.`);
      return;
    }
    this.connections.pick(profile, this.rows.count, vertex, point);
    this.connectionsChanged();
  }

  private connectionHighlights(): { all: SelectedEntity[]; active: SelectedEntity[] } {
    const all: SelectedEntity[] = [];
    const active: SelectedEntity[] = [];
    if (this.panel.closedOnlyBlocked) {
      return { all, active };
    }
    const profiles = this.connectionProfiles();
    this.connections.rows.forEach((row, rowIndex) => row.points.forEach((slot, index) => {
      const vertex = profiles[index]?.find(candidate => {
        const p = candidate.sub.type === 'vertex' ? candidate.sub.position : null;
        return p && slot?.point && slot.point.every((value, axis) =>
          Math.abs(value - [p.x, p.y, p.z][axis]) <= worldFromMm(1e-6));
      });
      if (vertex) {
        all.push(vertex);
        if (rowIndex === this.connections.active) {
          active.push(vertex);
        }
      }
    }));
    return { all, active };
  }

  /** What blocks Apply. A row still being picked blocks only Apply — previews carry the finished rows; parked connections block nothing. */
  private connectionError(): string | null {
    if (this.connections.incomplete && !this.panel.closedOnlyBlocked) {
      return 'Complete each connection with one vertex per profile, or remove its chip.';
    }
    return null;
  }

  private connectionsChanged(): void {
    this.panel.setMessage(null);
    this.refreshProfilesUI();
    this.schedulePreview();
  }

  private clearGhost(): void {
    this.ghost.clear();
    this.matching.setGhost(null);
  }

  /**
   * The ghost stays up until its replacement (or a refusal) arrives — a form
   * tweak must not blank the preview for the debounce. The paths where the
   * ghost is genuinely invalid (the scene changed under it) clear it themselves.
   */
  private schedulePreview(): void {
    this.runner.schedulePreview();
  }

  private syncApplyEnabled(): void {
    this.panel.setApplyEnabled(!this.runner.isApplying && this.rows.count >= 2 && !this.connectionError());
  }

  private syncButton(): void {
    this.button.setActive(this.armed);
    this.button.setVisible(this.available);
    // Every armed flip lands here — the Sketch button disables while a
    // create dialog is up.
    this.hooks.onActiveChange?.();
  }
}
