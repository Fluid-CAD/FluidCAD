import { createBrand } from '../ui/brand';
import { shortenPath } from './format';

export type StartTopBarHandlers = {
  openProject(): Promise<void>;
  newProject(): Promise<void>;
  /** A new package project: the page asks its name first (U2, U5), then where it goes. */
  newPackage(): Promise<void>;
  /** A project packed in one file. */
  openFile(): Promise<void>;
};

/** Which actions the host has, New Project aside. */
export type StartTopBarOffer = { open: boolean; openFile: boolean; newPackage: boolean };

/**
 * The start screen's top bar, built like the product's: the same height,
 * surface and border, with the brand where the product's sits. Where a
 * project's bar names the project, this one says what to do; the three
 * project actions sit at the right — Open Project, New Package and New
 * Project, the last one leading — and Open ZIP, where projects come
 * as files.
 */
export class StartTopBar {
  readonly element: HTMLElement;
  private readonly buttons: HTMLButtonElement[];
  private readonly hint: HTMLSpanElement;
  private readonly divider: HTMLDivElement;
  private readonly openButton: HTMLButtonElement;

  constructor(
    private readonly handlers: StartTopBarHandlers,
    offer: StartTopBarOffer = { open: true, openFile: false, newPackage: true },
  ) {
    this.element = document.createElement('header');
    this.element.className =
      // `touch-pan-y`, as the workspace's top bar: a finger moving sideways on
      // the bar is not a pan of the page, which the browser would carry to
      // its edge and take for "back".
      'relative z-10 h-12 shrink-0 flex items-center gap-2 px-3 panel-bg border-b border-base-content/10 select-none touch-pan-y';

    const divider = document.createElement('div');
    divider.className = 'w-px h-5 bg-base-content/15 mx-1 shrink-0';
    const hint = document.createElement('span');
    hint.className = 'text-sm text-base-content/60 truncate';
    hint.textContent = 'Pick a project to open.';
    const spacer = document.createElement('div');
    spacer.className = 'flex-1';

    const open = this.button('Open Project', 'btn btn-sm btn-outline', () => this.handlers.openProject());
    const createPackage = this.button('New Package', 'btn btn-sm btn-outline', () => this.handlers.newPackage());
    const create = this.button('New Project', 'btn btn-sm btn-primary', () => this.handlers.newProject());
    const openFile = this.button('Open ZIP', 'btn btn-sm btn-outline', () => this.handlers.openFile());
    this.buttons = [
      ...(offer.open ? [open] : []),
      ...(offer.openFile ? [openFile] : []),
      ...(offer.newPackage ? [createPackage] : []),
      create,
    ];
    this.hint = hint;
    this.divider = divider;
    this.openButton = open;

    this.element.append(createBrand().element, divider, hint, spacer, ...this.buttons);
    if (offer.openFile) {
      // A phone has no room for all of it in one row.
      this.element.classList.add('max-sm:h-auto', 'max-sm:flex-wrap', 'max-sm:justify-end', 'max-sm:py-2');
      [divider, hint].forEach((part) => part.classList.add('max-sm:hidden'));
    }
  }

  /** New Package as the button does it (the desktop's File › New Package… lands here): the buttons wait while it runs. */
  newPackage(): Promise<void> {
    return this.busyWhile(() => this.handlers.newPackage());
  }

  /**
   * With a projects folder, every project is on the page already, so there is
   * nothing for Open Project to find; the bar names the folder instead.
   */
  setProjectsRoot(root: string | null, home: string): void {
    this.openButton.classList.toggle('hidden', root !== null);
    this.hint.textContent = root === null ? 'Pick a project to open.' : `Projects in ${shortenPath(root, home)}.`;
    this.hint.title = root ?? '';
  }

  /** Without a place for projects there is nothing to press. */
  setAvailable(isAvailable: boolean): void {
    this.buttons.forEach((button) => button.classList.toggle('hidden', !isAvailable));
    [this.divider, this.hint].forEach((part) => part.classList.toggle('hidden', !isAvailable));
  }

  private button(label: string, className: string, action: () => Promise<void>): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', () => void this.busyWhile(action));
    return button;
  }

  /** One native dialog at a time: every button waits while any one's dialog is up. */
  private async busyWhile(action: () => Promise<void>): Promise<void> {
    for (const button of this.buttons) {
      button.disabled = true;
    }
    try {
      await action();
    } finally {
      for (const button of this.buttons) {
        button.disabled = false;
      }
    }
  }
}
