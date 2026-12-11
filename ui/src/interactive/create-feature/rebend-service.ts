import {
  applyRebend, applyRebendEdit,
  type FeatureSourcesResult, type RebendApplyOptions, type RebendEditOptions, type RebendGhostRequest,
} from '../../api';
import type { SceneObjectRender } from '../../types';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { OperandRowService, type Blocked, type OperandRowHooks } from './operand-row-service';
import { RebendPanel, type RebendRow } from './rebend-panel';
import { EMPTY_UNBEND } from './unbend-choice-row';

/** The parsed statement the dialog edits. */
type ParsedRebend = ParsedFeatureOf<'rebend'>;

/** What the Rebend dialog reads and sends: no operand rows, its unbend beside them. */
type RebendWires = {
  parsed: ParsedRebend;
  sources: Extract<FeatureSourcesResult, { feature: 'rebend' }>;
  create: RebendApplyOptions;
  edit: RebendEditOptions;
  ghost: RebendGhostRequest;
};

/**
 * The sheet metal Rebend dialog, opened from the Sheet Metal menu:
 * `rebend(ub)` folds back the bends an unbend laid flat, the unbend bound
 * to its variable. Its row ({@link RebendPanel}) chooses the unbend among
 * those no rebend folds back yet, the nearest by default; the cell is off
 * while the scene holds none.
 *
 * The part previews folded back as the build folds it; an engine refusal
 * (the flattened bends replaced since, a folded side running into the
 * part) shows in the dialog in the build's words. A timeline double-click
 * reopens the dialog over the statement on its own unbend.
 */
export class RebendFeatureService extends OperandRowService<never, RebendRow, RebendWires, RebendPanel> {
  constructor(
    container: HTMLElement,
    viewer: Viewer,
    launcher: FeatureLauncher = detachedLauncher(),
    hooks: OperandRowHooks = {},
  ) {
    const panel = new RebendPanel(container);
    super(container, viewer, launcher, hooks, panel, {
      kind: 'rebend',
      noun: 'rebend',
      create: applyRebend,
      edit: applyRebendEdit,
      extraRows: { unbend: panel.unbend },
      ghostKind: 'add',
    });
  }

  /** A rebend folds back an unbend: one no rebend folds back yet is all the launcher asks of the scene. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return sceneObjects.some(obj => obj.type === 'unbend' && obj.object?.open === true);
  }

  /** The chosen unbend. */
  protected createRequest(): RebendApplyOptions | Blocked {
    const unbend = this.panel.unbend.createValue();
    return unbend ? { unbend } : { error: EMPTY_UNBEND };
  }

  /** Another unbend, or nothing while the statement keeps its own. */
  protected editRequest(): RebendEditOptions | Blocked {
    const unbend = this.panel.unbend.editValue();
    return { ...(unbend ? { unbend } : {}), ...this.editSession({}) };
  }

  /** The unbend the preview folds back; an edit reads the part as of before its statement. */
  protected ghostRequest(): RebendGhostRequest | null {
    const unbend = this.panel.unbend.ghost();
    if (!unbend) {
      return null;
    }
    const edited = this.editedStatement;
    return {
      feature: 'rebend',
      unbend,
      ...(edited ? { exclude: { filePath: edited.filePath, line: edited.line } } : {}),
    };
  }

  /** The statement's own unbend, as "Current: …" until the engine names it. */
  protected override seedEdit(parsed: ParsedRebend): void {
    this.panel.unbend.seedKeep(parsed.unbendText, this.editedStatement!);
  }

  /** The unbend the statement folds back, which the row then offers by its name. */
  protected override seedSources(sources: RebendWires['sources'] | null): void {
    this.panel.unbend.setKeptSource(sources?.unbend ?? null);
  }
}
