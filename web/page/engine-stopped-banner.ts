import { ICON_ALERT_TRIANGLE } from '../../ui/src/ui/icons';

/** Says that the engine is gone, and starts another when asked. Where the engine-suspect banner shows. */
export class EngineStoppedBanner {
  private readonly element: HTMLDivElement;
  private readonly message: HTMLSpanElement;
  private readonly button: HTMLButtonElement;

  constructor(private readonly container: HTMLElement, private readonly restart: () => Promise<void>) {
    this.element = document.createElement('div');
    this.element.id = 'fluidcad-engine-stopped-banner';
    this.element.setAttribute('role', 'alert');
    this.element.className = 'absolute bottom-16 left-1/2 sm:left-[calc(50%+var(--fluidcad-scene-left,0px)/2)] -translate-x-1/2 '
      + 'z-[1150] pointer-events-auto hidden w-max max-w-[min(640px,calc(100vw-32px))]';
    this.element.innerHTML = `
      <div class="panel-bg border border-warning/50 rounded-lg shadow-md flex items-start gap-3 px-4 py-2.5 text-sm">
        <span class="text-warning shrink-0 mt-0.5 [&>svg]:size-5">${ICON_ALERT_TRIANGLE}</span>
        <span data-ref="message" class="text-base-content/90 break-words min-w-0 grow"></span>
        <button data-ref="restart" type="button" class="btn btn-warning btn-sm shrink-0">Restart engine</button>
      </div>
    `;
    container.appendChild(this.element);
    this.message = this.element.querySelector('[data-ref="message"]')!;
    this.button = this.element.querySelector('[data-ref="restart"]')!;
    this.button.addEventListener('click', () => void this.run());
  }

  show(message: string): void {
    this.message.textContent = message;
    this.button.disabled = false;
    this.button.textContent = 'Restart engine';
    this.toggle(true);
  }

  private toggle(isStopped: boolean): void {
    this.element.classList.toggle('hidden', !isStopped);
    this.container.toggleAttribute('data-engine-stopped', isStopped);
  }

  private async run(): Promise<void> {
    this.button.disabled = true;
    this.button.textContent = 'Restarting…';
    try {
      await this.restart();
      this.toggle(false);
    } catch (error) {
      this.show(`The engine did not start again: ${(error as Error).message}`);
    }
  }
}
