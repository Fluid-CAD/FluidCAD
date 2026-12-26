import type { CompileError, SceneObjectRender } from '../types';
import { ICON_ALERT_TRIANGLE, ICON_CHEVRON_DOWN } from './icons';

type SourceLocation = { filePath: string; line: number; column: number };

/** A pin installed in neither the project copy nor the library, as a compile error carries it. */
export type MissingPackage = { name: string; version: string | null };


export class ErrorBanner {
  private element: HTMLDivElement;
  private messageEl: HTMLSpanElement;
  private countEl: HTMLSpanElement;
  private toggleEl: HTMLButtonElement;
  private listEl: HTMLDivElement;
  private expanded = false;
  private primaryLoc: SourceLocation | null = null;
  private onGotoSource: (loc: SourceLocation) => void;
  private sketchActive = false;
  private installEl: HTMLButtonElement;
  private missing: MissingPackage | null = null;
  /**
   * The missing-package banner's install action (H11: Install from the
   * hub, which downloads the pinned version, asks for consent and installs
   * it, never opening the Hub panel); absent, the banner offers no button
   * and its sentence names the command that downloads the package.
   */
  private onInstallMissing: ((pkg: MissingPackage) => void) | null = null;

  constructor(container: HTMLElement, onGotoSource: (loc: SourceLocation) => void) {
    this.onGotoSource = onGotoSource;

    this.element = document.createElement('div');
    this.element.id = 'fluidcad-error-banner';
    // The project's menu, in a page that has one, hangs below the bar and so under this.
    this.element.className = '[body:has([data-ref=project][aria-expanded=true])_&]:invisible fluidcad-scene-message [--fluidcad-message-width:600px] absolute left-[calc(50%+var(--fluidcad-scene-left,0px)/2)] -translate-x-1/2 z-[1001] pointer-events-auto hidden max-w-[600px]';
    this.applyOffset();
    this.element.innerHTML = `
      <div class="panel-bg border border-error/40 rounded-lg shadow-md overflow-hidden">
        <div class="flex items-start gap-3 px-5 py-2.5 text-sm select-none">
          <span class="text-error shrink-0 mt-0.5 [&>svg]:size-5">${ICON_ALERT_TRIANGLE}</span>
          <span data-ref="message" class="text-base-content/90 whitespace-pre-line break-words cursor-pointer hover:underline grow min-w-0"></span>
          <button data-ref="install-missing" type="button" class="btn btn-xs btn-primary shrink-0 gap-1 hidden">Install from the hub</button>
          <span data-ref="count" class="text-base-content/40 tabular-nums shrink-0 hidden mt-0.5"></span>
          <button data-ref="toggle" class="text-base-content/40 hover:text-base-content/70 shrink-0 hidden cursor-pointer transition-transform mt-0.5" aria-label="Toggle error list">
            ${ICON_CHEVRON_DOWN}
          </button>
        </div>
        <div data-ref="list" class="hidden border-t border-base-content/10 max-h-[40dvh] overflow-y-auto"></div>
      </div>
    `;
    container.appendChild(this.element);

    this.messageEl = this.element.querySelector<HTMLSpanElement>('[data-ref="message"]')!;
    this.countEl = this.element.querySelector<HTMLSpanElement>('[data-ref="count"]')!;
    this.toggleEl = this.element.querySelector<HTMLButtonElement>('[data-ref="toggle"]')!;
    this.listEl = this.element.querySelector<HTMLDivElement>('[data-ref="list"]')!;
    this.installEl = this.element.querySelector<HTMLButtonElement>('[data-ref="install-missing"]')!;
    this.installEl.addEventListener('click', () => {
      if (this.missing) {
        this.onInstallMissing?.(this.missing);
      }
    });

    this.messageEl.addEventListener('click', () => {
      if (this.primaryLoc) {
        this.onGotoSource(this.primaryLoc);
      }
    });

    this.toggleEl.addEventListener('click', () => {
      this.expanded = !this.expanded;
      this.listEl.classList.toggle('hidden', !this.expanded);
      this.toggleEl.classList.toggle('rotate-180', this.expanded);
    });
  }

  /**
   * Drop the banner below the constraint mini bar (top-[106px]) while a
   * sketch is being edited so build errors never cover its buttons.
   */
  setSketchActive(sketchActive: boolean): void {
    this.sketchActive = sketchActive;
    this.applyOffset();
  }

  private applyOffset(): void {
    this.element.classList.toggle('top-[112px]', !this.sketchActive);
    this.element.classList.toggle('fluidcad-under-constraint-bar', this.sketchActive);
  }

  /**
   * Offer an install on a compile error that says a pinned package isn't
   * installed (`packageProblems` with `code: 'missing'`): the
   * missing-package banner. The handler gets the package the project pins.
   */
  setInstallMissingHandler(handler: ((pkg: MissingPackage) => void) | null): void {
    this.onInstallMissing = handler;
  }

  /** The download behind Install from the hub is running: the button waits and says so. */
  setInstallBusy(busy: boolean): void {
    this.installEl.disabled = busy;
    this.installEl.replaceChildren();
    if (busy) {
      const spinner = document.createElement('span');
      spinner.className = 'loading loading-spinner loading-xs';
      this.installEl.append(spinner, 'Downloading…');
    } else {
      this.installEl.append('Install from the hub');
    }
  }

  update(sceneObjects: SceneObjectRender[], compileError: CompileError | null): void {
    const missing = compileError?.packageProblems?.find((problem) => problem.code === 'missing') ?? null;
    this.missing = missing ? { name: missing.name, version: missing.version } : null;
    this.installEl.classList.toggle('hidden', this.missing === null || this.onInstallMissing === null);
    if (compileError) {
      const fileName = compileError.filePath ? compileError.filePath.split('/').pop() ?? '' : '';
      const prefix = fileName ? `${fileName}: ` : '';
      this.messageEl.textContent = prefix + compileError.message;
      this.primaryLoc = compileError.sourceLocation ?? null;
      this.countEl.classList.add('hidden');
      this.toggleEl.classList.add('hidden');
      this.listEl.classList.add('hidden');
      this.expanded = false;
      this.element.classList.remove('hidden');
      return;
    }

    const errored = sceneObjects.filter(o => o.hasError === true && typeof o.errorMessage === 'string' && o.errorMessage.length > 0);
    if (errored.length === 0) {
      this.element.classList.add('hidden');
      this.expanded = false;
      this.listEl.classList.add('hidden');
      this.toggleEl.classList.remove('rotate-180');
      this.primaryLoc = null;
      return;
    }

    this.messageEl.textContent = errored[0].errorMessage!;
    this.primaryLoc = errored[0].sourceLocation ?? null;

    if (errored.length > 1) {
      this.countEl.textContent = `+${errored.length - 1} more`;
      this.countEl.classList.remove('hidden');
      this.toggleEl.classList.remove('hidden');
      this.renderList(errored);
    } else {
      this.countEl.classList.add('hidden');
      this.toggleEl.classList.add('hidden');
      this.listEl.classList.add('hidden');
      this.expanded = false;
      this.toggleEl.classList.remove('rotate-180');
    }

    this.element.classList.remove('hidden');
  }

  private renderList(errored: SceneObjectRender[]): void {
    let html = '';
    for (let i = 0; i < errored.length; i++) {
      const e = errored[i];
      const name = e.name || e.type || 'object';
      const escapedMsg = (e.errorMessage || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const escapedName = name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      html += `
        <div data-error-index="${i}" class="px-5 py-2 text-sm cursor-pointer hover:bg-base-content/[0.06] flex items-start gap-2">
          <span class="text-error/70 shrink-0 mt-1">•</span>
          <div class="min-w-0">
            <div class="text-base-content/60 text-xs mb-0.5">${escapedName}</div>
            <div class="text-base-content/90 break-words whitespace-pre-line">${escapedMsg}</div>
          </div>
        </div>
      `;
    }
    this.listEl.innerHTML = html;
    this.listEl.querySelectorAll<HTMLElement>('[data-error-index]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = parseInt(el.dataset.errorIndex!, 10);
        const loc = errored[idx]?.sourceLocation;
        if (loc) {
          this.onGotoSource(loc);
        }
      });
    });
  }
}
