import { ToolbarScroller } from './toolbar-scroller';

/**
 * Which workbench a tool group belongs to. The bar shows only the groups of
 * the current mode — part-design tools while a part is open, assembly tools
 * while an assembly is open. Everything registered before the mode concept
 * existed is a part-design group, so `'part'` is the default. A drawing has
 * no bench of its own on the bar: in `'drawing'` mode neither bench's
 * groups show, and its sheet's buttons take the bar ({@link Navbar.cover}).
 */
export type NavbarMode = 'part' | 'assembly' | 'drawing';

/**
 * A group's workbench membership: one mode, or `'all'` for tools that serve
 * both benches (the Connector tool — parts declare connectors, and from an
 * assembly view it writes into the picked part's own file).
 */
export type NavbarGroupMode = NavbarMode | 'all';

interface ToolbarGroup {
  key: string;
  host: HTMLDivElement;
  /** Divider rendered *before* this group; shown only when a visible group precedes it. */
  divider: HTMLDivElement;
  /** Intended visibility, as its owner last set it. */
  visible: boolean;
  /** When visible, suppresses every non-exclusive group (takes over the bar). */
  exclusive: boolean;
  /**
   * `'end'` groups always render after every `'start'` group and are immune to
   * the exclusive-group takeover — used for trailing status groups (region /
   * trim picking) that must stay last and remain visible even while the sketch
   * toolbar owns the bar.
   */
  anchor: 'start' | 'end';
  /**
   * A `'start'` group that survives the exclusive-group takeover in place —
   * used for the create-feature group, which must stay reachable while the
   * sketch toolbar owns the bar (extruding is how a sketch gets finished).
   */
  immune: boolean;
  /** Workbench this group belongs to — hidden while the bar is in another mode ('all' always shows). */
  mode: NavbarGroupMode;
  /** Where another contributor's buttons go, after the owner's ({@link Navbar.groupEnd}); null until one is asked for. */
  end: HTMLDivElement | null;
}

/**
 * The secondary tool bar, docked directly below the {@link TopBar}. It is
 * always present so the layout stays stable, and hosts an ordered set of tool
 * *groups*. Each group is shown or hidden independently (via
 * {@link setGroupVisible}) as its activation conditions change — e.g. the
 * sketch group appears only while a sketch is active. Dividers between groups
 * are managed automatically so only visible groups are separated.
 *
 * The groups do not sit on the bar directly but on a {@link ToolbarScroller}
 * track, which lets the bar hold more tools than the window is wide and offers
 * scroll arrows when it does.
 */
export class Navbar {
  private el: HTMLDivElement;
  private scroller: ToolbarScroller;
  private groups: ToolbarGroup[] = [];
  /** The visible groups behind the last reflow, to spot a wholesale swap. */
  private visibleSignature = '';
  /** Current workbench — only groups of this mode are shown. */
  private mode: NavbarMode = 'part';
  /**
   * The bar as the last full render left it — every group host, divider and
   * button wrapper mapped to its display (null = hidden) — for {@link freeze}
   * to put back. Null until {@link captureLayout} has run once.
   */
  private layout: Map<HTMLElement, string | null> | null = null;
  /** A feature edit session owns the view — see {@link freeze}. */
  private frozen = false;
  /** Where the tools covering the bar's own sit ({@link cover}), before the groups' track. */
  private readonly coverHost: HTMLDivElement;

  constructor(container: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className =
      // `touch-pan-y`: a finger moving sideways on the bar is the tools'
      // scroller's (ToolbarScroller), never a pan of the page, which the
      // browser would carry to its edge and take for "back".
      'absolute top-12 left-0 right-0 h-14 z-[120] flex items-center px-2 ' +
      'panel-bg border-b border-base-content/10 select-none touch-pan-y';
    container.appendChild(this.el);
    // Toolbar buttons never take keyboard focus from a click. A clicked
    // button would otherwise hold focus indefinitely, and when the window is
    // re-activated (Alt-Tab back) the browser re-matches the focused element
    // as :focus-visible — which drops daisyUI's soft/ghost styling and flips
    // an armed tool to solid primary under its muted caption. Click handling
    // and Tab focus are unaffected.
    this.el.addEventListener('mousedown', (e) => {
      if (e.target instanceof Element && e.target.closest('button')) {
        e.preventDefault();
      }
    });
    this.coverHost = document.createElement('div');
    this.coverHost.dataset.ref = 'navbar-cover';
    this.coverHost.className = 'hidden flex items-center gap-0.5 shrink-0';
    this.el.appendChild(this.coverHost);
    this.scroller = new ToolbarScroller(this.el);
  }

  /**
   * Show `tools` on the bar in place of every group of its own, whatever the
   * mode, an exclusive group or a freeze says: a document's page in the
   * model's place shows its own buttons only. The groups stay as their
   * owners set them underneath, out of sight (so Quick Find offers none of
   * them meanwhile), and null gives the bar back to them as they stand then.
   */
  cover(tools: HTMLElement | null): void {
    this.coverHost.replaceChildren(...(tools ? [tools] : []));
    this.coverHost.classList.toggle('hidden', tools === null);
    this.scroller.track.classList.toggle('hidden', tools !== null);
    this.scroller.refresh();
  }

  /** Whether {@link cover} has tools on the bar in place of its own. */
  get isCovered(): boolean {
    return !this.coverHost.classList.contains('hidden');
  }

  /**
   * Register a tool group (in call order) and return its content host to fill
   * with buttons. `visible` controls whether the group is shown initially;
   * `exclusive` groups hide every other group whenever they are visible.
   * `before` places it ahead of that registered group instead of last (a
   * package pinned to the bar goes ahead of the Custom button).
   */
  addGroup(
    key: string,
    opts: {
      visible?: boolean; exclusive?: boolean; anchor?: 'start' | 'end'; immune?: boolean; mode?: NavbarGroupMode;
      before?: string;
    } = {},
  ): HTMLElement {
    const divider = document.createElement('div');
    divider.className = 'w-px h-8 bg-base-content/[0.12] mx-1 shrink-0 hidden';

    // Buttons sit close together inside a group; the dividers carry the
    // separation between groups, so the bar fits more tools before it scrolls.
    const host = document.createElement('div');
    host.className = 'flex items-center gap-0.5 shrink-0';

    const group: ToolbarGroup = {
      key,
      host,
      divider,
      visible: opts.visible ?? true,
      exclusive: opts.exclusive ?? false,
      anchor: opts.anchor ?? 'start',
      immune: opts.immune ?? false,
      mode: opts.mode ?? 'part',
      end: null,
    };

    // Keep 'end'-anchored groups after every 'start' group in both the array
    // and the DOM, so a trailing group stays last even when 'start' groups are
    // registered later.
    const next = this.groups.find((g) => g.key === opts.before && g.anchor === group.anchor)
      ?? (group.anchor === 'start' ? this.groups.find((g) => g.anchor === 'end') : undefined);
    const track = this.scroller.track;
    if (next) {
      this.groups.splice(this.groups.indexOf(next), 0, group);
      track.insertBefore(divider, next.divider);
      track.insertBefore(host, next.divider);
    } else {
      this.groups.push(group);
      track.appendChild(divider);
      track.appendChild(host);
    }
    this.reflow();
    return host;
  }

  /** Show or hide a group as its activation condition changes. */
  setGroupVisible(key: string, visible: boolean): void {
    const group = this.groups.find((g) => g.key === key);
    if (!group || group.visible === visible) {
      return;
    }
    group.visible = visible;
    this.reflow();
  }

  /** Take a group, its buttons and its divider off the bar for good (a package unpinned from it). */
  removeGroup(key: string): void {
    const group = this.groups.find((g) => g.key === key);
    if (!group) {
      return;
    }
    this.groups.splice(this.groups.indexOf(group), 1);
    group.divider.remove();
    group.host.remove();
    group.end?.remove();
    this.reflow();
  }

  /**
   * The end of a group: a host right after everything its owner puts in the
   * group, for buttons another contributor adds there (a package's
   * commands). The owner's rebuilds of its own host never reach it. It
   * shows with the group, except while an exclusive group owns the bar: a
   * group immune to that keeps only its owner's tools through it. Null for
   * a group that is not registered.
   */
  groupEnd(key: string): HTMLElement | null {
    const group = this.groups.find((g) => g.key === key);
    if (!group) {
      return null;
    }
    if (!group.end) {
      const end = document.createElement('div');
      end.dataset.groupEnd = key;
      end.className = 'flex items-center gap-0.5 shrink-0 ml-0.5 empty:hidden';
      group.host.after(end);
      group.end = end;
      if (this.frozen) {
        end.setAttribute('inert', '');
      }
      this.reflow();
    }
    return group.end;
  }

  /** Content host of an already-registered group, for a second contributor. */
  getGroup(key: string): HTMLElement | null {
    return this.groups.find((g) => g.key === key)?.host ?? null;
  }

  /**
   * Swap the bar to the given workbench. Groups of the other mode disappear
   * wholesale (their owners' visibility is kept, so flipping back restores
   * the bar exactly as it was).
   */
  setMode(mode: NavbarMode): void {
    if (this.mode === mode) {
      return;
    }
    this.mode = mode;
    this.reflow();
  }

  /**
   * Remember the bar as it stands, so a feature edit session can {@link freeze}
   * it to this layout. main.ts calls it after every full (non-rollback)
   * render. Skipped while an exclusive group owns the bar (an edit session
   * always opens over the 3D tools, never the sketch ones) and while frozen
   * (the displays on screen are the overrides, not the owners' state).
   */
  captureLayout(): void {
    if (this.frozen || this.exclusiveActive()) {
      return;
    }
    const layout = new Map<HTMLElement, string | null>();
    const record = (el: HTMLElement) => {
      const hidden = el.classList.contains('hidden') || el.classList.contains('feature-sketch-hidden');
      layout.set(el, hidden ? null : getComputedStyle(el).display);
    };
    for (const group of this.groups) {
      record(group.divider);
      for (const host of Navbar.hostsOf(group)) {
        record(host);
        for (const child of host.children) {
          record(child as HTMLElement);
        }
      }
    }
    this.layout = layout;
  }

  /**
   * A feature edit session opened: the bar keeps the layout of the last full
   * render (the session's rollback render must not reshape it) and takes no
   * clicks until {@link unfreeze}. The owners' own visibility updates keep flowing
   * underneath as inline overrides, so unfreezing lands on their current
   * state. The group hosts go inert — buttons, tooltips and focus alike —
   * and the dimming rides the `navbar-frozen` class (styles.css).
   */
  freeze(): void {
    if (this.frozen) {
      return;
    }
    this.frozen = true;
    this.el.classList.add('navbar-frozen');
    if (this.layout) {
      for (const [el, display] of this.layout) {
        el.style.setProperty('display', display ?? 'none', 'important');
      }
    }
    for (const group of this.groups) {
      for (const host of Navbar.hostsOf(group)) {
        host.setAttribute('inert', '');
      }
    }
    this.scroller.refresh();
  }

  /** The edit session is over and a full render has landed — back to the owners' state. */
  unfreeze(): void {
    if (!this.frozen) {
      return;
    }
    this.frozen = false;
    this.el.classList.remove('navbar-frozen');
    if (this.layout) {
      for (const el of this.layout.keys()) {
        el.style.removeProperty('display');
      }
    }
    for (const group of this.groups) {
      for (const host of Navbar.hostsOf(group)) {
        host.removeAttribute('inert');
      }
    }
    this.reflow();
  }

  get isFrozen(): boolean {
    return this.frozen;
  }

  /** A group's buttons: its owner's host, and its end when it has one. */
  private static hostsOf(group: ToolbarGroup): HTMLElement[] {
    return group.end ? [group.host, group.end] : [group.host];
  }

  /** An exclusive group of the current mode is up — it owns the bar. */
  private exclusiveActive(): boolean {
    return this.groups.some(
      (g) => g.exclusive && g.visible && (g.mode === 'all' || g.mode === this.mode),
    );
  }

  /** A group shows only if its condition holds and no exclusive group is overriding it. */
  private isEffectivelyVisible(group: ToolbarGroup): boolean {
    if (group.mode !== 'all' && group.mode !== this.mode) {
      return false;
    }
    if (!group.visible) {
      return false;
    }
    // Trailing status groups and immune groups show whenever they have
    // content, even while an exclusive group (e.g. the sketch toolbar) has
    // taken over the bar.
    if (group.anchor === 'end' || group.immune) {
      return true;
    }
    // An exclusive group in the *other* mode is off-bar and must not
    // suppress anything (a sketch group still set visible while the scene
    // flips to assembly would otherwise blank the assembly tools).
    return this.exclusiveActive() ? group.exclusive : true;
  }

  /** Apply effective visibility to each group and show a leading divider only
   *  for visible groups that follow another visible group. */
  private reflow(): void {
    let seenVisible = false;
    const visibleKeys: string[] = [];
    const takenOver = this.exclusiveActive();
    for (const group of this.groups) {
      const visible = this.isEffectivelyVisible(group);
      group.host.classList.toggle('hidden', !visible);
      // Another contributor's buttons step aside while an exclusive group owns the bar, whatever the group's immunity.
      group.end?.classList.toggle('hidden', !visible || (takenOver && !group.exclusive));
      group.divider.classList.toggle('hidden', !(visible && seenVisible));
      if (visible) {
        seenVisible = true;
        visibleKeys.push(group.key);
      }
    }

    // A frozen bar shows its captured layout regardless of the classes just
    // toggled (inline overrides win) — nothing to scroll for; unfreezing
    // reflows again and settles the scroller then.
    if (this.frozen) {
      return;
    }
    // A different set of groups is a different toolbar — entering sketch mode
    // swaps the bar wholesale — so show it from the start rather than stranding
    // the user mid-scroll in tools they have never seen. Buttons appearing and
    // disappearing *within* the same groups only re-measures.
    const signature = visibleKeys.join(',');
    if (signature === this.visibleSignature) {
      this.scroller.refresh();
    } else {
      this.visibleSignature = signature;
      this.scroller.reset();
    }
  }
}
