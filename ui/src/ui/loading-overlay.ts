export class LoadingOverlay {
  private element: HTMLDivElement;
  private textEl: Element;
  private spinnerEl: HTMLElement;

  constructor(container: HTMLElement) {
    this.element = document.createElement('div');
    this.element.id = 'fluidcad-loading';
    this.element.className = 'fluidcad-scene-message absolute top-[112px] left-[calc(50%+var(--fluidcad-scene-left,0px)/2)] -translate-x-1/2 z-[1000] pointer-events-none [[data-engine-gone]>&]:hidden';
    this.element.innerHTML = `
      <div class="flex items-center gap-3 panel-bg border border-base-content/10 rounded-lg px-6 py-3 text-base-content/70 text-sm leading-none select-none">
        <span class="loading loading-spinner loading-sm"></span>
        <span class="loading-text">Loading FluidCAD...</span>
      </div>
    `;
    container.appendChild(this.element);
    this.textEl = this.element.querySelector('.loading-text')!;
    this.spinnerEl = this.element.querySelector('.loading-spinner')!;
  }

  show(text: string): void {
    this.textEl.textContent = text;
    this.spinnerEl.classList.remove('hidden');
    this.element.classList.remove('hidden');
  }

  /** Something went wrong and nothing further is coming: say so, no spinner. */
  fail(text: string): void {
    this.textEl.textContent = text;
    this.spinnerEl.classList.add('hidden');
    this.element.classList.remove('hidden');
  }

  hide(): void {
    this.element.classList.add('hidden');
  }
}
