import { DELETE_FACE_MODES, type DeleteFaceMode } from '../../api';
import { OperandRowPanel } from './operand-row-panel';
import { ChoiceTabs } from './panel-controls';

/** The operand row: the faces deleted. */
export type DeleteFaceRow = 'faces';

/** What an Apply with Faces empty is told. */
export const EMPTY_FACES = 'Pick the faces to delete: faces of a solid or of a surface.';

/** Each mode's tab: its label, its tooltip, and what the line under the tabs says it does. */
const MODE_TABS: Record<DeleteFaceMode, { label: string; title: string; hint: string }> = {
  heal: {
    label: 'Heal',
    title: 'The faces around the gap grow until they close it — the default, written as deleteFace(…)',
    hint: 'The faces around grow to close the gap. Pick the whole feature: every face of the fillet, hole or boss.',
  },
  cap: {
    label: 'Cap',
    title: "Each opening is closed with one new face through its rim — .mode('cap')",
    hint: 'Each opening is closed with one new face: flat where its rim is flat.',
  },
  open: {
    label: 'Leave open',
    title: "Nothing replaces the faces: a solid becomes a surface — .mode('open')",
    hint: 'Nothing replaces the faces: a solid becomes a surface, its rim left open.',
  },
};

/**
 * The Delete face dialog of the Surfaces menu — `deleteFace(...faces)`,
 * faces taken off a solid or a surface. Its rows:
 *
 * - **Faces**, a row of single faces taking several picks: a click on a
 *   face takes that face, of a solid or of a surface, and never a whole
 *   body — a timeline row is refused, since the engine refuses a body
 *   deleted whole. A double-click takes the face's bucket and a right-click
 *   offers its groups (its tangent faces, the faces of its kind, the faces
 *   of the feature that made it): that is how a whole fillet, hole or boss
 *   is taken, which healing needs. A statement that names none deletes the
 *   `select(…)` written before it, and reopens on "Current: last selection";
 * - **Mode**: *Heal* (the default), *Cap* or *Leave open* — what becomes of
 *   the gap — with a line under the tabs saying what the chosen one does.
 *
 * A modifier changes the bodies in place, so there is no operation and no
 * scope.
 */
export class DeleteFacePanel extends OperandRowPanel<DeleteFaceRow> {
  private readonly tabs: ChoiceTabs<DeleteFaceMode>;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'delete-face',
      title: 'Delete face',
      editTitle: 'Edit delete face',
      rows: [
        {
          row: 'faces',
          kind: 'surface',
          label: 'Faces',
          prompt: 'Pick the faces to delete, of a solid or a surface',
          empty: EMPTY_FACES,
          // Single faces only: a whole body is no face to delete.
          facesOnly: true,
          // An edit keeps each argument of the statement as written until it is taken out.
          ordered: true,
          lastSelection: true,
        },
      ],
      bodyHtml: `
        <div data-role="faces-slot"></div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Mode</span>
          <div data-role="mode" class="join w-full"></div>
          <span data-role="mode-hint" class="text-xs leading-snug text-base-content/50"></span>
        </div>
      `,
    });
    this.tabs = new ChoiceTabs<DeleteFaceMode>(
      this.role('mode'),
      DELETE_FACE_MODES.map(key => ({ key, label: MODE_TABS[key].label, title: MODE_TABS[key].title })),
      DELETE_FACE_MODES[0],
      // Sized to their labels, so "Leave open" keeps to one line.
      { compact: true },
    );
    this.tabs.onChange = () => {
      this.showHint();
      this.onChange?.();
    };
    this.showHint();
  }

  /** What becomes of the gap the faces leave. */
  get mode(): DeleteFaceMode {
    return this.tabs.value;
  }

  /** Edit mode: the mode as the statement writes it. */
  seedMode(mode: DeleteFaceMode): void {
    this.tabs.setValue(mode);
    this.showHint();
  }

  /** Create mode: Heal, the statement's own default. */
  protected override resetOptions(): void {
    this.seedMode(DELETE_FACE_MODES[0]);
  }

  private showHint(): void {
    this.role('mode-hint').textContent = MODE_TABS[this.mode].hint;
  }
}
