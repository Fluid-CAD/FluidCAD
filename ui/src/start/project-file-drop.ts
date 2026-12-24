import type { ProjectFileOpener } from './host';
import { Refusal } from './problem';

export type ProjectFileDropHandlers = {
  open(file: File): void;
  refuse(refusal: Refusal): void;
};

/**
 * A project file from the user's computer: chosen in the browser's file
 * dialog, or dropped anywhere on the page, which says so while one is held
 * over it.
 */
export class ProjectFileDrop {
  /** What is drawn over the page while a file is held over it. */
  readonly element: HTMLDivElement;
  private readonly input: HTMLInputElement;

  constructor(page: HTMLElement, private readonly opener: ProjectFileOpener, private readonly handlers: ProjectFileDropHandlers) {
    this.input = document.createElement('input');
    this.input.type = 'file';
    this.input.accept = opener.accept;
    this.input.addEventListener('change', () => {
      const file = this.input.files?.[0];
      // Emptied, so that the same file can be chosen again.
      this.input.value = '';
      if (file) {
        this.handlers.open(file);
      }
    });

    this.element = document.createElement('div');
    this.element.className =
      'hidden absolute inset-0 z-[200] grid place-items-center p-4 bg-base-100/70 backdrop-blur-[2px] pointer-events-none';
    this.element.dataset.drop = '';
    const words = document.createElement('p');
    words.className = 'text-sm text-base-content px-8 py-6 bg-base-100 border border-dashed border-primary rounded-lg';
    words.textContent = 'Drop a project file to open it';
    this.element.appendChild(words);

    page.addEventListener('dragover', (event) => this.over(event));
    page.addEventListener('dragleave', (event) => {
      // Told on every element the pointer leaves; it left the page when it is on nothing of it.
      if (!page.contains(event.relatedTarget as Node | null)) {
        this.show(false);
      }
    });
    page.addEventListener('drop', (event) => this.dropped(event));
  }

  /** Has to be called as the user clicks: a browser shows its file dialog only then. */
  async choose(): Promise<void> {
    if (this.opener.choose) {
      await this.opener.choose();
    } else {
      this.input.click();
    }
  }

  private over(event: DragEvent): void {
    if (!ProjectFileDrop.holdsFiles(event)) {
      return;
    }
    // Without it the browser would leave the page for the file.
    event.preventDefault();
    event.dataTransfer!.dropEffect = 'copy';
    this.show(true);
  }

  private dropped(event: DragEvent): void {
    if (!ProjectFileDrop.holdsFiles(event)) {
      return;
    }
    event.preventDefault();
    this.show(false);
    const { items, files } = event.dataTransfer!;
    if ([...items].some((item) => item.webkitGetAsEntry?.()?.isDirectory)) {
      const instead = this.opener.choose ? 'Open Project opens a folder.' : 'Drop a project file, or the folder as a ZIP file.';
      this.handlers.refuse(new Refusal(`That is a folder. ${instead}`));
    } else if (files.length !== 1) {
      this.handlers.refuse(new Refusal('Drop one project file at a time.'));
    } else {
      this.handlers.open(files[0]);
    }
  }

  private show(isShown: boolean): void {
    this.element.classList.toggle('hidden', !isShown);
  }

  private static holdsFiles({ dataTransfer }: DragEvent): boolean {
    return dataTransfer?.types.includes('Files') ?? false;
  }
}
