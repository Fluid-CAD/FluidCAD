import {
  applyJog, applyJogEdit,
  type FeatureScalarValue, type FeatureSourcesResult, type GhostOperandRef, type GhostSolid,
  type JogApplyOptions, type JogEditOptions, type JogGhostRequest, type OperandInputRef,
} from '../../api';
import { hasSolid } from '../../helpers/scene-utils';
import type { SceneObjectRender, SourceLocation } from '../../types';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { BendFeatureService } from './bend-service';
import type { BendLineFrame, BendSideHost } from './bend-side-overlay';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { FlangeFeatureService, type FlangeHooks } from './flange-service';
import { DEFAULT_ANGLE } from './flange-panel';
import { JogPanel, ONE_LINE, type JogRow } from './jog-panel';
import { OperandRowService, type Blocked, type RowEdits, type RowLists } from './operand-row-service';
import { scopePartLocation } from './scope-targets';
import type { TabPlace } from './tab-service';

/** The parsed statement the dialog edits. */
type ParsedJog = ParsedFeatureOf<'jog'>;

/** What the Jog dialog reads and sends, each with its line row. */
type JogWires = {
  parsed: ParsedJog;
  sources: Extract<FeatureSourcesResult, { feature: 'jog' }>;
  create: JogApplyOptions;
  edit: JogEditOptions;
  ghost: JogGhostRequest;
};

/** What the page tells the dialog beside the operand-row hooks: the rules a jog follows, as a flange's. */
export type JogHooks = FlangeHooks;

/**
 * The sheet metal Jog dialog, opened from the Sheet Metal menu:
 * `jog(line, offset)`, a step in a flat wall along a line drawn on it — two
 * opposite bends of the same radius and angle with a short middle wall, so
 * the far side ends up parallel, shifted by the offset. Its Line row
 * ({@link JogPanel}) takes a line of a sketch drawn on a wall's face — a
 * click on the sketch's wire is that one line, written through its sketch
 * (`s.geometries.l1`) —, a curve lying on the wall, or a straight edge; a
 * jog takes one, and a second is refused at Apply ({@link ONE_LINE}). The
 * rest are the jog's options: the offset and what it is measured between,
 * the angle and its side, the side that stays, whether material is
 * preserved or the far side keeps its place, and this jog's own radius and
 * K-factor over the rules'. A part must state sheet metal rules before it
 * can take a jog ({@link FlangeFeatureService.NEEDS_RULES}); the dialog
 * shows their thickness and, in the fields that override them, what they
 * give the jog.
 *
 * Once a line is picked and the fields read, the step previews as the build
 * makes it, and an engine refusal (an offset too small for the two bends, a
 * jog that runs off its wall) shows in the dialog. Each preview also
 * answers the line as the build read it ({@link getLineFrames}), as a
 * bend's does: the arrow on the model ({@link BendSideOverlay}) points from
 * the line to the side that stays, and a click on it keeps the other side
 * ({@link toggleKeep}); and the bound the offset must stay above for these
 * bends shows under the Offset field.
 *
 * A timeline double-click on a jog's row reopens it over the statement:
 * the view rolls back to just before it, Line opens on the statement's line
 * a pick replaces, the offset and the options as written, and Apply
 * restates them all — a hand-written statement's chains come back in
 * canonical order, its `.rules(…)` and its name as written. The rows, the
 * gestures, editing and the preview are the operand-row dialogs'
 * ({@link OperandRowService}).
 */
export class JogFeatureService extends OperandRowService<JogRow, never, JogWires, JogPanel> implements BendSideHost {
  /**
   * The line changed: a preview answered and drew (`getLineFrames` what it
   * read), or the preview was cleared — the dialog closed, the line was
   * taken out, the engine refused the values — and there is none.
   */
  onFrameChanged?: () => void;

  private readonly rules: JogHooks;
  /** The line the last preview answered, waiting for it to be drawn. */
  private answered: BendLineFrame[] = [];
  /** The smallest offset the last preview answered, waiting for it to be drawn. */
  private answeredMinimum: number | null = null;
  /** The line of the preview on show. */
  private frames: BendLineFrame[] = [];

  constructor(
    container: HTMLElement,
    viewer: Viewer,
    launcher: FeatureLauncher = detachedLauncher(),
    hooks: JogHooks = {},
  ) {
    const panel = new JogPanel(container);
    super(container, viewer, launcher, hooks, panel, {
      kind: 'jog',
      noun: 'jog',
      create: applyJog,
      edit: applyJogEdit,
      extraRows: {},
      ghostKind: 'add',
    });
    this.rules = hooks;
    panel.onEditRules = () => {
      const place = this.place();
      this.exit();
      this.rules.onEditRules?.(place);
    };
  }

  /** The line of the preview on show as the build read it: where the arrow stands and the side it points to. None while no preview is on show. */
  getLineFrames(): readonly BendLineFrame[] {
    return this.frames;
  }

  /** The arrow on the model was clicked: keep the other side, and preview again. */
  toggleKeep(): void {
    if (this.isActive) {
      this.panel.toggleKeep();
    }
  }

  /** A jog steps a wall: a solid is all the launcher asks of the scene. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return hasSolid(sceneObjects);
  }

  /** The line and every option; a second line is refused, as the server would. */
  protected createRequest(rows: RowLists<JogRow, OperandInputRef>): JogApplyOptions | Blocked {
    if (rows.line.length > 1) {
      return { error: ONE_LINE };
    }
    const values = this.panel.read();
    return 'error' in values ? values : { ...values, ...rows };
  }

  /** The offset and every option restated — the server rewrites every chain from them —, and the line once it is re-picked: one. */
  protected editRequest(rows: RowEdits<JogRow>, _parsed: ParsedJog): JogEditOptions | Blocked {
    if (rows.line && rows.line.length > 1) {
      return { error: ONE_LINE };
    }
    const values = this.panel.read();
    return 'error' in values ? values : { ...values, ...rows, ...this.editSession(rows) };
  }

  /**
   * The line and the values once they all read, the angle 90 where the
   * field is blank; an edit reads the line and the wall as of before its
   * statement, which took the one and stepped the other.
   */
  protected ghostRequest(rows: RowLists<JogRow, GhostOperandRef>): JogGhostRequest | null {
    const values = this.panel.read();
    if ('error' in values || rows.line.length !== 1) {
      return null;
    }
    const edited = this.editedStatement;
    return {
      feature: 'jog',
      line: rows.line,
      offset: values.offset,
      measure: values.measure,
      angle: values.angle ?? DEFAULT_ANGLE,
      flip: values.flip,
      keep: values.keep,
      fixedLength: values.fixedLength,
      radius: values.radius,
      kFactor: values.kFactor,
      ...(edited ? { exclude: { filePath: edited.filePath, line: edited.line } } : {}),
    };
  }

  /** The offset and the options as written. */
  protected override seedEdit(parsed: ParsedJog): void {
    this.panel.seedOptions(parsed);
  }

  /** The line picked says which part the statement lands in, and so whose rules the dialog shows. */
  protected override syncOptions(): void {
    const rules = this.rules.rulesFor?.(this.place()) ?? null;
    this.panel.setRules(rules ? FlangeFeatureService.rulesShown(rules) : null);
  }

  /** The line as the build read it — a bend's frame, one line — and the smallest offset of this measure, angle and radius. */
  protected override previewDerived(derived: Record<string, FeatureScalarValue> | undefined): void {
    this.answered = BendFeatureService.framesOf(derived);
    const minimum = derived?.minimum;
    this.answeredMinimum = typeof minimum === 'number' && Number.isFinite(minimum) ? minimum : null;
  }

  /** The arrow and the smallest offset follow the preview on show: what its answer read, or none once it is cleared. */
  protected override previewDrawn(solids: GhostSolid[] | null): void {
    this.frames = solids ? this.answered : [];
    this.panel.setMinimum(solids ? this.answeredMinimum : null);
    if (!solids) {
      this.answered = [];
      this.answeredMinimum = null;
    }
    this.onFrameChanged?.();
  }

  /** Where the jog is, for whoever knows the rules: the edited statement itself, or the part a new one lands in — its line's. */
  private place(): TabPlace {
    const edited = this.editedStatement;
    return edited ? { statement: edited } : { part: scopePartLocation(this.pickedAt(), this.scene) };
  }

  /** The statement that drew the line picked, or made the body its edge is on; null while the row picked none. */
  private pickedAt(): SourceLocation | null {
    const held = this.panel.slot('line').picks();
    const first = 'keep' in held ? undefined : held.picks[0];
    if (!first || first.kind === 'kept') {
      return null;
    }
    if (first.kind === 'object') {
      return (first.sketch ?? first.row).sourceLocation ?? null;
    }
    const shapeId = first.kind === 'entity' ? first.entity.shapeId : first.shapeId;
    return this.scene.find(obj => obj.sceneShapes?.some(shape => shape.shapeId === shapeId))?.sourceLocation ?? null;
  }
}
