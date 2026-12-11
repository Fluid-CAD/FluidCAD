import type { SelectionBoundaryRef } from '../../api';
import type { SubSelection } from '../../types';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { FixedFaceRow } from './fixed-face-row';
import { FlangeEdgeRow, type EdgeRowWords } from './flange-edge-row';
import { OperandRowPanel } from './operand-row-panel';
import type { PickOutcome } from './schema/schema-pickers';

/** The rows that take picks: the bends' curved faces, and the face kept in place. */
export type UnbendRow = 'bends' | 'fixed';

/** What an Apply with no bend and All bends off is told — the preview's own words for it. */
export const EMPTY_BENDS = 'Pick the curved face of a bend, or choose All bends.';

/** What the Bends row says while it holds nothing and All bends is off. */
const PICK_PROMPT = 'Pick the curved face of a bend';

/** What the Bends row says while All bends is on. */
const ALL_PROMPT = 'Every bend of the part — or pick bends to lay only those flat';

/** The Bends row's words: the curved faces of the bends to lay flat. */
const BENDS_WORDS: EdgeRowWords = {
  label: 'Bends',
  prompt: ALL_PROMPT,
  notAWall: 'An unbend lays the bends of a sheet metal part flat — pick the curved face of one.',
  rowRefusal: 'is no bend — pick the curved face of a bend in the viewport.',
  pickedNoun: 'faces',
};

/** The All bends toggle, off and on. */
const ALL_OFF = 'btn btn-sm font-normal';
const ALL_ON = 'btn btn-sm font-normal btn-soft btn-primary';

/**
 * The Bends row: a {@link FlangeEdgeRow} of faces alone, which says when a
 * click or a double-click took a pick, so the panel turns All bends off.
 */
class BendFacesRow extends FlangeEdgeRow {
  /** A click or a double-click took a pick into the row. */
  onTaken?: () => void;

  override async takeClick(shapeId: string, sub: NonNullable<SubSelection>): Promise<PickOutcome> {
    return this.taken(await super.takeClick(shapeId, sub));
  }

  override async takeDoubleClick(shapeId: string, sub: NonNullable<SubSelection>, before?: SelectionBoundaryRef): Promise<PickOutcome> {
    return this.taken(await super.takeDoubleClick(shapeId, sub, before));
  }

  private taken(outcome: PickOutcome): PickOutcome {
    if (outcome === 'taken') {
      this.onTaken?.();
    }
    return outcome;
  }
}

/**
 * The sheet metal Unbend dialog — `unbend()` / `unbend(<bends>)`: the
 * bends of a sheet metal part laid flat, as in its flat pattern, to cut
 * what is easy to cut flat before `rebend()` folds them back. Its rows:
 *
 * - **Bends** ({@link FlangeEdgeRow} of faces, kept as picks in an edit),
 *   the curved faces of the bends to lay flat — a double-click grows the
 *   list by the group the face belongs to — and under it **All bends**,
 *   every bend of the part (`unbend()`): on, the row holds nothing; a pick
 *   turns it off;
 * - **Fixed** ({@link FixedFaceRow}), optional, the face of the wall that
 *   stays where it is — the part's first wall without one.
 */
export class UnbendPanel extends OperandRowPanel<never, UnbendRow> {
  readonly bends: FlangeEdgeRow;
  readonly fixed: FixedFaceRow;
  private readonly allButton: HTMLButtonElement;
  private all = true;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'unbend',
      title: 'Unbend',
      editTitle: 'Edit unbend',
      rows: [],
      bodyHtml: `
        <div data-role="bends-slot"></div>
        <button type="button" data-role="all-bends" aria-pressed="true" class="${ALL_ON}"
          title="Lay every bend of the part flat — unbend()">All bends</button>
        <div data-role="fixed-slot"></div>
      `,
    });
    const bends = new BendFacesRow(this.role('bends-slot'), BENDS_WORDS, { keptAsPicks: true, facesOnly: true });
    bends.onTaken = () => this.setAll(false);
    this.bends = this.armable('bends', bends);
    this.fixed = this.armable('fixed', new FixedFaceRow(this.role('fixed-slot')));
    this.allButton = this.role<HTMLButtonElement>('all-bends');
    this.allButton.addEventListener('click', () => {
      this.chooseAll(!this.all);
      this.armRow('bends');
      this.onChange?.();
    });
  }

  /** Whether All bends is on: the statement lays every bend of the part flat. */
  get allBends(): boolean {
    return this.all;
  }

  /** Edit mode: the bends as written — All bends for `unbend()` —, the fixed face as written. */
  seedOptions(parsed: ParsedFeatureOf<'unbend'>): void {
    if (parsed.bendsText === null) {
      this.chooseAll(true);
    } else {
      this.setAll(false);
      this.bends.seedKeep(parsed.bendsText);
    }
    this.fixed.seedKeep(parsed.fixedText);
  }

  protected override resetOptions(): void {
    this.setAll(true);
  }

  /** All bends on empties the Bends row — the bends it held are every bend's now; off, the row waits for picks. */
  private chooseAll(all: boolean): void {
    if (all) {
      this.bends.reset();
    }
    this.setAll(all);
  }

  private setAll(all: boolean): void {
    this.all = all;
    this.allButton.className = all ? ALL_ON : ALL_OFF;
    this.allButton.setAttribute('aria-pressed', String(all));
    this.bends.setPrompt(all ? ALL_PROMPT : PICK_PROMPT);
  }
}
