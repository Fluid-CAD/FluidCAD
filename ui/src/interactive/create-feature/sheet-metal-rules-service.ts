import {
  applySheetMetalRules, applySheetMetalRulesEdit, FeatureEditTarget, ParsedFeatureStatement,
  SheetMetalRulesApplyOptions,
} from '../../api';
import { SceneObjectRender } from '../../types';
import { Viewer } from '../../viewer';
import type { FeatureDialogExit } from '../feature-dialog-registry';
import { ApplyRunner } from './apply-runner';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { refreshScopeVariables } from './option-relabeler';
import { SheetMetalRulesPanel } from './sheet-metal-rules-panel';
import { SketchUISuspender } from './sketch-suspender';

/** The type of a `sheetMetal()` statement's timeline row. */
export const SHEET_METAL_RULES_ROW = 'sheet-metal-rules';

/**
 * The sheet metal Rules dialog: `sheetMetal(thickness)` and its chained
 * rules. It names no geometry, so it takes no picks and draws no preview in
 * the viewport: the statement preview is the whole of what Apply writes.
 *
 * Editing a statement leaves the model as it is: nothing is picked, so the
 * build is not paused at the statement and the view is not rolled back to
 * before it, as the dialogs that pick geometry do. The rebuild that follows
 * Apply is the result.
 *
 * A part states its rules once, as a rule. So the launcher — the Rules cell
 * of the toolbar's Sheet Metal menu — edits the rules the part already has
 * (the last such statement of the active part) and writes a new statement,
 * at the top of the part, only when it has none. A rules row's double-click
 * opens the same dialog over that row.
 */
export class SheetMetalRulesService {
  private panel: SheetMetalRulesPanel;
  private launcher: FeatureLauncher;
  private armed = false;
  private sceneObjects: SceneObjectRender[] = [];
  /** Statement being edited in place, or null for a new one. */
  private editTarget: FeatureEditTarget | null = null;
  /** The edited statement as the dialog read it: an Apply over a statement that changed since is refused. */
  private expectedStatement: string | undefined;
  private sketchUI: SketchUISuspender;
  private runner: ApplyRunner<SheetMetalRulesApplyOptions>;

  constructor(
    container: HTMLElement,
    viewer: Viewer,
    launcher: FeatureLauncher = detachedLauncher(),
    private hooks: {
      onEnter?: () => void;
      /** Armed or disarmed — lets the Sketch button owner re-check `isActive`. */
      onActiveChange?: () => void;
      onSuspendSketchUI?: () => void;
      onResumeSketchUI?: () => void;
      /** Open the edit dialog of an existing rules row, as its double-click does. */
      onEditRow?: (row: SceneObjectRender) => void;
      /** Where the active part's `part()` statement is; null with no part active. A new statement is written into that part. */
      activePart?: () => { filePath?: string; line: number } | null;
    } = {},
  ) {
    this.launcher = launcher;
    this.launcher.onClick = () => {
      if (this.armed) {
        this.exit();
        return;
      }
      const existing = this.existingRules();
      if (existing && this.hooks.onEditRow) {
        this.hooks.onEditRow(existing);
      } else {
        this.enter();
      }
    };
    this.sketchUI = new SketchUISuspender(viewer, hooks);

    this.panel = new SheetMetalRulesPanel(container);
    this.panel.onApply = () => void this.runner.apply();
    this.panel.onExit = () => this.exit();
    this.panel.onChange = () => {
      this.panel.setMessage(null);
      this.runner.schedulePreview();
    };

    this.runner = new ApplyRunner({
      panel: this.panel,
      isArmed: () => this.armed,
      build: () => this.buildRequest(),
      send: (request, extras) => this.editTarget
        ? applySheetMetalRulesEdit(this.editTarget, {
          ...request, ...extras, expectedStatement: this.expectedStatement,
        })
        : applySheetMetalRules({ ...request, ...extras }),
      onApplied: () => this.exit({ applied: true }),
      failMessage: () => this.editTarget ? 'Could not apply the edit.' : 'Could not write the rules.',
    });
  }

  get isActive(): boolean {
    return this.armed;
  }

  /** Never: an edit here holds no pause on the build and no rolled-back view for another dialog to take over. */
  get isEditing(): boolean {
    return false;
  }

  /** True while the open dialog has suspended sketch editing. */
  get sketchUISuspended(): boolean {
    return this.sketchUI.suspended;
  }

  /**
   * Every render lands here: the rows the launcher looks for existing rules
   * in. An open edit whose statement the render no longer holds closes.
   */
  handleSceneRendered(sceneObjects: SceneObjectRender[], _stop: number, isRollback: boolean): void {
    if (isRollback) {
      return;
    }
    this.sceneObjects = sceneObjects;
    if (this.armed && this.editTarget && !this.rowAt(this.editTarget)) {
      this.exit();
    }
  }

  /** Open for a new statement. */
  enter(): void {
    if (this.armed) {
      return;
    }
    this.hooks.onEnter?.();
    this.armed = true;
    this.editTarget = null;
    this.expectedStatement = undefined;
    this.syncLauncher();
    void this.refreshScopeVariables();
    this.panel.show();
    this.runner.schedulePreview();
  }

  /** Open over an existing `sheetMetal()` statement (its row's double-click, or the launcher when the part has one). */
  enterEdit(
    target: FeatureEditTarget,
    parsed: Extract<ParsedFeatureStatement, { feature: 'sheet-metal-rules' }>,
    info: { expectedStatement?: string },
  ): void {
    if (this.armed) {
      this.exit();
    }
    this.hooks.onEnter?.();
    this.armed = true;
    this.editTarget = target;
    this.expectedStatement = info.expectedStatement;
    this.syncLauncher();
    this.sketchUI.suspend();
    void this.refreshScopeVariables();
    const { feature: _feature, ...values } = parsed;
    this.panel.showEdit(values);
    this.runner.schedulePreview();
  }

  /** Close the dialog; `applied` when the statement was just written and a render follows. */
  exit(opts: FeatureDialogExit & { applied?: boolean } = {}): void {
    if (!this.armed) {
      return;
    }
    this.armed = false;
    this.editTarget = null;
    this.expectedStatement = undefined;
    this.syncLauncher();
    this.runner.cancelPreview();
    this.panel.hide();
    // The render an apply triggers re-enters the sketch by itself; a cancel has none coming.
    this.sketchUI.resume(!opts.applied);
  }

  /** Whether the part a new statement would land in states sheet metal rules: a sheet metal part. */
  get partStatesRules(): boolean {
    return this.existingRules() !== null;
  }

  /**
   * Whether the statement at `target` is written in a sheet metal part: the
   * part holding its row states rules, or the file's top level does for a
   * statement no part holds. A statement the scene shows no row for is read
   * as a new one would be ({@link partStatesRules}).
   */
  statesRulesAround(target: { filePath?: string; line: number }): boolean {
    return this.rulesAround(target) !== null;
  }

  /** The rules the statement at `target` follows, read as {@link statesRulesAround} reads them; null when there are none. */
  rulesAround(target: { filePath?: string; line: number }): SceneObjectRender | null {
    const row = this.sceneObjects.find(candidate => candidate.type !== SHEET_METAL_RULES_ROW
      && candidate.sourceLocation?.line === target.line
      && (target.filePath === undefined || candidate.sourceLocation.filePath === target.filePath));
    if (!row) {
      return this.existingRules();
    }
    const byId = new Map(this.sceneObjects.filter(candidate => candidate.id != null).map(candidate => [candidate.id, candidate]));
    let part: SceneObjectRender | undefined = row;
    while (part && part.type !== 'part') {
      part = part.parentId != null ? byId.get(part.parentId) : undefined;
    }
    return this.lastRulesIn(part?.id ?? null);
  }

  /** The row of the statement at `target`, if the scene still holds one. */
  private rowAt(target: FeatureEditTarget): SceneObjectRender | null {
    return this.sceneObjects.find(row => row.type === SHEET_METAL_RULES_ROW
      && row.sourceLocation?.line === target.line
      && row.sourceLocation?.filePath === target.filePath) ?? null;
  }

  /**
   * The rules a statement written in `part` follows: the last `sheetMetal()`
   * row that part holds, or the file's top level for null. Null when it
   * states none, or when the scene shows no such part.
   */
  rulesInPart(part: { filePath?: string; line: number } | null): SceneObjectRender | null {
    const scope = part ? this.partRowAt(part)?.id : null;
    return scope === undefined ? null : this.lastRulesIn(scope);
  }

  /**
   * The rules the launcher edits: the last `sheetMetal()` row on screen that
   * a statement of this file wrote — in the active part when there is one,
   * since that is where a new statement would go.
   */
  private existingRules(): SceneObjectRender | null {
    return this.lastRulesIn(this.scopeOfNewStatement());
  }

  /** The last rules row a statement of this file wrote under `scope` (a part's id, null for the top level), or anywhere for undefined. */
  private lastRulesIn(scope: string | null | undefined): SceneObjectRender | null {
    for (let i = this.sceneObjects.length - 1; i >= 0; i--) {
      const row = this.sceneObjects[i];
      if (row.type !== SHEET_METAL_RULES_ROW || !row.sourceLocation || row.package != null) {
        continue;
      }
      if (scope === undefined || (row.parentId ?? null) === scope) {
        return row;
      }
    }
    return null;
  }

  /** The row of the `part()` statement at `part`, if the scene shows it. */
  private partRowAt(part: { filePath?: string; line: number }): SceneObjectRender | undefined {
    return this.sceneObjects.find(candidate => candidate.type === 'part'
      && candidate.sourceLocation?.line === part.line
      && (part.filePath === undefined || candidate.sourceLocation.filePath === part.filePath));
  }

  /**
   * The row a new statement would be written under: the active part's id,
   * null for the file's top level, undefined when the page does not say
   * (every rules row then counts).
   */
  private scopeOfNewStatement(): string | null | undefined {
    if (!this.hooks.activePart) {
      return undefined;
    }
    const part = this.hooks.activePart();
    if (!part) {
      return null;
    }
    return this.partRowAt(part)?.id ?? undefined;
  }

  private async refreshScopeVariables(): Promise<void> {
    const line = this.editTarget?.line ?? null;
    await refreshScopeVariables(line, this.panel,
      () => this.armed && (this.editTarget?.line ?? null) === line);
  }

  /** The request for the current form state, or the message blocking it. */
  private buildRequest(): SheetMetalRulesApplyOptions | { error: string } {
    return this.panel.values();
  }

  private syncLauncher(): void {
    this.launcher.setActive(this.armed);
    this.hooks.onActiveChange?.();
  }
}
