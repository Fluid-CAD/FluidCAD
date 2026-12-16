import type { Navbar, NavbarMode } from '../ui/navbar';
import { iconImage } from '../ui/object-icons';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE, TOOLBAR_BTN_ICON, TOOLBAR_BTN_LABEL } from '../ui/toolbar-styles';
import type { CommandContext, CommandRegistry } from './commands';

/** The app's toolbar group a public name stands for: its key on the bar, and the bench it shows on. */
type AppGroup = { readonly key: string; readonly mode: NavbarMode };

/** What a package's command needs to have a button on the bar. */
export type PackageToolbarButton = {
  /** The command the button runs and shows, as the registry holds it. */
  command: string;
  /** The package that declares it: a group it makes is its own. */
  package: string;
  /** The `toolbar` it names: one of {@link PackageToolbar.GROUPS}, or a group of the package's own. */
  group: string;
  /** Its picture: an image URL, drawn as an `<img>`. */
  iconSrc: string;
  /** The caption under the picture. */
  label: string;
  /** The tooltip; the command's refusal takes its place while it is blocked. */
  tip: string;
  /** The bench it shows on; omitted, both. */
  context?: CommandContext;
};

/** A button on the bar, and what it shows. */
type Placed = {
  spec: PackageToolbarButton;
  wrap: HTMLSpanElement;
  button: HTMLButtonElement;
  /** The package's own group it sits in; null in one of the app's. */
  own: string | null;
};

/**
 * The buttons a package's commands put on the main toolbar (manifest
 * `commands[].toolbar`, plan 2.6 and D25). Each is drawn from the command
 * the page registered (the registry), so it shows what the command is now:
 * refused, it is greyed with the reason as its tooltip; hidden, it is off
 * the bar; pressed, it is armed. A press runs the command.
 *
 * Where it goes:
 * - A name of {@link GROUPS}, the app's groups a package may join: at the
 *   end of that group, after the app's own tools and any it pins there
 *   (`Navbar.groupEnd`), on the group's bench only.
 * - Any other name: a group the package owns, one per package, name and
 *   bench, keyed so that two packages never share one. It goes after the
 *   app's own groups, shows only on its bench (a command with no `context`
 *   has a button on both), and leaves the bar with its last button.
 *
 * The icon is an `<img>`; the caption and the tooltip are set as text.
 * Nothing of a package is ever markup in the page.
 */
export class PackageToolbar {
  /**
   * The app's toolbar groups a package may name, by a public name that
   * stays when the bar's own keys change. Groups that come and go with a
   * mode (Sketch, the timeline's history, Find), that hold one fixed tool
   * (Part, Color, Connector) or that are packages' already (Custom, pinned
   * packages) are not offered.
   */
  static readonly GROUPS: Readonly<Record<string, AppGroup>> = Object.freeze({
    create: { key: 'create', mode: 'part' },
    modify: { key: 'modify', mode: 'part' },
    detail: { key: 'detail', mode: 'part' },
    repeat: { key: 'repeat', mode: 'part' },
    boolean: { key: 'boolean', mode: 'part' },
    transform: { key: 'transform', mode: 'part' },
    curves: { key: 'curves', mode: 'part' },
    surfaces: { key: 'surfaces', mode: 'part' },
    'sheet-metal': { key: 'sheet-metal', mode: 'part' },
    insert: { key: 'assembly-insert', mode: 'assembly' },
    mate: { key: 'assembly-mate', mode: 'assembly' },
    relation: { key: 'assembly-relation', mode: 'assembly' },
  } satisfies Record<string, AppGroup>);

  private readonly placed = new Set<Placed>();
  /** The package's own groups on the bar, by key: how many buttons each holds. */
  private readonly owned = new Map<string, number>();

  constructor(
    private readonly navbar: Pick<Navbar, 'addGroup' | 'removeGroup' | 'getGroup' | 'groupEnd'>,
    private readonly registry: CommandRegistry,
  ) {
    registry.subscribe(() => this.sync());
  }

  /** The key of a package's own group on one bench: `package:<name>:<group>@<bench>`. */
  static ownGroupKey(packageName: string, group: string, bench: NavbarMode): string {
    return `package:${packageName}:${group}@${bench}`;
  }

  /** Put a command's button on the bar; returns its removal. A command whose bench the group never shows gets none. */
  place(spec: PackageToolbarButton): () => void {
    const placed: Placed[] = [];
    const app = Object.hasOwn(PackageToolbar.GROUPS, spec.group) ? PackageToolbar.GROUPS[spec.group] : null;
    const end = app ? this.navbar.groupEnd(app.key) : null;
    if (app && end) {
      if (spec.context === undefined || spec.context === app.mode) {
        placed.push(this.add(spec, end, null));
      }
    } else {
      // A group the package owns, or an app's this page does not have: the package's own, on each bench the command is for.
      const benches: NavbarMode[] = spec.context ? [spec.context] : ['part', 'assembly'];
      for (const bench of benches) {
        const key = PackageToolbar.ownGroupKey(spec.package, spec.group, bench);
        const host = this.navbar.getGroup(key) ?? this.navbar.addGroup(key, { mode: bench });
        host.dataset.package = spec.package;
        this.owned.set(key, (this.owned.get(key) ?? 0) + 1);
        placed.push(this.add(spec, host, key));
      }
    }
    this.sync();
    let removed = false;
    return () => {
      if (removed) {
        return;
      }
      removed = true;
      for (const entry of placed) {
        this.placed.delete(entry);
        entry.wrap.remove();
        if (entry.own !== null) {
          const left = (this.owned.get(entry.own) ?? 1) - 1;
          if (left > 0) {
            this.owned.set(entry.own, left);
          } else {
            this.owned.delete(entry.own);
            this.navbar.removeGroup(entry.own);
          }
        }
      }
    };
  }

  /** Every button as its command is now. */
  sync(): void {
    for (const { spec, wrap, button } of this.placed) {
      const command = this.registry.get(spec.command);
      wrap.classList.toggle('hidden', !command || command.hidden);
      button.disabled = !command || !command.enabled || command.blocked !== null;
      wrap.dataset.tip = command?.blocked ?? spec.tip;
      button.className = command?.pressed ? TOOLBAR_BTN_ACTIVE : TOOLBAR_BTN_BASE;
      if (command?.spec.toggle) {
        button.setAttribute('aria-pressed', String(command.pressed));
      }
    }
  }

  /** The button, as the toolbar's own tools are drawn: the icon over its caption, the tooltip on a wrapper. */
  private add(spec: PackageToolbarButton, host: HTMLElement, own: string | null): Placed {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = TOOLBAR_BTN_BASE;
    button.dataset.command = spec.command;
    button.setAttribute('aria-label', spec.label);
    const img = iconImage(spec.iconSrc, TOOLBAR_BTN_ICON);
    const caption = document.createElement('span');
    caption.className = `${TOOLBAR_BTN_LABEL} max-w-[5.5rem] truncate`;
    caption.textContent = spec.label;
    button.append(img, caption);
    button.addEventListener('click', () => this.registry.get(spec.command)?.run());
    const wrap = document.createElement('span');
    wrap.className = 'tooltip tooltip-bottom shrink-0';
    wrap.dataset.tip = spec.tip;
    wrap.appendChild(button);
    host.appendChild(wrap);
    const entry: Placed = { spec, wrap, button, own };
    this.placed.add(entry);
    return entry;
  }
}
