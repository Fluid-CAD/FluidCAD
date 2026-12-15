import { ICON_CLOSE } from '../ui/icons';
import type { PanelCommand, PanelSpec, PanelSurface } from './panel';

const BUTTON = 'btn btn-ghost btn-square btn-xs shrink-0 text-base-content/60 hover:text-base-content';

/**
 * A panel's element: the title bar — the title, the panel's own header
 * content, the buttons its spec declares and the close button — over the
 * body the panel fills. Pure DOM, hidden until {@link setVisible}; where it
 * sits, and over what, is the host's to say.
 *
 * With `chrome: 'none'` the frame is the body alone, with no surface of its
 * own: the panel draws everything, its close button too.
 */
export class PanelFrame implements PanelSurface {
  readonly root: HTMLDivElement;
  readonly header: HTMLElement;
  readonly body: HTMLElement;
  private readonly commands = new Map<string, FrameCommand>();

  constructor(host: HTMLElement, readonly spec: PanelSpec, onClose: () => void = () => {}) {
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
    for (const command of spec.commands ?? []) {
      const button = PanelFrame.button(command.id, command.title, command.icon);
      if (command.toggle) {
        button.setAttribute('aria-pressed', 'false');
      }
      bar.appendChild(button);
      this.commands.set(command.id, new FrameCommand(button, command.toggle === true));
    }
    const close = PanelFrame.button('close', spec.closeTitle ?? `Close ${spec.title}`, ICON_CLOSE);
    close.addEventListener('click', () => onClose());
    bar.appendChild(close);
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

  dispose(): void {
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

class FrameCommand implements PanelCommand {
  private handler: (() => void) | null = null;

  constructor(private readonly button: HTMLButtonElement, private readonly toggle: boolean) {
    button.addEventListener('click', () => this.handler?.());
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
