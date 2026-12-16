import type { CutoutExtent, CutoutOptionValues, CutoutThrough } from '../../api';
import type { ParsedFeatureOf } from '../feature-dialog-registry';
import { ContourProfileRow, type ProfileRowWords } from './contour-profile-row';
import { OperandRowPanel } from './operand-row-panel';
import { ChoiceTabs, pictogram } from './panel-controls';
import { ScopeRow } from './scope-row';

/** The rows that take picks: the sketch of the profile, and the solids the cut is scoped to. */
export type CutoutRow = 'profile' | 'scope';

/** The Profile row's words: the sketch of a closed profile, cut. */
export const CUTOUT_PROFILE_WORDS: ProfileRowWords = {
  emptyProfile: 'Pick the sketch of the closed profile to cut.',
  rowRefusal: 'is no sketch — pick the sketch holding the closed profile.',
};

/**
 * Where the Extent drawings project the profile, dashed: its two sides
 * coming down slanted from a sketch tilted to the sheet, reaching the
 * sheet's top face (y = 9) at x = 7 and x = 13, its bottom face (y = 15) at
 * x = 11 and x = 17.
 */
const PROJECTION = 'M3 3L15 21M9 3L21 21';

/**
 * The sheet in section, cut square through between `left` and `right`:
 * its two pieces, open at the drawing's sides where the wall goes on.
 */
const cutSheet = (left: number, right: number): string => `M1 9H${left}V15H1M23 9H${right}V15H23`;

/**
 * The four extents, each a section of the sheet with the hole the cut
 * leaves, square to the sheet, against the slanted projection of a profile
 * drawn on a tilted sketch: union, from where the projection enters the top
 * face to where it leaves the bottom one; near, the footprint on the face
 * nearer the sketch (the top); far, the one on the bottom; middle, the one
 * half way through.
 */
export const CUTOUT_EXTENT_PICTOGRAMS: Record<CutoutExtent, string> = {
  union: pictogram(cutSheet(7, 17), PROJECTION),
  near: pictogram(cutSheet(7, 13), PROJECTION),
  far: pictogram(cutSheet(11, 17), PROJECTION),
  middle: pictogram(cutSheet(9, 15), PROJECTION),
};

/**
 * The sheet metal Cut-out dialog — `cutout(profile)`: a hole through the
 * walls of a sheet metal part, its profile projected along its sketch's
 * normal and cut square to the sheet. Its rows:
 *
 * - **Profile** ({@link ContourProfileRow}, in the cut-out's words), the
 *   sketch of the closed profile;
 * - **Extent**, which footprint is cut where the sketch is tilted to the
 *   wall, each drawn as its section — on show only while the sketch is
 *   tilted ({@link setTilted}): hidden, its choice is kept and written;
 * - **Through**, every wall along the projection, or the first;
 * - **Scope** ({@link ScopeRow}), the parts it cuts — none cuts every part
 *   it meets.
 */
export class CutoutPanel extends OperandRowPanel<never, CutoutRow> {
  readonly profile: ContourProfileRow;
  readonly scope: ScopeRow;
  private readonly extentTabs: ChoiceTabs<CutoutExtent>;
  private readonly throughTabs: ChoiceTabs<CutoutThrough>;

  constructor(container: HTMLElement) {
    super(container, {
      id: 'cutout',
      title: 'Cut-out',
      editTitle: 'Edit cut-out',
      rows: [],
      bodyHtml: `
        <div data-role="profile-slot"></div>
        <div data-role="extent-wrap" class="hidden flex-col gap-1.5"
          title="The sketch is tilted to the wall: which of the profile's footprints on the sheet is cut, square to it">
          <span class="text-base-content/70">Extent</span>
          <div data-role="extent-tabs" class="join w-full"></div>
        </div>
        <div class="flex flex-col gap-1.5">
          <span class="text-base-content/70">Through</span>
          <div data-role="through-tabs" class="join w-full"></div>
        </div>
        <div data-role="scope-slot"></div>
      `,
    });

    this.profile = this.armable('profile', new ContourProfileRow(this.role('profile-slot'), CUTOUT_PROFILE_WORDS));

    this.extentTabs = new ChoiceTabs<CutoutExtent>(this.role('extent-tabs'), [
      {
        key: 'union', label: 'Union', pictogram: CUTOUT_EXTENT_PICTOGRAMS.union,
        title: 'Everything a straight cut would touch: the footprints on both faces of the sheet and the band between',
      },
      {
        key: 'near', label: 'Near', pictogram: CUTOUT_EXTENT_PICTOGRAMS.near,
        title: 'The footprint on the face nearer the sketch — .extent("near")',
      },
      {
        key: 'far', label: 'Far', pictogram: CUTOUT_EXTENT_PICTOGRAMS.far,
        title: 'The footprint on the face away from the sketch — .extent("far")',
      },
      {
        key: 'middle', label: 'Middle', pictogram: CUTOUT_EXTENT_PICTOGRAMS.middle,
        title: 'The footprint half way through the sheet — .extent("middle")',
      },
    ], 'union', { stacked: true });
    this.extentTabs.onChange = () => this.onChange?.();

    this.throughTabs = new ChoiceTabs<CutoutThrough>(this.role('through-tabs'), [
      { key: 'all', label: 'All', title: 'Every wall along the projection' },
      { key: 'first', label: 'First', title: 'Only the wall nearest the sketch — .through("first")' },
    ], 'all');
    this.throughTabs.onChange = () => this.onChange?.();

    this.scope = this.armable('scope', new ScopeRow(this.role('scope-slot'), 'cut-out'));
  }

  get extent(): CutoutExtent {
    return this.extentTabs.value;
  }

  get through(): CutoutThrough {
    return this.throughTabs.value;
  }

  /** The options as the apply requests carry them: each only when it is not the default. */
  values(): CutoutOptionValues {
    return {
      ...(this.extent !== 'union' ? { extent: this.extent } : {}),
      ...(this.through !== 'all' ? { through: this.through } : {}),
    };
  }

  /** Whether the Extent row is on show. */
  get extentShown(): boolean {
    return !this.role('extent-wrap').classList.contains('hidden');
  }

  /** The Extent row shows while the sketch is tilted to a wall the cut goes through; hidden, it keeps its choice. */
  setTilted(tilted: boolean): void {
    const block = this.role('extent-wrap');
    // `.flex` outranks `.hidden` in the stylesheet — toggle both.
    block.classList.toggle('hidden', !tilted);
    block.classList.toggle('flex', tilted);
  }

  /** Edit mode: every option as the statement writes it. */
  seedOptions(parsed: ParsedFeatureOf<'cutout'>): void {
    this.extentTabs.setValue(parsed.extent);
    this.throughTabs.setValue(parsed.through);
  }

  protected override resetOptions(): void {
    this.extentTabs.reset();
    this.throughTabs.reset();
    this.setTilted(false);
  }
}
