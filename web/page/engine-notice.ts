import { ICON_ALERT_TRIANGLE, ICON_CLOSE, ICON_STOP } from '../../ui/src/ui/icons';

export interface EngineNoticeActions {
  restart(): Promise<void>;
  stop(): Promise<void>;
  /** Render, for an engine that waits to be asked. */
  resume(): void;
}

type Look = {
  tone: 'warning' | 'quiet';
  text: string;
  button: { label: string; working: string; run(): Promise<void> | void };
  onDismiss?(): void;
};

/**
 * What the user is told of the engine itself, one thing at a time: that it is
 * gone, that it has been busy for long, or that it waits after it was
 * stopped. Where the engine-suspect banner shows, and in its look.
 */
export class EngineNotice {
  private readonly element: HTMLDivElement;
  private readonly box: HTMLDivElement;
  private readonly icon: HTMLSpanElement;
  private readonly message: HTMLSpanElement;
  private readonly time: HTMLSpanElement;
  private readonly button: HTMLButtonElement;
  private readonly dismiss: HTMLButtonElement;
  private look: Look | null = null;
  /** The user would rather wait for what the engine is at. */
  private isWaiting = false;
  private isBusyShown = false;
  private isWorking = false;

  constructor(private readonly container: HTMLElement, private readonly actions: EngineNoticeActions) {
    this.element = document.createElement('div');
    this.element.id = 'fluidcad-engine-notice';
    this.element.className = 'absolute bottom-16 left-1/2 sm:left-[calc(50%+var(--fluidcad-scene-left,0px)/2)] -translate-x-1/2 '
      + 'z-[1150] pointer-events-auto hidden w-max max-w-[min(640px,calc(100vw-32px))]';
    this.element.innerHTML = `
      <div data-ref="box" class="panel-bg border rounded-lg shadow-md flex items-center gap-3 px-4 py-2.5 text-sm">
        <span data-ref="icon" class="shrink-0 [&>svg]:size-5"></span>
        <span class="text-base-content/90 min-w-0 grow">
          <span data-ref="message" class="break-words"></span>
          <span data-ref="time" aria-hidden="true" class="text-base-content/60 tabular-nums whitespace-nowrap"></span>
        </span>
        <button data-ref="button" type="button" class="btn btn-sm shrink-0"></button>
        <button data-ref="dismiss" type="button" class="btn btn-ghost btn-square btn-sm shrink-0 -mr-1.5" title="Keep waiting" aria-label="Keep waiting">
          <span class="[&>svg]:size-4">${ICON_CLOSE}</span>
        </button>
      </div>
    `;
    container.appendChild(this.element);
    const ref = <T extends HTMLElement>(id: string) => this.element.querySelector<T>(`[data-ref="${id}"]`)!;
    this.box = ref('box');
    this.icon = ref('icon');
    this.message = ref('message');
    this.time = ref('time');
    this.button = ref('button');
    this.dismiss = ref('dismiss');
    this.button.addEventListener('click', () => void this.run());
    this.dismiss.addEventListener('click', () => this.look?.onDismiss?.());
  }

  gone(text = 'The engine stopped unexpectedly. Your project is as you left it.'): void {
    this.container.toggleAttribute('data-engine-gone', true);
    this.show({
      tone: 'warning',
      text,
      button: { label: 'Restart engine', working: 'Restarting…', run: () => this.actions.restart() },
    });
  }

  /** `seconds` is null once it is over. */
  busy(seconds: number | null): void {
    if (seconds === null) {
      this.isWaiting = false;
      if (this.isBusyShown && !this.isWorking) {
        this.hide();
      }
      return;
    }
    if (this.isWaiting || this.isWorking) {
      return;
    }
    if (!this.isBusyShown) {
      this.show({
        tone: 'quiet',
        text: 'The engine has been busy for a while. Stopping it loses nothing of your project.',
        button: { label: 'Stop', working: 'Stopping…', run: () => this.actions.stop() },
        onDismiss: () => {
          this.isWaiting = true;
          this.hide();
        },
      });
      this.isBusyShown = true;
    }
    this.time.textContent = EngineNotice.timeOf(seconds);
  }

  held(isHeld: boolean): void {
    this.hide();
    if (isHeld) {
      this.show({
        tone: 'quiet',
        text: 'The engine was stopped. The model is rendered again when you change it.',
        button: { label: 'Render now', working: 'Render now', run: () => this.actions.resume() },
      });
    }
  }

  private hide(): void {
    this.look = null;
    this.isBusyShown = false;
    this.container.removeAttribute('data-engine-notice');
    this.container.removeAttribute('data-engine-gone');
    this.element.classList.add('hidden');
  }

  private show(look: Look): void {
    this.look = look;
    this.isBusyShown = false;
    const isWarning = look.tone === 'warning';
    this.element.setAttribute('role', isWarning ? 'alert' : 'status');
    this.box.classList.toggle('border-warning/50', isWarning);
    this.box.classList.toggle('border-base-content/10', !isWarning);
    this.icon.classList.toggle('text-warning', isWarning);
    this.icon.classList.toggle('text-base-content/60', !isWarning);
    this.icon.innerHTML = isWarning ? ICON_ALERT_TRIANGLE : ICON_STOP;
    this.button.classList.toggle('btn-warning', isWarning);
    this.button.classList.toggle('btn-outline', !isWarning);
    this.button.disabled = false;
    this.button.textContent = look.button.label;
    this.dismiss.classList.toggle('hidden', !look.onDismiss);
    this.time.textContent = '';
    this.message.textContent = look.text;
    this.element.classList.remove('hidden');
    // The other notices of this place wait.
    this.container.toggleAttribute('data-engine-notice', true);
  }

  private async run(): Promise<void> {
    const { button } = this.look!;
    this.button.disabled = true;
    this.button.textContent = button.working;
    this.isWorking = true;
    try {
      await button.run();
    } catch (error) {
      this.gone(`The engine did not start again: ${(error as Error).message}`);
    } finally {
      this.isWorking = false;
    }
  }

  private static timeOf(seconds: number): string {
    return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
  }
}
