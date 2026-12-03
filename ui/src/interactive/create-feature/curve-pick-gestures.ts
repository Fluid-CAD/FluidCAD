import type { SelectionBoundaryRef } from '../../api';
import { mergeUniqueEntities } from '../../helpers/entities';
import type { SceneObjectRender, SubSelection } from '../../types';
import type { SelectedEntity, Viewer } from '../../viewer';
import { SelectionContextMenu } from '../selection-menu';
import type { PickOutcome } from './schema/schema-pickers';

/**
 * What takes the gestures of a dialog's row of surface profiles: a click,
 * a timeline row, a double-click's expansion and a right-click group's
 * members, each answered as a pick taken, ignored or refused; and what it
 * holds, for the viewport.
 */
export type CurvePickTarget = {
  takeClick(shapeId: string, sub: SubSelection): PickOutcome;
  takeRow(row: SceneObjectRender): PickOutcome;
  /** Whether a double-click or a right-click group on this pick grows what the target holds: an edge of a body does. */
  expands(shapeId: string, sub: SubSelection): boolean;
  takeDoubleClick(shapeId: string, sub: SubSelection, before?: SelectionBoundaryRef): Promise<PickOutcome>;
  takeMembers(members: SelectedEntity[]): PickOutcome;
  highlight(): { entities: SelectedEntity[]; wireIds: string[] };
};

/** What the dialog's service gives the gestures. */
export type CurvePickHooks = {
  /** The tool's id (`extrude`): the right-click menu's element id derives from it. */
  tool: string;
  /** The row holds the viewport: the dialog is armed, makes a surface, and the row wears the border. */
  isLive: () => boolean;
  /** An edit session's boundary, which a group or a double-click resolves against; undefined in create mode. */
  boundary: () => SelectionBoundaryRef | undefined;
  /** What the row holds changed: the dialog clears its message, repaints its highlight and previews. */
  onChange: () => void;
  /** A pick was refused: the reason, for the dialog to show. */
  onRefusal: (message: string) => void;
  /** The members a hovered right-click group would add, to light beside what the dialog holds; none once the hover ends. */
  onPreview: (members: SelectedEntity[]) => void;
};

/**
 * Every gesture into a row of surface profiles — a viewport click, a
 * sketch's wire, a timeline row, a double-click and the right-click menu's
 * groups — landing in it as they do in every curve row; the service hands
 * each to the handler of the same name, and hears back through its hooks.
 * A click, a double-click and a right-click are the row's only while
 * {@link CurvePickHooks.isLive} holds — {@link handleClick} answers whether
 * it took the click, so that the service routes it on otherwise (a
 * revolve's axis slot); a sketch's wire and a timeline row are the row's
 * whenever the dialog makes a surface, which the service checks.
 */
export class CurvePickGestures {
  private readonly menu: SelectionContextMenu;

  constructor(
    container: HTMLElement,
    private readonly viewer: Viewer,
    private readonly target: CurvePickTarget,
    private readonly hooks: CurvePickHooks,
  ) {
    // Every group is offered, and each lands in the row as plain edges: a profile writes no chains.
    this.menu = new SelectionContextMenu(container, `fluidcad-${hooks.tool}-profile-menu`, {
      kinds: ['tangent', 'loop', 'classified', 'same-type', 'equal', 'sibling'],
      onSelectGroup: (_kind, _seed, members) => {
        if (this.hooks.isLive()) {
          this.land(this.target.takeMembers(members));
        }
      },
      onPreview: (members) => this.hooks.onPreview(members ?? []),
      boundary: () => this.hooks.boundary(),
    });
  }

  /**
   * A viewport click: a curve object's edge as the whole object — or the
   * one curve it lies on, where the object holds several — an edge of a
   * body as itself; a face is not a curve. Answers whether the click was
   * the row's — false while it does not hold the viewport, for the dialog
   * to route the click on.
   */
  handleClick(shapeId: string | null, sub: SubSelection): boolean {
    if (!this.hooks.isLive()) {
      return false;
    }
    this.menu.hide();
    if (shapeId && sub) {
      this.land(this.target.takeClick(shapeId, sub));
    }
    return true;
  }

  /** A sketch's wire clicked: the whole sketch, or the one edge clicked while the row picks sketch edges. */
  handleSketchPick(shapeId: string): void {
    this.menu.hide();
    this.land(this.target.takeClick(shapeId, { type: 'sketch', index: 0 }));
  }

  /**
   * A timeline row: a sketch's or a curve object's is taken whole. Answers
   * whether the row had a use for it — taken, or refused with its reason —
   * so that any other row keeps the timeline's own click.
   */
  handleTimelinePick(row: SceneObjectRender): boolean {
    const outcome = this.target.takeRow(row);
    this.land(outcome);
    return outcome !== 'ignored';
  }

  /**
   * A double-click on an edge of a body: its rim loop, or its bucket, joins
   * the row (the gesture's own two clicks have toggled the edge; the
   * members join either way). An answer that lands after the row lost the
   * viewport is dropped.
   */
  async handleDoubleClick(shapeId: string | null, sub: SubSelection): Promise<void> {
    if (!this.hooks.isLive()) {
      return;
    }
    this.menu.hide();
    if (!shapeId || !sub) {
      return;
    }
    const outcome = await this.target.takeDoubleClick(shapeId, sub, this.hooks.boundary());
    if (this.hooks.isLive()) {
      this.land(outcome);
    }
  }

  /** A right-click on an edge of a body: the multi-select menu for it, its group joining the row. */
  handleContextMenu(shapeId: string | null, sub: SubSelection, clientX: number, clientY: number): void {
    if (!this.hooks.isLive()) {
      return;
    }
    this.menu.hide();
    if (!shapeId || sub?.type !== 'edge' || !this.target.expands(shapeId, sub)) {
      return;
    }
    // The hover tint would otherwise be stashed as an "original" colour by
    // the preview highlight and stick around after the preview restores it.
    this.viewer.clearHover();
    void this.menu.open({ shapeId, sub }, clientX, clientY);
  }

  /** Close the right-click menu: the row lost the viewport, or the dialog is closing. */
  close(): void {
    this.menu.hide();
  }

  /**
   * What the row lights in the viewport — a sketch or a curve by its wires,
   * edges as themselves, a kept argument as what the engine resolved it to —
   * with `preview`, the edges a hovered menu group would add.
   */
  highlight(preview: readonly SelectedEntity[] = []): { entities: SelectedEntity[]; wireIds: string[] } {
    const lit = this.target.highlight();
    return { entities: mergeUniqueEntities(lit.entities, [...preview]), wireIds: lit.wireIds };
  }

  /** What the row answered: a pick that landed is a change of the dialog's, a refusal shows in it. */
  private land(outcome: PickOutcome): void {
    if (outcome === 'taken') {
      this.hooks.onChange();
    } else if (outcome !== 'ignored') {
      this.hooks.onRefusal(outcome.message);
    }
  }
}
