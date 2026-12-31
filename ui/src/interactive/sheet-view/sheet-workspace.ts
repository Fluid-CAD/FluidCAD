import type { WorkspaceContext, WorkspaceInstance, WorkspaceLayout, WorkspaceModule, WorkspaceSpec } from '../../workspace/workspace';
import { SheetPane, type SheetPaneEvents, type SheetPaneSheet } from './sheet-pane';

const ICON_FIT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>';
const ICON_EXPORT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M8 2v8M5 5l3-3 3 3M3 10v4h10v-4"/></svg>';

/**
 * What the sheet pane declares to the workspace host: a drawing's sheet in
 * the model's place while a `*.drawing.js` file is the scene (the `drawing`
 * file kind names it, `FileKinds.CORE`). It applies to drawing scenes only,
 * keeps the panel column on screen (the Sheets list and the timeline are a
 * drawing's own), and its buttons — Fit, Export — are all the toolbar shows
 * meanwhile: a drawing has none of the model's tools. Nothing of it is
 * remembered: the drawing's tab opens it.
 */
export const SHEET_WORKSPACE: WorkspaceSpec = {
  id: 'sheet',
  title: 'Sheet',
  slot: 'full',
  scenes: ['drawing'],
  keepsPanels: true,
  remember: false,
  commands: [
    { id: 'fit', title: 'Fit the sheet to the pane', label: 'Fit', icon: ICON_FIT, keywords: ['zoom'] },
    { id: 'export', title: 'Export the drawing\'s sheets as SVG', label: 'Export', icon: ICON_EXPORT, keywords: ['svg'] },
  ],
};

export type SheetWorkspaceDeps = SheetPaneEvents & {
  /** The Export button. */
  onExport(): void;
};

/** Ground left between the panel column and the pane, in px. */
const PANEL_AIR_PX = 8;
/** Ground a fit leaves between a banner and the paper, in px, over the fit's own padding. */
const BANNER_AIR_PX = 4;
/** The strip under the pane the sheet's caption lies in, in px. */
const CAPTION_STRIP_PX = 32;
/** The page's error banner (`ErrorBanner`), which lies over the top of the model's area. */
const BANNER = '#fluidcad-error-banner';

/**
 * The sheet workspace's code: the {@link SheetPane} in the workspace's
 * body, the sheet's name and paper under it, and its two buttons.
 * What it shows is the page's to say ({@link show}): the host tells a
 * workspace of a render's rows, not of a drawing's sheets.
 *
 * The pane is not the whole of the body. The docked panel column lies over
 * the body's left (`WorkspaceSpec.keepsPanels`) and the caption along its
 * bottom: the pane starts right of the one and ends above the other, with
 * the same ground between, so the paper is never drawn under either,
 * however it is panned or zoomed, and a fit is a fit into what is left.
 */
export class SheetWorkspace implements WorkspaceInstance {
  readonly pane: SheetPane;
  private readonly caption: HTMLElement;
  private readonly root: HTMLElement;
  private readonly host: HTMLElement;
  private readonly ground: HTMLElement;
  /** The banner the pane's fit is watched for, once it is on the page. */
  private banner: HTMLElement | null = null;
  private resizes: ResizeObserver | null = null;

  constructor(workspace: WorkspaceContext, deps: SheetWorkspaceDeps) {
    this.root = workspace.root;
    workspace.header.innerHTML = '<span class="flex-1 min-w-0"></span>';
    // With the buttons on the page's toolbar the title bar holds a title and
    // nothing else, under the panel column that lies over the pane's corner:
    // it is left out, and the sheet says what it is in a corner of its own.
    const bar = workspace.root.querySelector<HTMLElement>('[data-ref="workspace-bar"]');
    if (bar && !bar.querySelector('button')) {
      bar.classList.add('hidden');
    }
    workspace.body.innerHTML = `
      <div data-ref="sheet-ground" class="relative flex-1 min-h-0 min-w-0 flex flex-col bg-base-300">
        <div data-ref="sheet-pane" class="flex-1 min-h-0 min-w-0"></div>
        <div data-ref="sheet-caption" class="hidden absolute right-3 bottom-1 max-w-[60%] truncate text-[11px] leading-4 text-base-content/70 px-2 py-1 pointer-events-none"></div>
      </div>`;
    this.ground = workspace.body.querySelector<HTMLElement>('[data-ref="sheet-ground"]')!;
    this.host = this.ground.querySelector<HTMLElement>('[data-ref="sheet-pane"]')!;
    this.caption = this.ground.querySelector<HTMLElement>('[data-ref="sheet-caption"]')!;
    this.pane = new SheetPane(this.host, {
      onPick: deps.onPick,
      onHover: deps.onHover,
    });
    // The pane's room changes without the host laying anything out: the code
    // column sliding open moves its left edge, and the panel column with it.
    if (typeof ResizeObserver !== 'undefined') {
      this.resizes = new ResizeObserver(() => this.onResized());
      this.resizes.observe(this.host);
    }
    workspace.command('fit').onRun(() => this.pane.fit());
    workspace.command('export').onRun(() => deps.onExport());
  }

  static module(deps: SheetWorkspaceDeps): WorkspaceModule<SheetWorkspace> {
    return { mount: context => new SheetWorkspace(context, deps) };
  }

  /** Draw a sheet under `caption` ("Overview — A3 · ISO"), or empty the pane and say `message`. */
  show(sheet: SheetPaneSheet | null, caption: string, message = ''): void {
    this.caption.textContent = caption;
    this.caption.classList.toggle('hidden', caption === '');
    // The caption has a strip of the ground to itself, which the pane ends above.
    this.host.style.marginBottom = caption === '' ? '' : `${CAPTION_STRIP_PX}px`;
    this.clear();
    this.pane.show(sheet, message);
  }

  onShow(): void {
    this.clear();
    this.pane.relayout();
  }

  onLayout(_layout: WorkspaceLayout): void {
    this.clear();
  }

  onResized(): void {
    this.clear();
    this.pane.relayout();
  }

  dispose(): void {
    this.resizes?.disconnect();
    this.resizes = null;
  }

  /** The panel column opened, closed or changed its width: the pane keeps clear of it. */
  panelChanged(): void {
    this.clear();
  }

  /**
   * Give the pane what the panel column and the error banner leave of the
   * ground.
   *
   * The column lies over the ground's left edge
   * (`WorkspaceSpec.keepsPanels`): the pane starts where it ends, with a
   * little air, and clips there. Not while the column is hidden, nor where
   * it would take half the ground (a phone, where it is no docked column
   * but a sheet over the page): the pane is then the whole ground under it,
   * as the model is.
   *
   * The banner lies over the top of the pane for as long as the file has an
   * error to tell: the fit keeps the paper under it, unless it is so tall
   * (a compile error with its excerpt) that what is left would be no fit.
   */
  private clear(): void {
    const ground = this.ground.getBoundingClientRect();
    const page = this.root.parentElement;
    let reach = 0;
    if (ground.width > 0) {
      for (const panel of page?.querySelectorAll<HTMLElement>('[data-rail-panel]') ?? []) {
        const rect = panel.getBoundingClientRect();
        if (rect.width > 0 && rect.left < ground.right && rect.right > ground.left) {
          reach = Math.max(reach, rect.right - ground.left + PANEL_AIR_PX);
        }
      }
    }
    const left = reach > ground.width / 2 ? 0 : Math.round(reach);
    const margin = left > 0 ? `${left}px` : '';
    if (this.host.style.marginLeft !== margin) {
      this.host.style.marginLeft = margin;
    }

    const banner = this.banner ?? page?.querySelector<HTMLElement>(BANNER) ?? null;
    if (banner && !this.banner) {
      // It comes and goes, and grows with what it says, without the pane changing its size.
      this.banner = banner;
      this.resizes?.observe(banner);
    }
    const pane = this.host.getBoundingClientRect();
    let cover = 0;
    if (banner && pane.height > 0) {
      const rect = banner.getBoundingClientRect();
      if (rect.height > 0 && rect.left < pane.right && rect.right > pane.left && rect.bottom > pane.top && rect.top < pane.bottom) {
        cover = rect.bottom - pane.top + BANNER_AIR_PX;
      }
    }
    this.pane.setClearTop(cover > pane.height * 0.4 ? 0 : cover);
  }
}
