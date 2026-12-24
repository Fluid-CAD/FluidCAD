import { HubIcons } from './hub/hub-icons';
import { ICON_AGENT } from './icons';
import type { LeftSlot } from './left-slot';

const MIN_WIDTH = 280;
const DOCUMENTATION = 'https://fluidcad.io/docs/agent';
const DESKTOP = 'https://fluidcad.io/docs/installation';

/**
 * In the place of the Agent panel where the engine has no agent, as in a
 * browser: it runs a program on the user's computer. Says so, and where there
 * is one.
 */
export class DesktopAgentPanel {
  private readonly element: HTMLElement;
  private isShown = false;

  constructor(container: HTMLElement, private readonly slot: LeftSlot, openExternal: (url: string) => void, private readonly onOpenChange: () => void) {
    slot.register(this);
    this.element = document.createElement('aside');
    this.element.dataset.role = 'desktop-agent-panel';
    this.element.setAttribute('aria-label', 'Agent');
    this.element.className =
      'absolute left-[var(--fluidcad-rail-width,0px)] top-[var(--fluidcad-chrome-top,104px)] bottom-0 z-[115] '
      + 'flex flex-col bg-base-100 text-base-content border-r border-base-content/10 text-hub-md hidden';
    this.element.innerHTML = `
      <div class="flex items-center gap-2 h-11 shrink-0 pl-3 pr-1.5 border-b border-base-content/10">
        <span class="[&>svg]:size-4 text-base-content/60">${ICON_AGENT}</span>
        <span class="font-medium text-base-content/90">Agent</span>
        <button data-ref="close" type="button" class="btn btn-ghost btn-square btn-xs text-base-content/60 ml-auto" title="Close" aria-label="Close the Agent panel">
          <span class="[&>svg]:size-4">${HubIcons.CLOSE}</span>
        </button>
      </div>
      <div class="flex-1 min-h-0 overflow-y-auto flex flex-col gap-3 px-4 py-5">
        <h2 class="text-sm font-semibold text-base-content/90">The agent is available only in the desktop version</h2>
        <p class="text-hub-sm text-base-content/70 leading-relaxed">It works on your project through Claude Code or Codex, which run on your own computer. A page in a browser cannot start them.</p>
        <div class="flex flex-wrap gap-2 pt-1">
          <button data-ref="desktop" type="button" class="btn btn-sm btn-primary">Get the desktop app</button>
          <button data-ref="more" type="button" class="btn btn-sm btn-ghost">About the agent</button>
        </div>
      </div>
    `;
    const on = (ref: string, run: () => void) => this.element.querySelector(`[data-ref="${ref}"]`)!.addEventListener('click', run);
    on('close', () => this.close());
    on('desktop', () => openExternal(DESKTOP));
    on('more', () => openExternal(DOCUMENTATION));
    this.element.appendChild(slot.resizeHandle());
    window.addEventListener('resize', () => slot.layout());
    container.appendChild(this.element);
  }

  isOpen(): boolean {
    return this.isShown;
  }

  toggle(): void {
    if (this.isShown) {
      this.close();
    } else {
      this.show();
    }
  }

  close(): void {
    if (this.isShown) {
      this.isShown = false;
      this.element.classList.add('hidden');
      this.slot.release(this);
      this.onOpenChange();
    }
  }

  private show(): void {
    this.slot.take(this, { el: this.element, minWidth: MIN_WIDTH });
    this.isShown = true;
    this.element.classList.remove('hidden');
    this.onOpenChange();
  }
}
