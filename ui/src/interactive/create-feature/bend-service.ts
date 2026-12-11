import {
  applyBend, applyBendEdit,
  type BendApplyOptions, type BendEditOptions, type BendGhostRequest, type FeatureScalarValue,
  type FeatureSourcesResult, type GhostOperandRef, type GhostSolid, type OperandInputRef,
} from '../../api';
import { hasSolid } from '../../helpers/scene-utils';
import type { SceneObjectRender, SourceLocation } from '../../types';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { BendPanel, type BendRow } from './bend-panel';
import type { BendLineFrame } from './bend-side-overlay';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { FlangeFeatureService, type FlangeHooks } from './flange-service';
import { DEFAULT_ANGLE } from './flange-panel';
import { OperandRowService, type Blocked, type RowEdits, type RowLists } from './operand-row-service';
import { scopePartLocation } from './scope-targets';
import type { TabPlace } from './tab-service';

/** The parsed statement the dialog edits. */
type ParsedBend = ParsedFeatureOf<'bend'>;

/** What the Bend dialog reads and sends, each with its lines row. */
type BendWires = {
  parsed: ParsedBend;
  sources: Extract<FeatureSourcesResult, { feature: 'bend' }>;
  create: BendApplyOptions;
  edit: BendEditOptions;
  ghost: BendGhostRequest;
};

/** What the page tells the dialog beside the operand-row hooks: the rules a bend follows, as a flange's. */
export type BendHooks = FlangeHooks;

/**
 * The sheet metal Bend dialog, opened from the Sheet Metal menu:
 * `bend(lines)`, a flat wall folded along each line drawn on it — material
 * folded, not added, so the flat pattern stays as it was. Its Lines row
 * ({@link BendPanel}) takes a line of a sketch drawn on a wall's face — a
 * click on the sketch's wire is that one line, written through its sketch
 * (`s.geometries.l1`) —, a curve lying on the wall, or a straight edge;
 * several lines each get a bend, alike. The rest are the bend's options:
 * the angle and its side, the side that stays, where the bend sits on the
 * line, and this bend's own radius and K-factor over the rules'. A part
 * must state sheet metal rules before it can take a bend
 * ({@link FlangeFeatureService.NEEDS_RULES}); the dialog shows their
 * thickness and, in the fields that override them, what they give the bend.
 *
 * Once a line is picked and the fields read, the folds preview as the
 * build makes them, and an engine refusal (a line that does not cross the
 * wall, a bend too near an edge) shows in the dialog. Each preview also
 * answers every line as the build read it ({@link getLineFrames}): the
 * arrow on the model ({@link BendSideOverlay}) points from each line to the
 * side that stays, and a click on it keeps the other side
 * ({@link toggleKeep}).
 *
 * A timeline double-click on a bend's row reopens it over the statement:
 * the view rolls back to just before it, Lines opens on a "Current" chip a
 * pick replaces, the options as written, and Apply restates them all — a
 * hand-written statement's chains come back in canonical order, its
 * `.rules(…)` and its name as written. The rows, the gestures, editing and
 * the preview are the operand-row dialogs' ({@link OperandRowService}).
 */
export class BendFeatureService extends OperandRowService<BendRow, never, BendWires, BendPanel> {
  /**
   * The lines changed: a preview answered and drew (`getLineFrames` what it
   * read), or the preview was cleared — the dialog closed, the line was
   * taken out, the engine refused the values — and there are none.
   */
  onFrameChanged?: () => void;

  private readonly rules: BendHooks;
  /** The lines the last preview answered, waiting for it to be drawn. */
  private answered: BendLineFrame[] = [];
  /** The lines of the preview on show. */
  private frames: BendLineFrame[] = [];

  constructor(
    container: HTMLElement,
    viewer: Viewer,
    launcher: FeatureLauncher = detachedLauncher(),
    hooks: BendHooks = {},
  ) {
    const panel = new BendPanel(container);
    super(container, viewer, launcher, hooks, panel, {
      kind: 'bend',
      noun: 'bend',
      create: applyBend,
      edit: applyBendEdit,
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

  /** Each line of the preview on show as the build read it: where the arrow stands and the side it points to. None while no preview is on show. */
  getLineFrames(): readonly BendLineFrame[] {
    return this.frames;
  }

  /** The arrow on the model was clicked: keep the other side, and preview again. */
  toggleKeep(): void {
    if (this.isActive) {
      this.panel.toggleKeep();
    }
  }

  /** A bend folds a wall: a solid is all the launcher asks of the scene. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return hasSolid(sceneObjects);
  }

  /** The lines and every option. */
  protected createRequest(rows: RowLists<BendRow, OperandInputRef>): BendApplyOptions | Blocked {
    const values = this.panel.read();
    return 'error' in values ? values : { ...values, ...rows };
  }

  /** Every option restated — the server rewrites every chain from them —, and the lines once they are re-picked. */
  protected editRequest(rows: RowEdits<BendRow>, _parsed: ParsedBend): BendEditOptions | Blocked {
    const values = this.panel.read();
    return 'error' in values ? values : { ...values, ...rows, ...this.editSession(rows) };
  }

  /**
   * The lines and the values once they all read, the angle 90 where the
   * field is blank; an edit reads the lines and the wall as of before its
   * statement, which took the one and folded the other.
   */
  protected ghostRequest(rows: RowLists<BendRow, GhostOperandRef>): BendGhostRequest | null {
    const values = this.panel.read();
    if ('error' in values) {
      return null;
    }
    const edited = this.editedStatement;
    return {
      feature: 'bend',
      ...rows,
      angle: values.angle ?? DEFAULT_ANGLE,
      flip: values.flip,
      keep: values.keep,
      align: values.align,
      radius: values.radius,
      kFactor: values.kFactor,
      ...(edited ? { exclude: { filePath: edited.filePath, line: edited.line } } : {}),
    };
  }

  /** The options as written. */
  protected override seedEdit(parsed: ParsedBend): void {
    this.panel.seedOptions(parsed);
  }

  /** The line picked says which part the statement lands in, and so whose rules the dialog shows. */
  protected override syncOptions(): void {
    const rules = this.rules.rulesFor?.(this.place()) ?? null;
    this.panel.setRules(rules ? FlangeFeatureService.rulesShown(rules) : null);
  }

  protected override previewDerived(derived: Record<string, FeatureScalarValue> | undefined): void {
    this.answered = BendFeatureService.framesOf(derived);
  }

  /** The arrows follow the preview on show: the lines its answer read, or none once it is cleared. */
  protected override previewDrawn(solids: GhostSolid[] | null): void {
    this.frames = solids ? this.answered : [];
    if (!solids) {
      this.answered = [];
    }
    this.onFrameChanged?.();
  }

  /** Where the bend is, for whoever knows the rules: the edited statement itself, or the part a new one lands in — its first line's. */
  private place(): TabPlace {
    const edited = this.editedStatement;
    return edited ? { statement: edited } : { part: scopePartLocation(this.pickedAt(), this.scene) };
  }

  /** The statement that drew the first line picked, or made the body its edge is on; null while the row picked none. */
  private pickedAt(): SourceLocation | null {
    const held = this.panel.slot('lines').picks();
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

  /** Each line a preview's `derived` carries, in its order; none for an answer without them. */
  static framesOf(derived: Record<string, FeatureScalarValue> | undefined): BendLineFrame[] {
    const count = derived?.lineCount;
    if (!derived || typeof count !== 'number') {
      return [];
    }
    const frames: BendLineFrame[] = [];
    for (let at = 0; at < count; at++) {
      const read = (name: string): number | null => {
        const value = derived[`line${at}.${name}`];
        return typeof value === 'number' && Number.isFinite(value) ? value : null;
      };
      const triple = (name: string): [number, number, number] | null => {
        const [x, y, z] = [read(`${name}X`), read(`${name}Y`), read(`${name}Z`)];
        return x === null || y === null || z === null ? null : [x, y, z];
      };
      const middle = triple('middle');
      const fixed = triple('fixed');
      const normal = triple('normal');
      const length = read('length');
      if (middle && fixed && normal && length !== null) {
        frames.push({ middle, fixed, normal, length });
      }
    }
    return frames;
  }
}
