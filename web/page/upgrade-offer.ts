import { ICON_CLOSE } from '../../ui/src/ui/icons';

export interface UpgradeOfferActions {
  /** Moves the project to `to`, and leaves for it. Rejects with what to tell the user. */
  upgrade(to: string): Promise<void>;
  /** The project stays as it is, until there is a version newer than `to`. */
  keep(to: string): void;
  /** Nothing more of newer versions for this project. */
  mute(): void;
}

/**
 * Says that there is a newer version than the project's, and offers it: the
 * card of the desktop's `UpgradePrompt`, but that no browser can compare the
 * two first. It waits while there is anything more pressing to say.
 */
export class UpgradeOffer {
  private readonly element: HTMLDivElement;
  private readonly title: HTMLHeadingElement;
  private readonly text: HTMLParagraphElement;
  private readonly problem: HTMLParagraphElement;
  private readonly upgrade: HTMLButtonElement;
  private readonly keep: HTMLButtonElement;
  private to = '';

  constructor(container: HTMLElement, private readonly actions: UpgradeOfferActions) {
    this.element = document.createElement('div');
    this.element.id = 'fluidcad-upgrade-offer';
    this.element.setAttribute('role', 'status');
    this.element.className = 'absolute bottom-16 left-1/2 sm:left-[calc(50%+var(--fluidcad-scene-left,0px)/2)] -translate-x-1/2 '
      + '[[data-engine-notice]>&]:invisible [#fluidcad-project-notice:not(.hidden)~&]:invisible '
      + 'z-[1130] pointer-events-auto hidden w-[520px] max-w-[calc(100vw-32px)]';
    this.element.innerHTML = `
      <div class="panel-bg border border-base-content/10 rounded-lg shadow-md grid gap-2 px-4 py-3 text-sm">
        <div class="flex items-start gap-3">
          <h2 data-ref="title" class="font-semibold text-base-content/90 grow"></h2>
          <button data-ref="dismiss" type="button" class="btn btn-ghost btn-square btn-xs -mr-1.5" title="Not now" aria-label="Not now">
            <span class="[&>svg]:size-4">${ICON_CLOSE}</span>
          </button>
        </div>
        <p data-ref="text" class="text-base-content/70"></p>
        <p data-ref="problem" role="alert" class="text-error break-words hidden"></p>
        <div class="flex flex-wrap items-center gap-2 pt-1">
          <button data-ref="upgrade" type="button" class="btn btn-sm btn-primary"></button>
          <button data-ref="keep" type="button" class="btn btn-sm btn-outline"></button>
          <button data-ref="mute" type="button" class="btn btn-sm btn-ghost font-normal text-base-content/60 sm:ml-auto">Don't ask again for this project</button>
        </div>
      </div>
    `;
    container.appendChild(this.element);
    const ref = <T extends HTMLElement>(id: string) => this.element.querySelector<T>(`[data-ref="${id}"]`)!;
    this.title = ref('title');
    this.text = ref('text');
    this.problem = ref('problem');
    this.upgrade = ref('upgrade');
    this.keep = ref('keep');
    this.upgrade.addEventListener('click', () => void this.run());
    this.keep.addEventListener('click', () => this.answer(() => this.actions.keep(this.to)));
    ref('mute').addEventListener('click', () => this.answer(() => this.actions.mute()));
    ref('dismiss').addEventListener('click', () => this.answer(() => {}));
  }

  show(from: string, to: string): void {
    this.to = to;
    this.title.textContent = `FluidCAD ${to} is available`;
    this.text.textContent = `This project is pinned to ${from}. Its models may come out different with ${to}, and a browser cannot compare the two. The desktop app can, before you upgrade.`;
    this.upgrade.textContent = `Upgrade to ${to}`;
    this.keep.textContent = `Keep ${from}`;
    this.problem.classList.add('hidden');
    this.element.classList.remove('hidden');
  }

  private answer(run: () => void): void {
    this.element.classList.add('hidden');
    run();
  }

  private async run(): Promise<void> {
    this.upgrade.disabled = true;
    try {
      await this.actions.upgrade(this.to);
    } catch (error) {
      this.problem.textContent = (error as Error).message;
      this.problem.classList.remove('hidden');
    } finally {
      this.upgrade.disabled = false;
    }
  }
}
