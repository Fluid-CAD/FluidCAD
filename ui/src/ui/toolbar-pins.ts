/**
 * The tools the user pinned to the toolbar from its dropdowns (Curves,
 * Surfaces, Transform, Custom, the assembly bar's Custom), one preference
 * for every bench and project: a pinned tool leaves its dropdown for a
 * button on the bar, near the other pinned tools of its menu or package.
 *
 * A pin is per tool, by key: `part:<id>` for a built-in menu's tool,
 * `custom:<package>/<tool>` for a package's feature or generated definition,
 * `custom:<tool>` for the project's own. Pins from before they were per tool
 * named whole packages; such a package still pins every feature of it the
 * menus list ({@link adopt} turns each into a pin of its own) until one of
 * them is unpinned, which retires the package pin.
 */
export class ToolbarPins {
  /** The pins changed by the user: every tool key and legacy package, sorted, to store. */
  onChange?: (tools: string[], packages: string[]) => void;

  private tools = new Set<string>();
  private packages = new Set<string>();
  private readonly listeners = new Set<() => void>();

  /** The pins as stored (the preferences loaded, or reset): no {@link onChange}. */
  set(tools: Iterable<string>, packages: Iterable<string> = []): void {
    this.tools = new Set(tools);
    this.packages = new Set(packages);
    this.notify();
  }

  /** Whether the tool is pinned — by its own key, or by its package's pin from before. */
  has(key: string, packageName?: string): boolean {
    return this.tools.has(key) || (packageName !== undefined && this.packages.has(packageName));
  }

  /** Every pinned tool key, sorted. */
  get pinnedTools(): string[] {
    return [...this.tools].sort();
  }

  /** The packages pinned whole (before pins were per tool), sorted. */
  get pinnedPackages(): string[] {
    return [...this.packages].sort();
  }

  pin(key: string): void {
    if (this.tools.has(key)) {
      return;
    }
    this.tools.add(key);
    this.changed();
  }

  /** Unpin the tool; a package pinned whole from before stops pinning the rest of its features with it. */
  unpin(key: string, packageName?: string): void {
    const tool = this.tools.delete(key);
    const pkg = packageName !== undefined && this.packages.delete(packageName);
    if (tool || pkg) {
      this.changed();
    }
  }

  /**
   * A listed tool whose package is pinned whole becomes a pin of its own, so
   * it stays pinned once the package pin retires. Stored, but no menu
   * re-lays out: it was pinned already.
   */
  adopt(key: string, packageName: string | undefined): void {
    if (packageName === undefined || !this.packages.has(packageName) || this.tools.has(key)) {
      return;
    }
    this.tools.add(key);
    this.onChange?.(this.pinnedTools, this.pinnedPackages);
  }

  /** Hear every change, the user's or the stored set's; returns the unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    this.notify();
    this.onChange?.(this.pinnedTools, this.pinnedPackages);
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}
