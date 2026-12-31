import { TooltipClamp } from '../ui/tooltip-clamp';
import { ICON_CLOSE, ICON_MAXIMIZE, ICON_MINIMIZE } from '../ui/icons';
import { iconImage } from '../ui/object-icons';
import { TOOLBAR_BTN_ACTIVE, TOOLBAR_BTN_BASE, TOOLBAR_BTN_LABEL } from '../ui/toolbar-styles';
import type { CommandRegistry } from './commands';
import type { WorkspaceCommand, WorkspaceSpec, WorkspaceSurface } from './workspace';

const BUTTON = 'btn btn-ghost btn-square btn-xs shrink-0 text-base-content/60 hover:text-base-content';
/** A title bar button with its label beside the icon. */
const LABELLED_BUTTON = 'btn btn-ghost btn-xs shrink-0 gap-1 px-1.5 font-normal text-base-content/60 hover:text-base-content';

/** How a workspace's frame is built, beyond its spec. */
export type WorkspaceFrameOptions = {
  /** What the close button does. */
  onClose?: () => void;
  /**
   * What the maximize button does: a `split` workspace with a title bar
   * gets one, before the close button, when the host gives this. The host's
   * own, like the close button: the workspace is never told of a press, only
   * of how it is seated ({@link setMaximized}).
   */
  onMaximize?: () => void;
  /** The page's commands, which the buttons are drawn from. */
  registry?: CommandRegistry;
  /**
   * The page has a toolbar a `full` workspace's buttons go on ({@link WorkspaceFrame.tools}),
   * in place of the title bar.
   */
  toolbar?: boolean;
};

/**
 * A button as the frame draws it: a small icon in the title bar, or a
 * toolbar cell (an icon over its caption, the tooltip on a wrapper).
 */
/** A button's picture: SVG markup of the app's own, or an image URL a package's icon is drawn from. */
type ButtonIcon = { icon?: string; iconSrc?: string };

type ButtonView = {
  readonly button: HTMLButtonElement;
  /** What is hidden to take it off screen. */
  readonly outer: HTMLElement;
  setTip(tip: string): void;
  setPressed(pressed: boolean): void;
};

/**
 * A workspace's element: the title bar — the title, the workspace's own header
 * content, the buttons its spec declares and the close button — over the
 * body the workspace fills. Pure DOM, hidden until {@link setVisible}; where it
 * sits, and over what, is the host's to say.
 *
 * Given the page's commands, the buttons are the commands whose toolbar is
 * the workspace's (`workspace:<id>`; the host registers the spec's there as
 * `<workspace id>.<command id>`): a press runs the command, and each button
 * shows its command's state, whoever set it. Without, each button is the
 * frame's own.
 *
 * With `chrome: 'none'` the frame is the body alone, with no surface of its
 * own: the workspace draws everything, its close button too.
 *
 * A `split` workspace has a maximize button before its close button when the
 * host asks for one ({@link WorkspaceFrameOptions.onMaximize}): the host's,
 * as the close button is, never one of the workspace's commands.
 *
 * A workspace of the `full` slot has no close button: it is a document tab's
 * content, and the tab is what opens and closes it. On a page with a
 * toolbar its buttons are not in its title bar either but toolbar cells,
 * in {@link tools}, which the host puts on the page's toolbar in place of
 * the model's tools while the workspace is open.
 */
export class WorkspaceFrame implements WorkspaceSurface {
  readonly root: HTMLDivElement;
  readonly header: HTMLElement;
  readonly body: HTMLElement;
  /** A `full` workspace's buttons as toolbar cells, for the page's toolbar; null for any other workspace, and on a page without a toolbar. */
  readonly tools: HTMLElement | null = null;
  /** The buttons, by their `data-ref`. */
  private readonly commands = new Map<string, FrameCommand | RegisteredButton>();
  /** The host's maximize button; null for a workspace that has none. */
  private readonly maximize: HTMLButtonElement | null = null;
  private readonly unsubscribe: () => void = () => {};

  /** The toolbar a workspace's commands name: `workspace:<workspace id>`. */
  static toolbarOf(workspaceId: string): string {
    return `workspace:${workspaceId}`;
  }

  /** The command id of a workspace's button: `<workspace id>.<command id>`. */
  static commandId(workspaceId: string, commandId: string): string {
    return `${workspaceId}.${commandId}`;
  }

  constructor(host: HTMLElement, readonly spec: WorkspaceSpec, options: WorkspaceFrameOptions = {}) {
    const { onClose = () => {}, registry } = options;
    this.root = document.createElement('div');
    this.root.className = 'fluidcad-workspace absolute hidden flex flex-col select-none';
    this.root.dataset.ref = 'workspace';
    this.root.dataset.workspace = spec.id;
    if (spec.chrome === 'none') {
      if (spec.commands?.length) {
        throw new Error(`Workspace "${spec.id}" has no title bar for its commands.`);
      }
      // Never shown: there is no bar to hold it.
      this.header = document.createElement('div');
      this.body = WorkspaceFrame.bodyElement();
      this.root.appendChild(this.body);
      host.appendChild(this.root);
      return;
    }
    this.root.classList.add('panel-bg', 'border-base-content/10', 'text-base-content');
    this.root.innerHTML = `
      <div data-ref="workspace-bar" class="flex items-center gap-2 px-3 h-10 shrink-0 border-b border-base-content/10">
        <span data-ref="workspace-title" class="text-sm font-medium text-base-content/90 whitespace-nowrap shrink-0"></span>
        <div data-ref="workspace-header" class="contents"></div>
      </div>
    `;
    const bar = this.root.querySelector<HTMLElement>('[data-ref="workspace-bar"]')!;
    this.root.querySelector('[data-ref="workspace-title"]')!.textContent = spec.title;
    this.header = this.root.querySelector<HTMLElement>('[data-ref="workspace-header"]')!;
    this.body = WorkspaceFrame.bodyElement();
    this.root.appendChild(this.body);
    let tools: HTMLElement | null = null;
    if (spec.slot === 'full' && options.toolbar) {
      tools = document.createElement('div');
      tools.dataset.ref = 'workspace-tools';
      tools.dataset.workspace = spec.id;
      tools.className = 'flex items-center gap-0.5 shrink-0';
      this.tools = tools;
    }
    const declared = new Map((spec.commands ?? []).map(command => [command.id, command]));
    const draw = (ref: string, tip: string, icon: ButtonIcon): ButtonView => {
      const command = declared.get(ref);
      if (!tools) {
        const view = WorkspaceFrame.button(ref, tip, icon, command?.showLabel === true ? command.label : undefined);
        bar.appendChild(view.outer);
        return view;
      }
      const view = WorkspaceFrame.toolButton(ref, tip, command?.label ?? command?.title ?? tip, icon);
      tools.appendChild(view.outer);
      return view;
    };
    if (registry) {
      const toolbar = WorkspaceFrame.toolbarOf(spec.id);
      const prefix = WorkspaceFrame.commandId(spec.id, '');
      const buttons: RegisteredButton[] = [];
      for (const command of registry.list()) {
        if (command.toolbar !== toolbar) {
          continue;
        }
        const ref = command.id.startsWith(prefix) ? command.id.slice(prefix.length) : command.id;
        const tip = command.tip ?? command.title;
        const view = draw(ref, tip, { icon: command.icon, iconSrc: command.iconSrc });
        const registered = new RegisteredButton(view, registry, command.id, tip, command.toggle === true);
        buttons.push(registered);
        this.commands.set(ref, registered);
      }
      const sync = () => {
        for (const button of buttons) {
          button.sync();
        }
      };
      this.unsubscribe = registry.subscribe(sync);
      sync();
    } else {
      for (const command of spec.commands ?? []) {
        const view = draw(command.id, command.title, command);
        if (command.toggle) {
          view.button.setAttribute('aria-pressed', 'false');
        }
        if (command.hidden === true) {
          view.outer.classList.add('hidden');
        }
        if (command.disabled === true) {
          view.button.disabled = true;
        }
        this.commands.set(command.id, new FrameCommand(view, command.toggle === true));
      }
    }
    if (spec.slot === 'split' && options.onMaximize) {
      const { onMaximize } = options;
      const maximize = WorkspaceFrame.button('workspace-maximize', '', { icon: ICON_MAXIMIZE });
      maximize.button.addEventListener('click', () => onMaximize());
      bar.appendChild(maximize.outer);
      this.maximize = maximize.button;
      this.setMaximized(false, true);
    }
    if (spec.slot !== 'full') {
      const close = WorkspaceFrame.button('close', spec.closeTitle ?? `Close ${spec.title}`, { icon: ICON_CLOSE });
      close.button.addEventListener('click', () => onClose());
      bar.appendChild(close.outer);
    }
    host.appendChild(this.root);
  }

  get visible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }

  /**
   * Show the maximize button as the workspace is seated: in the model's
   * place (pressed, its picture and tooltip saying it restores) or beside
   * it; `available` false greys it, while a workspace in the `full` slot
   * holds the model's place. Nothing for a frame without the button.
   */
  setMaximized(maximized: boolean, available: boolean): void {
    const button = this.maximize;
    if (!button) {
      return;
    }
    button.innerHTML = '';
    const look = maximized ? ICON_MINIMIZE : ICON_MAXIMIZE;
    button.appendChild(WorkspaceFrame.picture({ icon: look }, '[&>svg]:size-4', ''));
    button.title = maximized ? `Restore ${this.spec.title} beside the model (Esc)` : `Maximize ${this.spec.title}`;
    button.setAttribute('aria-pressed', String(maximized));
    button.disabled = !available;
  }

  command(id: string): WorkspaceCommand {
    const command = this.commands.get(id);
    if (!command) {
      throw new Error(`Workspace "${this.spec.id}" declares no command "${id}".`);
    }
    return command;
  }

  /**
   * What the button `id` does, run from anywhere: the handler the workspace
   * gave it ({@link WorkspaceCommand.onRun}). The host's command runs this.
   */
  runCommand(id: string): void {
    this.commands.get(id)?.fire();
  }

  dispose(): void {
    this.unsubscribe();
    this.root.remove();
    this.tools?.remove();
  }

  private static bodyElement(): HTMLDivElement {
    const body = document.createElement('div');
    body.dataset.ref = 'workspace-body';
    body.className = 'flex-1 min-h-0 flex flex-col';
    return body;
  }

  /**
   * A button's picture in `box`: SVG markup of the app's own, set as it is;
   * an image URL as an `<img>` of class `image`, so a package's picture is
   * never markup in the page.
   */
  private static picture(look: ButtonIcon, box: string, image: string): HTMLSpanElement {
    const span = document.createElement('span');
    span.className = box;
    if (look.iconSrc !== undefined) {
      span.appendChild(iconImage(look.iconSrc, image));
    } else {
      span.innerHTML = look.icon ?? '';
    }
    return span;
  }

  /**
   * A title bar button: a small icon, its tooltip the native one; with a
   * `label`, the label beside the icon, as text (a package's words are never
   * markup in the page).
   */
  private static button(ref: string, title: string, look: ButtonIcon, label?: string): ButtonView {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.ref = ref;
    button.className = label ? LABELLED_BUTTON : BUTTON;
    button.title = title;
    button.appendChild(WorkspaceFrame.picture(look, '[&>svg]:size-4', 'block size-4 object-contain pointer-events-none'));
    if (label) {
      const caption = document.createElement('span');
      caption.dataset.ref = 'label';
      caption.className = 'text-xs whitespace-nowrap';
      caption.textContent = label;
      button.appendChild(caption);
    }
    return {
      button,
      outer: button,
      setTip: (tip) => {
        button.title = tip;
      },
      setPressed: (pressed) => {
        button.classList.toggle('text-primary', pressed);
      },
    };
  }

  /** A toolbar cell, as the toolbar's own tools are drawn: the icon over its caption, the tooltip on a wrapper. */
  private static toolButton(ref: string, tip: string, label: string, look: ButtonIcon): ButtonView {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.ref = ref;
    button.className = TOOLBAR_BTN_BASE;
    button.setAttribute('aria-label', tip);
    button.appendChild(WorkspaceFrame.picture(look, 'w-7 h-7 shrink-0 flex items-center justify-center [&>svg]:w-6 [&>svg]:h-6', 'w-6 h-6 object-contain pointer-events-none'));
    const caption = document.createElement('span');
    caption.className = TOOLBAR_BTN_LABEL;
    caption.textContent = label;
    button.appendChild(caption);
    const wrap = document.createElement('span');
    wrap.className = 'tooltip tooltip-bottom shrink-0';
    wrap.dataset.tip = tip;
    wrap.appendChild(button);
    // A workspace's tooltips are sentences: one under a button by the window's edge is kept inside it.
    TooltipClamp.attach(wrap);
    return {
      button,
      outer: wrap,
      setTip: (text) => {
        wrap.dataset.tip = text;
      },
      setPressed: (pressed) => {
        button.className = pressed ? TOOLBAR_BTN_ACTIVE : TOOLBAR_BTN_BASE;
      },
    };
  }
}

/** A button that is the frame's own: a press runs the workspace's handler. */
class FrameCommand implements WorkspaceCommand {
  private handler: (() => void) | null = null;

  constructor(private readonly view: ButtonView, private readonly toggle: boolean) {
    view.button.addEventListener('click', () => this.fire());
  }

  fire(): void {
    if (!this.view.button.disabled) {
      this.handler?.();
    }
  }

  onRun(handler: () => void): void {
    this.handler = handler;
  }

  setPressed(pressed: boolean): void {
    if (this.toggle) {
      this.view.button.setAttribute('aria-pressed', String(pressed));
    }
    this.view.setPressed(pressed);
  }

  setHidden(hidden: boolean): void {
    this.view.outer.classList.toggle('hidden', hidden);
  }

  setEnabled(enabled: boolean): void {
    this.view.button.disabled = !enabled;
  }
}

/**
 * A button that is a command of the page: a press runs the command, and the
 * button shows the command's state — hidden, refused (its reason the
 * tooltip), pressed. The workspace drives it through the command, so Quick Find
 * and a shortcut see what the button shows. The handler the workspace gives
 * ({@link onRun}) is what the command runs, through the host.
 */
class RegisteredButton implements WorkspaceCommand {
  private handler: (() => void) | null = null;

  constructor(
    private readonly view: ButtonView,
    private readonly registry: CommandRegistry,
    private readonly id: string,
    private readonly tip: string,
    private readonly toggle: boolean,
  ) {
    view.button.addEventListener('click', () => this.registry.get(this.id)?.run());
  }

  fire(): void {
    this.handler?.();
  }

  onRun(handler: () => void): void {
    this.handler = handler;
  }

  setPressed(pressed: boolean): void {
    this.registry.get(this.id)?.setPressed(pressed);
  }

  setHidden(hidden: boolean): void {
    this.registry.get(this.id)?.setHidden(hidden);
  }

  setEnabled(enabled: boolean): void {
    this.registry.get(this.id)?.setEnabled(enabled);
  }

  /** Show the command as it is now; a command gone from the page takes its button with it. */
  sync(): void {
    const command = this.registry.get(this.id);
    const pressed = command?.pressed === true;
    const { button } = this.view;
    this.view.outer.classList.toggle('hidden', !command || command.hidden);
    button.disabled = !command || !command.enabled || command.blocked !== null;
    this.view.setTip(command?.blocked ?? this.tip);
    if (this.toggle) {
      button.setAttribute('aria-pressed', String(pressed));
    }
    this.view.setPressed(pressed);
  }
}
