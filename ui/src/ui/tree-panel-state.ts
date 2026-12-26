import { onDensityChange } from './density';
import { isTabletMode } from './layout-class';

/** The column in the rail's tree slot: the part scene's History column, or the assembly's Parts column. */
export interface TreePanel {
  setPanelOpen(open: boolean): void;
}

/**
 * Whether the tree's column is open, kept by the page that mounts the rail
 * and not by the column: the column is built anew each time the scene goes
 * from a part to an assembly or back, and would forget.
 *
 * Until the user has toggled it, a default stands and is read again whenever
 * the density changes: open at the compact density, where the column floats
 * over the scene as it always did, and closed in tablet mode, where it is
 * docked and takes its width from a scene that has little to spare
 * ({@link isTabletMode}). A default, not a reaction: Auto can go comfortable
 * at the first touch, in the middle of the work, and closes a column nobody
 * asked for then.
 *
 * Once the user has toggled it their choice holds, whatever the density does
 * and however often the column is rebuilt, for as long as the page lives.
 */
export class TreePanelState {
  private panel: TreePanel | null = null;
  private chosen: boolean | null = null;

  /** `onChange` is called after the column was opened or closed (the rail repaints its latch). */
  constructor(private readonly onChange: () => void) {
    onDensityChange(() => this.apply());
  }

  /** `panel` is the column from here on: it opens or stays closed as the last one was. */
  mount(panel: TreePanel): void {
    this.panel = panel;
    panel.setPanelOpen(this.open);
  }

  get open(): boolean {
    return this.chosen ?? !isTabletMode();
  }

  /** The user pressed the rail's button. */
  toggle(): void {
    this.restore(!this.open);
  }

  /** What the user chose; null while the default stands. */
  get choice(): boolean | null {
    return this.chosen;
  }

  /** Put back a {@link choice} kept earlier (the rail keeps one for each layout class); null is the default again. */
  restore(choice: boolean | null): void {
    this.chosen = choice;
    this.apply();
  }

  private apply(): void {
    this.panel?.setPanelOpen(this.open);
    this.onChange();
  }
}
