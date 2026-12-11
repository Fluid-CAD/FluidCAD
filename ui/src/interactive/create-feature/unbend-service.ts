import {
  applyUnbend, applyUnbendEdit,
  type FaceRef, type FeatureSourcesResult, type FlangeEdgeRef,
  type UnbendApplyOptions, type UnbendEditOptions, type UnbendGhostRequest,
} from '../../api';
import { hasSolid } from '../../helpers/scene-utils';
import type { SceneObjectRender } from '../../types';
import type { Viewer } from '../../viewer';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { detachedLauncher, type FeatureLauncher } from './feature-button';
import { OperandRowService, type Blocked, type OperandRowHooks } from './operand-row-service';
import { EMPTY_BENDS, UnbendPanel, type UnbendRow } from './unbend-panel';

/** The parsed statement the dialog edits. */
type ParsedUnbend = ParsedFeatureOf<'unbend'>;

/** What the Unbend dialog reads and sends: no operand rows, its bends and its fixed face beside them. */
type UnbendWires = {
  parsed: ParsedUnbend;
  sources: Extract<FeatureSourcesResult, { feature: 'unbend' }>;
  create: UnbendApplyOptions;
  edit: UnbendEditOptions;
  ghost: UnbendGhostRequest;
};

/** A face of the Bends row as the requests carry it. */
const faceOf = (ref: FlangeEdgeRef): FaceRef => ({ shapeId: ref.shapeId, index: ref.index });

/**
 * The sheet metal Unbend dialog, opened from the Sheet Metal menu:
 * `unbend()` lays every bend of a sheet metal part flat, `unbend(<bends>)`
 * the bends whose curved faces are picked, with `.fixed(<face>)` keeping
 * another wall than the part's first in place. Its rows
 * ({@link UnbendPanel}) take the bends' faces — or All bends — and the
 * fixed face. A part must state sheet metal rules before it unbends (the
 * cell is locked as the flange's is).
 *
 * The part previews laid flat as the build lays it; an engine refusal (a
 * face that is no bend's, a fixed face that is no wall's, a wall that
 * would run into the part) shows in the dialog in the build's words. A
 * timeline double-click reopens the dialog over the statement: its bends
 * as written, one chip per bend they resolved to, kept until re-picked —
 * All bends on for `unbend()` —, and its fixed face as a "Current: …" chip.
 */
export class UnbendFeatureService extends OperandRowService<never, UnbendRow, UnbendWires, UnbendPanel> {
  constructor(
    container: HTMLElement,
    viewer: Viewer,
    launcher: FeatureLauncher = detachedLauncher(),
    hooks: OperandRowHooks = {},
  ) {
    const panel = new UnbendPanel(container);
    super(container, viewer, launcher, hooks, panel, {
      kind: 'unbend',
      noun: 'unbend',
      create: applyUnbend,
      edit: applyUnbendEdit,
      extraRows: { bends: panel.bends, fixed: panel.fixed },
      ghostKind: 'add',
    });
  }

  // -------------------------------------------------------------------------
  // What the tool says
  // -------------------------------------------------------------------------

  /** An unbend lays a part's bends flat: a solid is all the launcher asks of the scene. */
  protected isAvailable(sceneObjects: SceneObjectRender[]): boolean {
    return hasSolid(sceneObjects);
  }

  /** Every bend, or the picked ones; the fixed face when one is picked. */
  protected createRequest(): UnbendApplyOptions | Blocked {
    const bends = this.panel.allBends ? 'all' as const : this.panel.bends.createValue()?.map(faceOf);
    if (!bends) {
      return { error: EMPTY_BENDS };
    }
    const fixed = this.panel.fixed.createValue();
    return { bends, ...(fixed ? { fixed } : {}) };
  }

  /**
   * What changed, the rest kept as written: the bends left out while the row
   * keeps the statement's own (or All bends stays `unbend()`), else every
   * bend or the picks; the fixed face left out while kept, else the pick or
   * dropped.
   */
  protected editRequest(_rows: object, parsed: ParsedUnbend): UnbendEditOptions | Blocked {
    let bends: FaceRef[] | 'all' | undefined;
    if (this.panel.allBends) {
      bends = parsed.bendsText === null ? undefined : 'all';
    } else {
      const picks = this.panel.bends.editValue();
      if (!picks && !this.panel.bends.keepsStatement) {
        return { error: EMPTY_BENDS };
      }
      bends = picks?.map(faceOf);
    }
    const fixed = this.panel.fixed.editValue();
    return {
      ...(bends !== undefined ? { bends } : {}),
      ...(fixed !== undefined ? { fixed } : {}),
      ...this.editSession({}, this.panel.bends.picksGeometry || this.panel.fixed.picksGeometry),
    };
  }

  /** The bends — every one, or the faces as the engine knows them — and the fixed face; an edit reads the part as of before its statement. */
  protected ghostRequest(): UnbendGhostRequest | null {
    const fixed = this.panel.fixed.ghost();
    if (fixed === 'unknown') {
      return null;
    }
    const bends = this.panel.allBends ? [] : this.panel.bends.ghost()?.map(faceOf);
    if (!bends) {
      return null;
    }
    const edited = this.editedStatement;
    return {
      feature: 'unbend',
      bends,
      all: this.panel.allBends,
      fixed,
      ...(edited ? { exclude: { filePath: edited.filePath, line: edited.line } } : {}),
    };
  }

  /** The bends as written — All bends for `unbend()` — and the fixed face as a "Current: …" chip. */
  protected override seedEdit(parsed: ParsedUnbend): void {
    this.panel.seedOptions(parsed);
  }

  /** What the statement's own bends and fixed face resolve to, which their chips light and the preview stands on. */
  protected override seedSources(sources: UnbendWires['sources'] | null): void {
    this.panel.bends.setKeptSource(sources?.bends ?? null);
    this.panel.fixed.setKeptSource(sources?.fixed ?? null);
  }
}
