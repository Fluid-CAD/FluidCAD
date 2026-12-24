import { createBrand } from '../ui/brand';

export interface PageMessageContent {
  title: string;
  text: string;
  /** The first one is what most want. */
  actions: { label: string; run(): Promise<unknown> | void }[];
  /** Small print under the text, in the browser's or the system's own words. */
  detail?: string;
}

/**
 * What a page says in place of a project: that it is open elsewhere, may not
 * be read yet, or is gone. Whatever is behind it can no longer be reached.
 */
export class PageMessage {
  private readonly element: HTMLDivElement;
  private behind: HTMLElement[] = [];

  constructor(private readonly container: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'absolute inset-0 z-[1300] bg-base-100 flex p-4 overflow-y-auto';
    this.element.setAttribute('role', 'alertdialog');
    this.element.setAttribute('aria-labelledby', 'fluidcad-page-message-title');
    this.element.setAttribute('aria-describedby', 'fluidcad-page-message-text');
  }

  show({ title, text, actions, detail }: PageMessageContent): void {
    const box = document.createElement('div');
    box.className = 'w-full max-w-[440px] m-auto flex flex-col items-start gap-4';
    const brand = createBrand().element;
    const heading = document.createElement('h1');
    heading.id = 'fluidcad-page-message-title';
    heading.className = 'text-lg font-semibold text-base-content/90 break-words';
    heading.textContent = title;
    const words = document.createElement('p');
    words.id = 'fluidcad-page-message-text';
    words.className = 'text-sm leading-relaxed text-base-content/70 whitespace-pre-line break-words';
    words.textContent = text;
    box.append(brand, heading, words);
    if (detail) {
      const print = document.createElement('p');
      print.className = 'text-xs text-base-content/50 break-words';
      print.textContent = detail;
      box.append(print);
    }
    const buttons = document.createElement('div');
    buttons.className = 'flex flex-wrap gap-2 pt-1';
    buttons.append(...actions.map(({ label, run }, i) => this.button(label, i === 0, run)));
    box.append(buttons);
    this.element.replaceChildren(box);
    if (!this.element.isConnected) {
      this.behind = [...this.container.children].filter((child): child is HTMLElement => child instanceof HTMLElement && !child.inert);
      this.behind.forEach((child) => { child.inert = true; });
      this.container.appendChild(this.element);
    }
    buttons.querySelector('button')?.focus();
  }

  hide(): void {
    this.element.remove();
    this.behind.splice(0).forEach((child) => { child.inert = false; });
  }

  private button(label: string, isFirst: boolean, run: () => Promise<unknown> | void): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `btn btn-sm ${isFirst ? 'btn-primary' : 'btn-ghost'}`;
    button.textContent = label;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await run();
      } finally {
        button.disabled = false;
      }
    });
    return button;
  }
}
