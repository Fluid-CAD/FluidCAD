import type { FeatureOpKind, ValueExpr } from '../../api';
import type { ExpressionField } from '../../ui/expression-field';
import { niceDefault } from '../../units/apply-unit-defaults';
import { sceneUnit } from '../../units/scene-unit';
import { OperandRowPanel, type SignedRead } from './operand-row-panel';
import { OpTabs } from './panel-controls';
import { ScopeRow } from './scope-row';

/** The operand row: the surfaces thickened. */
export type ThickenRow = 'surfaces';

/** The row beside it: the solids the boolean is narrowed to. */
export type ThickenExtraRow = 'scope';

/** The thickness a new thicken opens with, in mm; a document in another unit opens on its nearest round number. */
const DEFAULT_THICKNESS_MM = 1;

/** What the Thickness row says under its field: how the side is flipped. */
export const THICKNESS_HINT = 'A negative thickness goes to the other side.';

/** The options as the dialog holds them, an edit's seed. */
export type ThickenOptions = { op: FeatureOpKind; thickness: ValueExpr; symmetric: boolean };

/**
 * The Thicken dialog of the Surfaces menu — `thicken(thickness, surfaces)`,
 * a surface given a thickness and so turned into a solid. Its rows:
 *
 * - **Add / Remove / New** ({@link OpTabs}): the solid fused with what it
 *   touches, cut out of the model, or kept as a body of its own;
 * - **Surfaces**, a surface row taking several picks: a face as that face,
 *   of a solid or of a surface, and a surface whole by its timeline row — or
 *   by its one face ({@link OperandSlotControl});
 * - **Thickness**, a length or an expression ({@link valueField}); its sign
 *   picks the side — along the faces' normals or against them — which the
 *   preview shows. Never zero;
 * - **Symmetric**: half the thickness to each side;
 * - **Scope** ({@link ScopeRow}), the solids the boolean is narrowed to,
 *   hidden for New.
 *
 * The dialog opens with Surfaces armed; Scope is armed by a click on it.
 */
export class ThickenPanel extends OperandRowPanel<ThickenRow, ThickenExtraRow> {
  readonly scope: ScopeRow;
  private readonly tabs: OpTabs;
  private readonly thicknessField: ExpressionField;
  private readonly symmetricToggle: HTMLInputElement;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'thicken',
      title: 'Thicken',
      editTitle: 'Edit thicken',
      rows: [
        {
          row: 'surfaces',
          kind: 'surface',
          label: 'Surfaces',
          prompt: 'Pick surfaces, or faces of a solid',
          empty: 'Pick the surfaces to thicken: surfaces, or faces of a solid.',
          // An edit keeps each surface of the statement as written until it is taken out.
          ordered: true,
        },
      ],
      bodyHtml: `
        <div data-role="tabs" class="join w-full"></div>
        <div data-role="surfaces-slot"></div>
        <label class="flex flex-col gap-1.5"
          title="How thick the solid is, measured along the surface's normal; the preview shows the side">
          <span class="text-base-content/70">Thickness</span>
          <input data-role="thickness" data-unit="length" type="number" step="0.5" value="${DEFAULT_THICKNESS_MM}"
            class="input input-sm input-bordered w-full text-xs" />
          <span data-role="thickness-hint" class="text-xs leading-snug text-base-content/50">${THICKNESS_HINT}</span>
        </label>
        <label class="flex items-center justify-between cursor-pointer"
          title="Half the thickness to each side of the surface — thicken().symmetric()">
          <span class="text-base-content/70">Symmetric</span>
          <input data-role="symmetric" type="checkbox" class="toggle toggle-sm toggle-primary" />
        </label>
        <div data-role="scope-slot"></div>
      `,
    });

    this.tabs = new OpTabs(this.role('tabs'), [
      { op: 'add', label: 'Add', title: 'Fuse the thick solid with what it touches — thicken()' },
      { op: 'remove', label: 'Remove', title: 'Cut the thick solid out of the model — thicken().remove()' },
      { op: 'new', label: 'New', title: 'Keep the thick solid as a separate body — thicken().new()' },
    ]);
    this.tabs.onChange = () => {
      this.syncScope();
      this.onChange?.();
    };
    this.thicknessField = this.valueField('thickness');
    this.symmetricToggle = this.role('symmetric');
    this.symmetricToggle.addEventListener('change', () => this.onChange?.());
    this.scope = this.armable('scope', new ScopeRow(this.role('scope-slot'), 'thicken'));
  }

  get op(): FeatureOpKind {
    return this.tabs.op;
  }

  get symmetric(): boolean {
    return this.symmetricToggle.checked;
  }

  /** The thickness as the requests carry it, or the message keeping them back: an empty or unreadable field, or zero. */
  readThickness(): SignedRead {
    return this.readSigned(this.thicknessField, 'thickness');
  }

  /** Edit mode: the operation, the thickness and Symmetric as the statement writes them. */
  seedOptions(options: ThickenOptions): void {
    this.tabs.setOp(options.op);
    this.thicknessField.setValue(options.thickness);
    this.symmetricToggle.checked = options.symmetric;
    this.syncScope();
  }

  /** Create mode: Add, the default thickness in the document's unit, Symmetric off. */
  protected override resetOptions(): void {
    this.tabs.reset();
    this.thicknessField.setValue(niceDefault(DEFAULT_THICKNESS_MM, sceneUnit.current));
    this.symmetricToggle.checked = false;
    this.syncScope();
  }

  /** The scope shows for Add and Remove; hidden while armed, it hands the border back to Surfaces. */
  private syncScope(): void {
    this.scope.setVisible(this.tabs.op !== 'new');
    if (!this.scope.visible && this.armedRow === 'scope') {
      this.armRow('surfaces');
    }
  }
}
