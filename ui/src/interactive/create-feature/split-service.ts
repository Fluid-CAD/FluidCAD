import {
  applySplit, applySplitEdit,
  type FeatureEditTarget, type FeatureExprValue, type FeatureRefValue, type FeatureSourcesResult, type SplitApplyOptions,
  type SplitApplyTargets, type SplitEditOptions, type SplitEditTargets, type SplitGhostRequest, type SplitGhostTargets,
  type SplitKeepSide, type SplitMode,
} from '../../api';
import { hasSolid, hasSurface, holdsSurface, modelShapeKindOf } from '../../helpers/scene-utils';
import type { SceneObjectRender } from '../../types';
import type { Navbar } from '../../ui/navbar';
import { iconUrl } from '../../ui/icon-url';
import type { Viewer } from '../../viewer';
import type { EditSessionInfo } from '../edit-session';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { choiceSeed } from './expression-rows';
import { FeatureButton, type FeatureLauncher } from './feature-button';
import {
  OperandRowService, type Blocked, type OperandRowHooks, type OperandRowSeed, type RowEdits, type RowGhosts, type RowPicks,
} from './operand-row-service';
import { SplitCutRow } from './split-cut-row';
import { KEEP_ON_SOLID_FACES, SplitPanel, type SplitKeep, type SplitOperandRow, type SplitRow } from './split-panel';

/** The parsed statement the dialog edits. */
type ParsedSplit = ParsedFeatureOf<'split'>;

/**
 * What the Split dialog reads and sends: its one operand row, the Face
 * tab's Targets, reads the statement's targets (`targetTexts`, as
 * `targetsTexts`) and what they resolve to (`targets`), and the requests
 * carry the targets of either tab.
 */
type SplitWires = {
  parsed: ParsedSplit & { targetsTexts: string[] };
  sources: Extract<FeatureSourcesResult, { feature: 'split' }>;
  create: SplitApplyOptions;
  edit: SplitEditOptions;
  ghost: SplitGhostRequest;
};

/** What the page tells the dialog beside the operand-row hooks: the file a split of every solid lands in. */
export type SplitHooks = OperandRowHooks & {
  /** The open document. */
  filePath: () => string | null;
};

/**
 * The Split button closing the transform group, as the operand-row base
 * drives its launcher: with nothing to split it leaves the bar, and the
 * transform group with it, rather than greying as a menu cell does.
 */
class SplitButton implements FeatureLauncher {
  onClick?: () => void;

  constructor(private readonly button: FeatureButton, private readonly navbar: Navbar) {
    button.onClick = () => this.onClick?.();
  }

  setActive(active: boolean): void {
    this.button.setActive(active);
  }

  setDisabled(disabled: boolean): void {
    this.navbar.setGroupVisible('transform', !disabled, 'split');
    this.button.setVisible(!disabled);
  }

  remove(): void {
    this.button.remove();
  }
}

/**
 * The Split dialog — the modifier that cuts solids, or divides faces, along
 * a cut: `split(cut, ...targets).keep(side)`. Its tabs ({@link SplitPanel})
 * say which: the Solid tab cuts the solids it names — none for every solid
 * in scope — at a plane, a flat face or a sketch line; the Face tab divides
 * the faces it names — a click on a face takes that face, of a solid or a
 * surface, a surface's timeline row the whole surface — along a plane, a
 * sketch line, a surface or a curve. Keep trims one side off: the solids
 * cut, a surface's divided faces — never a solid's faces, which it holds on
 * Both, saying why. A selection of faces made before it opens names the
 * Face tab's targets, any other selection the Solid tab's solids, and a
 * `plane()` clicked before it the cut.
 *
 * The preview draws the cut through what it reaches — a plane or a sheet as
 * a plane does, with its front arrow, a surface as its faces, a curve as a
 * wire — then what the split makes: a solid's dropped side in red, a
 * surface's kept pieces as surfaces and its dropped ones red, a solid's
 * faces divided as the edges dividing them. A cut that divides none of the
 * faces says so beside the preview; a cut the engine refuses reads as the
 * dialog's message, and Apply writes nothing until the rows change.
 *
 * A timeline double-click on a split's row reopens it over the statement,
 * on the tab of what it splits: the view rolls back to just before it, Cut
 * opens on the statement's own cut whatever its kind and Targets on its
 * targets, Keep as written — a deprecated `{ keep }` written back as the
 * `.keep()` chain — and Apply sends only what changed; the other tab's
 * Targets opens empty, and is sent whole. A timeline row lands in the armed
 * row, or in the other one when only that one takes it (a target's row
 * while Cut is armed, a `plane()`'s while Targets is). The arming, editing,
 * the preview, its warnings and refusals are the operand-row dialogs'
 * ({@link OperandRowService}).
 */
export class SplitFeatureService extends OperandRowService<SplitOperandRow, SplitRow, SplitWires, SplitPanel> {
  private readonly cut: SplitCutRow;
  private readonly filePath: () => string | null;
  /** Edit mode: what the statement splits — guessed as it opens, then as the engine says — and its targets as written. */
  private own: { mode: SplitMode; texts: string[]; refs: ParsedSplit['targetRefs'] } | null = null;
  /** Edit mode: the user chose a tab, which the engine's answer leaves alone. */
  private modeChosen = false;

  constructor(
    container: HTMLElement,
    viewer: Viewer,
    navbar: Navbar,
    hooks: SplitHooks,
  ) {
    // Split joins the transform group — the tools that reposition, reflect
    // or part existing bodies. Like the repeat group it is not `immune`: it
    // hides while the exclusive sketch toolbar owns the bar.
    const group = navbar.getGroup('transform') ?? navbar.addGroup('transform', { visible: false });
    const button = new FeatureButton(group, {
      icon: iconUrl('split'),
      label: 'Split',
      tip: 'Split solids, or divide faces',
      ariaLabel: 'Split solids, or divide faces of solids and surfaces, at a plane, along a sketch line, by a surface or along a curve',
      hidden: true,
    });
    const panel = new SplitPanel(container);
    const cut = new SplitCutRow(panel.cut, viewer);
    super(container, viewer, new SplitButton(button, navbar), hooks, panel, {
      kind: 'split',
      noun: 'split',
      create: applySplit,
      edit: applySplitEdit,
      extraRows: { solids: panel.solids, cut },
      // The cut draws as a plane, with its front arrow, unless the engine says it is a curve.
      ghostKind: 'plane',
    });
    this.cut = cut;
    this.filePath = hooks.filePath;
    panel.onModeChange = () => {
      this.modeChosen = true;
    };
  }

  /** The Cut row is armed: a `plane()` quad is its pick. */
  get isPlanePicking(): boolean {
    return this.isActive && this.panel.armedRow === 'cut';
  }

  /** A `plane()` quad clicked while Cut is armed. */
  handlePlanePick(shapeId: string): void {
    if (this.isPlanePicking) {
      this.cut.pickPlaneQuad(shapeId);
    }
  }

  /**
   * Open over a split statement, its targets read by the Face tab's
   * Targets as an operand row reads its argument.
   */
  override enterEdit(target: FeatureEditTarget, parsed: ParsedSplit, info: Omit<EditSessionInfo, 'target'>): void {
    super.enterEdit(target, { ...parsed, targetsTexts: parsed.targetTexts }, info);
  }

  /**
   * A timeline row lands in the armed row — or, when only the other row
   * takes it, in that one, which takes the border: a solid or a surface
   * can only be split, a `plane()` only cut with.
   */
  override handleTimelinePick(obj: SceneObjectRender): boolean {
    if (this.isActive) {
      const armed = this.panel.armedRow;
      const other = armed === 'cut' ? this.panel.targetsRow : 'cut';
      if (!this.offers(armed, obj) && this.offers(other, obj)) {
        this.panel.armRow(other);
      }
    }
    return super.handleTimelinePick(obj);
  }

  /** Something to split: a solid or a surface — and a blank document offers the button too (see {@link Viewer.sceneIsEmpty}). */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return hasSolid(sceneObjects) || hasSurface(sceneObjects) || this.viewer.sceneIsEmpty;
  }

  /** The cut, the tab's targets in order, the side kept, and the file a split of every solid lands in. */
  protected createRequest(rows: RowPicks<SplitOperandRow>): SplitApplyOptions | Blocked {
    const keep = this.panel.readKeep();
    if ('error' in keep) {
      return keep;
    }
    const filePath = this.filePath();
    if (!filePath) {
      return { error: 'Open a model file first.' };
    }
    const cut = this.panel.cut.createValue();
    if ('error' in cut) {
      return cut;
    }
    const targets: SplitApplyTargets = this.panel.mode === 'face'
      ? { mode: 'face', targets: rows.targets }
      : { targets: this.panel.solids.createRefs() };
    return { ...cut, ...targets, keep: keep.value, filePath };
  }

  /**
   * Only what changed: a re-picked cut — faces or edges with the session
   * boundary their selector is written against —, a changed target list
   * (the tab's, whole when the statement split the other kind), and the
   * side kept when it differs from the statement's own.
   */
  protected editRequest(rows: RowEdits<SplitOperandRow>, parsed: ParsedSplit): SplitEditOptions | Blocked {
    const keep = this.panel.readKeep();
    if ('error' in keep) {
      return keep;
    }
    const cut = this.panel.cut.editValue();
    if ('error' in cut) {
      return cut;
    }
    return {
      ...cut.value,
      ...this.editTargets(rows),
      ...(SplitFeatureService.sameKeep(keep.value, parsed.keep) ? {} : { keep: keep.value }),
      ...this.editSession(rows, cut.picksGeometry),
    };
  }

  /** The cut, the targets and the side kept, once each reads; an edit reads the bodies as of before its statement. */
  protected ghostRequest(rows: RowGhosts<SplitOperandRow>): SplitGhostRequest | null {
    const keep = this.panel.readKeep();
    const cut = this.panel.cut.ghost();
    const targets = this.ghostTargets(rows);
    if ('error' in keep || !targets || !cut) {
      return null;
    }
    const edited = this.editedStatement;
    return {
      feature: 'split',
      ...cut,
      ...targets,
      keep: keep.value,
      ...(edited ? { exclude: { filePath: edited.filePath, line: edited.line } } : {}),
    };
  }

  /**
   * The statement's own cut on a "Current" chip, its targets on the chips of
   * the tab of what it splits — as far as the scene tells before the engine
   * answers ({@link guessMode}) — and the side it keeps.
   */
  protected override seedEdit(parsed: SplitWires['parsed']): void {
    this.modeChosen = false;
    this.own = { mode: this.guessMode(parsed), texts: parsed.targetTexts, refs: parsed.targetRefs };
    this.panel.setKeep(parsed.keep);
    this.panel.cut.seedKeep(parsed.planeText);
    this.seedTargets(null);
    this.panel.setMode(this.own.mode);
  }

  /**
   * What the statement's own cut and targets resolve to — and what the cut
   * was built as — which the chips light and the preview stands on; the
   * engine says what the statement splits, which the tab follows unless the
   * user chose one.
   */
  protected override seedSources(sources: SplitWires['sources'] | null): void {
    this.panel.cut.setKeptSource(sources?.plane ?? null, sources?.cutKind ?? null);
    if (!this.own) {
      return;
    }
    const mode = sources?.mode ?? this.own.mode;
    if (mode !== this.own.mode) {
      this.own = { ...this.own, mode };
      this.seedTargets(sources);
      if (!this.modeChosen) {
        this.panel.setMode(mode);
      }
    } else if (mode === 'solid') {
      this.panel.solids.setKeptSources(sources?.targets ?? []);
    }
  }

  /** Keep holds on Both while a target of the Face tab is a face of a solid: dropping a side would open it. */
  protected override syncOptions(): void {
    this.panel.setKeepLock(this.panel.mode === 'face' && this.targetsSolidFace() ? KEEP_ON_SOLID_FACES : null);
  }

  /**
   * A `plane()` clicked before the dialog opened is its cut. A selection of
   * faces opens the Face tab on them, taken as clicks on them would be —
   * all of them or none; any other selection names the solids it is on in
   * the Solid tab.
   */
  protected override takeSeed({ seed, pendingPlaneShapeId }: OperandRowSeed): void {
    if (pendingPlaneShapeId) {
      this.panel.cut.holdPlane(pendingPlaneShapeId);
    }
    if (seed.length > 0 && seed.every(entity => entity.sub.type === 'face')) {
      this.panel.setMode('face');
      this.panel.slot('targets').takeSelection(seed);
    } else {
      this.panel.solids.takeSelection(seed);
    }
  }

  /**
   * The statement's targets on the Targets of the tab of what it splits —
   * lit as the engine resolved them (`sources`), once it answers — and the
   * other tab's Targets empty, as a new statement's.
   */
  private seedTargets(sources: SplitWires['sources'] | null): void {
    const own = this.own;
    if (!own) {
      return;
    }
    const faces = this.panel.slot('targets');
    if (own.mode === 'face') {
      faces.seedKeep(own.texts, sources?.targets ?? []);
      this.panel.solids.reset();
    } else {
      faces.reset();
      this.panel.solids.seedKeeps(own.texts, own.refs, this.editedStatement?.filePath ?? '');
      this.panel.solids.setKeptSources(sources?.targets ?? []);
    }
  }

  /**
   * What the statement splits, as the scene tells before the engine
   * answers: faces when a target is no plain name of a statement (a face
   * selection, `sp.front()`) or names one holding a surface; solids
   * otherwise — none named among them.
   */
  private guessMode(parsed: ParsedSplit): SplitMode {
    const filePath = this.editedStatement?.filePath;
    const holdsSurfaceAt = (ref: { line: number }) => this.scene.some(row => row.sourceLocation?.filePath === filePath
      && row.sourceLocation.line === ref.line && holdsSurface(row));
    return parsed.targetRefs.some(ref => ref === null || holdsSurfaceAt(ref)) ? 'face' : 'solid';
  }

  /**
   * An edit's targets, in the tab on show: the Face tab's when its row was
   * re-picked, the Solid tab's when changed — and either whole when the
   * statement split the other kind, as its row opened empty. The tab rides
   * with the list it reads.
   */
  private editTargets(rows: RowEdits<SplitOperandRow>): SplitEditTargets {
    if (this.panel.mode === 'face') {
      return rows.targets ? { mode: 'face', targets: rows.targets } : {};
    }
    const targets = this.panel.solids.editRefs();
    return targets ? { targets } : {};
  }

  /** The tab's targets on the preview wire; null while a kept one stands for nothing it can read. */
  private ghostTargets(rows: RowGhosts<SplitOperandRow>): SplitGhostTargets | null {
    if (this.panel.mode === 'face') {
      return { mode: 'face', targets: rows.targets };
    }
    const targets = this.panel.solids.ghostRefs();
    return targets ? { targets } : null;
  }

  /** A target the Face tab holds — picked, or the statement's own as the engine resolved it — is a face of a solid. */
  private targetsSolidFace(): boolean {
    return this.panel.slot('targets').highlight().entities
      .some(entity => entity.sub.type === 'face' && modelShapeKindOf(entity.shapeId, this.scene) === 'solid');
  }

  /** Whether `row` would take a timeline row. */
  private offers(row: SplitOperandRow | SplitRow, obj: SceneObjectRender): boolean {
    switch (row) {
      case 'cut':
        return this.panel.cut.offers(obj);
      case 'solids':
        return this.panel.solids.offers(obj);
      default:
        return this.panel.slot(row).offers(obj);
    }
  }

  /** The side kept is the statement's own: the same side, or the same expression (a name it refers to included). */
  private static sameKeep(keep: SplitKeep, written: SplitKeepSide | FeatureRefValue | FeatureExprValue): boolean {
    const own = choiceSeed(written);
    return typeof keep === 'string' || typeof own === 'string' ? keep === own : keep.expr === own.expr;
  }
}
