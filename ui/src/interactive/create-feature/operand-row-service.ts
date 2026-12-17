import {
  featureGhostScope, fetchFeatureGhostResult, fetchFeatureSources, getScopeVariables,
  type ApplyFeatureResponse, type EditSessionFields, type FeatureEditTarget, type FeatureGhostRequest,
  type FeatureScalarValue, type FeatureSourcesResult, type GhostGuideRef, type GhostOperandRef, type GhostSolid,
  type GuideEditRef, type GuideInputRef, type OperandEditRef, type OperandInputRef, type ParsedFeatureStatement,
  type SourceSlotRef,
} from '../../api';
import { mergeUniqueEntities } from '../../helpers/entities';
import type { SceneObjectRender, SubSelection } from '../../types';
import type { SelectedEntity, Viewer } from '../../viewer';
import { EditSession, type EditSessionInfo } from '../edit-session';
import type { FeatureDialogExit } from '../feature-dialog-registry';
import { SelectionContextMenu } from '../selection-menu';
import { ApplyRunner } from './apply-runner';
import type { ExtraPickRow } from './extra-pick-row';
import type { FeatureLauncher } from './feature-button';
import { FeatureGhostOverlay, type GhostKind } from './feature-ghost';
import type { OperandRowPanel } from './operand-row-panel';
import type { OperandKind, OperandSlotControl } from './operand-slot';
import { RecentClicks, type ClickedPick } from './recent-clicks';
import { applyPickChannels, type PickOutcome } from './schema/schema-pickers';
import { collectSketchProfiles } from './sketch-profiles';
import { SketchUISuspender } from './sketch-suspender';

/** One list per operand row, under the row's name — how every wire carries a row (`first`, `source`). */
export type RowLists<R extends string, T> = Record<R, T[]>;

/**
 * The rows' picks as the apply route takes them: an operand row's whole
 * objects, edges and faces, and — in the rows that take vertices (`G`, a
 * fill's guides) — vertices too.
 */
export type RowPicks<R extends string, G extends R = never> =
  RowLists<Exclude<R, G>, OperandInputRef> & RowLists<G, GuideInputRef>;

/**
 * An edit's operand rows: a changed row's whole new list — its picks, and in
 * an ordered row the statement's own elements it still holds, each kept by
 * its place (`verbatim`) — and nothing for a row that keeps the statement's
 * own argument. An optional row the user emptied sends an empty list.
 */
export type RowEdits<R extends string, G extends R = never> =
  Partial<RowLists<Exclude<R, G>, OperandEditRef> & RowLists<G, GuideEditRef>>;

/** The rows' picks on the preview wire, each row's as {@link RowPicks} carries them. */
export type RowGhosts<R extends string, G extends R = never> =
  RowLists<Exclude<R, G>, GhostOperandRef> & RowLists<G, GhostGuideRef>;

/**
 * What a tool answers in place of a request its own values keep from being
 * sent — a distance that does not read, or reads zero: the message Apply
 * shows. The statement preview and the curve wait until it is gone; with
 * `refusesPreview` the dialog says it then too, as Apply would.
 */
export type Blocked = { error: string; refusesPreview?: true };

/**
 * The wire types of an operand-row tool, each carrying a row under its name
 * as the server's operand rows write and read them: the statement an edit
 * opens over (`firstTexts`), what the engine resolves its operands to
 * (`first`), and the create, edit and preview requests (`first`).
 */
export type OperandRowWires<R extends string> = {
  parsed: ParsedFeatureStatement & Record<`${R}Texts`, string[]>;
  sources: Extract<FeatureSourcesResult, { ok: true }> & RowLists<R, SourceSlotRef>;
  /**
   * The requests, each the tool's own: it writes the rows into them under
   * their names ({@link RowPicks}, {@link RowEdits}, {@link RowGhosts}) —
   * or, for a row off show, what stands in its place (a split's solids,
   * under the same name as the faces of its other tab).
   */
  create: object;
  edit: EditSessionFields;
  ghost: FeatureGhostRequest;
};

/**
 * The selection made before the dialog opened, as the page hands it over
 * (`seed`), and the plane feature clicked before it (`pendingPlaneShapeId`,
 * its quad), for a tool that takes planes.
 */
export type OperandRowSeed = { seed: readonly SelectedEntity[]; pendingPlaneShapeId?: string | null };

/** What the page hears from a dialog. */
export type OperandRowHooks = {
  /**
   * The dialog is about to arm — the page closes every other one. A page
   * that answers the selection made before it ({@link OperandRowSeed}) has
   * the first operand row take it, all of it or none, as clicks on it would
   * be taken.
   */
  onEnter?: () => void | OperandRowSeed;
  /** Armed or disarmed — lets the Sketch button owner re-check `isActive`. */
  onActiveChange?: () => void;
  onSuspendSketchUI?: () => void;
  onResumeSketchUI?: () => void;
};

/** What an operand-row tool says once, beside its panel and its requests. */
export type OperandRowTool<R extends string, X extends string, T extends OperandRowWires<R>> = {
  /** The statement kind: an edit opens over it and the engine's sources answer for it. */
  kind: T['sources']['feature'];
  /** What a failed Apply names: "Could not apply the intersection curve." */
  noun: string;
  /** The api call writing the statement (or, with `preview`, just rendering it). */
  create(request: T['create']): Promise<ApplyFeatureResponse>;
  /** The api call rewriting the statement at `target` in place. */
  edit(target: FeatureEditTarget, request: T['edit']): Promise<ApplyFeatureResponse>;
  /** The rows beside the operand rows, under the names the panel arms them by. */
  extraRows: Record<X, ExtraPickRow>;
  /**
   * What the preview draws a body as when it names no kind of its own:
   * `wire` (the default) for a curve tool's result, `plane` for a split's
   * cut.
   */
  ghostKind?: GhostKind;
};

/** What Apply and the statement preview send: a new statement, or an edit of the one the dialog opened over. */
type OperandRowRequest<Create, Edit> =
  | { kind: 'create'; request: Create }
  | { kind: 'edit'; target: FeatureEditTarget; request: Edit };

/** The edited row's own warnings are on show until the first preview answers. */
const NO_WARNINGS: readonly string[] = [];

/** What a row of each kind picks one by one, for the message that says they were reset. */
const PICKED: Record<OperandKind, string> = { curve: 'edges', surface: 'faces' };

/**
 * The service of an operand-row dialog: a tool whose statement takes rows
 * of curve and surface picks ({@link OperandRowPanel}), with options of its
 * own, that previews its result — a curve, a surface, or a solid in the
 * colour of the material it adds or removes — and is edited back from its
 * timeline row. Curves › Intersect, Project and Offset are three; Curves ›
 * Bridge has no operand rows, only its two ends beside them; Surfaces ›
 * Thicken has its scope beside its one row, Surfaces › Offset one row
 * alone, and Surfaces › Fill three, two of them optional.
 *
 * It owns what every such dialog does alike:
 *
 * - **Entering and exiting**, in create mode from the launcher and in edit
 *   mode over a statement ({@link enterEdit}): the session rolls the view back
 *   to just before the statement, each row opens on its argument as
 *   "Current: …" chips (`<row>Texts`), lit once the engine says what they
 *   resolve to (the sources' `<row>`), and Apply rewrites only the rows that
 *   were re-picked.
 * - **Routing every gesture into the armed row**: a click, a sketch's wire
 *   in a curve row, a timeline row (refused in the row's words), a
 *   right-click group and a double-click growing an operand row, and the
 *   hover a row beside them floats something for (an end row). A
 *   double-click's two clicks land first; when the first handed the border
 *   on and the second landed in the next row as its echo — the same pick,
 *   or the face behind the edge or the sketch's wire the first picked — the
 *   second is taken back out, and the gesture grows the row it started in.
 * - **The requests**: each row's picks for Apply, an edit and the preview,
 *   a kept row standing in the preview as what the engine resolved it to.
 *   An ordered row's edit sends its whole list in the chips' order, the
 *   statement's own elements by their place, and nothing while it holds
 *   them all as written. An optional row may be empty, and a row its panel
 *   took off show is left out.
 * - **The warnings and refusals**: what the preview says the build would
 *   warn of shows in the dialog beside it, and an edit opens on the
 *   warnings its row carries until the first preview answers. A preview the
 *   engine marks approximate — a stand-in for what the build refuses, such
 *   as a fill's boundary still open — is drawn all the same, with the
 *   refusal as a warning beside it; a refusal with nothing to draw reads as
 *   the dialog's message. Either way Apply holds on that refusal, writing
 *   nothing, until the rows change — without saying it a second time: the
 *   warning stays where it is, and the message is left as it was.
 * - **Every render**, the highlight of what the rows hold, the viewer's
 *   channels for the armed row and the launcher's state.
 *
 * A tool declares its rows and options in its panel, and here only what
 * differs: whether the scene offers what it works on, its request building
 * ({@link createRequest}, {@link editRequest}, {@link ghostRequest}) — which
 * may answer {@link Blocked} while a value of its own does not read — the
 * options and extra rows an edit seeds ({@link seedEdit},
 * {@link seedSources}), what it says of the preview on show
 * ({@link previewDrawn}) and the rows beside its operand rows that take
 * picks of their own ({@link ExtraPickRow}). A panel with value fields has
 * the variables in scope listed for them each time the dialog opens.
 */
export abstract class OperandRowService<
  R extends string,
  X extends string,
  T extends OperandRowWires<R>,
  P extends OperandRowPanel<R, X> = OperandRowPanel<R, X>,
  /** The rows that take vertices among their picks. */
  G extends R = never,
> {
  private readonly launcher: FeatureLauncher;
  private readonly sketchUI: SketchUISuspender;
  private readonly ghost: FeatureGhostOverlay;
  private readonly selectionMenu: SelectionContextMenu;
  private readonly runner: ApplyRunner<OperandRowRequest<T['create'], T['edit']>>;
  private armed = false;
  private available = false;
  private sceneObjects: SceneObjectRender[] = [];
  private sceneSketchActive = false;
  /** Statement being edited in place (timeline double-click), or null. */
  private editTarget: FeatureEditTarget | null = null;
  /** The statement the edit opened over. */
  private parsed: T['parsed'] | null = null;
  /** View-state half of edit mode: pre-statement rollback + boundary. */
  private readonly session = new EditSession();
  /** What the edited statement's operands resolve to at the boundary, per row; null until the engine answers. */
  private sources: RowLists<R, SourceSlotRef> | null = null;
  /** The rows have not seen the boundary yet: what they picked before it was on another scene. */
  private beforeBoundary = false;
  /** A full render arrived mid-session — the picked edges' and faces' ids died. */
  private editSceneStale = false;
  /** The last two viewport clicks into an operand row: the two a double-click arrives after. */
  private readonly recentClicks = new RecentClicks<R>();
  /** What the build of the preview on show would warn of. */
  private ghostWarnings: readonly string[] = NO_WARNINGS;
  /** Edit mode: the warnings the edited row carries, on show until the first preview answers. */
  private rowWarnings: readonly string[] = NO_WARNINGS;
  /**
   * Why the preview on show is a stand-in — the refusal the build would
   * give of what the rows hold (a boundary still open) — or null: Apply is
   * held back by it until the rows change.
   */
  private approximate: string | null = null;
  /**
   * The refusal given of the values on show — by the engine's preview, with
   * nothing to draw (a surface cut given a solid), or by the statement
   * preview (a pick the server refuses, such as a statement of the other
   * tab's kind among a split's targets) — or null: Apply is held back by it, as by a stand-in's, until
   * the rows change or the scene does.
   */
  private refusal: string | null = null;

  protected constructor(
    container: HTMLElement,
    protected readonly viewer: Viewer,
    launcher: FeatureLauncher,
    private readonly hooks: OperandRowHooks,
    protected readonly panel: P,
    private readonly tool: OperandRowTool<R, X, T>,
  ) {
    this.launcher = launcher;
    this.launcher.onClick = () => {
      if (this.armed) {
        this.exit();
      } else {
        this.enter();
      }
    };
    this.sketchUI = new SketchUISuspender(viewer, hooks);
    this.ghost = new FeatureGhostOverlay(viewer);

    this.panel.onApply = () => void this.runner.apply();
    this.panel.onExit = () => this.exit();
    // A chip's ✕, an option.
    this.panel.onChange = () => this.changed();
    this.panel.onArmedRowChange = () => {
      this.selectionMenu.hide();
      this.closeExtras();
      this.syncChannels();
    };
    for (const row of this.panel.extraRows) {
      this.tool.extraRows[row].onPick = outcome => this.landExtra(row, outcome);
    }

    // Every group is offered, and each lands in the armed operand row as plain picks.
    this.selectionMenu = new SelectionContextMenu(container, `fluidcad-${tool.kind}-select-menu`, {
      kinds: ['tangent', 'loop', 'classified', 'same-type', 'equal', 'sibling'],
      onSelectGroup: (_kind, _seed, members) => {
        const row = this.armedOperandRow();
        if (this.armed && row !== null) {
          this.land(row, this.panel.slot(row).takeMembers(members));
        }
      },
      onPreview: (members) => this.refreshHighlight(members ?? []),
      boundary: () => this.session.boundary ?? undefined,
    });

    this.runner = new ApplyRunner<OperandRowRequest<T['create'], T['edit']>>({
      panel: this.panel,
      session: this.session,
      isArmed: () => this.armed,
      build: () => this.editTarget ? this.buildEditRequest(this.editTarget) : this.buildCreateRequest(),
      // What the server or the engine said it would refuse of these very picks is not sent to be refused.
      onPreviewRefused: (reason) => {
        this.refusal = reason;
      },
      // A stand-in's refusal already reads beside the preview: Apply holds
      // on it without repeating it as the message.
      validateApply: () => {
        if (this.approximate !== null) {
          return { error: this.approximate, shown: true };
        }
        return this.refusal === null ? null : { error: this.refusal };
      },
      send: (built, extras) => built.kind === 'edit'
        ? this.tool.edit(built.target, { ...built.request, ...extras })
        : this.tool.create({ ...built.request, ...extras }),
      onApplied: () => this.exit(this.editTarget ? { editEnd: 'apply' } : { resume: 'lazy' }),
      failMessage: () => this.editTarget ? 'Could not apply the edit.' : `Could not apply the ${this.tool.noun}.`,
      // The statement preview's geometric twin: the curve itself, in the
      // blue an applied curve wears.
      ghost: {
        fetch: (_built, signal) => this.fetchGhost(signal),
        apply: (solids) => this.drawGhost(solids),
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

  /** The armed dialog owns viewport clicks, double-clicks and the right-click menu. */
  get isPicking(): boolean {
    return this.armed;
  }

  /** A row beside the operand rows that floats something under the cursor is armed (an end row): the hover is its. */
  get isHoverPicking(): boolean {
    return this.armed && this.armedExtra()?.hover !== undefined;
  }

  /** A curve row is armed: a sketch's wire is its pick. */
  get isCurvePicking(): boolean {
    const row = this.armedOperandRow();
    return this.armed && row !== null && this.panel.slot(row).kind === 'curve';
  }

  /** True while armed picking has suspended sketch editing. */
  get sketchUISuspended(): boolean {
    return this.sketchUI.suspended;
  }

  /** The dialog's panel, for the tests to drive. */
  get dialogPanel(): P {
    return this.panel;
  }

  // -------------------------------------------------------------------------
  // What a tool says
  // -------------------------------------------------------------------------

  /** Whether the scene holds what the tool works on: without it the launcher greys out while the dialog is closed. */
  protected abstract isAvailable(sceneObjects: SceneObjectRender[]): boolean;

  /**
   * The create request from the rows' picks, each row holding at least one:
   * the rows, then the tool's options — or {@link Blocked} while one of its
   * values does not read.
   */
  protected abstract createRequest(rows: RowPicks<R, G>): T['create'] | Blocked;

  /**
   * The edit request: the re-picked rows (a row left out keeps the
   * statement's own argument), what changed of the tool's options, and
   * {@link editSession} — or {@link Blocked}, as for {@link createRequest}.
   */
  protected abstract editRequest(rows: RowEdits<R, G>, parsed: T['parsed']): T['edit'] | Blocked;

  /** The preview request from the rows as the preview addresses them, or null while something it needs is not known yet. */
  protected abstract ghostRequest(rows: RowGhosts<R, G>): T['ghost'] | null;

  /** Edit mode, once the operand rows hold the statement's own arguments: the options as written, and the extra rows' own. */
  protected seedEdit(_parsed: T['parsed']): void {}

  /**
   * What the engine resolved the edited statement to, once the operand rows
   * took theirs — null when it could not say: the extra rows' own.
   */
  protected seedSources(_sources: T['sources'] | null): void {}

  /**
   * What the rows hold may have changed — a pick, a chip's ✕, a render, the
   * engine's answer for an edit: a tool whose options follow what the rows
   * hold (a split's Keep, held on Both over a solid's faces) sets them here.
   */
  protected syncOptions(): void {}

  /**
   * The preview on show changed: the curves the rows describe as the engine
   * built them, one per connected run, or null once there is none — nothing
   * to draw yet, a refusal, or a scene that moved on. A tool that says
   * something of what it previews (how many curves the pieces form) says it
   * here; a refusal reads in the dialog on its own.
   */
  protected previewDrawn(_solids: GhostSolid[] | null): void {}

  /**
   * What the engine settled from the picks of the preview that just
   * answered (the answer's `derived`: the edge a flange reads, its span
   * along it), ahead of {@link previewDrawn}; undefined when it settled
   * nothing.
   */
  protected previewDerived(_derived: Record<string, FeatureScalarValue> | undefined): void {}

  /** The statement an edit opened over, or null in create mode. */
  protected get editedStatement(): FeatureEditTarget | null {
    return this.editTarget;
  }

  /** The scene the rows resolve against: the last render, or the edit's pre-statement view once it is reached. */
  protected get scene(): SceneObjectRender[] {
    return this.sceneObjects;
  }

  /**
   * The edit session's fields every edit request carries: the statement it
   * expects, and — when a re-picked row names an edge, a face or a vertex,
   * or one curve's edges, or the tool's own fields do (`picksEntities`: a
   * picked direction edge) —
   * the boundary the selector is synthesized against. An element kept by its
   * place is written back as it was and needs none.
   */
  protected editSession(rows: RowEdits<R, G>, picksEntities = false): EditSessionFields {
    // Every row's elements, the vertex rows' (`G`) among them, read alike.
    const sent = rows as Partial<RowLists<R, GuideEditRef>>;
    const picks = picksEntities
      || this.panel.rows.some(row => sent[row]?.some(input => ['edge', 'edges', 'face', 'vertex'].includes(input.kind)));
    return {
      expectedStatement: this.session.expectedStatement,
      before: picks ? this.session.boundary ?? undefined : undefined,
    };
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /**
   * Every render lands here. An open edit session owns the view: it keeps
   * the viewport rolled back to just before the edited statement, and at
   * that boundary the rows re-resolve against the pre-statement scene.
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
      // Mid-flight to the boundary — whatever the ghost was drawn against
      // is already gone from the view.
      this.dropPreview();
      if (!isRollback) {
        this.editSceneStale = true;
      }
      return;
    }
    // At the boundary: the rows re-resolve against the pre-statement scene.
    this.dropPreview();
    this.sceneObjects = sceneObjects;
    const stale = this.editSceneStale || this.beforeBoundary;
    const dropped = this.setRowScenes({ dropEntities: stale });
    this.beforeBoundary = false;
    if (this.editSceneStale) {
      this.editSceneStale = false;
      // The engine's answer named edges and faces by ids the rebuild retired.
      this.sources = null;
      if (dropped) {
        this.panel.setMessage(`The code changed — the re-picked ${this.pickedNoun()} were reset.`);
      }
    }
    if (!this.sources) {
      void this.loadEditSources();
    }
    this.syncChannels();
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  update(sceneObjects: SceneObjectRender[]): void {
    this.sceneObjects = sceneObjects;
    this.sceneSketchActive = collectSketchProfiles(sceneObjects)[0]?.kind === 'active';
    this.available = this.isAvailable(sceneObjects);
    this.syncLauncher();
    if (!this.armed) {
      return;
    }
    // The geometry under the ghost just changed — drop it now and let the
    // debounce redraw it.
    this.dropPreview();
    // A render can put a sketch back in front (live editing) — the armed
    // dialog keeps the free 3D view.
    if (this.sceneSketchActive) {
      this.sketchUI.suspend();
    }
    // Shape ids changed with the render: picked edges and faces drop, whole
    // objects re-find their statements.
    this.setRowScenes({ dropEntities: true });
    this.syncChannels();
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  enter(): void {
    if (this.armed) {
      return;
    }
    this.session.end('continue');
    const seeded = this.hooks.onEnter?.();
    this.armed = true;
    this.editTarget = null;
    this.parsed = null;
    this.sources = null;
    this.rowWarnings = NO_WARNINGS;
    this.recentClicks.forget();
    // Composing a curve means looking at the whole scene, not down the
    // active sketch plane (resumed on cancel; an apply's re-render takes over).
    if (this.sceneSketchActive) {
      this.sketchUI.suspend();
    }
    this.syncLauncher();
    this.panel.show();
    this.panel.setMessage(null);
    void this.loadScopeVariables();
    this.setRowScenes({ dropEntities: true });
    if (seeded) {
      this.takeSeed(seeded);
    }
    this.syncChannels();
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  /**
   * Open over an existing statement (timeline double-click). The session
   * rolls the viewport back to just before the statement; each operand row
   * opens on its argument's operands as "Current: …" chips, lit once the
   * engine says what they resolve to, and the tool seeds its options and
   * extra rows as written. Apply rewrites the statement in place, sending
   * only what changed.
   */
  enterEdit(target: FeatureEditTarget, parsed: T['parsed'], info: Omit<EditSessionInfo, 'target'>): void {
    if (this.armed) {
      this.exit();
    }
    this.hooks.onEnter?.();
    this.armed = true;
    this.editTarget = target;
    this.parsed = parsed;
    this.sources = null;
    this.beforeBoundary = true;
    this.editSceneStale = false;
    this.rowWarnings = this.warningsAt(target);
    this.recentClicks.forget();
    this.syncLauncher();
    this.sketchUI.suspend();
    this.session.begin({ ...info, target });
    this.panel.showEdit();
    this.panel.setMessage(null);
    this.panel.setWarnings(this.rowWarnings);
    for (const row of this.panel.rows) {
      this.panel.slot(row).seedKeep(this.rowTexts(parsed, row));
    }
    this.seedEdit(parsed);
    void this.loadScopeVariables();
    this.setRowScenes({ dropEntities: true });
    void this.loadEditSources();
    this.syncChannels();
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  /**
   * `resume: 'lazy'` re-enables sketch editing without forcing the mode
   * transition — for apply-success and scene-driven exits. User cancels
   * default to `'immediate'`; ending an edit session always resumes lazily.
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
    this.parsed = null;
    this.sources = null;
    this.beforeBoundary = false;
    this.editSceneStale = false;
    this.rowWarnings = NO_WARNINGS;
    this.recentClicks.forget();
    this.syncLauncher();
    this.runner.cancelPreview();
    this.dropPreview();
    this.selectionMenu.hide();
    this.closeExtras();
    // The rows let go of what they hold, a consumed object they kept drawn among it.
    this.panel.clearRows();
    this.viewer.clearHighlight();
    this.viewer.pickFilter = 'all';
    this.viewer.pickSketchWires = false;
    this.viewer.pickAxes = false;
    for (const extra of this.extras) {
      extra.release();
    }
    this.panel.hide();
    this.sketchUI.resume((opts.resume ?? 'immediate') === 'immediate');
  }

  /**
   * The variables in scope where the statement sits — the edited one, or
   * the end of the active part a new one lands at — for the panel's value
   * fields, when it has any. An answer landing after the dialog closed or
   * moved to another statement is dropped. Fetched through this module's
   * own api import, as every other request of the dialog is, not through
   * `option-relabeler`'s helper: the ui suite runs without isolation, and
   * that module keeps the `getScopeVariables` of whichever test file
   * loaded it first.
   */
  private async loadScopeVariables(): Promise<void> {
    if (!this.panel.hasValueFields) {
      return;
    }
    const line = this.editTarget?.line ?? null;
    const variables = await getScopeVariables(line);
    if (this.armed && (this.editTarget?.line ?? null) === line) {
      this.panel.setScopeVariables(variables);
    }
  }

  // -------------------------------------------------------------------------
  // Picks
  // -------------------------------------------------------------------------

  /**
   * A viewport click lands in the armed row: in an operand row an edge or a
   * face as itself, or the whole object it stands for (a sketch, a curve, a
   * surface); in an extra row whatever that row takes.
   */
  handleClick(shapeId: string | null, sub: SubSelection): void {
    if (!this.armed || !shapeId || !sub) {
      return;
    }
    this.selectionMenu.hide();
    const row = this.armedOperandRow();
    if (row === null) {
      this.recentClicks.forget();
      void this.takeExtraClick(this.armedExtraRow(), shapeId, sub);
      return;
    }
    const outcome = this.panel.slot(row).takeClick(shapeId, sub);
    this.land(row, outcome);
    this.remember(row, { shapeId, sub }, outcome);
  }

  /**
   * A sketch's wire clicked: in an armed curve row, the whole sketch; in an
   * armed row beside the operand rows that asked for sketch wires (an end
   * row), whatever that row takes of it.
   */
  handleSketchPick(shapeId: string): boolean {
    const extraRow = this.armed ? this.armedExtraRow() : null;
    if (extraRow !== null && this.tool.extraRows[extraRow].channels().sketchWires) {
      this.selectionMenu.hide();
      this.recentClicks.forget();
      void this.takeExtraClick(extraRow, shapeId, { type: 'sketch', index: 0 });
      return true;
    }
    if (!this.isCurvePicking) {
      return false;
    }
    this.selectionMenu.hide();
    const row = this.armedOperandRow();
    const pick: ClickedPick = { shapeId, sub: { type: 'sketch', index: 0 } };
    const outcome = this.panel.slot(row).takeClick(shapeId, pick.sub);
    this.land(row, outcome);
    this.remember(row, pick, outcome);
    return true;
  }

  /**
   * A double-click on an edge or a face of a body: the operand row the
   * gesture started in grows by an edge's tangent chain or rim loop, or a
   * face's bucket (a sketch's or a surface's pick is whole already), and
   * one curve of a curve object to the whole object; a row beside the
   * operand rows grows when it takes a double-click (a flange's Edge row).
   * The gesture's own two clicks have toggled the pick; the members join
   * either way. The answer lands only in the row that asked, if it is still
   * armed.
   */
  async handleDoubleClick(shapeId: string | null, sub: SubSelection): Promise<void> {
    const armed = this.armedOperandRow();
    if (!this.armed || !shapeId || !sub) {
      return;
    }
    if (armed === null) {
      await this.takeExtraDoubleClick(this.armedExtraRow(), shapeId, sub);
      return;
    }
    this.selectionMenu.hide();
    const { row, seed, repaired } = this.gestureRow(armed, { shapeId, sub });
    const outcome = await this.panel.slot(row).takeDoubleClick(seed.shapeId, seed.sub, this.session.boundary ?? undefined);
    if (!this.armed || this.panel.armedRow !== row) {
      return;
    }
    if (outcome !== 'taken' && repaired) {
      // Nothing joined, but the pick stays: hand the border on again.
      this.panel.advanceFrom(row);
      this.refreshHighlight();
      this.runner.schedulePreview();
    }
    this.land(row, outcome);
  }

  /**
   * The cursor rests on (or moves along) a face, an edge or a vertex — or
   * left them (`null`): the armed row beside the operand rows has it when it
   * floats something under the cursor ({@link ExtraPickRow.hover}: an end
   * row floats the hovered edge's nearest end).
   */
  handleHover(shapeId: string | null, sub: SubSelection, clientX: number, clientY: number): void {
    if (this.isHoverPicking) {
      this.armedExtra().hover(shapeId, sub, clientX, clientY);
    }
  }

  /** A right-click on an edge or a face of a body: the multi-select menu for it, its group landing in the armed operand row. */
  handleContextMenu(shapeId: string | null, sub: SubSelection, clientX: number, clientY: number): void {
    if (!this.armed) {
      return;
    }
    this.selectionMenu.hide();
    const row = this.armedOperandRow();
    if (row === null || !shapeId || (sub?.type !== 'face' && sub?.type !== 'edge')) {
      return;
    }
    if (this.panel.slot(row).expands(shapeId, sub)) {
      // The hover tint would otherwise be stashed as an "original" colour by
      // the preview highlight and stick around after the preview restores it.
      this.viewer.clearHover();
      void this.selectionMenu.open({ shapeId, sub }, clientX, clientY);
    }
  }

  /**
   * A timeline row while armed lands in the armed row: a sketch's or a
   * curve's row in a curve row, the row of an object holding a surface in a
   * surface row, whatever an extra row takes. Any other row is refused in
   * the dialog — consumed either way, so the default rollback can't close
   * the dialog mid-flow.
   */
  handleTimelinePick(obj: SceneObjectRender): boolean {
    if (!this.armed) {
      return false;
    }
    const row = this.armedOperandRow();
    if (row === null) {
      const extraRow = this.armedExtraRow();
      const extra = this.tool.extraRows[extraRow];
      const outcome = extra.takeRow(obj);
      if (outcome === 'ignored') {
        this.panel.setMessage(`${obj.name || 'That row'} ${extra.rowRefusal}`);
      } else {
        this.landExtra(extraRow, outcome);
      }
      return true;
    }
    const slot = this.panel.slot(row);
    const outcome = slot.takeRow(obj);
    if (outcome === 'ignored') {
      this.panel.setMessage(`${obj.name || 'That row'} ${slot.rowRefusal}`);
      return true;
    }
    this.land(row, outcome);
    return true;
  }

  /** The rows beside the operand rows, in the panel's order. */
  private get extras(): ExtraPickRow[] {
    return this.panel.extraRows.map(row => this.tool.extraRows[row]);
  }

  /** The armed operand row, or null while a row beside them holds the border. */
  private armedOperandRow(): R | null {
    const row = this.panel.armedRow;
    return this.panel.isOperandRow(row) ? row : null;
  }

  /** The name of the armed row beside the operand rows, or null while an operand row holds the border. */
  private armedExtraRow(): X | null {
    const row = this.panel.armedRow;
    return this.panel.isOperandRow(row) ? null : row;
  }

  /** The armed row beside the operand rows, or null while an operand row holds the border. */
  private armedExtra(): ExtraPickRow | null {
    const row = this.armedExtraRow();
    return row === null ? null : this.tool.extraRows[row];
  }

  /**
   * The selection made before the dialog opened lands in the first operand
   * row, handing the border on as a pick there does; a selection the row
   * cannot take whole leaves it empty. A tool whose rows take it otherwise
   * (a split's plane and bodies) says so here.
   */
  protected takeSeed({ seed }: OperandRowSeed): void {
    const row = this.panel.rows[0];
    if (row !== undefined && seed.length > 0 && this.panel.slot(row).takeSelection(seed)?.held) {
      this.panel.advanceFrom(row);
    }
  }

  /** Keep the click for a double-click that may follow it. */
  private remember(row: R, pick: ClickedPick, outcome: PickOutcome): void {
    this.recentClicks.remember(row, pick, outcome === 'taken', this.panel.armedRow !== row);
  }

  /**
   * The row a double-click at `pick` grows — `armed`, unless its two clicks
   * show it started in another ({@link RecentClicks}): then its second
   * click comes back out of the row it landed in, and the row where it
   * started takes the border back.
   */
  private gestureRow(armed: R, pick: ClickedPick): { row: R; seed: ClickedPick; repaired: boolean } {
    const start = this.recentClicks.gestureStart(armed, pick);
    if (start.repaired) {
      if (start.takeBack) {
        this.panel.slot(start.takeBack.row).takeClick(start.takeBack.pick.shapeId, start.takeBack.pick.sub);
      }
      this.panel.armRow(start.row);
      this.refreshHighlight();
    }
    return start;
  }

  /** An extra row's answer to a click, once it has it (the engine may be asked first). */
  private async takeExtraClick(row: X, shapeId: string, sub: NonNullable<SubSelection>): Promise<void> {
    const outcome = await this.tool.extraRows[row].takeClick(shapeId, sub);
    if (this.armed) {
      this.landExtra(row, outcome);
    }
  }

  /** A double-click in the armed row beside the operand rows, when it takes one: its answer lands only while that row is still armed. */
  private async takeExtraDoubleClick(row: X | null, shapeId: string, sub: NonNullable<SubSelection>): Promise<void> {
    const extra = row === null ? null : this.tool.extraRows[row];
    if (row === null || !extra?.takeDoubleClick) {
      return;
    }
    this.selectionMenu.hide();
    const outcome = await extra.takeDoubleClick(shapeId, sub, this.session.boundary ?? undefined);
    if (this.armed && this.panel.armedRow === row) {
      this.landExtra(row, outcome);
    }
  }

  /** What an operand row answered: the pick lands, handing the border on from `row` when the next row is empty, or its refusal shows. */
  private land(row: R, outcome: PickOutcome): void {
    if (this.took(outcome)) {
      this.panel.advanceFrom(row);
      this.changed();
    }
  }

  /** What the extra row `row` answered: the pick lands, handing the border on when the row joined the hand-on, or its refusal shows. */
  private landExtra(row: X, outcome: PickOutcome): void {
    if (this.took(outcome)) {
      this.panel.advanceFrom(row);
      this.changed();
    }
  }

  /** Whether a row took the pick; a refusal shows in the dialog. */
  private took(outcome: PickOutcome): boolean {
    if (outcome === 'ignored') {
      return false;
    }
    if (outcome !== 'taken') {
      this.panel.setMessage(outcome.message);
      return false;
    }
    return true;
  }

  /**
   * What the rows hold changed: the message clears, the highlight and the
   * preview follow. The preview on show stays until the engine answers for
   * the new picks, but no longer speaks for them: Apply is not held back by
   * what it said of the old ones.
   */
  private changed(): void {
    this.approximate = null;
    this.refusal = null;
    this.panel.setMessage(null);
    this.refreshHighlight();
    this.runner.schedulePreview();
  }

  // -------------------------------------------------------------------------
  // Requests
  // -------------------------------------------------------------------------

  /**
   * The create request: every row's picks and the tool's options, or the
   * message of the first empty row the statement needs or of what the tool
   * blocks. An optional row may be empty, and a row off show is — it is
   * not needed while it is off show.
   */
  private buildCreateRequest(): OperandRowRequest<T['create'], T['edit']> | Blocked {
    const rows = {} as RowLists<R, GuideInputRef>;
    for (const row of this.panel.rows) {
      // A new statement has no element of its own to keep: every chip is a pick.
      const shown = this.panel.isRowShown(row);
      const inputs = shown
        ? this.rowInputs(row)?.filter((input): input is GuideInputRef => input.kind !== 'verbatim') ?? []
        : [];
      if (shown && inputs.length === 0 && !this.panel.isOptional(row)) {
        return { error: this.panel.emptyMessage(row) };
      }
      rows[row] = inputs;
    }
    // Only a row declared to take vertices holds one (`G`).
    const request = this.createRequest(rows as RowPicks<R, G>);
    return isBlocked(request) ? request : { kind: 'create', request };
  }

  /**
   * The edit request. A row still on its "Current: …" chips is left out, so
   * the statement's own argument is written back byte for byte; a re-picked
   * row ships its picks, edges and faces synthesized against the session
   * boundary. An ordered row that changed ships its whole list in the
   * chips' order, the statement's own elements by their place. An optional
   * row the user emptied ships an empty list, and a row off show nothing:
   * what becomes of its argument is the tool's option to say.
   */
  private buildEditRequest(target: FeatureEditTarget): OperandRowRequest<T['create'], T['edit']> | Blocked {
    const rows: Partial<RowLists<R, GuideEditRef>> = {};
    for (const row of this.panel.rows) {
      const inputs = this.panel.isRowShown(row) ? this.rowInputs(row) : null;
      if (inputs && inputs.length === 0 && !this.panel.isOptional(row)) {
        return { error: this.panel.emptyMessage(row) };
      }
      if (inputs) {
        rows[row] = inputs;
      }
    }
    // Only a row declared to take vertices holds one (`G`).
    const request = this.editRequest(rows as RowEdits<R, G>, this.parsed);
    return isBlocked(request) ? request : { kind: 'edit', target, request };
  }

  /**
   * A row's picks as the apply route takes them, in pick order — an element
   * of the edited statement's own argument an ordered row still holds, by
   * its place; null while the row keeps the statement's own argument.
   */
  private rowInputs(row: R): GuideEditRef[] | null {
    const held = this.panel.slot(row).picks();
    if ('keep' in held) {
      return null;
    }
    return held.picks.flatMap((pick): GuideEditRef[] => {
      if (pick.kind === 'kept') {
        return [{ kind: 'verbatim', sourceIndex: pick.sourceIndex }];
      }
      if (pick.kind === 'object') {
        const loc = pick.row.sourceLocation;
        const sketch = pick.sketch?.sourceLocation;
        if (!loc) {
          return [];
        }
        // One entity of a sketch on its own is written through its sketch.
        return sketch
          ? [{ kind: 'sketch-entity', sketch: OperandRowService.at(sketch), entity: OperandRowService.at(loc) }]
          : [{ kind: 'statement', ...OperandRowService.at(loc) }];
      }
      return pick.kind === 'edges' ? [pick] : OperandRowService.entityRefs(pick.entity);
    });
  }

  /** A statement's call site, as the apply route takes it. */
  private static at(loc: { filePath: string; line: number; column: number }): { filePath: string; line: number; column: number } {
    return { filePath: loc.filePath, line: loc.line, column: loc.column };
  }

  /** An edge, a face or a vertex picked as itself, by its viewport address — as the apply route and the preview both take it. */
  private static entityRefs(entity: SelectedEntity): Extract<GhostGuideRef, { shapeId: string }>[] {
    const sub = entity.sub;
    return sub?.type === 'face' || sub?.type === 'edge' || sub?.type === 'vertex'
      ? [{ kind: sub.type, shapeId: entity.shapeId, index: sub.index }]
      : [];
  }

  /**
   * What the rows describe, once every row on show holds something the
   * preview can address and the tool's request is complete. An engine
   * refusal the server marks as worth saying shows in the dialog, and what
   * the build would warn of is kept for {@link drawGhost} to show beside
   * the preview.
   */
  private async fetchGhost(signal: AbortSignal): Promise<GhostSolid[] | null> {
    const rows = {} as RowLists<R, GhostGuideRef>;
    for (const row of this.panel.rows) {
      const refs = this.panel.isRowShown(row) ? this.ghostRow(row) : [];
      if (!refs) {
        return null;
      }
      rows[row] = refs;
    }
    // Only a row declared to take vertices holds one (`G`).
    const request = this.ghostRequest(rows as RowGhosts<R, G>);
    if (!request) {
      return null;
    }
    const result = await fetchFeatureGhostResult(request, featureGhostScope(this.editTarget), signal);
    if (!signal.aborted && this.armed) {
      if (result.notice) {
        this.panel.setMessage(result.notice);
      }
      // The engine answered for the values on show: the edited row's own warnings are of its old ones.
      this.rowWarnings = NO_WARNINGS;
      this.previewDerived(result.solids ? result.derived : undefined);
      this.approximate = result.solids ? result.approximate ?? null : null;
      this.refusal = result.notice;
      // A stand-in says, as a warning beside it, what the build refuses.
      this.ghostWarnings = this.approximate === null ? result.warnings ?? NO_WARNINGS : [this.approximate];
    }
    return result.solids;
  }

  /**
   * A row's picks on the preview wire, in the row's order. An element of
   * the statement's own argument — a whole kept row, or one an ordered row
   * still holds among its picks — stands as what the engine resolved it to:
   * a statement by call site, a selection as its edges (curve row) or faces
   * (surface row), together in its place. Null while that is not known or
   * an operand has no such form (an expression, a guide's point) — and for
   * an empty row, unless it is optional.
   */
  private ghostRow(row: R): GhostGuideRef[] | null {
    const slot = this.panel.slot(row);
    const held = slot.picks();
    const refs: GhostGuideRef[] = [];
    const orNone = () => refs.length > 0 || this.panel.isOptional(row) ? refs : null;
    if (!('keep' in held)) {
      for (const pick of held.picks) {
        if (pick.kind === 'kept') {
          const kept = OperandRowService.keptGhostRefs(pick.ref, slot);
          if (!kept) {
            return null;
          }
          refs.push(...kept);
        } else if (pick.kind === 'object') {
          const loc = pick.row.sourceLocation;
          if (loc) {
            refs.push({ kind: 'statement', filePath: loc.filePath, line: loc.line });
          }
        } else {
          refs.push(...pick.kind === 'edges' ? [pick] : OperandRowService.entityRefs(pick.entity));
        }
      }
      return orNone();
    }
    const kept = this.sources?.[row];
    if (!kept) {
      return null;
    }
    for (const ref of kept) {
      const own = OperandRowService.keptGhostRefs(ref, slot);
      if (!own) {
        return null;
      }
      refs.push(...own);
    }
    return orNone();
  }

  /** What the engine resolved one element of the statement's argument to, on the preview wire; null when it has no form there. */
  private static keptGhostRefs(ref: SourceSlotRef | null, slot: OperandSlotControl): GhostGuideRef[] | null {
    if (ref?.kind === 'sketch') {
      return [{ kind: 'statement', filePath: ref.filePath, line: ref.line }];
    }
    if (ref?.kind === 'entities' && ref.entities.length > 0 && ref.entities.every(e => slot.takes(e.sub.type))) {
      return ref.entities.map((e): GhostGuideRef => ({ kind: e.sub.type, shapeId: e.shapeId, index: e.sub.index }));
    }
    return null;
  }

  /** The warnings the row of the statement at `target` carries in the scene on show; none when it built clean or is not there. */
  private warningsAt(target: FeatureEditTarget): readonly string[] {
    const row = this.sceneObjects.find(obj => obj.sourceLocation?.filePath === target.filePath && obj.sourceLocation.line === target.line);
    const own: unknown = row?.object?.warnings;
    return Array.isArray(own) ? own.filter((warning): warning is string => typeof warning === 'string') : NO_WARNINGS;
  }

  /** The statement's own operand texts for `row`. */
  private rowTexts(parsed: T['parsed'], row: R): string[] {
    const texts: Record<`${R}Texts`, string[]> = parsed;
    return texts[`${row}Texts`];
  }

  /** The engine's sources answer for this tool's statement. */
  private isOwnSources(result: FeatureSourcesResult): result is T['sources'] {
    return result.ok && result.feature === this.tool.kind;
  }

  /**
   * What the edited statement's operands resolve to at the boundary: the
   * kept chips light them, the preview stands on them, and a row's first
   * pick starts from them. A row already re-picked keeps its picks.
   */
  private async loadEditSources(): Promise<void> {
    const boundary = this.session.boundary;
    const parsed = this.parsed;
    if (!boundary || !parsed) {
      return;
    }
    const result = await fetchFeatureSources(boundary);
    if (!this.editTarget || this.parsed !== parsed || this.session.boundary?.index !== boundary.index) {
      return;
    }
    const own = this.isOwnSources(result) ? result : null;
    const sources = {} as RowLists<R, SourceSlotRef>;
    for (const row of this.panel.rows) {
      sources[row] = own ? own[row] : [];
    }
    this.sources = sources;
    for (const row of this.panel.rows) {
      const slot = this.panel.slot(row);
      if ('keep' in slot.picks()) {
        slot.seedKeep(this.rowTexts(parsed, row), sources[row]);
      } else {
        slot.setKeepRefs(sources[row]);
      }
    }
    this.seedSources(own);
    this.refreshHighlight();
    // The kept rows' preview reads the sources, which resolve after the
    // dialog opened — re-kick it.
    this.runner.schedulePreview();
  }

  // -------------------------------------------------------------------------
  // Viewport
  // -------------------------------------------------------------------------

  /** Hand every row the scene; answers whether an edge or a face the user picked was dropped. */
  private setRowScenes(opts: { dropEntities: boolean }): boolean {
    let dropped = false;
    for (const row of this.panel.rows) {
      dropped = this.panel.slot(row).setScene(this.sceneObjects, opts) || dropped;
    }
    for (const extra of this.extras) {
      dropped = extra.setScene(this.sceneObjects, opts) || dropped;
    }
    return dropped;
  }

  /** The viewer offers what the armed row takes, and each extra row shows or hides what only it offers. */
  private syncChannels(): void {
    if (!this.armed) {
      return;
    }
    const row = this.armedOperandRow();
    const armedExtra = this.armedExtra();
    applyPickChannels(this.viewer, row === null ? armedExtra.channels() : this.panel.slot(row).channels());
    for (const extra of this.extras) {
      extra.aim(extra === armedExtra);
    }
  }

  /**
   * Light up what the rows hold — an edge or a face as itself, a sketch or a
   * curve by its wires, a surface whole, a kept argument as what it resolved
   * to, and what an extra row on show holds — with `preview`, the picks a
   * hovered menu item would add.
   */
  private refreshHighlight(preview: SelectedEntity[] = []): void {
    if (!this.armed) {
      return;
    }
    this.syncOptions();
    const entities: SelectedEntity[] = [];
    const wireIds: string[] = [];
    const shapeIds: string[] = [];
    const planeQuadIds: string[] = [];
    // A row off show keeps what it holds, unlit.
    for (const row of this.panel.rows.filter(row => this.panel.isRowShown(row))) {
      const lit = this.panel.slot(row).highlight();
      entities.push(...lit.entities);
      wireIds.push(...lit.wireIds);
      shapeIds.push(...lit.shapeIds);
    }
    for (const row of this.panel.extraRows.filter(row => this.panel.isRowShown(row))) {
      const lit = this.tool.extraRows[row].paint();
      entities.push(...lit.entities);
      wireIds.push(...lit.wireIds);
      planeQuadIds.push(...lit.planeQuadIds);
      shapeIds.push(...lit.shapeIds ?? []);
    }
    const all = mergeUniqueEntities(entities, preview);
    if (all.length === 0 && wireIds.length === 0 && shapeIds.length === 0 && planeQuadIds.length === 0) {
      this.viewer.clearHighlight();
      return;
    }
    this.viewer.highlightEntities(all, wireIds, shapeIds, planeQuadIds);
  }

  /**
   * Draw what the preview answered — curves in the blue an applied curve
   * wears, a body that names its own kind (a thicken's solid, added or
   * removed material) as that kind — or clear it, and tell the tool what is
   * on show. What its build would warn of shows beside it; with no preview
   * on show, an edit that has had no answer yet keeps its row's own.
   */
  private drawGhost(solids: GhostSolid[] | null): void {
    if (solids) {
      this.ghost.set(solids, this.tool.ghostKind ?? 'wire');
    } else {
      this.ghost.clear();
      this.ghostWarnings = NO_WARNINGS;
      this.approximate = null;
    }
    this.panel.setWarnings(solids ? this.ghostWarnings : this.rowWarnings);
    this.previewDrawn(solids);
  }

  /**
   * The preview stops speaking for the rows — the scene under it changed,
   * or the dialog closed: it clears, and what the engine refused of it no
   * longer holds Apply back.
   */
  private dropPreview(): void {
    this.refusal = null;
    this.drawGhost(null);
  }

  /** Close what the extra rows opened over the viewport. */
  private closeExtras(): void {
    for (const extra of this.extras) {
      extra.close();
    }
  }

  /** What the rows pick one by one: "faces", "edges and faces" — and what the rows beside them say they pick ("ends"). */
  private pickedNoun(): string {
    const kinds = new Set(this.panel.rows.map(row => this.panel.slot(row).kind));
    const nouns = (['curve', 'surface'] as const).filter(kind => kinds.has(kind)).map(kind => PICKED[kind]);
    for (const extra of this.extras) {
      if (extra.pickedNoun && !nouns.includes(extra.pickedNoun)) {
        nouns.push(extra.pickedNoun);
      }
    }
    return nouns.join(' and ');
  }

  private syncLauncher(): void {
    this.launcher.setActive(this.armed);
    // An open dialog stays when the scene loses what it works on, its rows
    // emptied; its launcher stays live to close it.
    this.launcher.setDisabled(!this.available && !this.armed);
    this.hooks.onActiveChange?.();
  }
}

/** The tool answered the message blocking its request, not the request. */
function isBlocked<Q extends object>(request: Q | Blocked): request is Blocked {
  return 'error' in request;
}
