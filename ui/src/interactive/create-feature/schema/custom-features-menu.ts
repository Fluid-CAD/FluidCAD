import type { PackageRef } from '../../../api';
import { HubIcons } from '../../../ui/hub/hub-icons';
import type { Navbar } from '../../../ui/navbar';
import type { NavbarMode } from '../../../ui/navbar/navbar';
import type { ToolbarPins } from '../../../ui/toolbar-pins';
import type { CommandSpec } from '../../../workspace/commands';
import { ToolMenuBase, ToolMenuCell, type ToolMenuCellEvents } from '../tool-menu';

/** How one feature shows in the menu. */
export type CustomFeatureCellSpec = {
  /** The feature's id — the cell's `data-tool="feature:<id>"`; null for an entry that has none (a module that failed to load). */
  id: string | null;
  /** The cell's `data-tool` in place of `feature:<id>` (a generated definition's `generated:<id>`). */
  tool?: string;
  label: string;
  iconSrc: string;
  /** The cell's aria label: the full label (with the description), or why the entry can't be offered. */
  tip: string;
  /** The feature's description — its tooltip, as a built-in tool's says what it does; absent, the tooltip is {@link tip}. */
  description?: string;
  /** Create-group features list first, then modify. */
  group: 'create' | 'modify';
  /** An entry the catalog can't offer: greyed, and its tooltip says why. */
  disabled?: boolean;
  /**
   * The installed package the feature comes from; absent for the
   * workspace's own. The menu groups by it, and its features pinned to the
   * toolbar share a group there.
   */
  package?: PackageRef;
};

/** A group's heading, once a package's features share the menu with the workspace's. */
const GROUP_HEADING = 'flex items-center gap-1.5 px-1 pt-1.5 pb-1 text-[11px] text-base-content/55 min-w-0 first:pt-0.5';

/**
 * One feature in the menu's grid: its icon over its label, the click that
 * opens its dialog, and the armed styling while that dialog is open. The
 * dialog drives it as it would its own toolbar button — and once it is
 * pinned to the toolbar, it is one, on the bar.
 */
export class CustomFeatureCell extends ToolMenuCell<CustomFeatureCellSpec> {
  constructor(
    spec: CustomFeatureCellSpec,
    private readonly cellEvents: ToolMenuCellEvents<CustomFeatureCell> & {
      /** The cell's package changed (a library package got pinned): it may change group. */
      regroup: () => void;
    },
  ) {
    super(spec, CustomFeatureCell.toolOf(spec), cellEvents);
  }

  /** The cell's `data-tool`: its own, else `feature:<id>`; none for an entry with no id. */
  static toolOf(spec: CustomFeatureCellSpec): string | undefined {
    return spec.tool ?? (spec.id !== null ? `feature:${spec.id}` : undefined);
  }

  /**
   * Whatever greys a feature, Quick Find gives its tip as the reason: for
   * an entry the catalog can't offer, the tip says why.
   */
  protected override commandBlocked(): string | null {
    return this.disabled ? this.spec.tip : null;
  }

  /**
   * The package the feature comes from changed while its dialog stayed (the
   * project just pinned a library package by using it): the cell moves to
   * that package's group.
   */
  setPackage(pkg: PackageRef | undefined): void {
    const before = JSON.stringify(this.spec.package ?? null);
    if (before === JSON.stringify(pkg ?? null)) {
      return;
    }
    (this.spec as { package?: PackageRef }).package = pkg;
    this.cellEvents.regroup();
  }
}

/**
 * Where a {@link CustomFeaturesMenu} sits and what it says. Every field has
 * the part bar's Custom button as its default; the assembly bar's dropdown
 * of generated parts and assemblies gives its own.
 */
export type CustomFeaturesMenuOptions = {
  /** The navbar group the button sits in (default {@link CustomFeaturesMenu.GROUP}). */
  group?: string;
  /** The bench the button, the dropdown and the pinned groups show on (default `'part'`). */
  mode?: NavbarMode;
  /** The button's label on the toolbar (default "Custom"). */
  label?: string;
  /** The button's icon, a toolbar icon name for `iconUrl` (default `custom-features`). */
  icon?: string;
  /** The button's tooltip and aria label (default "Custom features"). */
  tip?: string;
  /** The button wrapper's `data-tool` (default `custom-features`). */
  tool?: string;
  /** The dropdown's `data-role` (default `custom-features-menu`). */
  role?: string;
  /** How a pinned group's toolbar key starts: `<prefix><name>@<version>`, `<prefix>workspace` (default `custom-package:`). */
  pinnedPrefix?: string;
  /** The toolbar's pins, shared by every dropdown: given, each feature carries a pin. */
  pins?: ToolbarPins;
  /** What the empty dropdown says, nothing listed (default: no custom features installed). */
  emptyText?: string;
  /** What it says with every entry pinned to the toolbar. */
  allPinnedText?: string;
};

/**
 * The workspace's own features (its `*.feature.js` builders) under one
 * toolbar button: "Custom", the last group on the part bar (the page builds
 * it after every tool group), opening a dropdown with a three-column grid
 * of the features —
 * create-group ones first, then modify, each by label. A cell opens its
 * feature's dialog; an entry the catalog can't offer sits greyed with its
 * reason as the tooltip. The engine's built-ins that describe themselves
 * the same way (Draft) keep their regular buttons.
 *
 * The button shows while there is a feature to list, or, once the page
 * gives it somewhere to send the user ({@link setEmptyAction}: the Hub
 * panel, H11), with none: the dropdown then says no custom features are
 * installed and opens the Hub panel. It leaves the bar with the create
 * buttons while a sketch is up (Finish Sketch hands it
 * {@link setSketchHidden}), and reads as armed while one of its features'
 * dialogs is open. The dropdown closes on a cell's click, Escape, a press
 * or a wheel anywhere else, and whenever a dialog opens; cells come and go
 * with the catalog under an open dropdown.
 *
 * Each feature in the dropdown carries a pin: pinned, it leaves the
 * dropdown for the toolbar, as a button in its source's group (between
 * dividers) ahead of the Custom button — the project's own first, then each
 * package by name, so the pinned features of one package sit together. A
 * right-click on a pinned feature unpins it. The pins are the user's (the
 * shared {@link ToolbarPins}, keyed `custom:<package>/<tool>`), so a
 * package's pinned features follow it into every project that offers it.
 *
 * The same dropdown serves the assembly bar ({@link CustomFeaturesMenuOptions}):
 * a group of its own in `'assembly'` mode, listing generated parts and
 * assemblies — never shown in part mode, as the part bar's never shows in
 * assembly mode.
 */
export class CustomFeaturesMenu extends ToolMenuBase<CustomFeatureCellSpec, CustomFeatureCell> {
  /** The navbar group the part bar's button sits in. */
  static readonly GROUP = 'custom';

  /** The toolbar groups of the sources with a pinned feature listed now, by group key. */
  private readonly pinnedGroups = new Map<string, HTMLElement>();
  /** What the empty dropdown's button does (open the Hub panel); null hides the button with nothing to list. */
  private emptyAction: (() => void) | null = null;
  private readonly pinnedPrefix: string;

  constructor(navbar: Navbar, options: CustomFeaturesMenuOptions = {}) {
    super(navbar, {
      group: options.group ?? CustomFeaturesMenu.GROUP,
      mode: options.mode ?? 'part',
      label: options.label ?? 'Custom',
      icon: options.icon ?? 'custom-features',
      tip: options.tip ?? 'Custom features',
      tool: options.tool ?? 'custom-features',
      role: options.role ?? 'custom-features-menu',
      emptyText: options.emptyText
        ?? 'No custom features installed. Check FluidCAD Hub for packages of features and parts.',
      allPinnedText: options.allPinnedText
        ?? 'Every custom feature is pinned to the toolbar. Right-click a pinned feature to unpin it.',
      columns: 3,
      ...(options.pins ? { pins: options.pins } : {}),
    });
    this.pinnedPrefix = options.pinnedPrefix ?? 'custom-package:';
  }

  /** Whether the button is on the bar: a feature left to list (or the empty state's way to the hub), and no sketch up. */
  override get isVisible(): boolean {
    return (this.cells.some(cell => !cell.pinned) || this.emptyAction !== null) && !this.sketchHidden;
  }

  /**
   * Keep the button with no custom features, its dropdown saying so with a
   * button that runs `action` (the page opens the Hub panel); null goes back
   * to hiding it.
   */
  setEmptyAction(action: (() => void) | null): void {
    this.emptyAction = action;
    this.layout();
  }

  protected createCell(spec: CustomFeatureCellSpec, events: ToolMenuCellEvents<ToolMenuCell<CustomFeatureCellSpec>>): CustomFeatureCell {
    return new CustomFeatureCell(spec, { ...events, regroup: () => this.layout() });
  }

  /**
   * The feature as a command: Quick Find finds it whether it sits in the
   * dropdown (the button on the bar) or, pinned, on the bar itself.
   */
  protected commandSpec(cell: CustomFeatureCell): CommandSpec {
    const { spec } = cell;
    return {
      id: `custom:${spec.tool ?? spec.id ?? spec.label}`,
      title: spec.label,
      tip: spec.description ?? spec.tip,
      iconSrc: spec.iconSrc,
      toolbar: this.groupKey,
      bench: this.mode === 'assembly' ? 'Generated' : 'Custom',
    };
  }

  /**
   * `custom:<package>/<tool>` for a package's feature, `custom:<tool>` for
   * the project's own; none for an entry with no id (it can't be offered).
   */
  protected pinKey(cell: CustomFeatureCell): string | null {
    const tool = CustomFeatureCell.toolOf(cell.spec);
    if (tool === undefined) {
      return null;
    }
    const pkg = cell.spec.package;
    return pkg ? `custom:${pkg.name}/${tool}` : `custom:${tool}`;
  }

  /** A package pinned whole, before pins were per tool, still pins its features. */
  protected override pinPackage(cell: CustomFeatureCell): string | undefined {
    return cell.spec.package?.name;
  }

  /**
   * Order the grid, then bring the bar, the button and an open dropdown in
   * line with it. Each pinned feature goes to its source's toolbar group;
   * the rest stay in the dropdown. With a package's features there, each
   * source gets its own grid under a heading: the workspace's ("This
   * project") first, then each package by name.
   */
  protected layout(): void {
    this.cells.sort(CustomFeaturesMenu.compare);
    const pinnedCells = new Set(this.applyPins());
    for (const cell of pinnedCells) {
      // A feature its package's old whole pin covers becomes a pin of its own.
      const key = this.pinKey(cell);
      if (key !== null) {
        this.pins?.adopt(key, this.pinPackage(cell));
      }
    }
    const groups = CustomFeaturesMenu.groupsOf(this.cells);
    const pinned = groups
      .map(group => ({ pkg: group.pkg, cells: group.cells.filter(cell => pinnedCells.has(cell)) }))
      .filter(group => group.cells.length > 0);
    const listed = groups
      .map(group => ({ pkg: group.pkg, cells: group.cells.filter(cell => !pinnedCells.has(cell)) }))
      .filter(group => group.cells.length > 0);
    this.layoutBar(pinned);
    if (listed.length === 0 && this.emptyAction) {
      this.panel.replaceChildren(this.emptyState(this.cells.length > 0));
    } else {
      const headed = listed.some(group => group.pkg !== null);
      const children: HTMLElement[] = [];
      for (const group of listed) {
        if (headed) {
          children.push(this.heading(group.pkg));
        }
        const grid = this.grid(group.cells);
        grid.dataset.group = group.pkg ? group.pkg.name : 'workspace';
        children.push(grid);
      }
      this.panel.replaceChildren(...children);
    }
    this.settle();
  }

  /**
   * One toolbar group per source with a pinned feature, in menu order,
   * right before the Custom button's: groups left with no pinned feature
   * leave the bar, new ones go in ahead of the next one kept.
   */
  private layoutBar(groups: readonly { pkg: PackageRef | null; cells: CustomFeatureCell[] }[]): void {
    const keyOf = (pkg: PackageRef | null) => `${this.pinnedPrefix}${pkg ? `${pkg.name}@${pkg.version}` : 'workspace'}`;
    const keep = new Set(groups.map(group => keyOf(group.pkg)));
    for (const key of [...this.pinnedGroups.keys()]) {
      if (!keep.has(key)) {
        this.navbar.removeGroup(key);
        this.pinnedGroups.delete(key);
      }
    }
    let next = this.groupKey;
    for (const group of [...groups].reverse()) {
      const key = keyOf(group.pkg);
      let host = this.pinnedGroups.get(key);
      if (!host) {
        host = this.navbar.addGroup(key, { visible: false, before: next, mode: this.mode });
        host.dataset.package = group.pkg ? group.pkg.name : 'workspace';
        this.pinnedGroups.set(key, host);
      }
      host.replaceChildren(...group.cells.map(cell => cell.el));
      next = key;
    }
  }

  /**
   * No custom features — or every one pinned to the toolbar (`allPinned`):
   * what that means, and the way to the Hub panel.
   */
  private emptyState(allPinned: boolean): HTMLDivElement {
    const box = document.createElement('div');
    box.dataset.ref = 'empty';
    box.className = 'w-64 p-1.5 flex flex-col gap-2.5';
    const text = document.createElement('p');
    text.className = 'text-xs text-base-content/75 leading-snug';
    text.textContent = allPinned ? this.allPinnedText : this.emptyText;
    const open = document.createElement('button');
    open.type = 'button';
    open.dataset.ref = 'open-hub';
    open.className = 'btn btn-sm btn-primary gap-1.5 self-start';
    open.append(HubIcons.span(HubIcons.PACKAGES, '[&>svg]:size-4'), 'Open FluidCAD Hub');
    open.addEventListener('click', () => {
      this.close();
      this.emptyAction?.();
    });
    box.append(text, open);
    return box;
  }

  /** The cells by source, in menu order: the workspace's, then each package by name and version. */
  private static groupsOf(cells: readonly CustomFeatureCell[]): { pkg: PackageRef | null; cells: CustomFeatureCell[] }[] {
    const groups = new Map<string, { pkg: PackageRef | null; cells: CustomFeatureCell[] }>();
    for (const cell of cells) {
      const pkg = cell.spec.package ?? null;
      const key = pkg ? `${pkg.name}@${pkg.version}` : '';
      if (!groups.has(key)) {
        groups.set(key, { pkg, cells: [] });
      }
      groups.get(key)!.cells.push(cell);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)))
      .map(([, group]) => group);
  }

  private heading(pkg: PackageRef | null): HTMLDivElement {
    const heading = document.createElement('div');
    heading.className = GROUP_HEADING;
    heading.dataset.groupHeading = pkg ? pkg.name : 'workspace';
    const name = document.createElement('span');
    name.className = 'truncate font-medium text-base-content/70';
    name.textContent = pkg ? pkg.name : 'This project';
    heading.appendChild(name);
    if (pkg) {
      const version = document.createElement('span');
      version.className = 'tabular-nums shrink-0';
      version.textContent = pkg.version;
      heading.appendChild(version);
    }
    return heading;
  }

  /** Create-group features first, then modify, each by label. */
  private static compare(a: CustomFeatureCell, b: CustomFeatureCell): number {
    const rank = (cell: CustomFeatureCell) => (cell.spec.group === 'modify' ? 1 : 0);
    return rank(a) - rank(b)
      || a.spec.label.localeCompare(b.spec.label)
      || (a.spec.id ?? '').localeCompare(b.spec.id ?? '');
  }

  /** The pinned groups leave the bar with the button while a sketch is up. */
  protected override syncVisible(): void {
    super.syncVisible();
    for (const key of this.pinnedGroups.keys()) {
      this.navbar.setGroupVisible(key, !this.sketchHidden);
    }
  }
}
