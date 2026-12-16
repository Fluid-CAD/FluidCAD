import { ICON_CLOSE } from '../ui/icons';
import type { CommandRegistry } from './commands';
import type { PanelCommand, PanelSpec, PanelSurface } from './panel';

const BUTTON = 'btn btn-ghost btn-square btn-xs shrink-0 text-base-content/60 hover:text-base-content';

/**
 * A panel's element: the title bar — the title, the panel's own header
 * content, the buttons its spec declares and the close button — over the
 * body the panel fills. Pure DOM, hidden until {@link setVisible}; where it
 * sits, and over what, is the host's to say.
 *
 * Given the page's commands, the buttons are the commands whose toolbar is
 * the panel's (`panel:<id>`; the host registers the spec's there as
 * `<panel id>.<command id>`): a press runs the command, and each button
 * shows its command's state, whoever set it. Without, each button is the
 * frame's own.
 *
 * With `chrome: 'none'` the frame is the body alone, with no surface of its
 * own: the panel draws everything, its close button too.
 *
 * A panel of the `full` slot has no close button: it is a document tab's
 * content, and the tab is what opens and closes it.
 */
export class PanelFrame implements PanelSurface {
  readonly root: HTMLDivElement;
  readonly header: HTMLElement;
  readonly body: HTMLElement;
  /** The buttons, by their `data-ref`. */
  private readonly commands = new Map<string, FrameCommand | RegisteredButton>();
  private readonly unsubscribe: () => void = () => {};

  /** The toolbar a panel's commands name: `panel:<panel id>`. */
  static toolbarOf(panelId: string): string {
    return `panel:${panelId}`;
  }

  /** The command id of a panel's button: `<panel id>.<command id>`. */
  static commandId(panelId: string, commandId: string): string {
    return `${panelId}.${commandId}`;
  }

  constructor(host: HTMLElement, readonly spec: PanelSpec, onClose: () => void = () => {}, registry?: CommandRegistry) {
    this.root = document.createElement('div');
    this.root.className = 'fluidcad-panel absolute hidden flex flex-col select-none';
    this.root.dataset.ref = 'panel';
    this.root.dataset.panel = spec.id;
    if (spec.chrome === 'none') {
      if (spec.commands?.length) {
        throw new Error(`Panel "${spec.id}" has no title bar for its commands.`);
      }
      // Never shown: there is no bar to hold it.
      this.header = document.createElement('div');
      this.body = PanelFrame.bodyElement();
      this.root.appendChild(this.body);
      host.appendChild(this.root);
      return;
    }
    this.root.classList.add('panel-bg', 'border-base-content/10', 'text-base-content');
    this.root.innerHTML = `
      <div data-ref="panel-bar" class="flex items-center gap-2 px-3 h-10 shrink-0 border-b border-base-content/10">
        <span data-ref="panel-title" class="text-sm font-medium text-base-content/90 whitespace-nowrap shrink-0"></span>
        <div data-ref="panel-header" class="contents"></div>
      </div>
    `;
    const bar = this.root.querySelector<HTMLElement>('[data-ref="panel-bar"]')!;
    this.root.querySelector('[data-ref="panel-title"]')!.textContent = spec.title;
    this.header = this.root.querySelector<HTMLElement>('[data-ref="panel-header"]')!;
    this.body = PanelFrame.bodyElement();
    this.root.appendChild(this.body);
    if (registry) {
      const toolbar = PanelFrame.toolbarOf(spec.id);
      const prefix = PanelFrame.commandId(spec.id, '');
      const buttons: RegisteredButton[] = [];
      for (const command of registry.list()) {
        if (command.toolbar !== toolbar) {
          continue;
        }
        const ref = command.id.startsWith(prefix) ? command.id.slice(prefix.length) : command.id;
        const tip = command.tip ?? command.title;
        const button = PanelFrame.button(ref, tip, command.icon ?? '');
        bar.appendChild(button);
        const registered = new RegisteredButton(button, registry, command.id, tip, command.toggle === true);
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
        const button = PanelFrame.button(command.id, command.title, command.icon);
        if (command.toggle) {
          button.setAttribute('aria-pressed', 'false');
        }
        bar.appendChild(button);
        this.commands.set(command.id, new FrameCommand(button, command.toggle === true));
      }
    }
    if (spec.slot !== 'full') {
      const close = PanelFrame.button('close', spec.closeTitle ?? `Close ${spec.title}`, ICON_CLOSE);
      close.addEventListener('click', () => onClose());
      bar.appendChild(close);
    }
    host.appendChild(this.root);
  }

  get visible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }

  command(id: string): PanelCommand {
    const command = this.commands.get(id);
    if (!command) {
      throw new Error(`Panel "${this.spec.id}" declares no command "${id}".`);
    }
    return command;
  }

  /**
   * What the button `id` does, run from anywhere: the handler the panel
   * gave it ({@link PanelCommand.onRun}). The host's command runs this.
   */
  runCommand(id: string): void {
    this.commands.get(id)?.fire();
  }

  dispose(): void {
    this.unsubscribe();
    this.root.remove();
  }

  private static bodyElement(): HTMLDivElement {
    const body = document.createElement('div');
    body.dataset.ref = 'panel-body';
    body.className = 'flex-1 min-h-0 flex flex-col';
    return body;
  }

  private static button(ref: string, title: string, icon: string): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.ref = ref;
    button.className = BUTTON;
    button.title = title;
    button.innerHTML = `<span class="[&>svg]:size-4">${icon}</span>`;
    return button;
  }
}

/** A button that is the frame's own: a press runs the panel's handler. */
class FrameCommand implements PanelCommand {
  private handler: (() => void) | null = null;

  constructor(private readonly button: HTMLButtonElement, private readonly toggle: boolean) {
    button.addEventListener('click', () => this.fire());
  }

  fire(): void {
    this.handler?.();
  }

  onRun(handler: () => void): void {
    this.handler = handler;
  }

  setPressed(pressed: boolean): void {
    if (this.toggle) {
      this.button.setAttribute('aria-pressed', String(pressed));
    }
    this.button.classList.toggle('text-primary', pressed);
  }

  setHidden(hidden: boolean): void {
    this.button.classList.toggle('hidden', hidden);
  }
}

/**
 * A button that is a command of the page: a press runs the command, and the
 * button shows the command's state — hidden, refused (its reason the
 * tooltip), pressed. The panel drives it through the command, so Quick Find
 * and a shortcut see what the button shows. The handler the panel gives
 * ({@link onRun}) is what the command runs, through the host.
 */
class RegisteredButton implements PanelCommand {
  private handler: (() => void) | null = null;

  constructor(
    private readonly button: HTMLButtonElement,
    private readonly registry: CommandRegistry,
    private readonly id: string,
    private readonly tip: string,
    private readonly toggle: boolean,
  ) {
    button.addEventListener('click', () => this.registry.get(this.id)?.run());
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

  /** Show the command as it is now; a command gone from the page takes its button with it. */
  sync(): void {
    const command = this.registry.get(this.id);
    const pressed = command?.pressed === true;
    this.button.classList.toggle('hidden', !command || command.hidden);
    this.button.disabled = !command || !command.enabled || command.blocked !== null;
    this.button.title = command?.blocked ?? this.tip;
    if (this.toggle) {
      this.button.setAttribute('aria-pressed', String(pressed));
    }
    this.button.classList.toggle('text-primary', pressed);
  }
}
