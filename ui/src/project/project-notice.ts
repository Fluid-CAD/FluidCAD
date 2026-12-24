import { ICON_ALERT_TRIANGLE, ICON_DOWNLOAD } from '../ui/icons';

export interface Notice {
  text: string;
  /** `warning` says that work is not safe; `quiet` only offers something. */
  tone: 'warning' | 'quiet';
  action: { label: string; run(): Promise<void> | void } | null;
  /** Absent: it stays until what it says is over. */
  onDismiss?(): void;
}

/** One line above the scene's bottom edge about where the project is kept, in the look of the engine's own banners, which come first. */
export class ProjectNotice {
  private readonly element: HTMLDivElement;
  private readonly box: HTMLDivElement;
  private readonly icon: HTMLSpanElement;
  private readonly message: HTMLSpanElement;
  private readonly button: HTMLButtonElement;
  private readonly dismiss: HTMLButtonElement;
  private notice: Notice | null = null;

  constructor(container: HTMLElement) {
    this.element = document.createElement('div');
    this.element.id = 'fluidcad-project-notice';
    this.element.setAttribute('role', 'status');
    this.element.className = 'absolute bottom-16 left-1/2 sm:left-[calc(50%+var(--fluidcad-scene-left,0px)/2)] -translate-x-1/2 '
      + '[[data-engine-stopped]>&]:invisible z-[1140] pointer-events-auto hidden w-max max-w-[min(640px,calc(100vw-32px))]';
    this.element.innerHTML = `
      <div data-ref="box" class="panel-bg border rounded-lg shadow-md flex flex-wrap sm:flex-nowrap items-center justify-end gap-x-3 gap-y-2 px-4 py-2.5 text-sm">
        <span class="flex items-start gap-3 min-w-0 grow">
          <span data-ref="icon" class="shrink-0 mt-0.5 [&>svg]:size-5"></span>
          <span data-ref="message" class="text-base-content/90 break-words min-w-0 grow"></span>
        </span>
        <button data-ref="dismiss" type="button" class="btn btn-ghost btn-sm shrink-0">Not now</button>
        <button data-ref="action" type="button" class="btn btn-sm shrink-0"></button>
      </div>
    `;
    container.appendChild(this.element);
    const ref = <T extends HTMLElement>(id: string) => this.element.querySelector<T>(`[data-ref="${id}"]`)!;
    this.box = ref('box');
    this.icon = ref('icon');
    this.message = ref('message');
    this.button = ref('action');
    this.dismiss = ref('dismiss');
    this.button.addEventListener('click', () => void this.run());
    this.dismiss.addEventListener('click', () => this.notice?.onDismiss?.());
  }

  /** Shows `notice`, or nothing. */
  show(notice: Notice | null): void {
    const isSame = notice !== null && this.notice?.text === notice.text && this.notice.action?.label === notice.action?.label;
    this.notice = notice;
    this.element.classList.toggle('hidden', notice === null);
    if (notice === null || isSame) {
      return;
    }
    const isWarning = notice.tone === 'warning';
    this.box.classList.toggle('border-warning/50', isWarning);
    this.box.classList.toggle('border-base-content/10', !isWarning);
    this.icon.className = `shrink-0 mt-0.5 [&>svg]:size-5 ${isWarning ? 'text-warning' : 'text-base-content/60'}`;
    this.icon.innerHTML = isWarning ? ICON_ALERT_TRIANGLE : ICON_DOWNLOAD;
    this.message.textContent = notice.text;
    this.button.classList.toggle('hidden', notice.action === null);
    this.button.classList.toggle('btn-warning', isWarning);
    this.button.classList.toggle('btn-primary', !isWarning);
    this.button.textContent = notice.action?.label ?? '';
    this.dismiss.classList.toggle('hidden', !notice.onDismiss);
  }

  private async run(): Promise<void> {
    this.button.disabled = true;
    try {
      await this.notice?.action?.run();
    } finally {
      this.button.disabled = false;
    }
  }
}
