import type { SourceSlotRef } from '../../api';
import type { SceneObjectRender, SourceLocation, SubSelection } from '../../types';
import type { ExtraPickRow, ExtraRowHighlight } from './extra-pick-row';
import type { ArmableControl } from './operand-row-panel';
import { PickChips } from './pick-chips';
import { SCOPE_CHANNELS, type PickChannels, type PickOutcome } from './schema/schema-pickers';
import { SketchSlotControl } from './sketch-slot';
import {
  collectSketchProfiles, resolveSketchByShapeId, resolveSketchRow, sketchWireShapeIds, type SketchProfileOption,
} from './sketch-profiles';

/** What an Apply with no profile is told. */
export const EMPTY_PROFILE = 'Pick the sketch of the open profile to fold.';

/** What an Apply with an empty sketch is told. */
export const EMPTY_SKETCH = 'Draw the profile in the sketch first.';

/**
 * The words a dialog's profile row says, by tool: what an Apply with no
 * profile is told, and what a timeline row that is no sketch is told after
 * its name. The contour flange's, for an open profile to fold, unless a
 * tool gives its own.
 */
export type ProfileRowWords = {
  emptyProfile: string;
  rowRefusal: string;
};

/** The contour flange's words: the sketch of an open profile, folded. */
export const CONTOUR_PROFILE_WORDS: ProfileRowWords = {
  emptyProfile: EMPTY_PROFILE,
  rowRefusal: 'is no sketch — pick the sketch holding the open profile.',
};

/**
 * What a dialog asks of its profile row beyond the contour flange's: a row
 * of several (a lofted flange's Profile 1 and Profile 2) wears its own
 * label, opens empty, joins the dialog's hand-on and refuses the sketch
 * another row holds.
 */
export type ProfileRowOptions = {
  /** The row's label; "Profile" unless given. */
  label?: string;
  /** False: a new dialog opens the row empty, and no sketch is chosen for it. */
  preselect?: boolean;
  /** Why the row cannot take the sketch at `loc` — the other row already holds it — or null. */
  refuse?: (loc: { filePath: string; line: number }) => string | null;
};

/** A sketch's wires are the row's picks; faces and edges of bodies are not. */
const PROFILE_CHANNELS: PickChannels = { ...SCOPE_CHANNELS, pickFilter: 'none', sketchWires: true };

/**
 * The Profile row of the Contour Flange dialog: the sketch holding the open
 * profile to fold, picked like an extrude's — the slot's chip, a sketch's
 * timeline row, or its wires in the view ({@link SketchSlotControl}). A new
 * dialog opens on the active sketch, else the last one, as a tab's does. An
 * edit opens on the statement's own profile, its chip reading as a pick of
 * that sketch would and lit once the engine says which one it is; picking
 * another re-sources it.
 * The Cut-out dialog's Profile row is this one, in its own words
 * ({@link ProfileRowWords}): the sketch of a closed profile to cut.
 */
export class ContourProfileRow implements ArmableControl, ExtraPickRow {
  onArm?: () => void;
  onChange?: () => void;
  onPick?: (outcome: PickOutcome) => void;
  readonly rowRefusal: string;
  /** What an Apply with no profile is told. */
  readonly emptyProfile: string;
  readonly pickedNoun = 'profile';

  private readonly slot: SketchSlotControl;
  private sceneObjects: SceneObjectRender[] = [];
  /** Create mode: the row has not seen a scene since it was reset, so it has chosen no sketch yet. */
  private fresh = true;
  /** Edit mode: what the engine resolved the statement's own profile to. */
  private kept: SourceSlotRef | null = null;

  constructor(host: HTMLElement, words: ProfileRowWords = CONTOUR_PROFILE_WORDS, private readonly opts: ProfileRowOptions = {}) {
    this.rowRefusal = words.rowRefusal;
    this.emptyProfile = words.emptyProfile;
    this.slot = new SketchSlotControl(host, { label: opts.label ?? 'Profile' });
    this.slot.onArm = () => this.onArm?.();
    this.slot.onChange = () => this.onChange?.();
  }

  /** The row holds a sketch picked for it, not only an edit's own argument. */
  holds(): boolean {
    return this.slot.selectedOption() !== null;
  }

  /** The row holds nothing: no sketch, and no statement argument it keeps. */
  isEmpty(): boolean {
    return this.slot.selection() === null;
  }

  setArmed(armed: boolean): void {
    this.slot.setArmed(armed);
  }

  /** Create mode: no sketch chosen until the first scene offers some. */
  reset(): void {
    this.fresh = true;
    this.kept = null;
    this.slot.reset([]);
  }

  /** Edit mode: the statement's own profile argument, kept as written; null for the last sketch, taken implicitly. */
  seedKeep(text: string | null): void {
    this.fresh = false;
    this.kept = null;
    this.slot.seedKeep(text);
  }

  /** What the engine resolved the statement's own profile to: its chip reads as that sketch's. */
  setKeptSource(source: SourceSlotRef | null): void {
    this.kept = source;
    this.syncKept();
  }

  /** The statement's own profile as its chip reads: the sketch the engine named, once the scene offers it. */
  private syncKept(): void {
    this.slot.setKeptChip(PickChips.kept(this.kept, this.sceneObjects, this.slot.options));
  }

  channels(): PickChannels {
    return PROFILE_CHANNELS;
  }

  aim(): void {}

  async takeClick(shapeId: string, sub: NonNullable<SubSelection>): Promise<PickOutcome> {
    if (sub.type !== 'sketch') {
      return 'ignored';
    }
    return this.take(resolveSketchByShapeId(shapeId, this.sceneObjects));
  }

  takeRow(row: SceneObjectRender): PickOutcome {
    return this.take(resolveSketchRow(row, this.sceneObjects));
  }

  setScene(sceneObjects: SceneObjectRender[]): boolean {
    this.sceneObjects = sceneObjects;
    const options = collectSketchProfiles(sceneObjects);
    if (this.fresh && this.opts.preselect !== false) {
      this.slot.reset(options);
    } else {
      this.slot.setOptions(options);
      this.syncKept();
    }
    this.fresh = false;
    return false;
  }

  paint(): ExtraRowHighlight {
    const sketch = this.sketch();
    // The active sketch is drawn front and centre already.
    const option = this.slot.selectedOption();
    const lit = sketch && (option === null || option.kind === 'other');
    return { entities: [], wireIds: lit ? sketchWireShapeIds(sketch, this.sceneObjects) : [], planeQuadIds: [] };
  }

  close(): void {}

  release(): void {}

  /** The chosen sketch; null while none is chosen. */
  selectedOption(): SketchProfileOption | null {
    return this.slot.selectedOption();
  }

  /** The sketch as a create request names it; null while none is chosen. */
  createValue(): { filePath: string; line: number; column: number } | null {
    const option = this.slot.selectedOption();
    return option ? { filePath: option.filePath, line: option.line, column: option.column } : null;
  }

  /** An edit's profile: another sketch, or nothing while the row keeps the statement's own. */
  editValue(): { filePath: string; line: number; column: number } | undefined {
    return this.createValue() ?? undefined;
  }

  /** The sketch the preview folds: the chosen one, or the statement's own once the engine named it; null otherwise. */
  sketch(): { filePath: string; line: number } | null {
    const option = this.slot.selectedOption();
    if (option) {
      return { filePath: option.filePath, line: option.line };
    }
    return this.slot.selection()?.kind === 'keep' && this.kept?.kind === 'sketch'
      ? { filePath: this.kept.filePath, line: this.kept.line }
      : null;
  }

  /** Where the chosen sketch is written; null while none is chosen. */
  pickedAt(): SourceLocation | null {
    const option = this.slot.selectedOption();
    return option ? { filePath: option.filePath, line: option.line, column: option.column } : null;
  }

  private take(sketch: SceneObjectRender | undefined): PickOutcome {
    const loc = sketch?.sourceLocation;
    if (!loc) {
      return 'ignored';
    }
    const refusal = this.opts.refuse?.(loc) ?? null;
    if (refusal !== null) {
      return { message: refusal };
    }
    return this.slot.selectByLocation(loc.filePath, loc.line)
      ? 'taken'
      : { message: 'That sketch cannot be used here — pick one in the active part.' };
  }
}
