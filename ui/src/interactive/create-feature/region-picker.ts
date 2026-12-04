import { fetchSketchRegions, RegionPick, SketchRegionEntry } from '../../api';
import { Viewer } from '../../viewer';
import { RegionPickControl } from './region-pick-control';
import { RegionPickOverlay } from './region-pick-overlay';

/** The producing statement of the profile whose regions are picked. */
export type RegionProfileRef = { filePath: string; line: number };

/**
 * The region picks of a swept-feature dialog (extrude, revolve, sweep,
 * wrap): the regions the statement will name, the viewport layer that picks
 * them, and the row under the profile slot that shows them.
 *
 * With nothing picked the whole sketch builds. Picking needs no mode: for as
 * long as the dialog holds a sketch profile, its regions lie over the sketch
 * as an invisible layer ({@link RegionPickOverlay}) fetched from the
 * server's side channel — the region under the pointer lights up, a click
 * picks it, a click on a picked one drops it. The layer shares the viewport
 * with the dialog's other picks (see `Viewer.setPickOverlay`); a dialog
 * whose armed slot picks faces or solids takes it off through `pickable`,
 * so a click meant for the face behind a region lands on that face.
 *
 * The picks are dialog state like the scope chips — nothing is written
 * until Apply. A pick travels as the region's declared name when the sketch
 * already declares it, else as its boundary, which Apply declares — with
 * the corner that tells the region from one that reads the same, where the
 * server lists one. The picks follow the profile: choosing a different sketch drops them (its
 * regions mean nothing there), and an edit session's seed — the statement's
 * own names — comes back when the slot returns to that sketch.
 */
export class RegionPicker {
  private picked: RegionPick[] = [];
  private profile: RegionProfileRef | null = null;
  /** The regions answer the pointer: a profile is known and the dialog leaves them the viewport. */
  private live = false;
  private regions: SketchRegionEntry[] = [];
  /** Edit mode: the statement's own picks, and the profile they belong to once known. */
  private seeded: { picks: RegionPick[]; profile: RegionProfileRef | null } | null = null;
  private overlay: RegionPickOverlay;
  private abort: AbortController | null = null;
  private seq = 0;

  constructor(
    viewer: Viewer,
    private control: RegionPickControl,
    private hooks: {
      /** The profile the dialog currently consumes, or null while there is none to read. */
      profile: () => RegionProfileRef | null;
      /** The picks changed — the dialog re-previews. */
      onChange: () => void;
      /**
       * False while a slot that picks faces or solids holds the viewport — a
       * region would take the click meant for the face behind it. Re-read on
       * every {@link sync}; absent means always.
       */
      pickable?: () => boolean;
    },
  ) {
    this.overlay = new RegionPickOverlay(viewer);
    this.overlay.onToggle = (index, picked) => this.togglePick(index, picked);
    this.control.onClear = () => this.clear();
  }

  /**
   * The picks, in pick order — what the apply writes; empty writes no chain.
   * Every region picked is the whole sketch again, so it writes none either:
   * the statement stays the plain one rather than naming all of its regions.
   */
  get picks(): RegionPick[] {
    return this.wholeSketchPicked() ? [] : this.heldPicks();
  }

  /**
   * The picks for a ghost request: absent while they come to nothing —
   * every region builds, which is what Apply writes — never the empty list,
   * which would build nothing.
   */
  ghostPicks(): RegionPick[] | undefined {
    const picks = this.picks;
    return picks.length > 0 ? picks : undefined;
  }

  /**
   * Edit mode: start from the statement's own region names. Their profile
   * is not known yet (the keep chip resolves it asynchronously); the first
   * profile {@link sync} sees is theirs.
   */
  seed(names: string[]): void {
    const picks = names.map(name => ({ name }));
    this.seeded = { picks, profile: this.profile };
    this.picked = picks.map(pick => ({ ...pick }));
    this.render();
  }

  /**
   * Re-read the dialog: its profile, and whether the regions may take the
   * pointer. A move from one sketch to another drops the picks (or restores
   * the edit seed when the slot returns to its sketch); the first profile an
   * edit session resolves adopts the seed. The layer goes up — or comes
   * down — with the answer, and refetches for a new profile.
   */
  sync(): void {
    const next = this.hooks.profile();
    const prev = this.profile;
    const moved = !sameProfile(prev, next);
    if (moved) {
      this.profile = next;
      if (this.seeded && this.seeded.profile === null && prev === null && next) {
        this.seeded.profile = next;
      } else if (prev && next) {
        this.picked = this.seeded && sameProfile(this.seeded.profile, next) ? this.seeded.picks.map(pick => ({ ...pick })) : [];
      }
      // The drawn regions are the old profile's.
      this.regions = [];
      this.overlay.set([]);
    }
    const live = next !== null && (this.hooks.pickable?.() ?? true);
    const wentLive = live && !this.live;
    this.setLive(live);
    if (live && (moved || wentLive)) {
      void this.fetch();
    }
    this.render();
  }

  /** The scene re-rendered under the dialog — the drawn regions may be stale. */
  refresh(): void {
    if (this.live) {
      void this.fetch();
    }
  }

  /** Back to nothing: no picks, no seed, no profile, no layer. */
  reset(): void {
    this.setLive(false);
    this.picked = [];
    this.seeded = null;
    this.profile = null;
    this.regions = [];
    this.render();
  }

  /** The picks as the dialog holds them — the regions lit in the viewport. */
  private heldPicks(): RegionPick[] {
    return this.picked.map(pick => ({
      ...pick,
      ...(pick.items ? { items: pick.items.map(item => ({ ...item })) } : {}),
      ...(pick.crossing ? { crossing: { a: { ...pick.crossing.a }, b: { ...pick.crossing.b }, n: pick.crossing.n } } : {}),
    }));
  }

  /** Every region of the profile is picked. Unknown until the regions are read. */
  private wholeSketchPicked(): boolean {
    return this.regions.length > 0 && this.regions.every(region => region.selected);
  }

  private setLive(live: boolean): void {
    if (this.live === live) {
      return;
    }
    this.live = live;
    if (live) {
      this.overlay.attach();
    } else {
      this.cancelFetch();
      this.overlay.detach();
    }
  }

  private clear(): void {
    if (this.picked.length === 0) {
      return;
    }
    this.picked = [];
    for (const region of this.regions) {
      region.selected = false;
    }
    this.redraw();
    this.render();
    this.hooks.onChange();
  }

  /**
   * A region was clicked. The new list is the regions currently lit plus or
   * minus that one — a seeded name that no longer resolves to a region
   * drops out the first time the user touches the set, exactly as the
   * kernel would have ignored it. A lit region travels by its declared name
   * when it has one, else by its boundary; a region whose boundary cannot
   * be written (no source locations) is left unpicked. The clicked region
   * is the one at `index` in the region list: its key is only a label, and
   * regions that read the same (the cells a wavy spline cuts off a line)
   * share it.
   */
  private togglePick(index: number, picked: boolean): void {
    for (const region of this.regions) {
      if (region.index === index) {
        region.selected = picked && (region.name !== null || region.items.length > 0);
      }
    }
    this.picked = this.regions
      .filter(region => region.selected)
      .map(region => ({
        ...(region.name !== null ? { name: region.name } : {}),
        ...(region.items.length > 0 ? { items: region.items } : {}),
        ...(region.items.length > 0 && region.crossing ? { crossing: region.crossing } : {}),
      }));
    this.redraw();
    this.render();
    this.hooks.onChange();
  }

  private async fetch(): Promise<void> {
    const profile = this.profile;
    if (!profile) {
      return;
    }
    this.cancelFetch();
    const seq = ++this.seq;
    const abort = new AbortController();
    this.abort = abort;
    let regions: SketchRegionEntry[] | null;
    try {
      regions = await fetchSketchRegions({ profile, picks: this.heldPicks() }, abort.signal);
    } catch {
      return; // aborted
    }
    if (seq !== this.seq || !this.live) {
      return;
    }
    this.regions = regions ?? [];
    this.redraw();
  }

  private cancelFetch(): void {
    this.abort?.abort();
    this.abort = null;
    this.seq++;
  }

  private redraw(): void {
    if (this.live) {
      this.overlay.set(this.regions);
    }
  }

  private render(): void {
    this.control.setState({ count: this.picked.length, live: this.live });
  }
}

function sameProfile(a: RegionProfileRef | null, b: RegionProfileRef | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.filePath === b.filePath && a.line === b.line;
}
