import {
  applySplit, applySplitEdit,
  type FeatureExprValue, type FeatureRefValue, type FeatureSourcesResult, type SplitApplyOptions, type SplitEditOptions,
  type SplitGhostRequest, type SplitKeepSide,
} from '../../api';
import { hasSolid, hasSurface } from '../../helpers/scene-utils';
import type { SceneObjectRender } from '../../types';
import type { Navbar } from '../../ui/navbar';
import { iconUrl } from '../../ui/icon-url';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { choiceSeed } from './expression-rows';
import { FeatureButton, type FeatureLauncher } from './feature-button';
import { OperandRowService, type Blocked, type OperandRowHooks, type OperandRowSeed } from './operand-row-service';
import { SplitCutRow } from './split-cut-row';
import { SplitPanel, type SplitKeep, type SplitRow } from './split-panel';

/** The parsed statement the dialog edits. */
type ParsedSplit = ParsedFeatureOf<'split'>;

/** What the Split dialog reads and sends: no operand rows, its Cut and Targets beside them. */
type SplitWires = {
  parsed: ParsedSplit;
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

/** The two entries the dialog opens from. */
type SplitEntry = 'split' | 'trim';

/**
 * The Split dialog's two entries, as one launcher to the operand-row base:
 * the Split button closing the transform group, on the bar while there is
 * something to split, and Surfaces › Trim, which opens the dialog with
 * Front kept. The entry the open dialog came from reads as armed; a press
 * on the other one reopens the dialog from it.
 */
class SplitEntries implements FeatureLauncher {
  onClick?: () => void;
  /** The entry the open dialog came from — the Split button, unless Trim opened it. */
  opener: SplitEntry = 'split';
  private active = false;

  constructor(
    private readonly button: FeatureButton,
    private readonly trim: FeatureLauncher,
    private readonly navbar: Navbar,
  ) {
    button.onClick = () => this.press('split');
    trim.onClick = () => this.press('trim');
  }

  setActive(active: boolean): void {
    this.active = active;
    this.button.setActive(active && this.opener === 'split');
    this.trim.setActive(active && this.opener === 'trim');
    if (!active) {
      this.opener = 'split';
    }
  }

  /** With nothing to split the button leaves the bar (and its group with it), and the Trim cell greys. */
  setDisabled(disabled: boolean): void {
    this.navbar.setGroupVisible('transform', !disabled, 'split');
    this.button.setVisible(!disabled);
    this.trim.setDisabled(disabled);
  }

  remove(): void {
    this.button.remove();
    this.trim.remove();
  }

  /** A press closes the dialog it opened, or opens it from `entry` — after closing it when the other entry had. */
  private press(entry: SplitEntry): void {
    if (this.active) {
      const from = this.opener;
      this.onClick?.();
      if (from === entry) {
        return;
      }
    }
    this.opener = entry;
    this.onClick?.();
  }
}

/**
 * The Split dialog — the modifier that parts solids and surfaces along a
 * cut: `split(cut, { keep }, ...targets)`. Its rows ({@link SplitPanel}):
 * the cut — a plane, a sketch line, a surface or a curve, picked in the
 * viewport or by its timeline row ({@link SplitCutSlotControl}) — the
 * solids and surfaces it cuts, taken whole, or none for every solid in
 * scope, and the side kept. It opens from the Split button and, with Front
 * kept, from Surfaces › Trim. A selection made before it opens names its
 * targets, and a `plane()` clicked before it its cut.
 *
 * The preview draws the cut through the bodies it reaches — a plane or a
 * sheet as a plane does, with its front arrow, a surface as its faces, a
 * curve as a wire — then the pieces: a solid's dropped side in red, a
 * surface's kept pieces as surfaces and its dropped ones red. A cut that
 * divides none of the surfaces it was given says so beside the preview; a
 * cut the engine refuses (a surface or a curve given a solid) reads as the
 * dialog's message, and Apply writes nothing until the rows change.
 *
 * A timeline double-click on a split's row reopens it over the statement:
 * the view rolls back to just before it, Cut opens on the statement's own
 * cut whatever its kind and Targets on its targets, Keep as written, and
 * Apply sends only what changed. A timeline row lands in the armed row, or
 * in the other one when only that one takes it (a solid's row while Cut is
 * armed, a `plane()`'s while Targets is). The arming, editing, the preview,
 * its warnings and refusals are the operand-row dialogs'
 * ({@link OperandRowService}), the two rows beside no operand rows.
 */
export class SplitFeatureService extends OperandRowService<never, SplitRow, SplitWires, SplitPanel> {
  private readonly cut: SplitCutRow;
  private readonly entries: SplitEntries;
  private readonly filePath: () => string | null;

  constructor(
    container: HTMLElement,
    viewer: Viewer,
    navbar: Navbar,
    /** The Surfaces menu's Trim cell. */
    trim: FeatureLauncher,
    hooks: SplitHooks,
  ) {
    // Split joins the transform group — the tools that reposition, reflect
    // or part existing bodies. Like the repeat group it is not `immune`: it
    // hides while the exclusive sketch toolbar owns the bar.
    const group = navbar.getGroup('transform') ?? navbar.addGroup('transform', { visible: false });
    const button = new FeatureButton(group, {
      icon: iconUrl('split'),
      label: 'Split',
      tip: 'Split solids and surfaces',
      ariaLabel: 'Split solids and surfaces at a plane, along a sketch line, by a surface or along a curve',
      hidden: true,
    });
    const entries = new SplitEntries(button, trim, navbar);
    const panel = new SplitPanel(container);
    const cut = new SplitCutRow(panel.cut, viewer);
    super(container, viewer, entries, hooks, panel, {
      kind: 'split',
      noun: 'split',
      create: applySplit,
      edit: applySplitEdit,
      extraRows: { cut, targets: panel.targets },
      // The cut draws as a plane, with its front arrow, unless the engine says it is a curve.
      ghostKind: 'plane',
    });
    this.cut = cut;
    this.entries = entries;
    this.filePath = hooks.filePath;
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

  /** Opened from Surfaces › Trim, the dialog keeps the front side. */
  override enter(): void {
    super.enter();
    if (this.isActive && this.entries.opener === 'trim') {
      this.panel.setKeep('front');
    }
  }

  /**
   * A timeline row lands in the armed row — or, when only the other row
   * takes it, in that one, which takes the border: a solid can only be cut,
   * a `plane()` only cut with.
   */
  override handleTimelinePick(obj: SceneObjectRender): boolean {
    if (this.isActive) {
      const armed = this.panel.armedRow;
      const other: SplitRow = armed === 'cut' ? 'targets' : 'cut';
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

  /** The cut, the targets in order, the side kept, and the file a split of every solid lands in. */
  protected createRequest(): SplitApplyOptions | Blocked {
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
    return { ...cut, targets: this.panel.targets.createRefs(), keep: keep.value, filePath };
  }

  /**
   * Only what changed: a re-picked cut — faces or edges with the session
   * boundary their selector is written against —, a changed target list,
   * and the side kept when it differs from the statement's own.
   */
  protected editRequest(_rows: object, parsed: ParsedSplit): SplitEditOptions | Blocked {
    const keep = this.panel.readKeep();
    if ('error' in keep) {
      return keep;
    }
    const cut = this.panel.cut.editValue();
    if ('error' in cut) {
      return cut;
    }
    const targets = this.panel.targets.editRefs();
    return {
      ...cut.value,
      ...(SplitFeatureService.sameKeep(keep.value, parsed.keep) ? {} : { keep: keep.value }),
      ...(targets ? { targets } : {}),
      ...this.editSession({}, cut.picksGeometry),
    };
  }

  /** The cut, the targets and the side kept, once each reads; an edit reads the bodies as of before its statement. */
  protected ghostRequest(): SplitGhostRequest | null {
    const keep = this.panel.readKeep();
    const targets = this.panel.targets.ghostRefs();
    const cut = this.panel.cut.ghost();
    if ('error' in keep || !targets || !cut) {
      return null;
    }
    const edited = this.editedStatement;
    return {
      feature: 'split',
      ...cut,
      keep: keep.value,
      targets,
      ...(edited ? { exclude: { filePath: edited.filePath, line: edited.line } } : {}),
    };
  }

  /** The statement's own cut on a "Current" chip, its targets on chips of their own, and the side it keeps. */
  protected override seedEdit(parsed: ParsedSplit): void {
    this.panel.setKeep(parsed.keep);
    this.panel.cut.seedKeep(parsed.planeText);
    this.panel.targets.seedKeeps(parsed.targetTexts, parsed.targetRefs, this.editedStatement?.filePath ?? '');
  }

  /** What the statement's own cut and targets resolve to — and what the cut was built as — which the chips light and the preview stands on. */
  protected override seedSources(sources: SplitWires['sources'] | null): void {
    this.panel.cut.setKeptSource(sources?.plane ?? null, sources?.cutKind ?? null);
    this.panel.targets.setKeptSources(sources?.targets ?? []);
  }

  /** A `plane()` clicked before the dialog opened is its cut, and Targets takes the border; the bodies selected are its targets. */
  protected override takeSeed({ seed, pendingPlaneShapeId }: OperandRowSeed): void {
    if (pendingPlaneShapeId && this.panel.cut.holdPlane(pendingPlaneShapeId)) {
      this.panel.armRow('targets');
    }
    this.panel.targets.takeSelection(seed);
  }

  /** Whether `row` would take a timeline row. */
  private offers(row: SplitRow, obj: SceneObjectRender): boolean {
    return row === 'cut' ? this.panel.cut.offers(obj) : this.panel.targets.offers(obj);
  }

  /** The side kept is the statement's own: the same side, or the same expression (a name it refers to included). */
  private static sameKeep(keep: SplitKeep, written: SplitKeepSide | FeatureRefValue | FeatureExprValue): boolean {
    const own = choiceSeed(written);
    return typeof keep === 'string' || typeof own === 'string' ? keep === own : keep.expr === own.expr;
  }
}
